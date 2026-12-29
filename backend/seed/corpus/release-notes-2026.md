# Relay Release Notes 2026

## Relay 2.8 (November 2026)

- Delivery dashboards now show p50, p95 and p99 latency per endpoint.
- The Scale plan rate limit increased from 6,000 to 10,000 requests per minute.
- New `Roll key` action for API keys with a configurable grace period (1 to 24 hours).
- Fixed an issue where replays from the dead-letter queue ignored custom headers.

## Relay 2.7 (August 2026)

- Added the ap-south region.
- Webhook retries increased from 8 to 12 attempts, spread over about 72 hours.
- Endpoints that fail for 5 consecutive days are now disabled automatically.
- Event payload limit raised from 128 KB to 256 KB.

## Relay 2.6 (May 2026)

- Transformations: rewrite payloads with JavaScript before delivery (Growth and Scale plans).
- Idempotency keys are now stored for 72 hours, up from 24 hours.
- Audit log export to S3 and Google Cloud Storage.

## Relay 2.5 (February 2026)

- Introduced the Growth plan between Starter and Scale.
- Signing secret rotation with a 24-hour overlap window.
- Deprecated API version 1; it will stop working on March 31, 2027.
