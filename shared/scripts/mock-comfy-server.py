#!/usr/bin/env python3
"""
Isolated local ComfyUI HTTP + WebSocket mock server for Comfy Portal Swift tests
and simulator verification. Pure Python stdlib (no external dependencies).

Supports:
  GET  /system_stats
  GET  /object_info
  GET  /queue
  POST /prompt
  POST /queue        (delete pending items)
  POST /interrupt
  GET  /history
  GET  /history/<prompt_id>
  GET  /view?filename=...&subfolder=...&type=...
  POST /upload/image
  GET  /ws?clientId=...  (RFC 6455 WebSocket emitting status/executing/progress/executed)
"""
import argparse
import base64
import hashlib
import json
import os
import socket
import struct
import threading
import time
import urllib.parse
import uuid
import zlib

FIXTURES_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "fixtures")


def make_png(width: int, height: int, seed: int) -> bytes:
    """Generate a deterministic, valid RGB PNG (synthetic color gradient + cabin silhouette)."""
    rows = []
    hue_shift = (seed * 37) % 180
    for y in range(height):
        t = y / max(1, height - 1)
        row = bytearray([0])  # filter type 0
        for x in range(width):
            u = x / max(1, width - 1)
            r = int(min(255, max(0, 28 + 185 * (1 - t) * (0.6 + 0.4 * u) + (hue_shift % 40))))
            g = int(min(255, max(0, 42 + 120 * (1 - t * 0.7) + ((hue_shift * 2) % 35))))
            b = int(min(255, max(0, 74 + 140 * t + ((hue_shift * 3) % 45))))
            # Simple glowing window rectangle in lower middle
            if 0.42 < u < 0.58 and 0.56 < t < 0.68:
                r, g, b = 248, 186, 88
            elif 0.30 < u < 0.70 and 0.48 < t < 0.76:
                r, g, b = 88, 36, 38
            row.extend((r, g, b))
        rows.append(bytes(row))
    raw = b"".join(rows)

    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw, level=6))
        + chunk(b"IEND", b"")
    )


def ws_encode_text(payload: dict) -> bytes:
    data = json.dumps(payload).encode("utf-8")
    n = len(data)
    if n < 126:
        header = bytes([0x81, n])
    elif n < 65536:
        header = bytes([0x81, 126]) + struct.pack(">H", n)
    else:
        header = bytes([0x81, 127]) + struct.pack(">Q", n)
    return header + data


