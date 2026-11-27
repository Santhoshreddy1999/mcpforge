"""Egress guard for outbound HTTP calls (SSRF protection).

Hosts must be on the integration allowlist, and unless private networks are explicitly
allowed, every address a host resolves to must be publicly routable. This blocks requests
to loopback, link-local (cloud metadata endpoints), RFC 1918 and other internal ranges.
"""

from __future__ import annotations

import ipaddress
import socket
import time
from fnmatch import fnmatch

import anyio

_CACHE_TTL = 60.0
_cache: dict[tuple[str, int], tuple[float, list[str]]] = {}


class EgressDenied(Exception):
    pass


def host_allowed(host: str, allowlist: list[str] | tuple[str, ...]) -> bool:
    host = host.lower().rstrip(".")
    return any(fnmatch(host, pattern.lower()) for pattern in allowlist)


def is_public_address(address: str) -> bool:
    ip = ipaddress.ip_address(address.split("%", 1)[0])
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return ip.is_global and not ip.is_multicast


async def resolve(host: str, port: int) -> list[str]:
    key = (host, port)
    cached = _cache.get(key)
    now = time.monotonic()
    if cached and now - cached[0] < _CACHE_TTL:
        return cached[1]
    try:
        infos = await anyio.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise EgressDenied(f"Cannot resolve host {host!r}") from exc
    addresses = sorted({str(info[4][0]) for info in infos})
    _cache[key] = (now, addresses)
    return addresses


async def check_egress(host: str, port: int, *, allowlist: list[str] | tuple[str, ...], allow_private: bool) -> None:
    if not host:
        raise EgressDenied("Request has no host")
    if allowlist and not host_allowed(host, allowlist):
        raise EgressDenied(f"Host {host!r} is not on the egress allowlist")
    if allow_private:
        return
    try:
        literal = ipaddress.ip_address(host.strip("[]"))
    except ValueError:
        literal = None
    addresses = [str(literal)] if literal is not None else await resolve(host, port)
    blocked = [a for a in addresses if not is_public_address(a)]
    if blocked:
        raise EgressDenied(f"Host {host!r} resolves to a non-public address; private network access is disabled")
