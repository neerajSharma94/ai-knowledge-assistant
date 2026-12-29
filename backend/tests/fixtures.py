HANDBOOK_MD = b"""# Acme Handbook

Welcome to Acme. This handbook explains how we work.

## Time off

Full-time employees receive 25 days of paid vacation per calendar year. Unused vacation days
can be carried over, up to a maximum of 5 days, and must be used by March 31.

### Parental leave

Primary caregivers receive 20 weeks of fully paid parental leave. Secondary caregivers receive
8 weeks of fully paid leave, which can be taken within the first year.

## Expenses

Submit expense reports within 30 days through the finance portal. Meals while travelling are
reimbursed up to 75 dollars per day. Receipts are required for any expense above 25 dollars.

## Security

Laptops must use full-disk encryption. Report a lost device to the security team within one
hour by emailing the security desk. Passwords must be at least 14 characters long.
"""

API_HTML = b"""<html><head><title>Widget API Guide</title></head><body>
<nav>Home | Docs</nav>
<main>
<h1>Widget API Guide</h1>
<p>The Widget API uses bearer tokens for authentication.</p>
<h2>Rate limits</h2>
<p>Each API key may make 600 requests per minute. Exceeding the limit returns HTTP 429 with a
Retry-After header.</p>
<h2>Webhooks</h2>
<p>Webhook deliveries are retried up to 8 times with exponential backoff over 24 hours.</p>
<ul><li>Signatures use HMAC-SHA256.</li><li>Payloads are JSON.</li></ul>
</main><footer>Copyright</footer></body></html>
"""
