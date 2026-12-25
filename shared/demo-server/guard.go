package main

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"
)

const (
	uploadLimit = 12 << 20 // one file
	chatLimit   = 24 << 20 // a conversation with photos; the photos themselves are not read
	bodyLimit   = 1 << 20  // anything else
)

// guard stands in front of everything: nothing is answered without the token.
//
// The proxy in front cannot tell visitors apart, so wrong tokens are counted together. The right one always passes,
// whatever others try, and an app that asks without one is always told that it needs one.
type guard struct {
	token [sha256.Size]byte
	wrong *bucket
	right *bucket
	slots chan struct{}
	next  http.Handler
}

func newGuard(token string, next http.Handler) *guard {
	return &guard{
		token: sha256.Sum256([]byte(plainToken(token))),
		wrong: newBucket(2, 60),
		right: newBucket(100, 600),
		slots: make(chan struct{}, 48),
		next:  next,
	}
}

// plainToken forgives what goes wrong when a token is typed by hand: only its letters and digits count, large or small.
func plainToken(token string) string {
	return strings.Map(func(r rune) rune {
		if r >= 'a' && r <= 'z' || r >= '0' && r <= '9' {
			return r
		}
		return -1
	}, strings.ToLower(token))
}

func (g *guard) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	defer func() {
		if fault := recover(); fault != nil {
			if fault == http.ErrAbortHandler {
				panic(fault)
			}
			log.Printf("%s %s: %v", r.Method, r.URL.Path, fault)
			refuse(w, http.StatusInternalServerError, "The demo server had a problem.")
		}
	}()
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")

	scheme, given, _ := strings.Cut(r.Header.Get("Authorization"), " ")
	if !strings.EqualFold(scheme, "bearer") || strings.TrimSpace(given) == "" {
		w.Header().Set("WWW-Authenticate", "Bearer")
		refuse(w, http.StatusUnauthorized, "A token is needed.")
		return
	}
	hash := sha256.Sum256([]byte(plainToken(given)))
	if subtle.ConstantTimeCompare(hash[:], g.token[:]) != 1 {
		if !g.wrong.take(time.Now()) {
			w.Header().Set("Retry-After", "30")
			refuse(w, http.StatusTooManyRequests, "Too many wrong tokens. Try again later.")
			return
		}
		w.Header().Set("WWW-Authenticate", "Bearer")
		refuse(w, http.StatusUnauthorized, "This token is not right.")
		return
	}
	if !g.right.take(time.Now()) {
		w.Header().Set("Retry-After", "2")
		refuse(w, http.StatusTooManyRequests, "Too many requests. Try again in a moment.")
		return
	}

	path := strings.TrimPrefix(r.URL.Path, "/api")
	limit := int64(bodyLimit)
	switch {
	case path == "/upload/image" || path == "/upload/mask" || path == "/assets":
		limit = uploadLimit + 64<<10
	case strings.HasPrefix(path, "/v1/"):
		limit = chatLimit
	}
	r.Body = http.MaxBytesReader(w, r.Body, limit)
	// Sockets and conversations stay open for a while and have limits of their own.
	if path != "/ws" && !strings.HasPrefix(path, "/v1/") {
		select {
		case g.slots <- struct{}{}:
			defer func() { <-g.slots }()
		case <-r.Context().Done():
			return
		case <-time.After(3 * time.Second):
			w.Header().Set("Retry-After", "2")
			refuse(w, http.StatusServiceUnavailable, "The demo server is busy. Try again in a moment.")
			return
		}
	}
	g.next.ServeHTTP(w, r)
}

// bucket lets `burst` through at once and `rate` a second after that.
type bucket struct {
	mu          sync.Mutex
	rate, burst float64
	left        float64
	last        time.Time
}

func newBucket(rate, burst float64) *bucket { return &bucket{rate: rate, burst: burst, left: burst} }

func (b *bucket) take(now time.Time) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	if !b.last.IsZero() {
		b.left = min(b.burst, b.left+now.Sub(b.last).Seconds()*b.rate)
	}
	b.last = now
	if b.left < 1 {
		return false
	}
	b.left--
	return true
}

func reply(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

// refuse answers in the envelope that ComfyUI and OpenAI both use.
func refuse(w http.ResponseWriter, status int, message string) {
	reply(w, status, map[string]any{"error": map[string]any{"type": "demo_server", "message": message}})
}
