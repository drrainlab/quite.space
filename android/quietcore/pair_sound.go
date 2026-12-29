package quietcore

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"fmt"
	"math"

	"github.com/drrainlab/quiet_places/protocol/pairing"
)

// PairListener is the pre-login receiver for clients/web-ui/assets/audiopass.js.
// AudioCaptureSession supplies 16 kHz PCM16 mono. Only a short rolling
// window and at most four checked blocks per rate live in memory.
type PairListener struct {
	spectrum spectrumReader
	rates    [2]soundRate
}

const (
	soundPayload = pairing.SoundBlockPayload
	soundBody    = 3 + soundPayload
	soundSymbols = 3 + 2*(soundBody+2)
)

type soundRate struct {
	n   int
	buf []int16
	checkedBlocks
}

type checkedBlocks struct {
	total  int
	blocks [4][]byte
}

func NewPairListener() *PairListener {
	return &PairListener{rates: [2]soundRate{{n: 320}, {n: 640}}}
}

var coefficients = func() (k [16]float64) {
	for i := range k {
		k[i] = 2 * math.Cos(2*math.Pi*float64(1200+150*i)/16000)
	}
	return k
}()

func toneEnergy(samples []int16, k float64) float64 {
	a, b := 0.0, 0.0
	for _, x := range samples {
		a, b = float64(x)+k*a-b, a
	}
	return max(0, a*a+b*b-k*a*b)
}

func soundTone(samples []int16, margin float64) int {
	best, second, tone := 0.0, 0.0, -1
	for i, k := range coefficients {
		p := toneEnergy(samples, k)
		if p > best {
			best, second, tone = p, best, i
		} else if p > second {
			second = p
		}
	}
	if best < second*margin {
		return -1
	}
	return tone
}

func (s *soundRate) block() []byte {
	tone := func(i int, margin float64) int {
		return soundTone(s.buf[i*s.n:(i+1)*s.n], margin)
	}
	if tone(0, 2) != 15 || tone(1, 2) != 0 || tone(2, 2) != 15 {
		return nil
	}
	var raw [soundBody + 2]byte
	for i := range raw {
		hi, lo := tone(3+i*2, 1.5), tone(4+i*2, 1.5)
		if hi < 0 || lo < 0 {
			return nil
		}
		raw[i] = byte(hi<<4 | lo)
	}
	return s.accept(raw[:])
}

func (s *checkedBlocks) count() int {
	n := 0
	for _, block := range s.blocks {
		if block != nil {
			n++
		}
	}
	return n
}

func (s *checkedBlocks) accept(raw []byte) []byte {
	crc := uint16(0xffff)
	for _, v := range raw[:soundBody] {
		crc ^= uint16(v) << 8
		for i := 0; i < 8; i++ {
			if crc&0x8000 != 0 {
				crc = crc<<1 ^ 0x1021
			} else {
				crc <<= 1
			}
		}
	}
	if crc != binary.BigEndian.Uint16(raw[soundBody:]) {
		return nil
	}
	idx, total, size := int(raw[0]), int(raw[1]), int(raw[2])
	if idx >= total || total > len(s.blocks) || size == 0 || size > soundPayload || (idx+1 < total && size != soundPayload) {
		return nil
	}
	if total != s.total || (s.blocks[idx] != nil && !bytes.Equal(s.blocks[idx], raw[3:3+size])) {
		s.total, s.blocks = total, [4][]byte{}
	}
	s.blocks[idx] = raw[3 : 3+size]
	var all []byte
	for _, part := range s.blocks[:total] {
		if part == nil {
			return nil
		}
		all = append(all, part...)
	}
	return all
}

func appendPCM(buf []int16, pcm []byte) []int16 {
	for j := 0; j+1 < len(pcm); j += 2 {
		buf = append(buf, int16(binary.LittleEndian.Uint16(pcm[j:])))
	}
	return buf
}

// Progress is read on the audio thread, with no samples or offer data.
func (p *PairListener) Progress() string {
	best := &p.spectrum.checkedBlocks
	for i := range p.rates {
		if p.rates[i].count() > best.count() {
			best = &p.rates[i].checkedBlocks
		}
	}
	if best.total > 0 {
		return fmt.Sprintf("%d/%d", best.count(), best.total)
	}
	if p.spectrum.sync {
		return "signal"
	}
	return ""
}

// Push returns only complete device offers, never a Space Pass or raw audio.
func (p *PairListener) Push(pcm []byte) string {
	if raw := p.spectrum.push(pcm); raw != nil {
		if _, err := pairing.DecodeOffer(raw); err == nil {
			return base64.RawURLEncoding.EncodeToString(raw)
		}
	}
	for i := range p.rates {
		s := &p.rates[i]
		s.buf = appendPCM(s.buf, pcm)
		for len(s.buf) >= soundSymbols*s.n {
			raw := s.block()
			s.buf = s.buf[s.n/4:]
			if raw == nil {
				continue
			}
			if _, err := pairing.DecodeOffer(raw); err == nil {
				return base64.RawURLEncoding.EncodeToString(raw)
			}
		}
	}
	return ""
}
