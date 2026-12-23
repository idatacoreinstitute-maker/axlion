#!/usr/bin/env python3
"""Vono GPU runner prep (no GPU burn in this file).

Contract matches netlify/lib/vono.mjs submitVono:
  GET  /healthz            -> {ok, adapterReady}
  POST /vono/synthesize    Bearer VONO_RUNNER_TOKEN
    {text, voiceId, mode:'plain', adapter:{file, sha256, baseModel}}
    -> {status, audioBase64, contentType} | honest 503

Synthesis itself runs only when VONO_SYNTH_CMD points at a script on
Afraz's approved GPU lane that loads CosyVoice2 + adapter-best.pt,
reads JSON on stdin, writes WAV bytes to stdout. Without it this
returns 503 'runner not loaded' — never fake audio, never ElevenLabs.
Env names only here; values live in the lane + Vercel dashboards.
"""
import base64, hashlib, hmac, json, os, subprocess
from http.server import BaseHTTPRequestHandler, HTTPServer

TOKEN = os.environ.get("VONO_RUNNER_TOKEN", "")
SYNTH_CMD = os.environ.get("VONO_SYNTH_CMD", "")
ADAPTER_PATH = os.environ.get("VONO_ADAPTER_PATH", "")
EXPECTED_SHA = {
    "vono-0-2": "8e127677ee9c0ebfa517ffc582bc27fa20bc1aedd94f2d4e6868f047359648ef",
    "afraz": "13e2434271d2c9fd44d77d1e42eac4fdf6a14f8ed861101cc0133c157fd0d76e",
}

def adapter_ok(voice_id, claimed_sha):
    if EXPECTED_SHA.get(voice_id) != claimed_sha:
        return False
    if ADAPTER_PATH and os.path.exists(ADAPTER_PATH):
        h = hashlib.sha256()
        with open(ADAPTER_PATH, "rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                h.update(chunk)
        return h.hexdigest() == claimed_sha
    return True  # file not staged yet; synth cmd must verify on load

class Handler(BaseHTTPRequestHandler):
    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers(); self.wfile.write(body)

    def do_GET(self):
        if self.path == "/healthz":
            self._json(200, {"ok": True, "adapterReady": bool(SYNTH_CMD),
                             "label": "Grolo Vono 0.2"})
        else:
            self._json(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/vono/synthesize":
            return self._json(404, {"error": "not found"})
        auth = self.headers.get("authorization", "")
        if not TOKEN or not hmac.compare_digest(auth, f"Bearer {TOKEN}"):
            return self._json(401, {"error": "unauthorized"})
        try:
            req = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))))
        except Exception:
            return self._json(400, {"error": "invalid JSON"})
        text = str(req.get("text", "")).strip()
        voice = req.get("voiceId", "vono-0-2")
        if not text or len(text) > 1000:
            return self._json(400, {"error": "text required, max 1000 chars"})
        if req.get("mode", "plain") != "plain":
            return self._json(400, {"error": "plain mode only (confident-instruct rejected)"})
        if not adapter_ok(voice, (req.get("adapter") or {}).get("sha256", "")):
            return self._json(400, {"error": "adapter sha mismatch — refusing wrong weights"})
        if not SYNTH_CMD:
            return self._json(503, {"error": "Vono runner not loaded yet: set VONO_SYNTH_CMD on the approved GPU lane. No audio faked."})
        try:
            out = subprocess.run([SYNTH_CMD], input=json.dumps(req).encode(),
                                 capture_output=True, timeout=600)
        except Exception as e:
            return self._json(502, {"error": f"synth failed: {e}"})
        if out.returncode != 0 or not out.stdout:
            return self._json(502, {"error": "synth produced no audio"})
        self._json(200, {"status": "done", "contentType": "audio/wav",
                         "audioBase64": base64.b64encode(out.stdout).decode()})

    def log_message(self, *a):  # no text/token logging
        pass

if __name__ == "__main__":
    HTTPServer(("0.0.0.0", int(os.environ.get("PORT", "10000"))), Handler).serve_forever()
