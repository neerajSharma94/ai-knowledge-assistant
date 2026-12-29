from __future__ import annotations

from functools import lru_cache

from app.core.config import get_settings
from app.services.llm.base import LLMClient


@lru_cache
def get_llm() -> LLMClient:
    settings = get_settings()
    if settings.use_mock_llm:
        from app.services.llm.mock_llm import MockLLM

        return MockLLM(delay_ms=settings.mock_stream_delay_ms)
    from app.services.llm.anthropic_llm import AnthropicLLM

    return AnthropicLLM(settings)