class MockComfyState:
    def __init__(self, step_delay: float = 0.08, required_token: str = "", sample_dir: str = ""):
        self.lock = threading.Lock()
        self.step_delay = step_delay
        self.required_token = required_token
        self.sample_images = {}
        if sample_dir and os.path.isdir(sample_dir):
            for fname in sorted(os.listdir(sample_dir)):
                if fname.lower().endswith((".png", ".jpg", ".jpeg")):
                    stem = os.path.splitext(fname)[0].lower()
                    with open(os.path.join(sample_dir, fname), "rb") as f:
                        self.sample_images[stem] = f.read()
        self.running = []
        self.pending = []
        self.history = {}
        self.images = {}
        self.clients = {}  # clientId -> list[socket]
        self.interrupt_flag = False
        self.object_info = {}
        oi_path = os.path.join(FIXTURES_DIR, "object-info-sample.json")
        if os.path.exists(oi_path):
            with open(oi_path, "r", encoding="utf-8") as f:
                self.object_info = json.load(f)

    def broadcast(self, client_id: str, payload: dict):
        frame = ws_encode_text(payload)
        with self.lock:
            targets = list(self.clients.get(client_id, [])) if client_id else [s for lst in self.clients.values() for s in lst]
        dead = []
        for s in targets:
            try:
                s.sendall(frame)
            except OSError:
                dead.append(s)
        if dead:
            with self.lock:
                for cid, lst in list(self.clients.items()):
                    self.clients[cid] = [s for s in lst if s not in dead]

    def enqueue(self, prompt: dict, client_id: str) -> str:
        pid = str(uuid.uuid4())
        item = [1, pid, prompt, {"client_id": client_id}, list(prompt.keys())]
        with self.lock:
            self.pending.append((item, client_id))
            q_len = len(self.running) + len(self.pending)
        self.broadcast(client_id, {"type": "status", "data": {"status": {"exec_info": {"queue_remaining": q_len}}}})
        threading.Thread(target=self._run_worker, daemon=True).start()
        return pid

    def _run_worker(self):
        while True:
            with self.lock:
                if self.running or not self.pending:
                    return
                item, client_id = self.pending.pop(0)
                self.running.append(item)
                self.interrupt_flag = False
            pid = item[1]
            prompt = item[2]
            batch = 2
            seed = 7
            for node in prompt.values():
                if not isinstance(node, dict):
                    continue
                inp = node.get("inputs") or {}
                if "batch_size" in inp and isinstance(inp["batch_size"], (int, float)):
                    batch = max(1, min(4, int(inp["batch_size"])))
                if "seed" in inp and isinstance(inp["seed"], (int, float)):
                    seed = int(inp["seed"])

            self.broadcast(client_id, {"type": "execution_start", "data": {"prompt_id": pid}})
            node_ids = list(prompt.keys())
            interrupted = False
            for nid in node_ids:
                with self.lock:
                    if self.interrupt_flag:
                        interrupted = True
                        break
                self.broadcast(client_id, {"type": "executing", "data": {"node": nid, "prompt_id": pid}})
                node = prompt.get(nid, {})
                if isinstance(node, dict) and "Sampler" in str(node.get("class_type", "")):
                    steps = 6
                    for s in range(1, steps + 1):
                        with self.lock:
                            if self.interrupt_flag:
                                interrupted = True
                                break
                        time.sleep(self.step_delay)
                        self.broadcast(client_id, {"type": "progress", "data": {"value": s, "max": steps, "prompt_id": pid, "node": nid}})
                else:
                    time.sleep(self.step_delay * 0.4)
                if interrupted:
                    break

            if interrupted:
                self.broadcast(client_id, {"type": "execution_interrupted", "data": {"prompt_id": pid}})
                entry = {
                    "prompt": item,
                    "outputs": {},
                    "status": {"status_str": "error", "completed": False, "messages": [["execution_interrupted", {"prompt_id": pid}]]},
                }
            else:
                out_files = []
                prompt_blob = json.dumps(prompt).lower()
                sample_keys = []
                if "harbour" in prompt_blob or "sail" in prompt_blob:
                    sample_keys = ["sail", "gold", "lagoon"]
                elif "beacon" in prompt_blob or "lighthouse" in prompt_blob or "coast" in prompt_blob:
                    sample_keys = ["coast", "fog"]
                else:
                    sample_keys = ["dusk", "dawn"]
                for idx in range(batch):
                    fname = f"ComfyPortal_{pid[:8]}_{idx+1:02d}.png"
                    chosen_key = sample_keys[idx % len(sample_keys)] if sample_keys else ""
                    png = self.sample_images.get(chosen_key) or make_png(384, 480, seed + idx * 13)
                    with self.lock:
                        self.images[fname] = png
                    out_files.append({"filename": fname, "subfolder": "", "type": "output"})
                save_nid = next((k for k, v in prompt.items() if isinstance(v, dict) and "Save" in str(v.get("class_type", ""))), node_ids[-1] if node_ids else "7")
                self.broadcast(client_id, {"type": "executed", "data": {"node": save_nid, "prompt_id": pid, "output": {"images": out_files}}})
                self.broadcast(client_id, {"type": "executing", "data": {"node": None, "prompt_id": pid}})
                entry = {
                    "prompt": item,
                    "outputs": {save_nid: {"images": out_files}},
                    "status": {"status_str": "success", "completed": True, "messages": [["execution_success", {"prompt_id": pid}]]},
                }

            with self.lock:
                self.history[pid] = entry
                self.running = [x for x in self.running if x[1] != pid]
                q_len = len(self.running) + len(self.pending)
            self.broadcast(client_id, {"type": "status", "data": {"status": {"exec_info": {"queue_remaining": q_len}}}})


