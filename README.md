# Bond Services

A containerized surety bond tracking application. The React and TypeScript client, Node.js API, encrypted SQLite database, document vault and migration tools run independently of any existing bond system.

## Try the local demo

```sh
docker compose up --build -d --wait
```

Open [Bond Services](http://127.0.0.1:4287). To select a different loopback port, set `BOND_PORT` before starting Compose. Use `docker compose stop` to stop the app. The named volumes retain both the demo workspace and its separate demo key.

**Use fictional information only.** The demo has a shared administrator identity, no login and no live outbound connections. It seeds sample bonds, parties, renewals, invoices, receipts, notes and activity on first startup. Keep the demo bound to loopback. The [private deployment](docs/storage.md) uses a separate Compose project, database, storage scope, authentication and external key.

### Explore the workflows

1. Select a bar under **Bond activity** to see that month's issued or renewed bonds. Switch the portfolio diagram between status and class. Use the office picker to scope your work.
2. Press **⌘ K** or **Ctrl K** to find a bond by number, case, contact, invoice, check reference or note. Open **Bonds → Filters** for dates, court, surety, amount, balance and flags.
3. Create an unissued bond, assign a principal, then issue it. Review party links, accounting, notes, scanned files and history. On an open bond, choose **Renew bond** to extend the anniversary. Review the generated draft in **Invoices**. A bond flagged **No invoice** skips the draft.
4. Post a draft to the internal ledger. Use **Accounting** for cash receipts, split payments, adjustments and return premiums. Use **Reports** to preview, filter, print or export a report.
5. On the **Files** tab, preview scanned sample documents, download a combined package or simulate sending it. **QuickBooks Online Demo** in Invoices or Accounting lets you match a customer, sync a mock invoice, preview delivery and reconcile a payment.
6. Choose **Softphone** and select a simulated principal or attorney. A unique caller and bond open automatically. Multiple matches require selection. An active form takes priority. Simulate outbound calls from a party or the dial pad.
7. Under **Audit log**, open an event to inspect the user, time, source, affected record and any field changes. The **History** tab restricts the timeline to one bond.

The [protected viewer walkthrough](docs/preview.md#sample-walkthrough) also covers sample migration tracking, printable bond statements and issue and renewal projections. The [editable demo](docs/preview.md#editable-demo-walkthrough) supports saving changes and uploading fictional scans. Editors and viewers use separate encrypted workspaces.

Open **System → Administration** to [manage sample users, roles, permissions and offices](docs/administration.md) or test a profile. The Microsoft 365 mapping fields are optional. SSO is disconnected.

## Storage and migration

- [Publish a temporary, password-protected sample preview](docs/preview.md)
- [Stage a QA pilot and review imported history](docs/staging.md)
- [Capture and reconcile a larger encrypted history archive](docs/archive.md)
- [Encrypted storage, key management and authenticated deployment](docs/storage.md)
- [Inventory a locally synced Dropbox tree and reconcile links](docs/mapping.md)
- [Preview, copy, verify and resume a document import](docs/dropbox.md)
- [Business rules, coverage and readiness checklist](docs/workflows.md)

The migration tools do not alter the source. They use the new application's bond index and attachment endpoint. Load and reconcile the destination bonds first. Do not connect customer data to the demo.

## Development

Use Node.js 22.16+ and npm. For the compiled app outside Docker, run the following commands in order.

```sh
npm ci --ignore-scripts
npm test
npm run build
npm start
```

Open [the Node server](http://127.0.0.1:3000). For development, start `npm run api` and `npm run dev` in separate shells. Vite proxies `/api` to the local server. Keep this development setup isolated from any real data or keys.

The suite uses temporary databases, simulated S3 clients and synthetic migration fixtures. It covers authorization, audit immutability through the application database, transactional rollback, invoice locking, receipt allocation, encryption, damaged objects, duplicate files, incomplete mappings and retries. A full migration test runs both tools against an ephemeral loopback server and verifies the downloaded bytes.

## Project layout

| Location | Purpose |
| --- | --- |
| `src/` | Workspace navigation, charts, bonds, contacts, accounting, reports and telephone UI |
| `server/` | HTTP, identity, validation, encrypted records, event history and document storage |
| `tools/` | Local Dropbox inventory and import commands |
| `tests/` | Node test suites |
| `compose.yaml` | Demo on port 4287 |
| `compose.preview.yaml` | Expiring HTTPS viewer and optional editor for fictional records |
| `compose.staging.yaml` | Encrypted local staging and import review on port 4291 |
| `compose.private.yaml` | Separate authenticated deployment on port 4288 |

No existing customer data, storage credentials, PBX credentials or accounting tokens are included.
