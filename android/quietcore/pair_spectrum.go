package quietcore

import "math"

// Mirrors clients/web-ui/assets/pair-spectrum.js. A chord lasts 33ms,
// of which the last ~20ms are measured at 16 kHz. Eight simultaneous
// bands, four reference chords and 30 interleaved data chords.
const (
	chordHop    = 528
	chordWindow = 320
	chordWidth  = 33*chordHop + chordWindow
)

type spectrumReader struct {
	buf  []int16
	sync bool
	checkedBlocks
}

var bandK = func() (k [8][4]float64) {
	for b := range k {
		for i := range k[b] {
			k[b][i] = 2 * math.Cos(2*math.Pi*float64(750+250*b+50*i)/16000)
		}
	}
	return
}()

var labels = func() (v [128]int) {
	parity := func(x int) int {
		x ^= x >> 4
		x ^= x >> 2
		return (x ^ (x >> 1)) & 1
	}
	for i := range v {
		v[i] = 2*parity(i&0o171) + parity(i&0o133)
	}
	return
}()

// Soft-decision Viterbi decoder, 64 states. The transmitter appends
// eight zero bits so both ends of the path are known.
func recoverPacket(scores *[240][4]float64) [30]byte {
	var previous [240][64]byte
	var metric, next [64]float64
	for i := 1; i < len(metric); i++ {
		metric[i] = math.Inf(-1)
	}
	for i, score := range scores {
		for s := range next {
			a := metric[s>>1] + score[labels[s]]
			b := metric[(s>>1)+32] + score[labels[s+64]]
			previous[i][s] = byte(s >> 1)
			next[s] = a
			if b > a {
				next[s] = b
				previous[i][s] += 32
			}
		}
		metric = next
	}
	var packet [30]byte
	var state byte
	for i := 239; i >= 0; i-- {
		packet[i>>3] |= (state & 1) << (7 - (i & 7))
		state = previous[i][state]
	}
	return packet
}

func (s *spectrumReader) block() []byte {
	var scores [240][4]float64
	hits := 0
	for t := 0; t < 34; t++ {
		samples := s.buf[t*chordHop:][:chordWindow]
		for b, coeff := range bandK {
			var v [4]float64
			var sum float64
			best := 0
			for i, k := range coeff {
				v[i] = toneEnergy(samples, k)
				sum += v[i]
				if v[i] > v[best] {
					best = i
				}
			}
			if t < 4 {
				if sum > 0 && best == (t+3*b)%4 {
					hits++
				}
				continue
			}
			if sum > 0 {
				idx := ((t-4+7*b)%30)*8 + b
				for i := range v {
					scores[idx][i] = math.Sqrt(v[i] / sum)
				}
			}
		}
		if t < 4 && hits < (t+1)*4 {
			return nil
		}
		if t == 3 && hits >= 22 {
			s.sync = true
		}
	}
	packet := recoverPacket(&scores)
	if packet[29] != 0 {
		return nil
	}
	return s.accept(packet[:29])
}

func (s *spectrumReader) push(pcm []byte) []byte {
	s.buf = appendPCM(s.buf, pcm)
	for len(s.buf) >= chordWidth {
		before := s.count()
		raw := s.block()
		s.buf = s.buf[64:] // search every 4 ms
		if raw != nil {
			return raw
		}
		if s.count() > before {
			s.buf = s.buf[chordWidth-64:]
		}
	}
	return nil
}
