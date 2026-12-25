package main

import (
	"bufio"
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

// The part of RFC 6455 a server needs that only talks. What a client says is read and dropped.
const (
	textFrame   = 0x1
	binaryFrame = 0x2
	closeFrame  = 0x8
	pingFrame   = 0x9
	pongFrame   = 0xA

	mostSockets  = 64
	pingInterval = 25 * time.Second
)

type message struct {
	kind byte
	data []byte
}

type socket struct {
	client string
	conn   net.Conn
	send   chan message
	gone   chan struct{}
	once   sync.Once
}

func (s *socket) close() { s.once.Do(func() { close(s.gone); _ = s.conn.Close() }) }

// push never waits. A client that reads too slowly misses pictures, and is cut off when it falls behind for good.
func (s *socket) push(m message) {
	select {
	case s.send <- m:
	default:
		if m.kind == textFrame {
			s.close()
		}
	}
}

type sockets struct {
	mu   sync.Mutex
	open map[*socket]struct{}
}

func (h *sockets) tell(client string, event string, data map[string]any) {
	raw, _ := json.Marshal(map[string]any{"type": event, "data": data})
	h.each(client, message{textFrame, raw})
}

func (h *sockets) show(client string, jpeg []byte) {
	// 1: a preview. 1: it is a JPEG.
	head := []byte{0, 0, 0, 1, 0, 0, 0, 1}
	h.each(client, message{binaryFrame, append(head, jpeg...)})
}

// each reaches every socket of one client, or all of them when it is empty.
func (h *sockets) each(client string, m message) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for s := range h.open {
		if client == "" || s.client == client {
			s.push(m)
		}
	}
}

func (h *sockets) closeAll() {
	h.mu.Lock()
	defer h.mu.Unlock()
	for s := range h.open {
		s.close()
	}
}

// serve turns the request into a socket and keeps it until one side goes. `greet` is sent first.
func (h *sockets) serve(w http.ResponseWriter, r *http.Request, client string, greet func(*socket)) {
	key := r.Header.Get("Sec-WebSocket-Key")
	if !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") || key == "" {
		refuse(w, http.StatusBadRequest, "This address is for WebSockets.")
		return
	}
	h.mu.Lock()
	full := len(h.open) >= mostSockets
	h.mu.Unlock()
	if full {
		refuse(w, http.StatusServiceUnavailable, "The demo server is busy. Try again in a moment.")
		return
	}
	conn, buffered, err := http.NewResponseController(w).Hijack()
	if err != nil {
		refuse(w, http.StatusInternalServerError, "The connection could not be opened.")
		return
	}
	_ = conn.SetDeadline(time.Time{})
	sum := sha1.Sum([]byte(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"))
	s := &socket{client: client, conn: conn, send: make(chan message, 96), gone: make(chan struct{})}
	defer s.close()
	_ = conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
	if _, err := io.WriteString(conn, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: "+
		base64.StdEncoding.EncodeToString(sum[:])+"\r\n\r\n"); err != nil {
		return
	}

	h.mu.Lock()
	h.open[s] = struct{}{}
	h.mu.Unlock()
	defer func() {
		h.mu.Lock()
		delete(h.open, s)
		h.mu.Unlock()
	}()
	greet(s)
	go s.write()
	s.read(buffered.Reader)
}

func (s *socket) write() {
	defer s.close()
	ping := time.NewTicker(pingInterval)
	defer ping.Stop()
	for {
		var m message
		select {
		case <-s.gone:
			return
		case m = <-s.send:
		case <-ping.C:
			m = message{kind: pingFrame}
		}
		_ = s.conn.SetWriteDeadline(time.Now().Add(15 * time.Second))
		if _, err := s.conn.Write(framed(m)); err != nil || m.kind == closeFrame {
			return
		}
	}
}

func framed(m message) []byte {
	out := make([]byte, 0, len(m.data)+10)
	out = append(out, 0x80|m.kind)
	switch n := len(m.data); {
	case n < 126:
		out = append(out, byte(n))
	case n < 1<<16:
		out = binary.BigEndian.AppendUint16(append(out, 126), uint16(n))
	default:
		out = binary.BigEndian.AppendUint64(append(out, 127), uint64(n))
	}
	return append(out, m.data...)
}

func (s *socket) read(from *bufio.Reader) {
	for {
		// A client that is there answers the pings.
		_ = s.conn.SetReadDeadline(time.Now().Add(3 * pingInterval))
		kind, data, err := readFrame(from)
		if err != nil {
			return
		}
		switch kind {
		case pingFrame:
			s.push(message{pongFrame, data})
		case closeFrame:
			s.push(message{closeFrame, data[:min(2, len(data))]})
			// The writer says goodbye and closes.
			select {
			case <-s.gone:
			case <-time.After(2 * time.Second):
			}
			return
		}
	}
}

var errFrame = errors.New("not a frame a client may send")

// readFrame returns the content of control frames and skips the rest.
func readFrame(from *bufio.Reader) (kind byte, data []byte, err error) {
	var head [8]byte
	if _, err = io.ReadFull(from, head[:2]); err != nil {
		return
	}
	kind = head[0] & 0x0F
	size := uint64(head[1] & 0x7F)
	if head[1]&0x80 == 0 {
		return kind, nil, errFrame // clients have to mask
	}
	switch size {
	case 126:
		if _, err = io.ReadFull(from, head[:2]); err != nil {
			return
		}
		size = uint64(binary.BigEndian.Uint16(head[:2]))
	case 127:
		if _, err = io.ReadFull(from, head[:8]); err != nil {
			return
		}
		size = binary.BigEndian.Uint64(head[:8])
	}
	var mask [4]byte
	if _, err = io.ReadFull(from, mask[:]); err != nil {
		return
	}
	if kind < closeFrame {
		if size > 64<<10 {
			return kind, nil, errFrame
		}
		_, err = io.CopyN(io.Discard, from, int64(size))
		return
	}
	if size > 125 {
		return kind, nil, errFrame
	}
	data = make([]byte, size)
	if _, err = io.ReadFull(from, data); err != nil {
		return
	}
	for i := range data {
		data[i] ^= mask[i%4]
	}
	return
}
