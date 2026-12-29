// The relay CLIENT, and the vocabulary of refusals it shares with the server.
//
// Apache-2.0, deliberately: a client needs this, an independent relay
// implementation needs this, and anything built on Quite Space needs to be
// able to speak to a relay without inheriting a copyleft obligation. The
// server half lives in transports/relayserver under AGPL-3.0-only — see the
// package comment there for why one Go package could not hold both.
package relay

import (
	"context"
	"errors"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/drrainlab/quiet_places/transports/lan"
)

// The reasons a relay refuses, as CONSTANTS the server sends and the client
// classifies by. Two private copies of one string is how a classification
// drifts from what is actually sent — this codebase has already paid for that
// once, when a pool looked for "use of closed" while the transport said
// "lan: connection closed" and a dead connection was never retired.
const (
	ReasonRateLimited   = "rate limited"
	ReasonTooManyHints  = "too many hints"
	ReasonNoCapability  = "collect requires a capability"
	ReasonQuotaExceeded = "quota exceeded or item too large"
)

// RefusalKind says what a relay's refusal MEANS, because "the relay said no"
// covers three situations that call for three different responses.
type RefusalKind int

const (
	// RefusalUnknown — an older or newer relay refusing for a reason this
	// build does not recognise. Treated as retryable-but-unhelpful: the
	// connection is fine, and guessing harder would be inventing semantics.
	RefusalUnknown RefusalKind = iota
	// RefusalThrottled — asking again later will work. The connection is
	// HEALTHY: a rate limit is a schedule, not a broken socket, and throwing
	// the connection away makes the next attempt more expensive for exactly
	// the reason it was refused.
	RefusalThrottled
	// RefusalRequestShape — this request was malformed or too big for this
	// relay. Asking again identically will fail identically, so it is a bug
	// or a version mismatch and belongs in a diagnostic, not in a retry loop.
	// The connection is healthy.
	RefusalRequestShape
)

// ErrRelay wraps a relay-reported error.
//
// It is a REFUSAL, never a dead connection: the relay answered. Callers ask
// Kind rather than reading Reason, so the classification lives in one place
// beside the constants the server sends.
type ErrRelay struct {
	Reason string
	// RetryAfter is how long the relay asked the caller to wait. Zero means it
	// did not say — an older relay, or a refusal that waiting will not fix —
	// and a caller must NOT read zero as "immediately".
	RetryAfter time.Duration
}

func (e ErrRelay) Error() string {
	if e.RetryAfter > 0 {
		return "relay: " + e.Reason + " (retry after " + e.RetryAfter.String() + ")"
	}
	return "relay: " + e.Reason
}

// Kind classifies the refusal. Matched against the constants above rather
// than by substring: a message that changes wording must break a compile or a
// test, not silently change a policy.
func (e ErrRelay) Kind() RefusalKind {
	switch e.Reason {
	case ReasonRateLimited:
		return RefusalThrottled
	case ReasonTooManyHints, ReasonQuotaExceeded, ReasonNoCapability:
		return RefusalRequestShape
	default:
		return RefusalUnknown
	}
}

// Throttled reports whether waiting is the right response.
func (e ErrRelay) Throttled() bool { return e.Kind() == RefusalThrottled }

// Client is one connection to a relay.
type Client struct {
	conn *lan.Conn
	// PingEvery overrides ListenPing for this client's parked session
	// (zero = ListenPing). A shell that knows it sits behind a carrier NAT
	// asks for a shorter one; the core does not know networks.
	PingEvery time.Duration
	// OnParked, when set, is called once the relay has acknowledged a
	// Listen park — on the listening goroutine, before the first ping.
	OnParked func()
	lmu      sync.Mutex
	lst      ListenStats
}

// ListenStats is what a parked session can say about itself — the
// evidence LT-2 asked for, so a listener that died in silence is visible
// as one whose last pong is old rather than as "healthy".
type ListenStats struct {
	ParkedAt time.Time
	LastPing time.Time
	LastPong time.Time
	Pings    int
	Pongs    int
	Notifies int
	Wakes    int
}

