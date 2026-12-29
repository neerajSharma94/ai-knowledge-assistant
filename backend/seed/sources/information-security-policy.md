# Information Security Policy

This policy sets the minimum security requirements for everyone with access to Kestrel Works systems and customer data. It is owned by the Security team, approved by the CTO and reviewed every year. Violations may lead to loss of access or disciplinary action.

## 1. Scope

The policy covers all employees, contractors and vendors, every company-managed device, and every system that stores or processes customer data, including the Relay production environment.

## 2. Devices

All laptops must be enrolled in device management and use full-disk encryption. Screens must lock automatically after 5 minutes of inactivity. Operating system security updates must be installed within 14 days of release, or within 72 hours for updates the Security team marks as critical. Personal devices may be used for email and chat only, never for production access.

## 3. Accounts and Passwords

Passwords must be at least 14 characters long and stored in the company password manager. Multi-factor authentication with a hardware security key is required for email, source control, the cloud console and the admin dashboard. SMS codes are not an accepted second factor.

## 4. Access Control

Access follows the principle of least privilege. Production access is granted through just-in-time requests that expire after 8 hours and require approval from a second engineer. Access rights are reviewed every quarter by each system owner. When someone leaves the company, all access must be revoked within 4 hours of their departure.

## 5. Data Classification

Data is classified as Public, Internal, Confidential or Restricted. Customer event payloads, API keys and signing secrets are Restricted. Restricted data may never be copied to laptops, shared in chat or pasted into third-party tools, including AI assistants that are not approved by the Security team.

## 6. Secrets Management

Application secrets are stored in the secrets manager and injected at runtime. Secrets must never be committed to source control; automated scanning blocks pushes that contain them. Internal service credentials are rotated every 90 days, and immediately when someone with access leaves.

## 7. Vulnerability Management

Critical vulnerabilities in production systems must be fixed within 7 days, high severity within 30 days and medium severity within 90 days. An external penetration test is performed every year, and Kestrel Works runs a public bug bounty program.

## 8. Security Incidents and Breaches

Report any suspected security incident to the Security on-call immediately through the #security-incident channel or the paging tool. Do not try to investigate on your own. Lost or stolen devices must be reported within 1 hour. If customer data is affected, the Security team leads the response and legal notifications, including customer notice within 48 hours as described in the Data Retention and Privacy Policy.

## 9. Training

Everyone completes security awareness training during their first week and again every year. Engineers also complete secure coding training every year. Phishing simulations are run every quarter.

## 10. Compliance

Kestrel Works maintains a SOC 2 Type II report, renewed every year, and complies with GDPR. Customers can request the latest SOC 2 report under NDA from the trust center.
