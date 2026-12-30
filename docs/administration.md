# System administration in the sample workspace

Sign in to the editable demo and open **System → Administration**. Use only fictional names, email addresses, directory IDs and files. The directory is part of the encrypted editable demo. The separate public-facing Viewer workspace, private deployment and migration staging do not use these profiles.

## Try the controls

1. Under **Users**, choose **Preview access** for Zoe Brooks. Her home office is Los Angeles. She can read bonds, contacts and notes there. Choose **Exit preview** to return to Administration.
2. Preview Leo Davis to try issuing bonds and managing files in San Diego. Preview Sam Rivera to combine bond and accounting duties. Use the office picker to change from Los Angeles to San Diego or show both.
3. In **Offices**, add a sample branch with a unique name and code. In **Roles**, clone a starter role or create one. In **Permissions**, compare roles and select a column heading to edit the grants.
4. Under **Users**, create a profile with a home office, any additional offices and at least one active role. Expand **Effective permissions** before saving. Preview the new user and check the office picker, available actions and contact list.
5. Choose **Access history** in Administration, or open **Audit log** and select **Access changes**. Filter further by event type, actor, date or text. Open **Details** for before and after values. The screen resolves assignment IDs to current names. CSV exports preserve the recorded IDs. The audit actor is the authenticated operator. Events during preview also identify the sample profile.

Preview applies only to this tab and survives refresh. **Changes made during preview persist in the shared editable demo.** Exiting clears the selected profile and reloads the operator workspace. A preview is a way for an administrator to test access. Never distribute an operator login as a restricted user login.

## Walk through the administration workflows

The seven administration lists reviewed in the existing application appear under **Users**, **Roles**, **Offices** and four lists in **Code tables**. **Permissions** compares the roles side by side. The demo uses fictional staff and offices. The review covered visible screens and options only. It did not test the original application's save, delete or delivery behavior.

### Code tables

| List | How to try it |
| --- | --- |
| Bond status codes | Add a status and find it in the bond editor and search filters. Review the linked bond count. Built-in status names stay active to protect issue and renewal processing. Custom statuses do not trigger automatic transitions. |
| Court types | Create a type and look for the suggestion under **Maintenance → Courts**. |
| Law firm titles | Add a professional title and look for it in the party editor. |
| Ledger codes | Filter the 29 starting codes by category. Try selecting a matching active code on a draft invoice, receipt or adjustment. Issue and renewal drafts use active invoice codes 1 and 2 when available. |

The four lists start with 55 entries. Deactivate unused choices to retain their history. Linked names and ledger mappings are protected. Older free-text court types and professional titles remain valid. E-Wheel is a ledger category. The demo has no external E-Wheel processing.

### Users and commissions

Try **Users → Leo Davis**. Review the employee code, underwriter status, contact and license details, optional surety, employment dates and court assignments. Work email and employee code lock after creation. Account availability follows the active switch. Employment dates are informational.

Leo starts with illustrative new and renewal rates of 12% and 5% of premium. Add a 15% new rate for one court and leave its renewal rate blank. A $1,000 premium at that court gives a $150 new estimate and a $50 renewal estimate. Under **Reports**, choose a sales commission report and select **Use employee rates**. The standard estimate remains available.

Court rates override the corresponding employee rate. A blank override falls back to the employee rate. Zero is an explicit rate. The demo estimates the Bond Services share as premium less the surety share. Missing or ambiguous matches use the report's fallback rate on the full premium. The report flags renewals without enough history to reconstruct an earlier premium. Confirm these assumptions with accounting before using the estimates for compensation.

### Offices and delivery settings

1. Edit an office and review its company details, mailing address, licensing and agency codes. Office IP is informational. Use a fictional PNG or JPEG under 1 MB for the logo. The browser makes a small PNG for storage. The audit log records the image digest and size.
2. Add invoice wording for **ALL**, then a class-specific version. Preview invoices from that office. The active matching class takes priority. Check the invoice address, email preview and the two report notes. A payment recommendation for a specific type overrides a class-wide recommendation.
3. Prepare a sample file email. The selected employee's message takes priority over the office package message, followed by the standard text. Run **Special notice** to see the office preparer and signatory.
4. Save fictional monthly subagent and NNP/NOS recipients. These settings do not schedule jobs, send email or connect to a payment provider.

## Access rules

- All active profiles can read bonds, linked contacts and notes in scope, plus shared reference lists. Bond details include premium, amount and other record terms. Billing access separately controls invoices, posted transactions and balances. Issuing and renewing can generate draft invoices without granting access to the ledger.
- Profiles combine grants from active roles. Viewing files is required for uploading. Viewing billing is required for managing invoices, posting transactions and running reports. Shared maintenance and system administration require all-office access. System administration includes all permissions.
- The home office is the starting filter. An office filter can only narrow the permitted records. Changing a selected home office replaces the prior home. Select the previous office again to retain it. All-office profiles include new branches and historical bonds in inactive offices.
- Contacts shared with an office outside the profile's scope are read-only. Scoped users can also find unassigned contacts they created. A validated firm link can bring a law firm into scope.
- Reassign active users before deactivating their role or home office. An inactive office cannot receive new bonds. The name of an office with linked bonds is locked to preserve historical links. Deactivate records to retain history.
- The server resolves access on each API request. Refresh an open page to see another operator's updates. Concurrent directory edits are versioned. Refresh and review the changes if an older edit is rejected.
- Profiles with audit access see attributable record events within their scope. File and billing history also require the corresponding read grants. Global administration and client interaction history are reserved for operators and system administrators. Bulk receipt history requires all offices, audit access and the bulk cash receipts grant.
- The matrix has 39 grants. Try separating new notes from edits, office moves from bond edits, or adjustments from receipts. Delegate a single code table or office settings to an all-office profile. User and role management stay with full administrators. Accounting, bond processing, exceptions and surety payments each have a report grant. These govern report tools over already accessible records. The server limits commission rules to accounting reports and special notice names to bond reports.
- **Correct bank dates** and **Reverse cash receipts** each require receipt posting rights. Saved roles retain existing permissions during this upgrade. Administrators can add either new permission explicitly. The full system administrator role always includes the complete catalog.
- The upgrade keeps the existing directory, including custom assignments. It expands old broad grants into their equivalent choices when loading the directory. The next administration edit saves the expanded grants. Newly created roles start with no optional grants.

## Sign-in now and later

A sample profile does not create a password, send an invitation, or provision a Microsoft account. An unbound Staff login is a trusted demo operator. Its access and expiry are managed separately. The local demo also provides an administrator. The existing Viewer sign-in remains read-only in its own database.

For individually restricted demo logins, the operator can set the optional `demoProfile` property on an expiring Staff entry in the protected preview users file to an existing profile ID, for example `zoe`. Restart the preview app after editing that file. A bound login cannot switch profiles through the preview header. A disabled or missing binding target is denied. Never put passwords or verifier files in the repository.

The optional **Microsoft 365** section accepts one unique pair of tenant ID and object ID per profile. Leave both fields blank for an unmapped user. The sample administrator shows an illustrative pair. Nothing validates the IDs against Microsoft or enables SSO today.

For a future Microsoft Entra rollout, validate the token and tenant, then resolve the verified `tid` and `oid` pair to an active local profile. Keep email as display and contact information. Follow [Microsoft's claims validation guidance](https://learn.microsoft.com/en-us/entra/identity-platform/claims-validation). Require an explicit active mapping and enforce the approved production roles before connecting customer data. Remove the demo operator and preview paths from that deployment.