// ListenStats returns a copy of the session's counters (zero value before
// a park succeeded).
func (c *Client) ListenStats() ListenStats {
	c.lmu.Lock()
	defer c.lmu.Unlock()
	return c.lst
}

// ErrListenSilent ends a parked session whose ping got no pong inside
// PongTimeout: the socket is alive to the kernel and dead to the world —
// a carrier NAT dropped the mapping — and every notification the relay
// sends into it is lost. Before this, such a session was "healthy" until
// the kernel gave up retransmitting, minutes later, while the poll that
// was meant to be the net waited on the listened cadence.
var ErrListenSilent = errors.New("relay: listen ping unanswered — the parked socket is dead")

// PongTimeout is how long a ping may go unanswered. A variable so a test
// can shorten it; on any real path a relay answers in one round trip.
var PongTimeout = 15 * time.Second

// DialClient connects to a relay with NO identity check — the local-lan
// trust profile (loopback and LAN, where identity lives in event
// signatures). Public relays are dialed through DialClientPinned.
func DialClient(addr string) (*Client, error) {
	node, err := lan.NewNodeWithMaxPacket(lan.RelayMaxPacket)
	if err != nil {
		return nil, err
	}
	c, err := node.Dial(addr)
	if err != nil {
		return nil, err
	}
	return &Client{conn: c}, nil
}

// DialClientPinned connects with SPKI verification (RR-1): verify gets the
// peer's pin during the handshake; returning an error aborts the
// connection before any protocol byte flows.
func DialClientPinned(addr string, verify func(pin string) error) (*Client, error) {
	return DialClientPinnedContext(context.Background(), addr, verify)
}

// DialClientPinnedContext lets a shutting-down runtime cancel a pending dial.
func DialClientPinnedContext(ctx context.Context, addr string, verify func(pin string) error) (*Client, error) {
	node, err := lan.NewNodeWithMaxPacket(lan.RelayMaxPacket)
	if err != nil {
		return nil, err
	}
	c, err := node.DialPinnedContext(ctx, addr, verify)
	if err != nil {
		return nil, err
	}
	return &Client{conn: c}, nil
}

// Close disconnects.
func (c *Client) Close() { c.conn.Close() }

// ProbeResult is one measured exchange with a relay (RR-3).
type ProbeResult struct {
	RTT       time.Duration
	NowMS     uint64 // the relay's wall clock — clock calibration for free
	ProtoMin  uint64
	ProtoMax  uint64
	Load      string
	Accepting bool
}

// Probe runs one MsgProbe round trip. The nonce binds the reply to this
// request; a legacy relay answers "unknown message type" (an ErrRelay),
// which the caller may treat as "fall back to the MsgTime-only profile".
func (c *Client) Probe(nonce []byte) (ProbeResult, error) {
	start := time.Now()
	reply, err := c.roundTrip(&Msg{Type: MsgProbe, Nonce: nonce}, 5*time.Second)
	if err != nil {
		return ProbeResult{}, err
	}
	if reply.Type != MsgProbeOK {
		return ProbeResult{}, errors.New("relay: unexpected probe reply")
	}
	if len(nonce) > 0 && string(reply.Nonce) != string(nonce) {
		return ProbeResult{}, errors.New("relay: probe nonce mismatch")
	}
	return ProbeResult{
		RTT: time.Since(start), NowMS: reply.Now,
		ProtoMin: reply.ProtoMin, ProtoMax: reply.ProtoMax,
		Load: reply.Load, Accepting: reply.Accepting == 1,
	}, nil
}

func (c *Client) roundTrip(m *Msg, timeout time.Duration) (*Msg, error) {
	if err := c.conn.Send(m.Encode()); err != nil {
		return nil, err
	}
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		for _, pkt := range c.conn.Poll() {
			reply, err := DecodeMsg(pkt)
			if err != nil {
				continue
			}
			if reply.Type == MsgError {
				return nil, ErrRelay{
					Reason:     reply.Reason,
					RetryAfter: time.Duration(reply.RetryAfterMs) * time.Millisecond,
				}
			}
			return reply, nil
		}
		if closed, err := c.conn.Closed(); closed {
			return nil, err
		}
		time.Sleep(10 * time.Millisecond)
	}
	return nil, errors.New("relay: timed out waiting for reply")
}

