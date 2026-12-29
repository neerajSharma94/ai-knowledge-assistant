from __future__ import annotations

import uuid
from decimal import Decimal

import pytest

from app.core.config import Settings
from app.core.security import (
    TokenError,
    create_access_token,
    decode_access_token,
    hash_password,
    hash_token,
    new_refresh_token,
    verify_password,
)
from app.services.llm.base import Usage
from app.services.llm.pricing import estimate_cost, price_for
from app.services.rag.engine import strip_markers


def test_password_hashing() -> None:
    h = hash_password("s3cret-password")
    assert h != "s3cret-password"
    assert verify_password("s3cret-password", h)
    assert not verify_password("wrong", h)


def test_access_token_roundtrip_and_rejection() -> None:
    uid = uuid.uuid4()
    token, ttl = create_access_token(uid)
    assert ttl == 15 * 60
    assert decode_access_token(token) == uid
    with pytest.raises(TokenError):
        decode_access_token(token + "x")


def test_refresh_tokens_are_random_and_hashed() -> None:
    t1, h1 = new_refresh_token()
    t2, _ = new_refresh_token()
    assert t1 != t2 and hash_token(t1) == h1 and len(h1) == 64


def test_cost_estimate_from_usage() -> None:
    usage = Usage(
        input_tokens=10_000, output_tokens=1_000, cache_read_tokens=50_000, cache_write_tokens=4_000
    )
    # 10k*$2 + 1k*$10 + 50k*$0.10 + 4k*$2.50, per million
    assert estimate_cost("claude-sonnet-5-6", usage) == Decimal("0.045000")
    assert estimate_cost("claude-haiku-5-5", Usage(input_tokens=1_000_000)) == Decimal("0.100000")
    assert estimate_cost("mock-llm", usage) == Decimal("0")
    assert price_for("anthropic.claude-opus-5-6").output == Decimal("20.00")


def test_mock_mode_selection() -> None:
    assert Settings(anthropic_api_key=None, llm_mode="auto").use_mock_llm
    assert Settings(anthropic_api_key="", llm_mode="auto").use_mock_llm
    assert not Settings(anthropic_api_key="test-value", llm_mode="auto").use_mock_llm
    assert Settings(anthropic_api_key="test-value", llm_mode="mock").use_mock_llm


def test_strip_citation_markers() -> None:
    assert strip_markers("Twenty weeks. [1](#cite-1) [2](#cite-2)") == "Twenty weeks."
