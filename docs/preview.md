# Temporary internet preview

This Compose project publishes fictional sample data through a TLS proxy. The Node service only has an internal network and its own encrypted volume. It has no access to local staging, the private deployment, the migration archive or any customer files. It requires a separate key and an expiring account. The default Viewer workspace only permits audit writes. The optional Staff workspace starts with the same synthetic portfolio. Staff can save and manage sample records and upload files. All Staff accounts share the editable data. Each role has its own database, document directory, derived encryption keys and audit log. Viewers cannot see editor changes or retrieve editor uploads. Account expiry leaves saved work intact.

Use only fictional information and test documents in both workspaces. Email, QuickBooks and calls are simulated. No external invoices or payments are sent. Uploaded content is checked for extension, size and basic file signatures. Malware scanning is still required before handling real documents.

## Editable demo walkthrough

See [System administration](administration.md) to manage sample profiles, roles, permissions, home offices and access previews. Unbound Staff accounts are demo operators. Keep their credentials restricted to administrators.

1. Sign in with a Staff account in a fresh private window. Check for **Editable demo**. If a Viewer is already signed in, use a separate browser profile or close all private windows first.
2. Choose **New bond → Fill sample details** to complete a fictional example with an existing principal, or enter your own sample details. Choose **Create bond**, then **Edit bond** to change and save a field.
3. Open **Files → Upload files** or drag sample PDFs, PNGs or JPEGs into the drop zone. The limit is 32 MiB per file. To try this without local files, select generated examples and choose **Save to bond**. Saved copies persist independently of later edits. Select saved scans to simulate email or open a scan to review or download it. Quick search includes uploaded filenames.
4. Choose **Issue bond**, review the date and draft amount, and confirm. Choose **Renew bond** to extend the anniversary. The ledger shows separate draft invoices unless invoicing is disabled. Post a draft in Invoices and record a sample receipt in Accounting to change the internal balance. The separate QuickBooks simulation only updates its own tab's simulated balances.
5. Check **History**, refresh and reopen the bond. All saved records, attachments and server audit events persist across sessions. See the walkthrough below for the read-only projections and other simulations.

## Overview and everyday workflows

1. Open **Overview → Recently viewed** after opening several bonds. The list uses up to 20 distinct records for the current login and profile, filtered by current office access. People sharing the same login and profile share this list. **Recent activity** still shows workspace activity.
2. Choose **Premium calculator → Use example → Calculate premium** to see a fictional $600 result on $50,000. With rate access, select a class and type to compare configured sureties. A company’s own state-specific rates require choosing the state. The example is separate from configured prices. Dashboard calculations make no bond changes.
3. In **Proration calculator**, try a reduction, cancellation or additional charge. Enter full-term premiums, dates and payments. Compare the change in premium with the balance after payments. You can also start from a bond’s **Actions** menu and confirm its suggested dates. The calculator never issues a credit or posts a charge.
4. In **Quick search**, combine a phrase with bond number, case number, class, office, status and account status. Exact identifiers rank first. Choose **Find** to continue in the full list with the same filters or **Display all** to clear them. The list reevaluates the filters when the data changes.
5. Under **Files**, save an example application to a sample bond. Edit its scan details to add a caption, category and document date. Search by caption in Quick search. Filter saved files on the bond and review selected files, including any hidden by filters, before simulating an email. The original bytes and filename stay fixed.
6. Under **Notes**, filter by text, author or tag. With audit access, **Note history** shows recorded revisions. Under **History**, check the effective dates, premium and linked invoice captured on a new issue or renewal. Older records can have missing dates.
7. In **Softphone**, choose a single-bond caller and answer the simulation. Choose an outcome and end the call. Eligible editors can use **Recent → Review call note** to verify the bond and explicitly save a note. This does not schedule a callback. For multiple matches, choose the bond first.
8. Under **Invoices → Batch review**, try a simulated email. **Previous runs** lists up to 20 recent print requests and email simulations in this browser tab. Reprinting or simulating a resend uses current permissions, visible invoices, balances and billing contacts. Refreshing clears the run picker. Audit events persist.
9. Under **Reports → Subagent commissions**, try **Use subagent rates from bonds**. Review the rate source for each row. Saved zero rates remain zero and missing rates use the fallback.

The [Bond Services review guide](bond-services-review.md) covers open questions for staff before rollout.

## Maintenance walkthrough

