// Package lan is the T2 transport (plan §19, M1.1): peer discovery on the
// local network and direct connections, with no coordinator.
//
// Honest layering (ADR-007, ADR-008): the TLS 1.3 session uses ephemeral
// self-signed certificates and therefore claims NOTHING about who the peer
// is — it only hides traffic from passive LAN observers. Authenticity comes
// from event signatures, confidentiality from epoch encryption (ADR-005).
// The transport's capability declaration says exactly that.
package lan

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net"
	"sync"
	"time"

	"github.com/drrainlab/quiet_places/protocol/codec"
	"github.com/drrainlab/quiet_places/protocol/id"
	"github.com/drrainlab/quiet_places/transports"
)

const (
	// maxPacket bounds a single LAN sync packet (a DoS guard: sync never
	// sends more than ~1 MiB per packet — framesBudget is 32 KiB, a blob
	// 1 MiB). The relay carries whole bundles and opens a node with a much
	// larger cap (RelayMaxPacket).
	maxPacket = 1 << 20
	// RelayMaxPacket fits a full relay item (16 MiB default) plus framing.
	RelayMaxPacket = 20 << 20
	// multicast group for announces; any node may listen.
	MulticastAddr = "239.255.71.80:47180"
)

// ---- Framed, TLS-wrapped Endpoint ----

// Conn adapts a stream connection to the transports.Endpoint contract:
// Send writes a length-prefixed packet; a reader goroutine buffers inbound
// packets for Poll.
type Conn struct {
	wake   chan struct{}
	c      net.Conn
	cap    int
	mu     sync.Mutex
	inbox  [][]byte
	closed bool
	err    error
}

func newConn(c net.Conn, cap int) *Conn {
	if cap <= 0 {
		cap = maxPacket
	}
	cc := &Conn{c: c, cap: cap, wake: make(chan struct{}, 1)}
	go cc.readLoop()
	return cc
}

// Wake is signalled (1-deep, coalescing) whenever a packet lands in the
// inbox or the connection dies — so a listener can SLEEP on the socket
// instead of polling it. A parked relay connection used to check its
// inbox every 500 ms; the doorbell now rings the moment the bytes arrive,
// and a phone in a pocket wakes for packets, not for timers.
func (c *Conn) Wake() <-chan struct{} { return c.wake }

func (c *Conn) signal() {
	select {
	case c.wake <- struct{}{}:
	default:
	}
}

func (c *Conn) readLoop() {
	header := make([]byte, 4)
	for {
		if _, err := io.ReadFull(c.c, header); err != nil {
			c.fail(err)
			return
		}
		n := binary.BigEndian.Uint32(header)
		if n == 0 || n > uint32(c.cap) {
			c.fail(fmt.Errorf("lan: bad packet length %d", n))
			return
		}
		pkt := make([]byte, n)
		if _, err := io.ReadFull(c.c, pkt); err != nil {
			c.fail(err)
			return
		}
		c.mu.Lock()
		c.inbox = append(c.inbox, pkt)
		c.mu.Unlock()
		c.signal()
	}
}

func (c *Conn) fail(err error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.closed {
		c.closed = true
		c.err = err
	}
	c.c.Close()
	c.signal()
}

// ErrConnClosed is returned by every operation on a connection that has
// already failed. It is a SENTINEL rather than a fresh errors.New, because a
// caller that needs to know "is this connection dead" was matching on the
// STRING and matching the wrong one.
//
// Found by AR-0c on a real phone: node/relaypool.go's isConnFatal looked for
// "use of closed" — the net package's wording — while this transport says
// "lan: connection closed". The two never met, so the pool never retired a
// dead connection and handed the same corpse back forever. The node pushed on
// one lane and PULLED NOTHING for as long as the process lived; only a restart
// cleared it. A phone that had been backgrounded reached that state on its own,
// which is how it was found.
var ErrConnClosed = errors.New("lan: connection closed")

