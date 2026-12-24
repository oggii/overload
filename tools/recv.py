"""Receives screenshots from the home PC: PUT /<name>.png saves to ./in/<name>.png. Bound to the Tailscale address only."""
import os, re, sys
from http.server import BaseHTTPRequestHandler, HTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'in')
os.makedirs(OUT, exist_ok=True)

class H(BaseHTTPRequestHandler):
    def do_PUT(self):
        name = os.path.basename(self.path)
        n = int(self.headers.get('Content-Length') or 0)
        if not re.fullmatch(r'[A-Za-z0-9_.-]{1,60}\.png', name) or n > 30_000_000:
            self.send_response(400); self.end_headers(); return
        data = self.rfile.read(n)
        with open(os.path.join(OUT, name), 'wb') as f:
            f.write(data)
        self.send_response(201); self.end_headers(); self.wfile.write(b'ok')
    def log_message(self, *a):
        pass

HTTPServer((sys.argv[1], int(sys.argv[2])), H).serve_forever()
