#!/usr/bin/env python3
import hmac
import json
import os
import shutil
import sqlite3
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TOKEN = os.environ["AVEN_HEALTH_TOKEN"]
STATE = "/opt/aven-staging/state"

class Handler(BaseHTTPRequestHandler):
    def log_message(self, pattern, *args):
        return

    def reply(self, status, body):
        payload = json.dumps(body, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        supplied = self.headers.get("Authorization", "")
        if not hmac.compare_digest(supplied, f"Bearer {TOKEN}"):
            self.reply(401, {"status": "unauthorized"})
            return
        try:
            if self.path == "/ubuntu":
                with open("/proc/uptime", encoding="ascii") as source:
                    float(source.read().split()[0])
                usage = shutil.disk_usage("/")
                if usage.free < 256 * 1024 * 1024:
                    raise RuntimeError("insufficient disk space")
                self.reply(200, {"status": "ok", "component": "ubuntu-host"})
                return
            if self.path == "/database":
                for name in ("clinic-audit.sqlite", "clinic-appointments.sqlite"):
                    uri = f"file:{STATE}/{name}?mode=ro"
                    with sqlite3.connect(uri, uri=True, timeout=2) as database:
                        result = database.execute("PRAGMA quick_check").fetchone()
                        if not result or result[0] != "ok":
                            raise RuntimeError("database integrity check failed")
                self.reply(200, {"status": "ok", "component": "database-server"})
                return
            self.reply(404, {"status": "not-found"})
        except Exception:
            self.reply(503, {"status": "unhealthy"})

ThreadingHTTPServer(("192.168.60.141", 9180), Handler).serve_forever()