// putTimeout is how long a write waits for its PutOK. A flat ten seconds
// was the price of a pooled socket that died in silence: the write went
// into the kernel buffer and the wait ran its full length before the
// connection was declared dead (LT-3). The round trip measures 10–20 ms
// on the stand; four seconds is generous for it and the body's own
// transfer is paid for by size, so a full 768 KB item on a slow uplink
// keeps the ten seconds it had.
func putTimeout(n int) time.Duration {
	return 4*time.Second + time.Duration(n)*8*time.Second/(1<<20)
}

// Put stores one opaque item; returns the relay's accepted deadline. This
// is a transport receipt: it proves accepted_by_relay, never delivery.
func (c *Client) Put(hint []byte, expiresAt uint64, body []byte) (uint64, error) {
	return c.put(hint, expiresAt, body, false)
}

// PutQuiet is Put for an item nobody should be woken for — a receipt, a
// fleeting presence, a media chunk, a question about media: stored and
// served like any other, but it rings no doorbell and counts as nothing
// waiting for a park (keyQuiet). An older relay ignores the key.
func (c *Client) PutQuiet(hint []byte, expiresAt uint64, body []byte) (uint64, error) {
	return c.put(hint, expiresAt, body, true)
}

// PutMany lays one body into several mailboxes in one round trip
// (MsgPutMany). All or nothing: a refusal for any mailbox refuses them
// all. An older relay answers "unknown message type" (an ErrRelay); the
// caller falls back to Put per hint and remembers.
func (c *Client) PutMany(hints [][]byte, expiresAt uint64, body []byte, quiet bool) (uint64, error) {
	reply, err := c.roundTrip(&Msg{Type: MsgPutMany, Hints: hints, Expires: expiresAt, Body: body, Quiet: quiet}, putTimeout(len(body)*len(hints)))
	if err != nil {
		return 0, err
	}
	if reply.Type != MsgPutManyOK {
		return 0, errors.New("relay: unexpected reply")
	}
	return reply.Expires, nil
}

// IsUnknownMessageType reports the answer an older relay gives a verb it
// has not learned — the signal to fall back and remember.
func IsUnknownMessageType(err error) bool {
	var re ErrRelay
	if errors.As(err, &re) {
		return re.Reason == "unknown message type"
	}
	return err != nil && strings.Contains(err.Error(), "unknown message type")
}

func (c *Client) put(hint []byte, expiresAt uint64, body []byte, quiet bool) (uint64, error) {
	reply, err := c.roundTrip(&Msg{Type: MsgPut, Hint: hint, Expires: expiresAt, Body: body, Quiet: quiet}, putTimeout(len(body)))
	if err != nil {
		return 0, err
	}
	if reply.Type != MsgPutOK {
		return 0, errors.New("relay: unexpected reply")
	}
	return reply.Expires, nil
}

// Time asks the relay for its wall clock (unix ms) and reports the local
// monotonic round-trip. The caller derives offset = relay_now + rtt/2 - local
// and keeps the sample with the smallest RTT.
func (c *Client) Time() (nowMS uint64, rtt time.Duration, err error) {
	start := time.Now() // monotonic
	reply, err := c.roundTrip(&Msg{Type: MsgTime}, 5*time.Second)
	if err != nil {
		return 0, 0, err
	}
	if reply.Type != MsgTimeOK || reply.Now == 0 {
		return 0, 0, errors.New("relay: unexpected time reply")
	}
	return reply.Now, time.Since(start), nil
}

// Collect fetches (and removes) everything stored under the given hints.
// Collect drains the mailboxes these CAPABILITIES address (PH-1). The
// caller proves it may empty a box by holding the preimage of the box's
// address; hints alone no longer open anything.
func (c *Client) Collect(caps [][]byte) ([][]byte, error) {
	reply, err := c.roundTrip(&Msg{Type: MsgCollectCap, Caps: caps}, 10*time.Second)
	if err != nil {
		return nil, err
	}
	if reply.Type != MsgItems {
		return nil, errors.New("relay: unexpected reply")
	}
	return reply.Items, nil
}

