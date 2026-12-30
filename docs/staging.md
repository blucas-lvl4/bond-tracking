# Stage a bond import

Use only authorized, read-only views or copies of source records. Keep exports outside the repository in protected storage. The bond importer works from supplied rows. A separate optional [QA scan reader](#retrieve-scans-through-the-qa-api) can fetch already reconciled PDFs.

## Start and pair

From the project directory, run the following command.

```sh
docker compose -f compose.staging.yaml up -d --build --wait
```

Open [local staging](http://bond-staging.localhost:4291/) in Chrome. Within 10 minutes, run the command shown on **Pair this browser** from the same project directory. Replace `YOUR_NAME` with your own operator name for the audit log. Approve only the request displayed in your own browser. Select **Continue to staging**.

Pairing grants staging administrator access for up to 12 hours. Use **Sign out of staging** when finished. After expiration, return to the same address and pair again.

## Prepare a batch

Open **Imports**, select **QA pilot** or **Manual export** and enter a short batch label without customer information. Use 1–500 bonds per batch. Each row needs `legacyId`, `office`, `status` and at least one of `number` or `caseNumber`. Keep identifiers as text to preserve leading zeros. Use `YYYY-MM-DD` dates.

- **Spreadsheet** — Download the CSV template or choose a UTF-8 CSV, TSV or XLSX file up to 10 MB. Excel uses the first worksheet. Check each column mapping, explicitly skipping any unwanted columns.
- **JSON** — Paste an array of bond objects using the template field names. For related data, include optional `notes` (text, author, date), `parties` (role, name, company, email, phone, address), `ledger` and `invoices` (arrays of rows of text cells), and `files` and `flags` (arrays of strings). Put other text fields in an `extra` object.

## Review and reconcile

1. Choose **Preview**. The preview records an audit event without adding bonds. Row numbering starts at the first data row. Exact repeats with the same source and legacy ID are skipped. Conflicting legacy IDs or bond numbers block the batch.
2. Review every warning, especially missing amounts and dates. Use **Edit batch** to correct errors and preview again. Choose **Import** only when the counts and records match the intended batch.
3. Check **Batch history**, the **Audit log** and each imported bond’s **Source** tab. Historical ledger and invoice rows remain reference data. File paths are references only. Reconcile identifiers before [matching Dropbox files](mapping.md).
4. To undo an untouched batch, choose **Roll back** under **Batch history**, then **Confirm rollback**. This hides the batch while retaining its audit history. Later edits or linked records block rollback.

To stop staging while keeping the encrypted data and key volumes, run `docker compose -f compose.staging.yaml stop`. Protect both volumes. Losing the key makes the staging data unreadable.

## Read the pilot

The staging Overview groups the imported bonds by scenario. Choose a group to open its records, or use the scenario filter in Bonds. An office filter narrows the counts. Staging defaults to 90 days for renewals and 24 months for the activity chart. The chart counts recorded issuance dates and renewals performed in this workspace. It does not infer renewals from historical charges.

On a bond, **Source** preserves the ID, supplied field values, history and scan references. **Notes** includes dated source notes. Unattributed notes stay unattributed. A party name alone never merges identities across records. Historical amounts and file paths are evidence for reconciliation. Posted balances and actual attachments are independent. Review any missing identifiers, omitted note counts, flagged paths and unmatched parties before planning a production conversion.

## Optional one-way QA intake

Use this only for an authorized local pilot when the browser performing the transfer should have no workspace access. Leave intake closed at other times. The app stores queued rows in the encrypted staging database. The form cannot read records or approve a batch. Any local browser on this machine can submit a pending sample during the intake window. Only review receipts from your own submissions.

1. Run `docker compose -f compose.staging.yaml exec app node server/intake.mjs open` to enable the local form for 30 minutes.
2. Open [local intake](http://bond-staging.localhost:4291/intake), paste the minimized JSON rows, then choose **Queue for local review**. Keep the receipt. Omit private identifiers, payment credentials, credit data and sensitive free text. Include the column heading row first in each historical grid.
3. Use the following commands with the receipt from your submission. The limit is 85 bonds combined across receipts. Review counts and resolve warnings first. Applying reruns validation and rejects conflicting or previously imported rows. The local process records its work as **Local pilot import**.

```sh
docker compose -f compose.staging.yaml exec app node server/intake.mjs preview RECEIPT
docker compose -f compose.staging.yaml exec app node server/intake.mjs apply RECEIPT
docker compose -f compose.staging.yaml exec app node server/verify.mjs BATCH_ID
```

Successful application closes intake and consumes the accepted receipts. To close intake manually run `docker compose -f compose.staging.yaml exec app node server/intake.mjs close`. Pending receipts expire after one hour. Staging clears expired payloads on startup and every minute. Batch verification reports aggregate counts, linkage, audit coverage and database integrity without printing names, file paths or note text.

The loopback relay listens on port 4291 and has no mounted data or keys. The database service uses an internal Docker network. If the relay subnet conflicts with a local network, set `BOND_STAGE_SUBNET` to an available private subnet before startup. Keep the pilot on a trusted single-user computer. Use separately controlled backups and individual authenticated accounts for a production deployment.

## Validate and copy referenced scans

Use this workflow for an active QA batch with Dropbox paths preserved in its source records. The scan job reads only the exact referenced paths under a preexisting local directory. It cannot sign in to Dropbox, request a share link or change the original bond tracker. The additional Compose file mounts the source read-only for a single job. Keep the normal staging service on its original configuration.

1. Set `BATCH_ID` to the imported batch ID and `BOND_SCAN_ROOT` to the absolute path of the authorized source root containing the document folders. For example, the reference `/Scans/EX-001.pdf` resolves to `$BOND_SCAN_ROOT/Scans/EX-001.pdf`. Preserve the folder hierarchy and spelling. An offline export avoids sync-client downloads.
2. Build the job image and validate the link assignments. Without a source mount, `linked` counts consistent references and `verified` counts previously stored files that pass encrypted readback. A linked reference alone says nothing about file availability.

```sh
docker compose -f compose.staging.yaml build app
docker compose -f compose.staging.yaml run --rm --no-deps -T app node server/pilot-scans.mjs "$BATCH_ID"
```

3. Export the root variable and run the source check without `--apply`. Use the additional configuration only with `run`. A missing source directory fails without creating it.

```sh
export BOND_SCAN_ROOT
docker compose -f compose.staging.yaml -f compose.scan-source.yaml run --rm --no-deps -T app node server/pilot-scans.mjs "$BATCH_ID" --root /source
```

4. Compare `sourceChecked`, `ready`, `verified` and `references`. Review missing, invalid or conflicting items. Apply can attach the unambiguous portion of a batch even when other files are unavailable. Use one job at a time and keep staging edits paused during the copy.

```sh
docker compose -f compose.staging.yaml -f compose.scan-source.yaml run --rm --no-deps -T app node server/pilot-scans.mjs "$BATCH_ID" --root /source --apply
```

The importer requires a unique source ID, bond number, path and filename. The filename stem must match the bond number and any supplied source case must agree. It rejects links, files over 32 MiB, unsafe paths, conflicting attachments and repeated contents across records. It checks the PDF header and end marker. Those checks do not establish the contents of the scan or provide malware screening.

Each copied scan goes through the usual encrypted attachment vault. The job reopens it, verifies authenticated decryption and compares the bytes to the source. The staging audit links the path, document and bond. A successful full run has `verified` equal to `references` and `pending` equal to zero. Repeating a job verifies existing matches. Source changes never overwrite a document. Attaching documents blocks automatic rollback of the parent batch.

## Import PDFs saved in a signed-in browser

Use an active QA batch with up to 85 references. Each needs a server-side **Confirmed QA scan reference** event for the exact batch, bond and path. Keep session credentials in the browser. Open one bond at a time, confirm its number and linked path, then save the original PDF directly into a dedicated, private encrypted folder. Never print to PDF or change the source record.

The offline `--browser` job accepts PDFs up to 128 MiB each and processes one file at a time in memory. Web uploads, QA API transfers and regular Dropbox directory imports retain the 32 MiB limit. You can recheck stored scans of either size without the source folder.

For each filename, take the first 24 lowercase hex characters of the SHA-256 digest of the UTF-8 string `JSON.stringify([batchId, bond.id, ref])` and append `.pdf`. Use the staging bond ID and the exact stored path. The name identifies the intended bond, so verify the viewer before each save.

Set `BATCH_ID` to the pilot ID and `BOND_SCAN_ROOT` to the absolute folder path. Pause staging edits and preview with the folder mounted read-only.

```sh
export BOND_SCAN_ROOT
docker compose -f compose.staging.yaml build app
docker compose -f compose.staging.yaml -f compose.scan-source.yaml run --rm --no-deps -T app node server/pilot-scans.mjs "$BATCH_ID" --browser --root /source
```

Missing, extra, invalid, unreadable or conflicting files hold the whole batch during preflight. Keep the folder free of hidden files and unfinished downloads. Apply only when `sourceChecked` equals `references` and all error counts are zero.

```sh
docker compose -f compose.staging.yaml -f compose.scan-source.yaml run --rm --no-deps -T app node server/pilot-scans.mjs "$BATCH_ID" --browser --root /source --apply
```

Both runs record reads and issues in the staging **Audit log**. The importer decrypts each stored attachment and compares it byte for byte with the saved PDF. Confirm `verified` equals `references` and `pending` is zero before unmounting the folder.

## Retrieve scans through the QA API

This optional command is for a reconciled QA pilot of up to 85 references. Every path must already have a server-side **Confirmed QA scan reference** event for the same batch and bond. Importing a spreadsheet alone does not establish that evidence. If reconciliation is incomplete, stop and review the source records.

The host uses GET requests only. For each eligible bond it checks the file list by bond number, requires one exact path, requests a temporary link for that path and reads the PDF from an HTTPS Dropbox content host. It rejects redirects. Only the configured QA API origin receives the bearer credential. The authenticated QA response format still needs a live sample check. An unsupported response is held for review.

1. Use Node.js 22.16 or later and an approved, short-lived read-only QA API credential. Keep the credential in a regular JSON file outside the checkout, owned by the operator with permissions `0600`. Use the verified HTTPS API origin without a path. The token field contains the bearer value without the `Bearer` prefix. Do not copy browser credentials, put secrets on the command line or save a temporary Dropbox URL.

```json
{"origin":"https://qa-api.example.test","token":"REPLACE_WITH_APPROVED_READ_ONLY_TOKEN"}
```

2. Set `ACCESS_FILE` to the absolute file path and `BATCH_ID` to the active pilot ID. Build the one-off image. Check one PDF first, then run a full preview. Both checks write staging audit events without attaching files.

```sh
docker compose -f compose.staging.yaml build app
node tools/import-qa-scans.mjs "$BATCH_ID" --access-file "$ACCESS_FILE" --sample
node tools/import-qa-scans.mjs "$BATCH_ID" --access-file "$ACCESS_FILE"
```

3. Check that `sourceChecked` equals `references` and that `ready` plus `verified` covers every reference. Investigate any failures or conflicts before applying. Pause concurrent staging edits and use one importer at a time.

```sh
node tools/import-qa-scans.mjs "$BATCH_ID" --access-file "$ACCESS_FILE" --apply
docker compose -f compose.staging.yaml exec -T app node server/verify.mjs "$BATCH_ID"
```

Each run reads fresh source data. Access denials, rate limits, connection failures and exceeding the 256 MiB encrypted memory cache stop the run before any attachment is added. As in the local workflow, missing, invalid or duplicate scans can be held while other eligible files are attached. Check for zero pending files and review **Audit log** for individual outcomes. A rerun compares stored files to the source and verifies their encrypted readback.

The host passes PDF bytes through a pipe to the isolated staging job. It keeps credentials and temporary links out of the container and writes no plaintext download files. The one-off Compose override disables container logs because the pipe carries sensitive references. Use it only through the command above. Keep the host, Docker daemon and staging volumes private.
