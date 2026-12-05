#!/usr/bin/env python3
"""Dev-only reverse relay: forwards /v1/* to https://api.rodiumai.io (the Authorization header is passed through untouched).

Use it only on machines where the kiri/docker containers have no direct egress but the host does:
    setsid nohup python3 scripts/rodium-relay.py > /tmp/rodium-relay.log 2>&1 < /dev/null &
then point the API at it via .env (gitignored):
    VOXCORE_RODIUM_API_BASE=http://host.docker.internal:8765/v1
    VOXCORE_FETCH_PROXY=http://host.docker.internal:8765   # web-link imports go through GET /fetch?url=...
    VOXCORE_DEEPGRAM_API_BASE=http://host.docker.internal:8765/dg   # /dg/* -> api.deepgram.com (voice)
On a normal network (containers with egress) this is unnecessary: keep the default
https://api.rodiumai.io/v1. Never commit a real API key anywhere."""
import http.server
import ipaddress
import socket
import urllib.error
import urllib.request
from urllib.parse import parse_qs, urljoin, urlparse

UPSTREAM = "https://api.rodiumai.io"
PORT = 8765
FETCH_MAX_BYTES = 12 * 1024 * 1024
FETCH_MAX_REDIRECTS = 3


def _ssrf_check(url: str) -> None:
    """Same rules as backend urlfetch: public http(s) only, no private/loopback/link-local targets."""
    u = urlparse(url)
    if u.scheme not in ("http", "https") or not u.hostname:
        raise ValueError("only http(s) URLs")
    if u.port not in (None, 80, 443, 8080, 8443):
        raise ValueError("port not allowed")
    for info in socket.getaddrinfo(u.hostname, u.port or 443, proto=socket.IPPROTO_TCP):
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            raise ValueError("internal network address not allowed")


class Relay(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _fetch(self):
        """GET /fetch?url=... : fetch a public web page on the host (containers without egress use this to import links)."""
        url = parse_qs(urlparse(self.path).query).get("url", [""])[0]
        try:
            cur = url.strip()
            data = b""
            ctype = ""
            for _ in range(FETCH_MAX_REDIRECTS + 1):
                _ssrf_check(cur)
                req = urllib.request.Request(cur, headers={"User-Agent": "VoxCoreBot/1.0 (+import de documents)"})
                with urllib.request.urlopen(req, timeout=20) as r:
                    if r.status in (301, 302, 303, 307, 308) and r.headers.get("Location"):
                        cur = urljoin(cur, r.headers["Location"])
                        continue
                    ctype = r.headers.get("Content-Type", "").split(";")[0].strip().lower()
                    buf = bytearray()
                    while True:
                        chunk = r.read(65536)
                        if not chunk:
                            break
                        buf += chunk
                        if len(buf) > FETCH_MAX_BYTES:
                            raise ValueError("page too large (12 MB max)")
                    data = bytes(buf)
                    break
            else:
                raise ValueError("too many redirects")
            self.send_response(200)
            self.send_header("Content-Type", ctype or "application/octet-stream")
            self.send_header("X-Final-Url", cur)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except Exception as e:
            msg = f'{{"error":{{"message":"relay fetch: {type(e).__name__}: {e}"}}}}'.encode()
            self.send_response(502)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(msg)))
            self.end_headers()
            self.wfile.write(msg)

    def _upstream(self):
        """/dg/* -> Deepgram, /ms/* -> Mistral, everything else -> RodiumAi."""
        if self.path.startswith("/dg/"):
            return "https://api.deepgram.com", "/" + self.path[4:]
        if self.path.startswith("/ms/"):
            return "https://api.mistral.ai", "/" + self.path[4:]
        return UPSTREAM, self.path

    def _proxy(self):
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else None
        upstream, path = self._upstream()
        req = urllib.request.Request(
            upstream + path,
            data=body,
            method=self.command,
            headers={k: v for k, v in self.headers.items() if k.lower() not in ("host", "content-length", "connection", "accept-encoding")},
        )
        try:
            with urllib.request.urlopen(req, timeout=90) as r:
                data = r.read()
                self.send_response(r.status)
                for k, v in r.headers.items():
                    if k.lower() not in ("transfer-encoding", "connection", "content-encoding"):
                        self.send_header(k, v)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
        except urllib.error.HTTPError as e:
            data = e.read()
            self.send_response(e.code)
            self.send_header("Content-Type", e.headers.get("Content-Type", "application/json"))
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except Exception as e:
            msg = f'{{"error":{{"message":"relay: {type(e).__name__}: {e}"}}}}'.encode()
            self.send_response(502)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(msg)))
            self.end_headers()
            self.wfile.write(msg)

    def do_GET(self):
        if self.path.startswith("/fetch"):
            self._fetch()
        else:
            self._proxy()

    do_POST = do_PUT = do_PATCH = do_DELETE = _proxy

    def log_message(self, fmt, *args):
        pass  # keep the session transcript clean


if __name__ == "__main__":
    http.server.ThreadingHTTPServer(("0.0.0.0", PORT), Relay).serve_forever()
