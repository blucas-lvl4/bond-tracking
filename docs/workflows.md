# Workflow coverage and validation

This implementation models the screens and options visible in the existing tracking system. It has no credentials or network connection to that system. No transactions were submitted to infer hidden rules.

| Workflow | Implemented | Confirm before rollout |
| --- | --- | --- |
| Bond search | Quick search plus class, type, office, status, dates, value, flags, court, surety, agent, underwriter and balance filters | Saved searches, all legacy account-aging codes and search exceptions |
| Case and parties | Required case, class, type, office and principal. Optional obligee, attorney, paralegal and subagent. Linked parties cannot be reassigned to another role | Multiple parties per role, firm branches, alternate addresses and per-party invoice routing |
| Lifecycle | Unissued draft, issue, renewal, status changes, anniversary, hearing, special notice, closure and exoneration dates | Exact status transitions, special notice schedules, credit handling and package templates |
| Contact records | Separate entity roles, firm and contact search, linked bonds and inline contact creation | Current firm matching uses the company name. Reconcile permanent identifiers on migration |
| Notes and files | Pinned and tagged notes, edit history and encrypted attachments | Scan limits, virus scanning, retention, legal holds, multiple source links and exception procedure |
| Billing | Invoice drafts, posting, individual and batch print, payment allocation, ledger, adjustments and return premiums | Billing periods, multiyear discounts, fees, reminder rules and refund approvals |
| Reporting | Aging, issued bonds, completed renewals, upcoming renewals, exonerations, special notices, renewal exceptions, cash receipts, ledger, business summary and aged surety detail | Verify totals and date boundaries. Commission formulas and surety disbursements require approved business rules |
| Administration | Bond types, term and lead time, courts and sureties. Externally managed accounts and roles | Remaining code tables, employee provisioning, office access policies and separation of duties |

## Working assumptions

- Open means active. Amount and annual premium cards sum open records. The smaller amounts reflect issuances over the last 30 days. Renewals due includes past-due open records through 30 days ahead. The chart counts distinct bonds renewed each month. The current calendar month is included.
- Issue and renewal create an internal draft invoice unless the bond disables invoicing. The default renewal date uses the configured term. The server dates renewals in America/Los_Angeles unless `BOND_TIME_ZONE` overrides it. Audit timestamps are UTC and display in the browser's local time.
- Only posted invoices affect balances. Receipts and return premiums reduce the amount due. A positive adjustment raises it and a negative adjustment lowers it. Return premiums record a reduction in receivables without sending funds. Posted invoices and ledger entries are locked. A batch of split receipts succeeds or rolls back together.
- The audit log distinguishes server actions, client-reported interactions, system events and sample history. The server attributes actions to its authenticated user and records field changes within the same transaction as each write. Client events cover record tabs, searches, print and export requests, navigation and phone activity. They cannot prove delivery, printing, or which items a person saw. They can be lost if a browser goes offline. Database triggers block normal updates and deletions. For independent tamper evidence, forward audit events to a separately administered archive.
- The browser phone supports one inbound SIP.js session over secure WebSocket. It matches normalized US numbers against associated parties. A single caller with one associated bond can open that bond. Other matches require selection. Caller ID is a lookup hint, never proof of identity. Only authenticated mode accepts a live endpoint. Registration details stay in the browser session. Confirm PBX, media connectivity, microphone permissions, caller routing and privacy before connecting any live line.
- QuickBooks Online, invoice email and external payments are disconnected. A future integration needs an approved company connection, customer and item mappings, explicit send permission, stable external IDs, duplicate prevention, failure reconciliation and audited delivery status. Start in an isolated sandbox.

## Production readiness

1. Validate the inferred rules against representative sanitized examples. Obtain a structured bond and party export with stable identifiers, plus any existing file-to-bond links. Resolve missing and repeated bond numbers. The current app requires unique nonblank bond numbers. The file importer attaches to existing records and does not convert a legacy database.
2. Add server-side paging and scoped queries for the full workspace and audit viewer before loading a large operational dataset. The interactive app currently loads a workspace snapshot. The migration index is already paginated and contains only reconciliation fields. Benchmark with realistic volume, simultaneous editors and archive sizes.
3. Confirm authentication, granular authorization, TLS, session policy, audit retention, upload scanning, key custody and disaster recovery. Staff and administrators currently share write permissions across all offices.
4. Run the [Dropbox inventory](mapping.md) on an approved, fully synced source. Reconcile exceptions and dry-run the [importer](dropbox.md). Pilot a small batch, verify downloads, then reconcile the full transfer. Preserve source files until independent review.
5. Reconcile historical balances, open receivables and renewals before cutover. Validate the live phone and any approved third-party connections independently.
