# Capture historical records in encrypted staging

Use this offline archive for authorized read-only snapshots of the source system. It lives inside the encrypted staging database, separate from editable bonds, posted transactions and the original pilot. The archive commands do not connect to Chrome, the source application or Dropbox. A file path records a reference only. Copy and verify the original PDF separately after reconciling its source identity.

## Establish the scope

Confirm the environment, access permissions, office and status filters, stable sort order and total for the source list. A QA count only describes the records that account can see in QA. Record the scope and capture date in a non-sensitive label. Use a new archive if the scope or ordering changes. A long browser capture is not a point-in-time database export.

Build the CLI for the existing [local staging workspace](staging.md) and initialize an archive once. The total below is illustrative. Save the returned `archiveId` and use it for all subsequent batches in that scope.

```sh
docker compose -f compose.staging.yaml build app
docker compose -f compose.staging.yaml run --rm --no-deps -T app node server/archive.mjs init "QA visible records, fixed order" 1000
```

## Prepare the source rows

Use a UTF-8 JSON array. Include all required keys on every record. Preserve the authoritative source identifier, the one-based position in the full ordered list, leading zeros, original field labels and text values. Use empty strings for blank bond or case numbers. Keep every page of each historical grid in source order, with a single header row where available. Use empty arrays for absent collections. Record inaccessible tabs, truncated views, unknown counts and missing pages in `gaps`.

```json
[
  {
    "legacyId": "EXAMPLE-1",
    "ordinal": 1,
    "number": "00001",
    "caseNumber": "",
    "fields": [{"label": "Office", "value": "Example"}],
    "notes": [["Date", "Text"], ["2020-02-01", "Example entry"]],
    "ledger": [],
    "invoices": [],
    "files": ["/Example/00001.pdf"],
    "gaps": ["Invoice history unavailable"]
  }
]
```

Additional authorized JSON fields are preserved. Keep credentials, cookies, signed links, personal identification numbers and payment details out of source captures. Automated checks reject recognized credential labels and temporary URLs but cannot sanitize free text. Never put records in a command line, Git, logs or the public preview. Keep source copies and backups encrypted.

## Choose one intake method

**Existing local intake form.** On a trusted machine, use the [one-way intake](staging.md#optional-one-way-qa-intake) with the JSON format above. Run the following first command to open intake for 30 minutes. Each submission allows up to 85 rows under 16 MB of form-encoded data. Each receipt expires after an hour. Accept only receipts you just submitted. Pass their IDs to the archive command in submission order. The operational pilot's `apply` command is for a different row format. Close intake promptly with the last command.

```sh
docker compose -f compose.staging.yaml exec -T app node server/intake.mjs open
docker compose -f compose.staging.yaml run --rm --no-deps -T app node server/archive.mjs accept "$ARCHIVE_ID" "$RECEIPT"
docker compose -f compose.staging.yaml exec -T app node server/intake.mjs close
```

**Approved offline export.** Set `BATCH_FILE` to one protected JSON array in encrypted storage. Pass its contents through standard input. Exporting summary rows alone does not preserve history. Avoid submitting incomplete summaries as full snapshots.

```sh
docker compose -f compose.staging.yaml run --rm --no-deps -T app node server/archive.mjs load "$ARCHIVE_ID" < "$BATCH_FILE"
```

Both paths allow 1–500 rows and up to 32 MiB combined, with 8 MiB per snapshot. Split batches between records. If a single record exceeds the limit, retain its full source in protected storage for review. Never truncate fields to fit. Invalid batches fail as a unit and leave unexpired receipts available. Successful commands atomically commit the snapshots, progress counters, audit event and receipt consumption.

## Reconcile and resume

```sh
docker compose -f compose.staging.yaml run --rm --no-deps -T app node server/archive.mjs status "$ARCHIVE_ID"
```

- `captured` counts distinct accepted records. `remaining` is the difference from the expected total. `nextOrdinal` is the first missing position or null when every position is filled.
- `notes`, `ledger` and `invoices` count supplied rows including headers. `files` counts references. `gaps` counts records reporting at least one gap.
- Identical replays do not increase progress. A repeated source ID or position with changed data is stored separately for review. A changed field order, historical row order or text value changes the snapshot digest. Original snapshots cannot be overwritten through this workflow.
- Exit code 0 means the command succeeded. Code 1 indicates a rejected command. Code 2 means conflicting versions were preserved and the valid rows committed. The `held` count is cumulative. Inspect and reconcile discrepancies in protected staging before promotion, including gaps, missing pages and any change in source totals.

A complete row count alone cannot establish full history, document coverage, balance reconciliation or production readiness. Preserve the original workspace until an independent comparison is complete.

### Compare a QA archive with the pilot

From the repository root, set `ARCHIVE_ID` to the UUID from the local status report. Run the following comparison only for an archive from the same QA environment as the pilot.

```sh
docker compose -f compose.staging.yaml run --rm --no-deps -T \
  --volume "$PWD/tools/reconcile-archive.mjs:/opt/bonds/tools/reconcile-archive.mjs:ro" \
  app node tools/reconcile-archive.mjs "$ARCHIVE_ID"
```

The tool checks the saved counters, compares source IDs case-insensitively using SQLite NOCASE and records an aggregate audit event. It uses only active QA pilot bonds and the accepted version of each archive snapshot. No customer fields, filenames or source IDs are printed. It never fetches, copies or attaches files.

- `distinctSourceIds` counts the union of the two sets, subtracting `overlap` once. Review any `numberDifferences` on shared IDs.
- `uniquePdfLinks` counts distinct source ID and PDF path pairs. `distinctPdfPaths` counts distinct full paths. A repeated link on one record differs from a path shared between records.
- `sharedPdfPaths` counts archive PDF paths associated with more than one source ID across the two sets. `linksNeedingReview` counts the affected archive links. Check these manually before attaching documents.
- `unsharedPilotLinks` counts matching ID and path pairs with no known conflicting ID. It cannot establish that the PDF bytes were imported. Use staging scan verification for that check.

The comparison preserves path spelling and uses exact strings. Reconcile aliases, capitalization, renamed folders and non-PDF references separately. Missing files or inaccessible history still require source review.
