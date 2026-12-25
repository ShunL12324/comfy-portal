// Command demo-server answers like a ComfyUI server, with results that were made before.
//
// App Review gets its address, so the app can be tried from end to end without a graphics card on the other side. It
// runs no model, writes nothing to disk and calls no other service. Every request needs the token.
package main

import (
	"context"
	"errors"
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"runtime/debug"
	"strings"
	"syscall"
	"time"
)

func main() {
	log.SetFlags(0) // systemd adds the time.
	listen := flag.String("listen", "127.0.0.1:8791", "address to listen on, behind a proxy that speaks HTTPS")
	tokenFile := flag.String("token-file", "", "file that holds the token (required)")
	flag.Parse()

	raw, err := os.ReadFile(*tokenFile)
	if err != nil {
		log.Fatalf("no token: %v", err)
	}
	token := strings.TrimSpace(string(raw))
	if len(plainToken(token)) < 12 {
		log.Fatal("the token needs at least 12 letters and digits")
	}

	// The machine is small and shared. What the environment says goes first.
	if os.Getenv("GOGC") == "" {
		debug.SetGCPercent(50)
	}
	if os.Getenv("GOMEMLIMIT") == "" {
		debug.SetMemoryLimit(48 << 20)
	}

	demo := newDemo(1)
	server := &http.Server{
		Addr:              *listen,
		Handler:           newGuard(token, demo),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       5 * time.Minute, // a photo over a slow line
		WriteTimeout:      2 * time.Minute,
		IdleTimeout:       90 * time.Second,
		MaxHeaderBytes:    16 << 10,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go demo.work(ctx)
	go func() {
		<-ctx.Done()
		grace, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		demo.sockets.closeAll()
		_ = server.Shutdown(grace)
	}()
	log.Printf("demo server on %s", *listen)
	if err := server.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}