Open **Maintenance** in the editable demo. These shared settings apply across offices. Users with a sample profile need all-office access and the matching Maintenance permission to edit each directory. Use only fictional entries and logos.

1. Search **Bond types** by code, description or invoice label. Select a bond count to browse the linked records. Open a probate type and choose **Edit bond type**. Set the default term, lead time, auto-renew flag, minimum earned premium and invoice principal label. In the probate package, enter sample principal, obligee and estate text, will status and any applicable flags. Assigned bond type codes stay fixed.
2. Open **Renewals → By type lead time** to include overdue open bonds and those now inside the configured lead time. **Auto renew due** narrows this list to types marked for automatic renewal. These queues require a matching bond type. Staff still confirm each renewal. The dashboard keeps its standard 30-day window.
3. In **Courts**, enter a fictional court type, branch, county, underwriter, commission flag and contact details. Choose **Copy physical** to start a mailing address. For a bond with matching settings, check the generated **Bond application** in Files for the current probate details, court mailing address and additional surety line. Saved copies keep their original content.
4. Open **Surety companies** and pick a company without pricing rules. Select **Load example** to preview two fictional probate tiers, a 70% share and discounts for two and three terms. Open **Estimate**, use $50,000 and one one-year term, and check the $600 result before any company minimum. **Cancel** discards the draft. **Save surety** makes the rules available to other editors.
5. Use **Edit surety** to manage general details, logo, commissions, rate cards, agency codes by office and multi-year discounts. Save the individual rule into the draft, then save the surety. A change in another session requires refreshing before saving again.
6. Edit a matching sample bond and open **Preview surety estimate**. Choose a rate card state if needed. **Apply estimate** copies the premium, discount and any matched surety share to the draft. Check the figures before saving the bond. Changing a rate card never reprices existing bonds automatically.
7. **Archive** an unused entry with a reason, then find it in **Archived** and use **Restore**. The server checks archived bonds and other dependencies too. For linked records, **Inactive** keeps the existing relationships and prevents new assignments. Authorized administrators can open **History** to see who changed a record, when and what changed.

