"""Fetch a public web page / file for import, with SSRF protection (no private, loopback or link-local targets).

When VOXCORE_FETCH_PROXY is set (dev machines whose containers have no egress), the actual HTTP GET is
delegated to the proxy's /fetch?url=... endpoint, which runs on the host and re-applies the same checks."""
import ipaddress
import socket
from urllib.parse import quote, urljoin, urlparse

import httpx

from ..config import get_settings
from .extractors import IngestError

MAX_BYTES = 12 * 1024 * 1024
MAX_REDIRECTS = 3


def _check(url: str, resolve: bool = True) -> None:
    u = urlparse(url)
    if u.scheme not in ("http", "https") or not u.hostname:
        raise IngestError("Lien invalide : utilisez une adresse http(s).")
    if u.port not in (None, 80, 443, 8080, 8443):
        raise IngestError("Port non autorisé.")
    host = u.hostname.lower().rstrip(".")
    if host in ("localhost", "metadata.google.internal") or host.endswith(".internal") or host.endswith(".local"):
        raise IngestError("Adresse non autorisée (réseau interne).")
    # literal IPs are always checked; DNS resolution only when resolve=True (it needs egress,
    # and with a fetch proxy the relay re-runs the full check host-side anyway)
    try:
        ip = ipaddress.ip_address(u.hostname)
    except ValueError:
        ip = None
    if ip is not None:
        infos = [(None, None, None, None, (str(ip), u.port or 443))]
    elif not resolve:
        return
    else:
        try:
            infos = socket.getaddrinfo(u.hostname, u.port or 443, proto=socket.IPPROTO_TCP)
        except socket.gaierror as e:
            raise IngestError("Site introuvable (nom de domaine inconnu).") from e
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            raise IngestError("Adresse non autorisée (réseau interne).")


def _name_from(url: str, ctype: str) -> str:
    u = urlparse(url)
    name = (u.path.rstrip("/").rsplit("/", 1)[-1] or u.hostname) if u.path.strip("/") else u.hostname
    if "." not in name:
        name += {"text/html": ".html", "application/pdf": ".pdf", "application/json": ".json", "text/csv": ".csv", "text/plain": ".txt"}.get(ctype, ".html")
    return f"{u.hostname} — {name}"[:200]


def _fetch_via_proxy(proxy: str, url: str) -> tuple[str, bytes]:
    """Delegate the GET to the host-side relay (containers without egress). SSRF is checked locally AND by the relay."""
    _check(url.strip(), resolve=False)  # no DNS in the container; the relay re-checks with DNS on the host
    target = proxy.rstrip("/") + "/fetch?url=" + quote(url.strip(), safe="")
    with httpx.Client(timeout=45, follow_redirects=False, headers={"User-Agent": "VoxCoreBot/1.0 (+import de documents)"}) as c:
        r = c.get(target)
    if r.status_code >= 400:
        try:
            raise IngestError(r.json()["error"]["message"])
        except Exception:
            raise IngestError(f"Le site a répondu {r.status_code}.")
    data = r.content
    if len(data) > MAX_BYTES:
        raise IngestError("Page trop volumineuse (12 Mo maximum).")
    if not data:
        raise IngestError("Page vide.")
    ctype = r.headers.get("content-type", "").split(";")[0].strip().lower()
    return _name_from(r.headers.get("x-final-url") or url.strip(), ctype), data


def fetch(url: str) -> tuple[str, bytes]:
    """Return (filename, bytes). Redirects are followed manually so each hop is re-validated."""
    proxy = get_settings().fetch_proxy
    if proxy:
        return _fetch_via_proxy(proxy, url)
    cur = url.strip()
    with httpx.Client(timeout=15, follow_redirects=False, headers={"User-Agent": "VoxCoreBot/1.0 (+import de documents)"}) as c:
        for _ in range(MAX_REDIRECTS + 1):
            _check(cur)
            with c.stream("GET", cur) as r:
                if r.status_code in (301, 302, 303, 307, 308) and r.headers.get("location"):
                    cur = urljoin(cur, r.headers["location"])
                    continue
                if r.status_code >= 400:
                    raise IngestError(f"Le site a répondu {r.status_code}.")
                buf = bytearray()
                for part in r.iter_bytes():
                    buf += part
                    if len(buf) > MAX_BYTES:
                        raise IngestError("Page trop volumineuse (12 Mo maximum).")
                ctype = r.headers.get("content-type", "").split(";")[0].strip().lower()
                return _name_from(cur, ctype), bytes(buf)
    raise IngestError("Trop de redirections.")