// Send writes one packet to the peer.
func (c *Conn) Send(pkt []byte) error {
	if len(pkt) == 0 || len(pkt) > c.cap {
		return fmt.Errorf("lan: packet length %d out of range", len(pkt))
	}
	c.mu.Lock()
	if c.closed {
		c.mu.Unlock()
		return ErrConnClosed
	}
	c.mu.Unlock()
	buf := make([]byte, 4+len(pkt))
	binary.BigEndian.PutUint32(buf, uint32(len(pkt)))
	copy(buf[4:], pkt)
	_, err := c.c.Write(buf)
	if err != nil {
		c.fail(err)
	}
	return err
}

// Poll drains buffered inbound packets.
func (c *Conn) Poll() [][]byte {
	c.mu.Lock()
	defer c.mu.Unlock()
	out := c.inbox
	c.inbox = nil
	return out
}

// Capabilities: stream transport, realtime, transport-level acks only.
func (c *Conn) Capabilities() transports.Capabilities {
	return transports.Capabilities{MaxPayload: 0, Realtime: true, Ack: transports.AckTransport}
}

// PeerCertFingerprint is sha256 of the peer's leaf certificate DER — the
// channel binding the instrument door uses in place of an exported
// keying material an ESP32's TLS stack does not expose (ADR-035 §3). It
// is exactly what arduino-esp32's getFingerprintSHA256 computes on the
// board, so the two ends agree on the same 32 bytes. Forces the lazy
// accept-side handshake, like SessionBinding.
func (c *Conn) PeerCertFingerprint() ([32]byte, bool) {
	var zero [32]byte
	tc, ok := c.c.(*tls.Conn)
	if !ok {
		return zero, false
	}
	if err := tc.Handshake(); err != nil {
		return zero, false
	}
	st := tc.ConnectionState()
	if len(st.PeerCertificates) == 0 {
		return zero, false
	}
	return sha256.Sum256(st.PeerCertificates[0].Raw), true
}

// Closed reports whether the connection died, and why.
func (c *Conn) Closed() (bool, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.closed, c.err
}

// Close shuts the connection down.
func (c *Conn) Close() error { return c.c.Close() }

// SessionBinding exports keying material bound to THIS TLS session. Both
// ends derive the same bytes; nothing off this connection can. It is what
// lets a signature name a device ON A LINK rather than in general: signing
// the exported material proves the key holder is a live party to this very
// session — no replay onto another connection, no relaying by a
// person-in-the-middle (their sessions export different material). TLS 1.3
// is enforced at dial and listen, so the export is always defined.
func (c *Conn) SessionBinding(label string) ([]byte, bool) {
	tc, ok := c.c.(*tls.Conn)
	if !ok {
		return nil, false
	}
	// The accept side has not necessarily completed the handshake yet —
	// crypto/tls finishes it lazily on first I/O, and the exporter is
	// undefined until then. Handshake() is idempotent: a completed session
	// returns immediately, a pending one completes now.
	if err := tc.Handshake(); err != nil {
		return nil, false
	}
	state := tc.ConnectionState()
	ekm, err := state.ExportKeyingMaterial(label, nil, 32)
	if err != nil || len(ekm) != 32 {
		return nil, false
	}
	return ekm, true
}

// ---- Node: listener + dialer with ephemeral TLS ----

// Node is one LAN presence: a TLS listener and a dialer sharing an
// ephemeral certificate.
type Node struct {
	tlsCert  tls.Certificate
	listener net.Listener
	maxPkt   int
}

// NewNode generates the ephemeral session certificate (default 1 MiB cap).
func NewNode() (*Node, error) { return NewNodeWithMaxPacket(maxPacket) }

