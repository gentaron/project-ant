"""Small calculations, right here: the same job files as the 18-machine run, one process.

The sign-in rules are those of lib/session.js; test/compute.test.js holds the two together.
"""
import base64
import hashlib
import hmac
import json
import os
import re
import sys
import time
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "fabric"))
import engine  # noqa: E402

SIZES = {"optimize": 1, "simulate": 10}


def authorized(headers, env, now):
    key = env.get("RELAY_INFERENCE_TOKEN", "")
    if len(key) < 32 or env.get("VERCEL") and env.get("VERCEL_ENV") != "production":
        return False
    if headers.get("authorization"):
        return hmac.compare_digest(headers["authorization"].encode(), ("Bearer " + key).encode())
    site, origin = headers.get("sec-fetch-site"), headers.get("origin")
    if site != "same-origin" or origin and urlsplit(origin).netloc != headers.get("host"):
        return False
    for part in re.split(r";\s*", headers.get("cookie") or ""):
        if part.startswith("__Host-relay="):
            m = re.fullmatch(r"(([0-9]{10,11})\.[A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})", part[13:])
            if not m:
                return False
            mac = hmac.new(key.encode(), b"relay-session-v1." + m[1].encode(), hashlib.sha256).digest()
            good = base64.urlsafe_b64encode(mac).rstrip(b"=").decode()
            return hmac.compare_digest(m[3], good) and int(m[2]) > now
    return False


def answer(headers, raw, env, now):
    if not authorized(headers, env, now):
        return 403, {"error": "forbidden"}
    try:
        body = json.loads(raw)
        path = ROOT / "fabric/jobs" / (body["job"] + ".py")
        size, params = SIZES[body["job"]], body["params"]
        if type(params) is not dict:
            raise ValueError
        plan = engine.Plan(path, size, 1, params)
    except (ValueError, KeyError, TypeError):
        return 400, {"error": "unsuitable_numbers"}
    report = engine.solve(path, plan)
    return (200, {"state": "done", "report": report}) if report["ok"] else (500, {"state": "failed", "why": "check"})


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        length = int(self.headers.get("content-length") or 0)
        if not 0 < length <= 20000:
            status, out = 413, {"error": "invalid_input"}
        else:
            headers = {k.lower(): v for k, v in self.headers.items()}
            try:
                status, out = answer(headers, self.rfile.read(length), os.environ, time.time())
            except Exception:
                status, out = 500, {"error": "internal"}
        data = json.dumps(out).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "private, no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    # Loopback console (relay-chat.js) and tests: {"headers": {...}, "body": "..."} on stdin.
    call = json.load(sys.stdin)
    print(json.dumps(answer(call["headers"], call["body"], os.environ, time.time())))
