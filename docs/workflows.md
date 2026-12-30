# Workflow coverage and validation

This implementation models the screens and options visible in the existing tracking system. It has no credentials or network connection to that system. No transactions were submitted to infer hidden rules.

| Workflow | Implemented | Confirm before rollout |
| --- | --- | --- |
| Bond search | Quick search, grouped contact, attorney, date, invoice, receipt, account status and balance filters. Browse the sorted results from the bond | Saved searches, custom codes and exceptions |
| Case and parties | Required case, class, type, office and principal. Optional obligee, attorney, paralegal and subagent. Linked roles, structured contact addresses, firm branches and inactive subagents | Multiple contacts per role, name collision resolution and alternate mailing addresses |
| Lifecycle | Unissued drafts, Save & new, issue, renewal, manual collection statuses, multi-term anniversary suggestion, custom date, closure and exoneration dates | Exact transitions, reminder schedules, credit handling and approved forms |
| Notes and files | Pinned and tagged notes, edit history, encrypted attachments, generated sample packages and print selection | Retention, scanning, legal holds and destructive actions. The demo keeps audit history and omits permanent deletion |
| Billing | Drafts, posting, per-recipient batch review, summary and invoice printing, mock email, split receipts, CSV import, adjustments, returns, sample refunds, ledger selection and check tracking | Billing calendar, rate tables, discount calculations, bank format, short-pay rules, check controls and approval limits |
| Reporting | Aging by cutoff, law firm and principal, issued bonds, renewals, exonerations, special notices, exceptions, receipts, ledger, summary, aged detail and five commission and surety reports | Reconcile sample calculations against approved accounting examples |
| Administration | Bond types, terms, lead times, court assignments, county, sureties, contact details and active status. [Demo users, offices, custom roles, permission matrix and access previews](administration.md) | Remaining code tables, Microsoft Entra sign-in, provisioning and approved separation of duties |

## Sample accounting rules

The [demo walkthrough](preview.md#search-collections-and-batch-processing) describes how to try these features. These assumptions describe the simulation only. The source review used visible controls and labels, without submitting transactions or extracting customer records.

- The premium entered on a bond is the amount used for its draft. The discount is informational. The suggested anniversary advances by the configured term times the number of terms. A manual account status overrides automatic aging.
- Aging reconstructs balances from currently posted invoices issued through the cutoff and entries dated on or before that day. Dates reflect corrections. The law firm summary uses linked firm, attorney company, then principal. Draft state history is outside this calculation.
- Bulk CR accepts UTF-8 CSV up to 10 MB and 500 rows with Invoice, Amount and Reference, and optional Bond and Paid by columns. A settlement date populates posting and bank dates. Repeated invoice/reference pairs are rejected. Current rejection downloads include the rejected input fields, while saved history keeps only row numbers and reasons. Never supply a real bank export.
- Receipt corrections are held separately from immutable postings. A batch requires unchanged receipt revisions or invoice balances at confirmation. Return premium reduces a charge. A sample refund offsets an existing credit through a positive adjustment. The audit trail records the reference and individual entries.
- Sample sales commissions use issued premiums and subagent estimates use receipts. The default illustrative rate is 10% and can be changed for the report. Configured court assignments take priority. Missing assignments use the most frequent named underwriter on issued bonds within scope, breaking ties alphabetically. Sample county labels are used when no county is recorded.
- Surety estimates apply the bond's percentage to each receipt, rounding to cents. A simulated check stores the payee and rate for that receipt. All receipts on a check must share a named surety. Check records have no connection to banks or QuickBooks.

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
3. Confirm authentication, granular authorization, TLS, session policy, audit retention, upload scanning, key custody and disaster recovery. Office and role enforcement here applies to demo profiles. Unbound demo operators retain all-office access. The private application still requires production authorization rules.
4. Run the [Dropbox inventory](mapping.md) on an approved, fully synced source. Reconcile exceptions and dry-run the [importer](dropbox.md). Pilot a small batch, verify downloads, then reconcile the full transfer. Preserve source files until independent review.
5. Reconcile historical balances, open receivables and renewals before cutover. Validate the live phone and any approved third-party connections independently.
