from __future__ import annotations

import pytest

from app.services.ingestion.extract import ExtractionError
from app.services.ingestion.fetch import fetch_url


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1/admin",
        "http://localhost:8500/api/health",
        "http://169.254.169.254/latest/meta-data",
    ],
)
async def test_ssrf_guard_blocks_private_addresses(url: str) -> None:
    with pytest.raises(ExtractionError, match="private or reserved"):
        await fetch_url(url)


async def test_rejects_non_http_schemes() -> None:
    with pytest.raises(ExtractionError, match="http"):
        await fetch_url("file:///etc/passwd")
