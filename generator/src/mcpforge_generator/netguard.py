"""Outbound network guard for the generator service (OpenAPI fetches, connection tests, introspection).

Destinations that resolve to private, loopback, link-local, multicast or otherwise reserved
addresses are refused unless the caller asks for it *and* the service runs with
``GENERATOR_ALLOW_PRIVATE_NETWORKS=true``. Redirects are followed manually so every hop is checked.
"""

from __future__ import annotations

import ipaddress
import os
import socket
from dataclasses import dataclass
from urllib.parse import urljoin, urlsplit

import httpx

MAX_DOCUMENT_BYTES = 5 * 1024 * 1024
_METADATA_HOSTS = {"metadata.google.internal", "metadata", "instance-data", "instance-data.ec2.internal"}


class EgressDeniedError(Exception):
    pass


class FetchError(Exception):
    pass


def private_networks_allowed(requested: bool) -> bool:
    return requested and os.environ.get("GENERATOR_ALLOW_PRIVATE_NETWORKS", "").lower() in ("1", "true", "yes")


def _is_public(address: str) -> bool:
    ip = ipaddress.ip_address(address)
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return ip.is_global and not ip.is_multicast


def check_host(host: str, port: int | None = None, *, allow_private: bool = False) -> list[str]:
    """Resolve ``host`` and refuse non-public destinations. Returns the resolved addresses."""
    if not host:
        raise EgressDeniedError("A host name is required.")
    name = host.strip("[]").lower().rstrip(".")
    if name in _METADATA_HOSTS:
        raise EgressDeniedError(f"{host} is a cloud metadata endpoint.")
    try:
        infos = socket.getaddrinfo(name, port or 443, proto=socket.IPPROTO_TCP)
    except socket.gaierror as exc:
        raise EgressDeniedError(f"Cannot resolve {host}: {exc.strerror or exc}.") from None
    addresses = sorted({str(info[4][0]) for info in infos})
    if not allow_private:
        blocked = [a for a in addresses if not _is_public(a)]
        if blocked:
            raise EgressDeniedError(
                f"{host} resolves to a private or reserved address ({blocked[0]}). "
                "Private destinations need allowPrivateNetworks and GENERATOR_ALLOW_PRIVATE_NETWORKS=true."
            )
    return addresses


def check_url(url: str, *, allow_private: bool = False) -> None:
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https"):
        raise EgressDeniedError(f"Only http and https URLs are supported (got {parts.scheme or 'none'}).")
    if parts.username or parts.password:
        raise EgressDeniedError("Credentials in URLs are not allowed.")
    check_host(parts.hostname or "", parts.port, allow_private=allow_private)


@dataclass(frozen=True)
class FetchedDocument:
    url: str
    text: str
    content_type: str


def fetch_text(
    url: str,
    *,
    allow_private: bool = False,
    max_bytes: int = MAX_DOCUMENT_BYTES,
    timeout: float = 15.0,
    max_redirects: int = 3,
) -> FetchedDocument:
    current = url
    with httpx.Client(timeout=timeout, follow_redirects=False, trust_env=False) as client:
        for _ in range(max_redirects + 1):
            check_url(current, allow_private=allow_private)
            with client.stream("GET", current, headers={"Accept": "application/json, application/yaml, */*"}) as resp:
                if resp.is_redirect and "location" in resp.headers:
                    current = urljoin(current, resp.headers["location"])
                    continue
                if resp.status_code >= 400:
                    raise FetchError(f"{current} returned HTTP {resp.status_code}.")
                declared = int(resp.headers.get("content-length") or 0)
                if declared > max_bytes:
                    raise FetchError(f"Document is larger than {max_bytes // (1024 * 1024)} MiB.")
                chunks: list[bytes] = []
                size = 0
                for chunk in resp.iter_bytes():
                    size += len(chunk)
                    if size > max_bytes:
                        raise FetchError(f"Document is larger than {max_bytes // (1024 * 1024)} MiB.")
                    chunks.append(chunk)
                body = b"".join(chunks)
                encoding = resp.encoding or "utf-8"
                return FetchedDocument(
                    current, body.decode(encoding, errors="replace"), resp.headers.get("content-type", "")
                )
    raise FetchError(f"Too many redirects fetching {url}.")