// NewNodeWithMaxPacket creates a node whose connections accept packets up
// to maxPkt bytes (the relay uses RelayMaxPacket to carry whole bundles).
func NewNodeWithMaxPacket(maxPkt int) (*Node, error) {
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	// WELL-FORMED, not minimal (QI-B1 Ф0). The old template carried only a
	// serial and validity dates — enough for crypto/tls, which is lenient,
	// and REJECTED by a strict embedded parser: a Heltec V3's mbedTLS quit
	// with "ASN1 out of data" on the empty Subject before setInsecure could
	// even skip the trust check. A Subject, key usage, basic constraints
	// and a SAN cost nothing and make the DER something a conforming
	// parser accepts. The trust model is UNCHANGED: still self-signed,
	// still InsecureSkipVerify on the other side, still no identity claim —
	// identity lives in event signatures (ADR-015), never in this cert.
	tmpl := &x509.Certificate{
		SerialNumber:          big.NewInt(1),
		Subject:               pkix.Name{CommonName: "quiet.local"},
		NotBefore:             time.Now().Add(-time.Hour),
		NotAfter:              time.Now().Add(10 * 365 * 24 * time.Hour),
		KeyUsage:              x509.KeyUsageDigitalSignature | x509.KeyUsageKeyEncipherment,
		ExtKeyUsage:           []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth, x509.ExtKeyUsageClientAuth},
		BasicConstraintsValid: true,
		DNSNames:              []string{"quiet.local"},
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &priv.PublicKey, priv)
	if err != nil {
		return nil, err
	}
	return &Node{tlsCert: tls.Certificate{Certificate: [][]byte{der}, PrivateKey: priv},
		maxPkt: maxPkt}, nil
}

// SetCertificate replaces the node's ephemeral identity with a persistent
// one (RR-1). Public relays use this so their SPKI pin survives restarts;
// LAN sessions keep the ephemeral default — identity there lives in event
// signatures, not certificates, and must stay that way.
func (n *Node) SetCertificate(cert tls.Certificate) { n.tlsCert = cert }

// SPKIPin is the base64 SHA-256 digest of a certificate's
// SubjectPublicKeyInfo — the stable name of a TLS identity KEY. A relay
// may regenerate its certificate freely; as long as the private key
// persists, the pin does not move. Rotating the KEY is a deliberate act
// shipped as a [current, next] pin set.
func SPKIPin(rawCert []byte) (string, error) {
	cert, err := x509.ParseCertificate(rawCert)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(cert.RawSubjectPublicKeyInfo)
	return base64.StdEncoding.EncodeToString(sum[:]), nil
}

// DialPinned opens a connection and hands the peer's SPKI pin to verify
// BEFORE any protocol byte flows; a rejection aborts the handshake. The
// CA/hostname machinery stays off — on this path the pin IS the identity,
// and certificate validity windows are irrelevant to it.
func (n *Node) DialPinned(addr string, verify func(pin string) error) (*Conn, error) {
	return n.DialPinnedContext(context.Background(), addr, verify)
}

// DialPinnedContext bounds TCP setup and the TLS handshake together.
// Canceling ctx after a successful dial leaves the connection usable.
func (n *Node) DialPinnedContext(ctx context.Context, addr string, verify func(pin string) error) (*Conn, error) {
	cfg := &tls.Config{
		InsecureSkipVerify: true, MinVersion: tls.VersionTLS13,
		VerifyPeerCertificate: func(rawCerts [][]byte, _ [][]*x509.Certificate) error {
			if len(rawCerts) == 0 {
				return errors.New("lan: peer presented no certificate")
			}
			pin, err := SPKIPin(rawCerts[0])
			if err != nil {
				return err
			}
			return verify(pin)
		},
	}
	d := tls.Dialer{NetDialer: &net.Dialer{Timeout: 5 * time.Second}, Config: cfg}
	c, err := d.DialContext(ctx, "tcp", addr)
	if err != nil {
		return nil, err
	}
	return newConn(c, n.maxPkt), nil
}

// CertFingerprint is sha256 of this node's own leaf certificate DER —
// what a peer computes as its PeerCertFingerprint. The instrument door
// verifies a knock against this (ADR-035 §3).
func (n *Node) CertFingerprint() ([32]byte, bool) {
	var zero [32]byte
	if len(n.tlsCert.Certificate) == 0 {
		return zero, false
	}
	return sha256.Sum256(n.tlsCert.Certificate[0]), true
}

