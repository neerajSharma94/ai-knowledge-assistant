# On-call and Incident Response

This runbook explains how engineering on-call works at Kestrel Works and what to do during an
incident affecting Relay. It is owned by the Reliability team and reviewed every quarter.

## On-call rotation

Each product team runs a weekly primary and secondary on-call rotation. Shifts start on Monday
at 16:00 UTC and last seven days. Engineers join the rotation after their first 60 days and
after shadowing at least one full shift.

On-call engineers receive a stipend of 300 USD per week of primary on-call and 150 USD per week
of secondary on-call. If you are paged between 22:00 and 07:00 local time, you may start late
the next day or take equivalent time off within the same month.

### Response times

The primary on-call engineer must acknowledge a page within 5 minutes and start working on it
within 15 minutes. If the primary does not acknowledge within 5 minutes, the page automatically
escalates to the secondary. If neither acknowledges within 15 minutes, it escalates to the
engineering manager on duty.

### Handoff

At the end of each shift, the outgoing engineer writes a handoff note in the #oncall channel
listing open incidents, noisy alerts and follow-up tickets. Alerts that fired more than three
times without action should be tuned or removed within the following week.

## Severity levels

- SEV1: Relay is down or losing data for multiple customers. Webhook delivery success rate
  below 95% across a region, or any confirmed data loss.
- SEV2: Significant degradation for some customers, such as delivery latency above 60 seconds
  at p95, or a dashboard outage without delivery impact.
- SEV3: Minor issues with a workaround, or internal tooling problems.

## Escalation policy

For SEV1 incidents, the on-call engineer declares the incident in the #incidents channel using
the /incident command, which pages the Incident Commander rotation. The Incident Commander
coordinates the response, assigns a communications lead and decides on customer messaging.

For SEV1, the status page must be updated within 15 minutes of declaring the incident and then
at least every 30 minutes until resolution. For SEV2, the status page is updated within 30
minutes. SEV3 incidents do not require a status page update.

If an incident involves a suspected security breach or customer data exposure, page the
Security on-call immediately, regardless of severity, and follow the Information Security
Policy's breach procedure.

## During an incident

1. Stabilize first: roll back the most recent deploy if the incident started after a release.
2. Keep a timeline in the incident channel with timestamps in UTC.
3. Prefer feature flags and traffic shifting over hotfixes.
4. Do not delete data or replay webhooks in bulk without Incident Commander approval.

## Postmortems

A blameless postmortem is required for every SEV1 and SEV2 incident. The draft is due within
5 business days of resolution and is reviewed in the weekly reliability review. Action items
get an owner and a due date; SEV1 action items must be completed within 30 days.

## Change freezes

There is a deploy freeze during the Winter Break and during the 48 hours before the annual
offsite. Emergency changes during a freeze need approval from the VP of Engineering.
