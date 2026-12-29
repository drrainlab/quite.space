// An acoustic carrier for device offers only. The existing checked 24-byte
// blocks and the pairing protocol do not change. Each 33 ms chord sends
// eight symbols in parallel. Each band picks one of four 50 Hz bins.
// Keep this layout in sync with android/quietcore/pair_spectrum.go.
const PairSpectrum = (() => {
  const hz = (band, bin) => 750 + 250 * band + 50 * bin;
  const sync = (t, band) => (t + 3 * band) % 4;
  const position = (t, band) => ((t + 7 * band) % 30) * 8 + band;
  // Rate 1/2 convolutional code, constraint length 7 (171,133 octal).
  const parity = v => { v ^= v >> 4; v ^= v >> 2; return (v ^ (v >> 1)) & 1; };
  const labels = Array.from({length: 128}, (_, i) =>
    2 * parity(i & 0o171) + parity(i & 0o133));

  function render(bytes, rate, replay = false) {
    const chords = [];
    for (const packet of apBlocks(bytes)) {
      // Interleave to spread a dropout across the whole codeword.
      const codes = new Uint8Array(240);
      let state = 0;
      for (let i = 0; i < 240; i++) {
        const bit = i < 232 ? (packet[i >> 3] >> (7 - (i & 7))) & 1 : 0;
        state = ((state << 1) | bit) & 127;
        codes[i] = labels[state];
      }
      for (let t = 0; t < 34; t++) {
        chords.push(Array.from({length: 8}, (_, b) =>
          t < 4 ? sync(t, b) : codes[position(t - 4, b)]));
      }
    }
    const hop = rate * .033, start = rate * .09, ramp = rate * .005;
    const pcm = new Float32Array(Math.ceil(start + hop * chords.length + rate * .15));
    // Phase continuous partials, raised-cosine crossfades at the edges.
    for (let i = 0; i < chords.length; i++) {
      const lo = start + i * hop, hi = lo + hop;
      for (let b = 0; b < 8; b++) {
        const w = 2 * Math.PI * hz(b, chords[i][b]) / rate;
        // Keep the bright, rapidly changing bins behind the softer cue.
        const level = (.012 - .0006 * b) * (replay ? 2 : 1);
        for (let j = Math.ceil(lo - ramp); j < hi + ramp; j++) {
          const d = Math.min(j - lo, hi - j);
          const gain = d < ramp ? .5 + .5 * Math.sin(d / ramp * Math.PI / 2) : 1;
          pcm[j] += gain * level * Math.sin(w * j + b * b * .37);
        }
      }
    }
    // Soft glass taps. Fixed 50 Hz multiples below the carrier complete
    // whole cycles in the receiver's 20 ms window, unlike a pitch sweep.
    function tap(at, freq, level, decay) {
      for (let i = Math.ceil(at * rate); i < pcm.length; i++) {
        const t = i / rate - at;
        const edge = Math.min(1, t / .024, (pcm.length - 1 - i) / (rate * .22));
        const gain = Math.sin(edge * Math.PI / 2) ** 2 * Math.exp(-t / decay);
        pcm[i] += level * gain * Math.sin(2 * Math.PI * freq * t);
      }
    }
    const span = 34 * hop / rate;
    const count = chords.length / 34;
    for (let i = 0; i < count; i++) {
      const at = span * i;
      const last = i === count - 1;
      const [body, echo] = last ? [400, 600] : i % 2 ? [500, 300] : [300, 400];
      tap(at, body, .266, .58);
      tap(at + .005, 600, .108, .37);
      tap(at + .03, 200, .15, .95);
      tap(at + span * .48, echo, .173, .49);
    }
    return pcm;
  }

  // Decode the most likely path, not 240 independent hard decisions.
  function recover(scores) {
    let metric = new Float64Array(64).fill(-Infinity);
    let next = new Float64Array(64);
    metric[0] = 0;
    const previous = new Uint8Array(240 * 64);
    for (let i = 0; i < 240; i++) {
      for (let s = 0; s < 64; s++) {
        const a = metric[s >> 1] + scores[i][labels[s]];
        const b = metric[(s >> 1) + 32] + scores[i][labels[s+64]];
        previous[64*i+s] = (s >> 1) + (a >= b ? 0 : 32);
        next[s] = Math.max(a, b);
      }
      [metric, next] = [next, metric];
    }
    const packet = new Uint8Array(30);
    let s = 0;
    for (let i = 239; i >= 0; i--) {
      packet[i >> 3] |= (s & 1) << (7 - (i & 7));
      s = previous[64*i+s];
    }
    const [idx, total, len] = packet;
    if (packet[29] || total > 4 || idx >= total || !len || len > 24 ||
        (idx + 1 < total && len !== 24) ||
        crc16(packet.subarray(0,27)) !== (packet[27] << 8 | packet[28])) return null;
    return { idx, total, data: packet.slice(3,3+len) };
  }

  // The receiving window is deliberately late. Echoes from the previous
  // chord get 11 ms to decay before this 20 ms integration starts.
  function decode(samples, rate) {
    const found = new Map(), n = Math.round(rate * .020);
    const step = Math.round(rate * .004);
    const width = Math.ceil(rate * (33 * .033 + .020));
    for (let at = 0; at + width <= samples.length; at += step) {
      const offset = t => at + Math.round(t * rate * .033);
      const scores = [];
      let hits = 0;
      for (let t = 0; t < 34; t++) {
        for (let b = 0; b < 8; b++) {
          const v = [];
          for (let k = 0; k < 4; k++)
            v.push(goertzel(samples, offset(t), n, hz(b,k), rate));
          const peak = Math.max(...v);
          if (t < 4) {
            if (peak > 0 && v[sync(t,b)] === peak) hits++;
          } else {
            const energy = Math.sqrt(v[0]+v[1]+v[2]+v[3]) || 1;
            scores[position(t-4,b)] = v.map(x => Math.sqrt(Math.max(0,x)) / energy);
          }
        }
        if (t < 4 && hits < (t+1)*4) break;
      }
      if (hits < 16) continue;
      const frame = recover(scores);
      if (frame) {
        found.set(frame.idx, frame);
        at += width - step;
      }
    }
    return found;
  }
  return { render, decode };
})();