func (n *Node) serverConfig() *tls.Config {
	// TLS 1.2 FLOOR, not because two nodes settle for it — crypto/tls
	// negotiates the highest both offer, so peer-to-peer stays 1.3 — but
	// because an ESP32's mbedTLS speaks only up to 1.2 (QI-B1 Ф0: it
	// offered [1.2 1.1 1.0] and a 1.3 floor sent it a fatal alert). The
	// floor is what an INSTRUMENT gets; peers are untouched. Both paths
	// keep ECDHE forward secrecy and RFC-5705 exported keying material,
	// which is all the door's session binding needs — and the TLS version
	// was never the identity story here (ADR-035 §7).
	return &tls.Config{Certificates: []tls.Certificate{n.tlsCert}, MinVersion: tls.VersionTLS12}
}

func (n *Node) clientConfig() *tls.Config {
	// InsecureSkipVerify is deliberate and documented: the session makes no
	// identity claim (see package comment). Do not "fix" this by trusting
	// the certificate — identity lives in event signatures.
	return &tls.Config{InsecureSkipVerify: true, MinVersion: tls.VersionTLS12}
}

// Listen starts accepting direct connections; each is handed to onConn.
// Returns the bound TCP port.
func (n *Node) Listen(addr string, onConn func(*Conn)) (int, error) {
	l, err := tls.Listen("tcp", addr, n.serverConfig())
	if err != nil {
		return 0, err
	}
	n.listener = l
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			onConn(newConn(c, n.maxPkt))
		}
	}()
	return l.Addr().(*net.TCPAddr).Port, nil
}

// Close stops listening.
func (n *Node) Close() error {
	if n.listener != nil {
		return n.listener.Close()
	}
	return nil
}

// Dial opens a direct connection to a peer.
func (n *Node) Dial(addr string) (*Conn, error) {
	// BOUNDED, because a LAN dial that cannot complete in seconds will not
	// complete at all — same broadcast domain, no long paths — while the OS
	// default connect timeout runs past a minute. Measured the hard way by
	// pairing: a firewalled parent held the child in connect() for longer
	// than the offer's whole life, and the beacon fallback never got its
	// turn. A bound turns "silently too late" into "failed, try the next
	// path" while there is still a window to try it in.
	d := &net.Dialer{Timeout: 5 * time.Second}
	c, err := tls.DialWithDialer(d, "tcp", addr, n.clientConfig())
	if err != nil {
		return nil, err
	}
	return newConn(c, n.maxPkt), nil
}

// ---- Discovery (privacy-preserving hints) ----

// Hint derives the rotating discovery token for a terminal in a time
// bucket. Announcing the hint instead of the terminal id means an observer
// cannot enumerate spaces; a peer that already knows the terminal id
// computes the same hint and matches (vision: a private Terminal cannot be
// discovered without an invite). Honest limit: an observer who already
// knows a terminal id CAN confirm its presence nearby.
func Hint(terminal id.TerminalID, bucket uint64) []byte {
	h := sha256.New()
	h.Write([]byte("qp-lan-hint-v0:"))
	h.Write(terminal[:])
	var b [8]byte
	binary.BigEndian.PutUint64(b[:], bucket)
	h.Write(b[:])
	return h.Sum(nil)[:16]
}

// Bucket returns the current hint rotation bucket (6-hour windows).
func Bucket(nowUnix uint64) uint64 { return nowUnix / (6 * 3600) }

// Announcement is one node's discovery beacon.
type Announcement struct {
	Addr  string // host:port to dial (host filled by the receiver)
	Port  int
	Hints [][]byte
	Nonce uint64 // lets a node ignore its own beacons
}

// announce payload key table v0.
const (
	annKeyPort  = 1
	annKeyHints = 2
	annKeyNonce = 3
)

