"""Fetch a URL for ingestion, with SSRF protection and size limits."""

from __future__ import annotations

import asyncio
import ipaddress
import socket
from dataclasses import dataclass
from urllib.parse import urlparse

import httpx

from app.services.ingestion.extract import ExtractionError, detect_kind

MAX_BYTES = 10 * 1024 * 1024
USER_AGENT = "FootnoteBot/1.0 (+document ingestion)"


@dataclass(slots=True)
class FetchedUrl:
    url: str
    data: bytes
    kind: str
    mime_type: str


async def _assert_public_host(host: str) -> None:
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(host, None, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise ExtractionError(f"Could not resolve host {host!r}") from exc
    for info in infos:
        address = ipaddress.ip_address(info[4][0])
        if (
            address.is_private
            or address.is_loopback
            or address.is_link_local
            or address.is_reserved
            or address.is_multicast
            or address.is_unspecified
        ):
            raise ExtractionError("URL resolves to a private or reserved network address")


async def fetch_url(url: str, *, allow_private: bool = False, max_redirects: int = 5) -> FetchedUrl:
    current = url
    async with httpx.AsyncClient(
        timeout=httpx.Timeout(20.0), headers={"User-Agent": USER_AGENT}, follow_redirects=False
    ) as client:
        for _ in range(max_redirects + 1):
            parsed = urlparse(current)
            if parsed.scheme not in ("http", "https") or not parsed.hostname:
                raise ExtractionError("Only http(s) URLs are supported")
            if not allow_private:
                await _assert_public_host(parsed.hostname)
            async with client.stream("GET", current) as response:
                if response.is_redirect and "location" in response.headers:
                    current = str(response.url.join(response.headers["location"]))
                    continue
                if response.status_code >= 400:
                    raise ExtractionError(f"URL returned HTTP {response.status_code}")
                chunks: list[bytes] = []
                size = 0
                async for chunk in response.aiter_bytes():
                    size += len(chunk)
                    if size > MAX_BYTES:
                        raise ExtractionError("Remote document is larger than 10 MB")
                    chunks.append(chunk)
                mime = response.headers.get("content-type", "text/html").split(";")[0].strip()
                try:
                    kind = detect_kind(None, mime)
                except ExtractionError:
                    kind = detect_kind(parsed.path, None)
                return FetchedUrl(url=current, data=b"".join(chunks), kind=kind, mime_type=mime)
    raise ExtractionError("Too many redirects")
