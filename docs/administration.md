# System administration in the sample workspace

Sign in to the editable demo and open **System → Administration**. Use only fictional names, email addresses, directory IDs and files. The directory is part of the encrypted editable demo. The separate public-facing Viewer workspace, private deployment and migration staging do not use these profiles.

## Try the controls

1. Under **Users**, choose **Preview access** for Zoe Brooks. Her home office is Los Angeles. She can read bonds, contacts and notes there. Choose **Exit preview** to return to Administration.
2. Preview Leo Davis to try issuing bonds and managing files in San Diego. Preview Sam Rivera to combine bond and accounting duties. Use the office picker to change from Los Angeles to San Diego or show both.
3. In **Offices**, add a sample branch with a unique name and code. In **Roles**, clone a starter role or create one. In **Permissions**, compare roles and select a column heading to edit the grants.
4. Under **Users**, create a profile with a home office, any additional offices and at least one active role. Expand **Effective permissions** before saving. Preview the new user and check the office picker, available actions and contact list.
5. Choose **Access history** in Administration, or open **Audit log** and select **Access changes**. Filter further by event type, actor, date or text. Open **Details** for before and after values. The screen resolves assignment IDs to current names. CSV exports preserve the recorded IDs. The audit actor is the authenticated operator. Events during preview also identify the sample profile.

Preview applies only to this tab and survives refresh. **Changes made during preview persist in the shared editable demo.** Exiting clears the selected profile and reloads the operator workspace. A preview is a way for an administrator to test access. Never distribute an operator login as a restricted user login.

## Access rules

- All active profiles can read bonds, linked contacts and notes in scope, plus shared reference lists. Bond details include premium, amount and other record terms. Billing access separately controls invoices, posted transactions and balances. Issuing and renewing can generate draft invoices without granting access to the ledger.
- Profiles combine grants from active roles. Viewing files is required for uploading. Viewing billing is required for managing invoices, posting transactions and running reports. Shared maintenance and system administration require all-office access. System administration includes all permissions.
- The home office is the starting filter. An office filter can only narrow the permitted records. Changing a selected home office replaces the prior home. Select the previous office again to retain it. All-office profiles include new branches and historical bonds in inactive offices.
- Contacts shared with an office outside the profile's scope are read-only. Scoped users can also find unassigned contacts they created. A validated firm link can bring a law firm into scope.
- Reassign active users before deactivating their role or home office. An inactive office cannot receive new bonds. The name of an office with linked bonds is locked to preserve historical links. Deactivate records to retain history.
- The server resolves access on each API request. Refresh an open page to see another operator's updates. Concurrent directory edits are versioned. Refresh and review the changes if an older edit is rejected.
- Profiles with audit access see attributable record events within their scope. File and billing history also require the corresponding read grants. Global administration and client interaction history are reserved for operators and system administrators. Bulk receipt history requires all offices, audit access and permission to post transactions.

## Sign-in now and later

A sample profile does not create a password, send an invitation, or provision a Microsoft account. An unbound Staff login is a trusted demo operator. Its access and expiry are managed separately. The local demo also provides an administrator. The existing Viewer sign-in remains read-only in its own database.

For individually restricted demo logins, the operator can set the optional `demoProfile` property on an expiring Staff entry in the protected preview users file to an existing profile ID, for example `zoe`. Restart the preview app after editing that file. A bound login cannot switch profiles through the preview header. A disabled or missing binding target is denied. Never put passwords or verifier files in the repository.

The optional **Microsoft 365** section accepts one unique pair of tenant ID and object ID per profile. Leave both fields blank for an unmapped user. The sample administrator shows an illustrative pair. Nothing validates the IDs against Microsoft or enables SSO today.

For a future Microsoft Entra rollout, validate the token and tenant, then resolve the verified `tid` and `oid` pair to an active local profile. Keep email as display and contact information. Follow [Microsoft's claims validation guidance](https://learn.microsoft.com/en-us/entra/identity-platform/claims-validation). Require an explicit active mapping and enforce the approved production roles before connecting customer data. Remove the demo operator and preview paths from that deployment.