See [Maintenance assumptions](workflows.md#maintenance-assumptions) for the sample formulas and the limits of the read-only review.

## Bond parties walkthrough

The preview uses fictional contacts. Imported bonds and scanned files stay in [local staging](staging.md). A demo search with no results explains this separation.

1. In **Bond parties**, choose **Entities**, **Law firms & attorneys**, **Paralegals** or **Subagents**. Search by name, phone, company, address, attorney bar number or a linked bond or case. Sort by a column or use **Sort parties** on a phone. Select **Unassigned** to find new contacts across permitted offices. Each entity has a principal or obligee role.
2. Open a contact and select **Assigned bonds**. Filter by number, case, office, status or obligee. Select a result to open it. The open amount uses the signed balance of posted invoices and is visible to billing readers. A firm's list combines attorney and paralegal assignments, counting a bond once. An office selection limits counts, contacts and assignments.
3. In the editable demo, create a party or use **Edit party**. Split names and a company can populate the display name. Older single-name records keep their display name. Review duplicate warnings, contact notes, fiduciary status, extension or bar number as applicable. For a subagent, enter the referral source, active status and default commission. New assignments copy the percentage. A bond-specific override stays with that bond. This rate is separate from employee commission reports.
4. In **Mailing**, enter an address or additional firm addresses. Generate or customize label text. After saving, use **Labels & envelopes** to preview a primary address, alternate address or saved label. Check a physical proof at actual size for each printer and envelope size before use.
5. In **Invoices**, set a frequency, email or mail delivery, and any additional recipient addresses. A configured list replaces the primary address for simulated invoice emails. Without a list, the primary email is the fallback. Both invoice batch and bond search previews skip mail-only, inactive and non-example recipients. Frequency is stored for review. The demo has no scheduled delivery or external email.
6. Open a firm’s **Contacts** to add an attorney or paralegal. An explicit firm link identifies a branch. For older contacts the directory infers membership only for a unique matching firm name. A name alone never grants office access. Use **Transfer attorney** or **Transfer paralegal** to change the firm across assignments while preserving bond links.
7. With all offices selected, authorized editors can use **Merge law firm**. Check the destination, the entire list of contacts and the reason. The server verifies versions, membership and permissions before transferring the contacts and archiving the source in one transaction. The destination retains its settings. Restoring the source leaves the contacts at the destination. Resolve ambiguous names and archived contacts before merging.
8. **Archive** and **Restore party** require a reason. The server blocks archival of anyone assigned to a bond, even an archived bond, or a firm with linked contacts. Archived contacts stay out of pickers. Use **Archived** to restore one. The editor and administrators with audit access can use **History** on a party to review server changes, actors and timestamps. The general audit log includes navigation and simulation events.

## Bond processing walkthrough

Use only fictional records, contact details, scores and documents. The editor saves changes in the shared demo. Viewer access is read-only.

1. In **Bonds**, narrow the list by office, bond status or account status. **Print results** previews every filtered page in the current order, with principals, obligees and bond amounts. **Email outstanding invoices** separates eligible invoices from skipped items. Review the reasons, select invoices, and choose **Review emails**. **Simulate send** records the review without sending any email.
2. Open a bond and choose **Edit bond → Additional bond information** for processing instructions. **No credit** clears the sample score. **NNP** marks an active notice of non-payment. The overview separates current and future balances. In **Notes**, pin a note or mark it as a cash receipt or E-Wheel note. Each note has one tag.
3. Use **Actions** to start a new application, duplicate a bond, issue an unissued bond, or renew an open one. **Create invoice** opens a draft for this bond when invoicing is enabled. After posting, **Email statement** previews the selected billing party and posted charges. Choose **View sample statement** to check the attachment. Use an address like billing@example.com.
4. In **Ledger → Invoice O/S detail**, select an invoice number to see its entries. Nonzero posted balances include credits. A due date after today counts as future. Print or export the outstanding balances, or return to transactions and select the rows you need. Without a selection, the ledger uses all displayed transactions.
5. On a bond with a posted premium invoice, open **Actions → E-Wheel**. Select an adjustment code, direction, amount and posting date. Review the projected balance. Authorized staff can supply a reason and post a sample adjustment with a tagged note. No external service is contacted and no money moves.
6. On an unissued application with no issue date, invoices or renewals, choose **Actions → Archive bond**. Supply a reason. From **Bonds → Archived bonds**, restore it with a reason. Its number stays reserved and its notes, encrypted files and history are retained. The audit log preserves both actions.

## Search, collections and batch processing

All examples use the separate sample workspace. Only the Staff login can save changes on the hosted demo. Use fictional data and files only.

1. In **Bonds → Filters**, combine fields across Bond, Entity, Attorney, Dates and Financial. Try a receipt reference with a payment date, or a reminder with an invoice special note. Choose **Find**, open a result and use **Previous**, **Next** or **Go to** to navigate the sorted matches. The office selector scopes the list.
2. On **Edit bond**, set the mailing recipient, account status, invoice note and optional additional date. Automatic status uses the oldest unpaid invoice and bond status. A manual choice persists until you choose Automatic again. **Save & new** starts the next unissued bond. **Actions → Print package** prepares a printable set of sample forms. Uploaded scans stay separate.
3. Under **Bond parties**, assign attorneys and paralegals to a specific law firm. Search contacts by bond number and filter subagents by status. In **Maintenance**, add court assignments, county and contact information, or make a court or surety inactive. Inactive choices stay visible on existing bonds.
4. In **Invoices**, filter by batch and choose **Batch review**. Narrow by recipient and month, review the outstanding balance, print the summary or individual invoices, or simulate an email. The 120+ Daily queue includes both tagged invoices and unpaid posted invoices at least 120 days overdue. Simulations use example addresses only.
5. In **Accounting → Bulk CR**, choose **Try sample rows** to preview accepted receipts and one unmatched row. Download the rejected CSV before leaving if you want to correct it. Posting adds only ready rows. Previous uploads show posting totals and rejection reasons. The raw file is discarded.
6. Use **Accounting → Batch tools** to correct the reporting date of a receipt, mark a sample surety check, apply adjustments, return premiums or offset a credit balance with a sample refund. Selections persist across pages and filters. Review the complete selection before confirming. No check, payment or external message is sent.
7. From a bond's **Ledger**, select entries and print the ledger or linked invoices, or preview the email simulation. Check **History** to compare original and corrected entries. Under **Reports**, change the aging cutoff and grouping, switch the cash receipt date basis, or compare sales, underwriter, subagent and surety estimates. The sample assumptions appear on the reports.

## Reporting walkthrough

Open **Reports**. An unrestricted sample account sees the 15 reports reviewed in the original application plus **Renewal schedule**. Search by title or keyword, or use the A–Z button. On a smaller screen, choose **Browse reports**. The office selector applies to the results and filter choices. Switching reports or offices restores the relevant defaults.

1. In **Aging**, choose an as-of date and try **Summary aging** by law firm, bond number or principal. Switch to **Detail aging**, **Over 60**, **Over 90 collections** or **All bonds in collections**. The optional due dates further limit the invoices. Open a linked bond to inspect its ledger.
2. In **Bonds issued**, compare detail with a summary by class. In **Bond renewals**, compare detail with a summary by county. **Renewal schedule** looks forward to open anniversaries. **Daily renewal exceptions** lists open bonds due today or earlier. **Special notice** accepts a single date or a range. Setting one clears the other.
3. In **Cash receipts**, switch between bank deposit and posting dates. Compare **Surety company**, **New/renewal** and **Detail** for the same period. In **Ledger summary**, compare detail with debits and credits by ledger code and entry type.
4. In **Sales commissions**, group by county, type, office or agent. Underwriter reports distinguish the underwriter on a bond from the underwriter assigned to a court. Expand **Totals by** to download the grouped totals separately. **Subagent commissions** uses receipts on posted invoices.
5. In **Surety payments**, compare the standard, principal address, adjustment and underwriter layouts. With check permissions, choose **Update check number** to select eligible unpaid receipts for one surety. Review the estimated share and supply a fictional check number, date and reason. **Record check** changes the shared sample ledger. To correct an existing sample check, use **Accounting → Batch tools → Surety checks**.
6. With bond editing and bond reporting permissions, choose **Special notice → Update special notice date**. Select one fictional bond, enter the date and reason, then review the old and new dates. Confirming changes the sample bond and shows it in the updated report. No notice is sent.
7. **Print** includes all matching pages. **Export CSV** includes the complete filtered table with numeric monetary values. **Email preview** uses fictional addresses and simulates an attachment and delivery. No message leaves the browser. In **Audit log**, select **Reports and related updates** to find report activity and recorded notice and check changes within your access. The email simulation logs recipient counts without storing addresses or message text.

## Accounting walkthrough

Use only fictional payments, references and file names. These steps change the shared editor demo. The Viewer stays read-only. No payment, bank request, email, or check leaves the application.

1. Open **Accounting → Cash receipts**. Find a bond, case or invoice, or choose a result from the list. A single match fills the open amount. Add another invoice for a split. Set the receipt amount, posting date, deposit date, payment method and reference. Allocate manually or choose **Apply oldest first**. Review the remaining balances and any subagent flags, then choose **Post and new**.
2. Search Accounting for the check number. Select a receipt to see its linked allocations, export the visible entries or open an invoice. From a bond with a balance, **Ledger → Record cash receipt** starts with that bond's earliest due invoice.
3. In **Batch tools**, filter by bond, invoice, office or date. **Only my entries** uses both the signed-in account and the active demo profile. Select across pages and review the full set. Posting and bank dates are independent. Each correction needs a reason. **Reverse receipts** restores a selected payment with an offsetting entry. Confirm only if you want to keep that reversal in the sample ledger.
4. Under **Adjustments**, enter an increase or decrease, select the ledger code, and give a reason on each invoice or use the shared reason. **Return premiums** reduces an open balance. **Refund checks** offsets a credit. Each check can have an individual number and date.
5. Choose **Bulk CR → Try sample rows**. Review accepted receipts, export rejected rows and post the ready items. In **Previous uploads**, filter or sort batches, download rejection summaries, or archive and restore selected uploads. Archiving only changes the list. The posted amounts and audit trail stay intact.
6. In **Audit log**, filter for **Accounting**, **Receipt corrections and reversals** or **Bulk CR history**. Search by check number or file name and open the event details. Verify totals under **Reports → Cash receipts** with the posting or bank date basis.

## Sample walkthrough

1. Choose **Migration progress**. Filter by office and review linked notes, invoices, ledger entries, renewals and generated PDF counts. Open a row to inspect that bond. These totals describe the fictional workspace only. Real counts remain under Imports on the encrypted staging host.
2. As a Viewer, on an open bond expand **Preview renewal**. Adjust the anniversary and premium to see the projected draft, then choose **Actions → Print statement** to review the unchanged posted balance. On an unissued record, use **Preview bond issue**.
3. Choose **Actions → Scanned Files**. Review a multipage copy, select documents and download a combined sample PDF. **Email Files** prepares a simulated message with those documents. Opening this shortcut with nothing selected includes the entire sample package. Local file previews stay on this device and are excluded from packages. Only use fictional test files.
4. Under **Invoices** or **Accounting**, open **QuickBooks Online Demo**. Connect the demo, match a customer, sync a posted invoice, check duplicate detection, simulate email, inspect the outbox, simulate a payment and reconcile it. The working balances live in the current tab. Reloading the page clears the simulation.
5. In **Softphone**, choose a principal with a single bond or an attorney with multiple matches. Try answering, muting, holding, selecting a record, transferring and calling back from **Recent**. Use **Parties → Simulate call** inside a bond to place a mock outbound call already linked to the record. These controls use no microphone or external phone service.
6. Check **History** on the bond or **Audit log** across the workspace. The viewer records client-reported actions and server access under its signed-in identity. Refreshing the page does not erase audit entries. No email, phone call, payment or QuickBooks request leaves the simulation.

## Provision

1. Use a dedicated host with Docker Compose, an approved DNS record and inbound TCP ports 80 and 443. Check existing web services before binding either port. Use an exact, validated hostname in `PREVIEW_HOST`. The proxy manages TLS using [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https). For a temporary public IPv4 endpoint only, set the host to its verified address and `PREVIEW_TLS_MODE=shortlived_ip` to request the [short-lived ACME certificate profile](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability). Leave the mode unset for a DNS name. Never bypass certificate warnings.
2. Generate an independent, random 32-byte key with `openssl rand -hex 32`. Store only the resulting 64 hexadecimal characters and an optional final newline in a protected file. Keep all secret files outside the checkout. Never reuse a staging or production key.
3. Create a new Viewer file from a password manager or secure prompt. Pipe a random password of 20–256 printable ASCII characters without spaces to the helper. Its arguments are a unique username, an absolute path for a new verifier file, a lifetime of 1–30 days and an optional role. It emits only the username, role and UTC expiry. Save the password in a password manager. Use a different account for each person.

```sh
node tools/create-viewer.mjs viewer "$PREVIEW_USERS_FILE" 7
```

The helper requires redirected input and refuses to overwrite an existing file. Give the container user (UID 1000 in the supplied image) read access only to the key and verifier, inside an operator-controlled directory. Set `PREVIEW_KEY_FILE` and `PREVIEW_USERS_FILE` to the absolute paths. Never put the password in an environment file, shell argument, Git, logs or an image.

### Enable editing

Create an additional account with its own password through redirected input. Use a new verifier path and keep it separate from the Viewer file.

```sh
node tools/create-viewer.mjs editor "$EDITOR_FILE" 7 Staff
```

Combine the two JSON arrays into a new private file containing both account objects. Set `PREVIEW_USERS_FILE` to its absolute path and set `BOND_DEMO_EDITING=1` in the preview Compose environment. Only this explicit setting allows Staff accounts. The server refuses Administrator accounts and any account missing its expiry. To return to viewer-only mode, restore the Viewer file, remove the opt-in and recreate the services. Keep the editor storage for subsequent sessions.

## Deploy and verify

Run these commands from a reviewed release, with all three required variables exported.

```sh
docker compose -f compose.preview.yaml config --quiet
docker compose -f compose.preview.yaml up -d --build --wait
docker compose -f compose.preview.yaml ps
curl -sS -o /dev/null -w '%{http_code}\n' "https://$PREVIEW_HOST/"
curl -sS -o /dev/null -w '%{http_code}\n' "https://$PREVIEW_HOST/api/data"
curl --user viewer --fail --silent --show-error -o /dev/null "https://$PREVIEW_HOST/"
```

The first two requests should return 401. The last command prompts for the password and should succeed. Check that HTTP redirects to HTTPS and the app displays sample data, a Viewer role and no write controls. Verify that a Viewer cannot change bonds or download an uploaded scan. If editing is enabled, sign in separately as Staff and test the editable workflow. Staging, intake and private migration routes remain unavailable to both roles. Never send a password to the HTTP endpoint.

## End or rotate access

HTTP Basic credentials can be cached by the browser. Use a private window and close all private windows when finished. Credentials expire on each request, including previously verified accounts. To revoke earlier, replace the mounted viewer file and recreate the app and proxy with `docker compose -f compose.preview.yaml up -d --force-recreate --wait`. Use `docker compose -f compose.preview.yaml down` to stop the site while preserving its volumes. Use organizational sign-in and individual access policies before any real customer-data deployment.
