"""Token pricing (USD per million tokens) used to estimate cost from API `usage` fields.

Cache writes are billed at 1.25x input (5-minute TTL) and cache reads at the listed rate.
These are estimates for dashboards, not invoices.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal

from app.services.llm.base import Usage


@dataclass(frozen=True, slots=True)
class Price:
    input: Decimal
    output: Decimal
    cache_read: Decimal

    @property
    def cache_write(self) -> Decimal:
        return self.input * Decimal("1.25")


PRICES: dict[str, Price] = {
    "claude-opus-5-6": Price(Decimal("4.00"), Decimal("20.00"), Decimal("0.20")),
    "claude-sonnet-5-6": Price(Decimal("2.00"), Decimal("10.00"), Decimal("0.10")),
    "claude-opus-5-5": Price(Decimal("4.00"), Decimal("20.00"), Decimal("0.20")),
    "claude-sonnet-5-5": Price(Decimal("2.00"), Decimal("10.00"), Decimal("0.10")),
    # Haiku 5.5 list price for prompts up to 100K tokens (our prompts are far smaller).
    "claude-haiku-5-5": Price(Decimal("0.10"), Decimal("0.50"), Decimal("0.01")),
}
ZERO = Price(Decimal(0), Decimal(0), Decimal(0))
MILLION = Decimal(1_000_000)


def price_for(model: str) -> Price:
    if model in PRICES:
        return PRICES[model]
    # Tolerate provider-prefixed or suffixed ids (e.g. "anthropic.claude-sonnet-5-6").
    for known, price in PRICES.items():
        if known in model:
            return price
    return ZERO


def estimate_cost(model: str, usage: Usage) -> Decimal:
    price = price_for(model)
    total = (
        price.input * usage.input_tokens
        + price.output * usage.output_tokens
        + price.cache_read * usage.cache_read_tokens
        + price.cache_write * usage.cache_write_tokens
    ) / MILLION
    return total.quantize(Decimal("0.000001"))