// Fetch reads the given hints WITHOUT removing anything — the many-reader
// verb for public mailboxes (PA-0). Server-side budgets bound the reply.
func (c *Client) Fetch(hints [][]byte) ([][]byte, error) {
	reply, err := c.roundTrip(&Msg{Type: MsgFetch, Hints: hints}, 10*time.Second)
	if err != nil {
		return nil, err
	}
	if reply.Type != MsgFetchItems {
		return nil, errors.New("relay: unexpected reply")
	}
	return reply.Items, nil
}

// Replace atomically swaps a hint's contents with one item (the public
// projection mailbox). Same receipt semantics as Put: accepted, not
// delivered.
func (c *Client) Replace(hint []byte, expiresAt uint64, body []byte) (uint64, error) {
	reply, err := c.roundTrip(&Msg{Type: MsgReplace, Hint: hint, Expires: expiresAt, Body: body}, putTimeout(len(body)))
	if err != nil {
		return 0, err
	}
	if reply.Type != MsgPutOK {
		return 0, errors.New("relay: unexpected reply")
	}
	return reply.Expires, nil
}

// MaxPushEndpointLen bounds an EN-3 doorbell URL.
const MaxPushEndpointLen = 512

// ValidatePushEndpoint refuses everything but a plain public https URL.
// http is refused outright — a doorbell over cleartext hands every
// on-path observer the device's wake schedule for free. Lives on the
// CLIENT side of the licence boundary so the node can validate a typo
// into a sentence before a listener ever fails its park on it; the
// server applies the same rule to what arrives.
func ValidatePushEndpoint(raw string) error {
	if len(raw) > MaxPushEndpointLen {
		return errors.New("push endpoint too long")
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Host == "" {
		return errors.New("push endpoint must be a public https url")
	}
	return nil
}

// ListenPing is how often a parked connection speaks when nothing happens:
// often enough to hold carrier NATs (whose TCP timeouts start around
// fifteen minutes) and to stay far inside the relay's own listenIdle
// reaper, rarely enough that the radio spends the minutes between in its
// idle state — which is the whole point of parking.
const ListenPing = 12 * time.Minute

// Listen parks hints on this connection and blocks, invoking notify for
// every arrival the relay reports, until the connection dies or stop
// closes. It returns the error that ended it; a clean stop returns nil.
//
// The contract with the caller: this connection is the LISTENING lane and
// nothing else — no other request may share it, because notifications
// arrive unasked and a concurrent round trip would read them as its reply.
// An old relay answers the park itself with "unknown message type"
// (ErrRelay), which is the caller's signal to fall back to polling.
func (c *Client) Listen(hints [][]byte, stop <-chan struct{}, notify func(hint []byte)) error {
	return c.listen(&Msg{Type: MsgListen, Hints: hints}, stop, notify)
}

// ListenPush is Listen carrying an EN-3 doorbell endpoint: the relay will
// POST a contentless ping there when these hints receive something and no
// parked connection of this device is left to hear it. The registration
// survives the connection — that is its whole purpose.
func (c *Client) ListenPush(hints [][]byte, endpoint string, stop <-chan struct{}, notify func(hint []byte)) error {
	return c.listen(&Msg{Type: MsgListen, Hints: hints, Push: endpoint, PushSet: true}, stop, notify)
}

// ListenPushFor is ListenPush with the doorbell limited to pushHints, a
// subset of hints (EN-4): the socket rings for everything parked, the
// out-of-band ping only for what is worth waking a phone for. An older
// relay skips the key and rings for all of hints.
func (c *Client) ListenPushFor(hints, pushHints [][]byte, endpoint string, stop <-chan struct{}, notify func(hint []byte)) error {
	return c.listen(&Msg{Type: MsgListen, Hints: hints, PushHints: pushHints, Push: endpoint, PushSet: true}, stop, notify)
}

// ListenPushClear is the off switch: park as usual and remove whatever
// endpoint this connection last registered.
func (c *Client) ListenPushClear(hints [][]byte, stop <-chan struct{}, notify func(hint []byte)) error {
	return c.listen(&Msg{Type: MsgListen, Hints: hints, Push: "", PushSet: true}, stop, notify)
}

func (c *Client) listen(park *Msg, stop <-chan struct{}, notify func(hint []byte)) error {
	reply, err := c.roundTrip(park, 10*time.Second)
	if err != nil {
		return err
	}
	if reply.Type != MsgListenOK {
		return errors.New("relay: unexpected listen reply")
	}
	c.lmu.Lock()
	c.lst = ListenStats{ParkedAt: time.Now()}
	c.lmu.Unlock()
	// The relay took the park: a fresh handshake just proved it reachable,
	// and whoever holds a breaker for this address wants to know.
	if c.OnParked != nil {
		c.OnParked()
	}
	// MAIL THAT ARRIVED WHILE NOBODY WAS PARKED. The relay checks the hints
	// it just registered and says so in the same breath (keyWaiting), so a
	// listener that lost its network for an hour does not come back and sit
	// in silence over a full mailbox. Reported as a wake with no hint: which
	// box it was is not said, and the caller's answer is the same — go and
	// look. An older relay never sets it.
	if reply.Waiting && notify != nil {
		notify(nil)
	}
	every := c.PingEvery
	if every <= 0 {
		every = ListenPing
	}
	ping := time.NewTicker(every)
	defer ping.Stop()
	// The pong deadline: armed when a ping goes out, disarmed by the pong.
	// A timer rather than a flag checked on the minute tick, so a dead
	// session is declared PongTimeout after the ping, not up to a minute
	// later.
	pong := time.NewTimer(time.Hour)
	pong.Stop()
	defer pong.Stop()
	awaiting := false
	// The poll pace is a latency/CPU trade the radio does not see: bytes
	// already delivered to the socket are read from local buffers. Half a
	// second of notification latency costs nothing anybody notices.
	// The connection wakes us for packets and for its own death, so the
	// parked socket is SLEPT on, not polled — the doorbell rings the
	// moment the bytes arrive, and a phone wakes for packets, not timers.
	// The slow tick is a belt for the braces (a wake cannot be lost: it
	// coalesces), at one wakeup a minute.
	safety := time.NewTicker(time.Minute)
	defer safety.Stop()
	for {
		select {
		case <-stop:
			return nil
		case <-ping.C:
			if err := c.conn.Send((&Msg{Type: MsgPing}).Encode()); err != nil {
				return err
			}
			c.lmu.Lock()
			c.lst.LastPing = time.Now()
			c.lst.Pings++
			c.lmu.Unlock()
			// Armed for the FIRST unanswered ping only: re-arming on every
			// ping would let a fast ping cadence keep pushing the deadline
			// out ahead of itself, and a dead socket would never be called.
			if !awaiting {
				awaiting = true
				pong.Reset(PongTimeout)
			}
		case <-pong.C:
			return ErrListenSilent
		case <-c.conn.Wake():
			c.lmu.Lock()
			c.lst.Wakes++
			c.lmu.Unlock()
		case <-safety.C:
		}
		for _, pkt := range c.conn.Poll() {
			m, err := DecodeMsg(pkt)
			if err != nil {
				continue
			}
			switch m.Type {
			case MsgNotify:
				if len(m.Hint) == HintLen {
					c.lmu.Lock()
					c.lst.Notifies++
					c.lmu.Unlock()
					notify(m.Hint)
				}
			case MsgPong:
				// the silence is still working — and now it is EVIDENCE
				pong.Stop()
				awaiting = false
				c.lmu.Lock()
				c.lst.LastPong = time.Now()
				c.lst.Pongs++
				c.lmu.Unlock()
			case MsgError:
				return ErrRelay{Reason: m.Reason,
					RetryAfter: time.Duration(m.RetryAfterMs) * time.Millisecond}
			}
		}
		if closed, err := c.conn.Closed(); closed {
			if err == nil {
				err = errors.New("relay: listen connection closed")
			}
			return err
		}
	}
}