func encodeAnnounce(port int, hints [][]byte, nonce uint64) []byte {
	buf := codec.AppendMap(nil, 3)
	buf = codec.AppendUint(buf, annKeyPort)
	buf = codec.AppendUint(buf, uint64(port))
	buf = codec.AppendUint(buf, annKeyHints)
	buf = codec.AppendArray(buf, len(hints))
	for _, h := range hints {
		buf = codec.AppendBytes(buf, h)
	}
	buf = codec.AppendUint(buf, annKeyNonce)
	buf = codec.AppendUint(buf, nonce)
	return buf
}

func decodeAnnounce(data []byte) (*Announcement, error) {
	d := codec.NewDecoder(data)
	m, err := d.ReadMapHeader()
	if err != nil {
		return nil, err
	}
	a := &Announcement{}
	for {
		k, ok, er := m.Next()
		if er != nil {
			return nil, er
		}
		if !ok {
			break
		}
		switch k {
		case annKeyPort:
			var v uint64
			v, er = d.ReadUint()
			a.Port = int(v)
		case annKeyHints:
			var cnt int
			cnt, er = d.ReadArray()
			if er != nil {
				return nil, er
			}
			for range cnt {
				h, e := d.ReadBytes()
				if e != nil {
					return nil, e
				}
				a.Hints = append(a.Hints, append([]byte(nil), h...))
			}
		case annKeyNonce:
			a.Nonce, er = d.ReadUint()
		default:
			er = d.SkipItem()
		}
		if er != nil {
			return nil, er
		}
	}
	if err := d.Done(); err != nil {
		return nil, err
	}
	if a.Port == 0 {
		return nil, errors.New("lan: announce missing port")
	}
	return a, nil
}

// AnnounceOnce broadcasts one beacon for the given hints to the multicast
// group (or any UDP address, e.g. 127.0.0.1:<port> in tests).
func AnnounceOnce(udpAddr string, tcpPort int, hints [][]byte, nonce uint64) error {
	raddr, err := net.ResolveUDPAddr("udp4", udpAddr)
	if err != nil {
		return err
	}
	c, err := net.DialUDP("udp4", nil, raddr)
	if err != nil {
		return err
	}
	defer c.Close()
	_, err = c.Write(encodeAnnounce(tcpPort, hints, nonce))
	return err
}

// ListenAnnounces binds a UDP listener (multicast group or plain address)
// and forwards decoded announcements until the socket closes. Returns the
// bound address (useful with port 0 in tests) and a stop function.
func ListenAnnounces(udpAddr string, onAnnounce func(Announcement)) (string, func(), error) {
	laddr, err := net.ResolveUDPAddr("udp4", udpAddr)
	if err != nil {
		return "", nil, err
	}
	var conn *net.UDPConn
	if laddr.IP != nil && laddr.IP.IsMulticast() {
		conn, err = net.ListenMulticastUDP("udp4", nil, laddr)
	} else {
		conn, err = net.ListenUDP("udp4", laddr)
	}
	if err != nil {
		return "", nil, err
	}
	go func() {
		buf := make([]byte, 2048)
		for {
			n, src, err := conn.ReadFromUDP(buf)
			if err != nil {
				return
			}
			a, err := decodeAnnounce(buf[:n])
			if err != nil {
				continue // not ours; ignore quietly
			}
			a.Addr = net.JoinHostPort(src.IP.String(), fmt.Sprint(a.Port))
			onAnnounce(*a)
		}
	}()
	return conn.LocalAddr().String(), func() { conn.Close() }, nil
}

// MatchHint reports whether an announcement carries the hint for a terminal
// in either the current or previous bucket (clock-skew tolerance).
func MatchHint(a Announcement, terminal id.TerminalID, nowUnix uint64) bool {
	buckets := []uint64{Bucket(nowUnix)}
	if b := Bucket(nowUnix); b > 0 {
		buckets = append(buckets, b-1)
	}
	for _, b := range buckets {
		want := Hint(terminal, b)
		for _, h := range a.Hints {
			if string(h) == string(want) {
				return true
			}
		}
	}
	return false
}