def handle_connection(conn: socket.socket, state: MockComfyState):
    try:
        raw = b""
        while b"\r\n\r\n" not in raw:
            chunk = conn.recv(4096)
            if not chunk:
                return
            raw += chunk
        head_bytes, rest = raw.split(b"\r\n\r\n", 1)
        lines = head_bytes.decode("utf-8", errors="replace").split("\r\n")
        if not lines:
            return
        parts = lines[0].split(" ")
        if len(parts) < 2:
            return
        method, target = parts[0], parts[1]
        headers = {}
        for line in lines[1:]:
            if ":" in line:
                k, v = line.split(":", 1)
                headers[k.strip().lower()] = v.strip()

        parsed = urllib.parse.urlsplit(target)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        # Auth check if configured
        if state.required_token:
            auth = headers.get("authorization", "")
            tok_q = (qs.get("token") or [""])[0]
            if auth != f"Bearer {state.required_token}" and tok_q != state.required_token:
                send_http(conn, 401, {"error": "Unauthorized"})
                return

        # WebSocket upgrade
        if path == "/ws" and headers.get("upgrade", "").lower() == "websocket":
            key = headers.get("sec-websocket-key", "")
            accept = base64.b64encode(hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()
            resp = (
                "HTTP/1.1 101 Switching Protocols\r\n"
                "Upgrade: websocket\r\n"
                "Connection: Upgrade\r\n"
                f"Sec-WebSocket-Accept: {accept}\r\n\r\n"
            ).encode()
            conn.sendall(resp)
            cid = (qs.get("clientId") or [""])[0]
            with state.lock:
                state.clients.setdefault(cid, []).append(conn)
                q_len = len(state.running) + len(state.pending)
            state.broadcast(cid, {"type": "status", "data": {"status": {"exec_info": {"queue_remaining": q_len}}}})
            while True:
                data = conn.recv(4096)
                if not data:
                    break
            return

        # Read HTTP body if Content-Length present
        clen = int(headers.get("content-length", "0") or "0")
        body = rest
        while len(body) < clen:
            chunk = conn.recv(min(65536, clen - len(body)))
            if not chunk:
                break
            body += chunk

        if method == "GET" and path == "/system_stats":
            send_http(conn, 200, {
                "system": {"os": "posix", "comfyui_version": "0.3.26-mock"},
                "devices": [{"name": "RTX 4090 (Isolated Mock)", "type": "cuda", "vram_total": 25769803776, "vram_free": 20401094656}],
            })
        elif method == "GET" and path == "/object_info":
            send_http(conn, 200, state.object_info)
        elif method == "GET" and path == "/queue":
            with state.lock:
                send_http(conn, 200, {"queue_running": list(state.running), "queue_pending": [p[0] for p in state.pending]})
        elif method == "POST" and path == "/queue":
            payload = json.loads(body.decode("utf-8") or "{}")
            delete_ids = set(payload.get("delete") or [])
            with state.lock:
                state.pending = [p for p in state.pending if p[0][1] not in delete_ids]
            send_http(conn, 200, {"ok": True})
        elif method == "POST" and path == "/interrupt":
            with state.lock:
                state.interrupt_flag = True
            send_http(conn, 200, {"ok": True})
        elif method == "POST" and path == "/prompt":
            payload = json.loads(body.decode("utf-8") or "{}")
            prompt = payload.get("prompt")
            if not isinstance(prompt, dict) or not prompt:
                send_http(conn, 400, {"error": {"type": "invalid_prompt", "message": "Prompt must be a non-empty node dictionary"}})
                return
            pid = state.enqueue(prompt, str(payload.get("client_id") or ""))
            send_http(conn, 200, {"prompt_id": pid, "number": 1, "node_errors": {}})
        elif method == "GET" and path == "/history":
            with state.lock:
                send_http(conn, 200, state.history)
        elif method == "GET" and path.startswith("/history/"):
            pid = path.split("/history/", 1)[1]
            with state.lock:
                entry = state.history.get(pid)
            send_http(conn, 200, {pid: entry} if entry else {})
        elif method == "GET" and path == "/view":
            fname = (qs.get("filename") or [""])[0]
            with state.lock:
                img = state.images.get(fname)
            if img is None:
                send_http(conn, 404, {"error": "Not found"})
            else:
                send_bytes(conn, 200, img, "image/png")
        elif method == "POST" and path == "/upload/image":
            fname = f"upload_{uuid.uuid4().hex[:8]}.png"
            with state.lock:
                state.images[fname] = body if body.startswith(b"\x89PNG") else make_png(256, 256, 99)
            send_http(conn, 200, {"name": fname, "subfolder": "", "type": "input"})
        else:
            send_http(conn, 404, {"error": f"Unknown endpoint {method} {path}"})
    except Exception:
        try:
            send_http(conn, 500, {"error": "Mock server error"})
        except Exception:
            pass
    finally:
        try:
            conn.close()
        except Exception:
            pass


def send_http(conn: socket.socket, status: int, obj: dict):
    data = json.dumps(obj).encode("utf-8")
    send_bytes(conn, status, data, "application/json")


def send_bytes(conn: socket.socket, status: int, data: bytes, content_type: str):
    reason = {200: "OK", 400: "Bad Request", 401: "Unauthorized", 404: "Not Found", 500: "Internal Server Error"}.get(status, "OK")
    resp = (
        f"HTTP/1.1 {status} {reason}\r\n"
        f"Content-Type: {content_type}\r\n"
        f"Content-Length: {len(data)}\r\n"
        "Connection: close\r\n\r\n"
    ).encode() + data
    conn.sendall(resp)


def main():
    parser = argparse.ArgumentParser(description="Isolated local ComfyUI mock server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=18188)
    parser.add_argument("--step-delay", type=float, default=0.08)
    parser.add_argument("--token", default="")
    parser.add_argument("--sample-dir", default="")
    args = parser.parse_args()

    state = MockComfyState(step_delay=args.step_delay, required_token=args.token, sample_dir=args.sample_dir)
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind((args.host, args.port))
    srv.listen(32)
    print(f"MOCK_COMFY_READY http://{args.host}:{args.port}", flush=True)
    try:
        while True:
            conn, _ = srv.accept()
            threading.Thread(target=handle_connection, args=(conn, state), daemon=True).start()
    except KeyboardInterrupt:
        pass
    finally:
        srv.close()


if __name__ == "__main__":
    main()
