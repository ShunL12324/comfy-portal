# Demo server

Answers like a ComfyUI server, with results that were made before. App Review gets its address and token, so the app can
be tried from end to end: add the server, run a workflow with live previews, open Assets, Models and Gallery, and talk
to the Agent.

- One Go binary without dependencies. The pictures, clips and workflows are inside it (`content/`, 4.7 MB).
- It runs no model, starts no program, writes nothing to disk and calls no other service.
- Every request needs `Authorization: Bearer <token>`. Capitals, spaces and dashes in the token don't matter.
- Uploads stay in memory only: 12 MB for a file, 24 MB for all of them, two hours. Everybody with the token sees them.
- It says that it is a demo: the version is `0.50.0-demo`, the card is called "Demo GPU", and the assistant says that it
  follows a script.

## The assistant

`/v1/chat/completions` ("OpenAI compatible" in the app) and `/v1/responses` ("OpenAI Responses") answer from the scripts
in `script.go`. A script calls the app's own tools, and the app runs them against this server, so what it does is real.
Any model id works; `/v1/models` lists `comfy-portal-demo`. The API key is the token.

It knows: run my last workflow, tune the prompt, make a picture of … , switch the model and run it again, check the
server and GPU, show available models, what is in the queue, stop the run, why did my run fail.

## Run it here

```bash
cd shared/demo-server
echo 'test-test-test-test' > /tmp/demo-token
go run . -token-file /tmp/demo-token        # http://127.0.0.1:8791
go test ./...
```

`prepare.py <pictures> <clips>` makes `content/` from the originals.

## Put it on a machine

`deploy/` has a systemd user service and an nginx site. Neither the address nor the token belongs in this repository.

```bash
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o demo-server .
```

The program listens on 127.0.0.1 only. The proxy in front brings HTTPS, and has to pass on `Upgrade` for `/ws`.
