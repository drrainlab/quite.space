package quietcore

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"math"
	"os/exec"
	"strconv"
	"testing"
	"time"

	"github.com/drrainlab/quiet_places/protocol/pairing"
)

func TestCheckPairOfferBeforeReplacingData(t *testing.T) {
	now := uint64(time.Now().Unix())
	o, err := pairing.NewOffer(bytes.NewReader(bytes.Repeat([]byte{7}, 32)), "192.168.1.15:43219", now)
	if err != nil {
		t.Fatal(err)
	}
	code := func() string { return base64.StdEncoding.EncodeToString(o.Encode()) }
	if err := CheckPairOffer(code()); err != nil {
		t.Fatal(err)
	}
	if err := CheckHeardOffer(code()); err != nil {
		t.Fatal(err)
	}
	for _, invalid := range []string{"127.0.0.1:8080", "outside.example:80", "[::1]:80", "203.0.113.5:22", "10.0.0.1:0"} {
		o.Addr = invalid
		if CheckHeardOffer(code()) == nil {
			t.Fatalf("auto dialled %s", invalid)
		}
	}
	o.ExpiresAt = now - 1
	if CheckPairOffer(code()) != pairing.ErrOfferExpired {
		t.Fatal("expected expired code")
	}
	if CheckPairOffer("https://quite.space/join/#one.two.three.four.five") == nil {
		t.Fatal("accepted a conversation link as a pairing code")
	}
}

func renderPairCode(t *testing.T, code string, ms int) []byte {
	t.Helper()
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("needs Node to run the real web transmitter")
	}
	const render = `
		const vm = require("node:vm"), fs = require("node:fs");
		vm.runInThisContext(fs.readFileSync("../../clients/web-ui/assets/audiopass.js","utf8"));
		vm.runInThisContext(fs.readFileSync("../../clients/web-ui/assets/pair-spectrum.js","utf8"));
		const raw = apFromBase64Url(process.argv[1]), ms = Number(process.argv[2]);
		const pcm = ms ? apRender(apEncode(raw),16000,ms) : PairSpectrum.render(raw,16000);
		const out = Buffer.alloc(pcm.length*2);
		for (let i=0; i<pcm.length; i++) out.writeInt16LE(Math.round(pcm[i]*9000 + Math.sin(i*3.4)*120), i*2);
		process.stdout.write(out);`
	pcm, err := exec.Command("node", "-e", render, code, strconv.Itoa(ms)).Output()
	if err != nil {
		t.Fatal(err)
	}
	return pcm
}

func TestPairListenerHearsWebSender(t *testing.T) {
	o, err := pairing.NewOffer(bytes.NewReader(bytes.Repeat([]byte{7}, 32)), "192.168.1.15:43219", uint64(time.Now().Unix()))
	if err != nil {
		t.Fatal(err)
	}
	code := base64.RawURLEncoding.EncodeToString(o.Encode())
	for _, ms := range []int{20, 40} {
		pcm := renderPairCode(t, code, ms)
		if len(pcm) != 2*16*ms*61*3 {
			t.Fatal("unexpected duration")
		}
		listener := NewPairListener()
		// Record off-symbol and feed the same chunk size as AudioCaptureSession.
		tape := append(make([]byte, 3874), pcm...)
		tape = append(tape, make([]byte, 4096)...)
		got := ""
		for len(tape) > 0 && got == "" {
			n := min(2132, len(tape))
			got = listener.Push(tape[:n])
			tape = tape[n:]
		}
		if got != code {
			t.Fatalf("%d ms: incomplete or different offer", ms)
		}
		clear(pcm[len(pcm)/3 : 2*len(pcm)/3])
		if NewPairListener().Push(pcm) != "" {
			t.Fatal("received an incomplete code")
		}
	}
}

// Reflections straddle the next symbol. Test several alignments relative
// to the phone's capture buffers and a small source/sink clock mismatch.
func TestPairListenerInRoom(t *testing.T) {
	o, err := pairing.NewOffer(bytes.NewReader([]byte("0123456789abcdefABCDEFGHabcdefgh")), "192.168.1.23:42420", 1800000000)
	if err != nil {
		t.Fatal(err)
	}
	code := base64.RawURLEncoding.EncodeToString(o.Encode())
	pcm := renderPairCode(t, code, 0)
	if len(pcm) > 16000*2*37/10 {
		t.Fatal("three blocks should take less than 3.7 seconds")
	}
	amp := func(i int) float64 {
		if i < 0 || 2*i >= len(pcm) {
			return 0
		}
		return float64(int16(binary.LittleEndian.Uint16(pcm[2*i:])))
	}
	for _, offset := range []int{4, 25, 46, 67, 87, 108, 129, 150} {
		tape := make([]byte, len(pcm)+8192)
		for i := 0; i < len(tape)/2; i++ {
			j := i - offset + i/8000
			x := amp(j) + 0.62*amp(j-105) + 0.44*amp(j-193) + 0.23*amp(j-411)
			if offset >= 80 {
				// Additional wall reflection (~17 ms) plus a desk reflection.
				x += 0.42*amp(j-272) - 0.58*amp(j-12)
			}
			x = x*0.19 + 110*math.Sin(float64(i)*0.314)
			if i >= 5100 && i < 5580 {
				x = 0 // 30 ms dropout
			}
			binary.LittleEndian.PutUint16(tape[2*i:], uint16(int16(x)))
		}
		p := NewPairListener()
		got := ""
		for len(tape) > 0 && got == "" {
			n := min(2132, len(tape))
			got = p.Push(tape[:n])
			tape = tape[n:]
		}
		if got != code {
			t.Errorf("offset %d: did not recover exact offer (%s)", offset, p.Progress())
		}
	}
}
