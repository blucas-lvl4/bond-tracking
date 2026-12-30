# Copy existing files into Bond Services

The importer reads a locally synced folder through Node.js. Each document goes through the new Bond Services attachment API and its configured storage. The importer never requests Dropbox credentials, edits source files, deletes duplicates or accesses the legacy tracking app.

## Prepare the transfer

1. Use a local computer with Node.js 22.16 or newer. Mark the source folder available offline, let syncing finish, and keep the files stable while importing. A read of an online-only placeholder may prompt the local sync client to download it.
2. Confirm the destination is the intended **new** Bond Services instance. Load and reconcile its bond records before attaching files. For customer files, use an authenticated workspace and verify that its storage, backups and restore keys are ready. Reserve an unauthenticated demo for synthetic files.
3. Keep the manifest, exception list and any local logs private. They can identify customers. Use a protected working directory outside the synced tree and repository. Set `SOURCE` to the synced root, `PRIVATE` to that working directory and `ORIGIN` to the destination origin. Use HTTPS for remote services. Plain HTTP is accepted only for localhost, 127.0.0.1 or [::1]. Include the port if needed. Redirects and URLs containing credentials are rejected.
4. For an authenticated server, supply `BOND_IMPORT_USER` and `BOND_IMPORT_PASSWORD` through a protected environment or secret manager. Use the operator's own Staff or Administrator account for writes. Keep passwords out of shell commands and repository files. Omit both variables for an isolated local demo.

## Prepare the mapping

The [mapping tool](mapping.md) can produce a candidate manifest and an exceptions file. The output directory must be new. Review all suggested matches and resolve the exceptions before copying.

```sh
node tools/map-dropbox.mjs --root "$SOURCE" --url "$ORIGIN" --out "$PRIVATE/run-01"
```

Alternatively, create the manifest directly. It is a UTF-8 JSON array. This example uses fictional values.

```json
[
  {"path":"examples/application.pdf","bondNumber":"SYN-001"},
  {"path":"examples/receipt.pdf","bondNumber":"SYN-002","caseNumber":"EXAMPLE-02"}
]
```

Each row has a relative path, a required bond number and an optional case number. Keep identifiers as strings to preserve leading zeroes. Matching trims outer whitespace and ignores letter case. A supplied case must match the selected bond. Missing, ambiguous or conflicting assignments block the batch. Multiple distinct files can belong to one bond.

Use forward slashes, with no absolute paths, backslashes, drive letters, empty components, dot segments, colons or control characters. The filename must fit 240 characters without leading or trailing whitespace. Only regular, nonempty files up to 32 MiB are eligible. Symlinked files and directories in the path are skipped. The destination keeps the filename and content. The source directory hierarchy stays in the manifest.

## Preview

```sh
node tools/import-dropbox.mjs --root "$SOURCE" --manifest "$PRIVATE/run-01/manifest.json" --url "$ORIGIN"
```

This is the default dry run. It checks local files and reads the paginated import index starting at `GET /api/import-index?offset=0`. Pages contain the account and demo setting, bond identifiers and case numbers, and document identifiers and hashes. The importer follows each returned offset until the final page. Older attachments without a stored SHA-256 digest may be downloaded to identify duplicates. The server logs these reads. A dry run sends no POST requests. Messages refer to one-based manifest rows so the operator can investigate without printing customer filenames.

Review the summary. Correct all errors and account for skipped rows. A symlink skip leaves the linked file uncopied. A duplicate means the same bytes already appear on that bond or earlier in the batch, even under another filename. Identical files for different bonds are handled independently.

## Copy and verify

**For synthetic fixtures only**, an unauthenticated demo requires `--apply --allow-demo`. This flag ignores credentials from the environment. The operator must confirm that the source contains only synthetic files. The importer cannot determine this from file contents. Demo dry runs need no extra flag.

For the authenticated destination, use the ordinary apply command.

```sh
node tools/import-dropbox.mjs --root "$SOURCE" --manifest "$PRIVATE/run-01/manifest.json" --url "$ORIGIN" --apply
```

The importer repeats preflight before writing. A preflight error stops the entire batch before any uploads. Run one importer at a time. Uploads are sequential. Each new file is read again, compared against its preflight hash, posted, downloaded and checked against the original SHA-256 digest. Existing matches are downloaded and verified once per bond and digest on each applied run. The server records file activity under the operator's account. Additional Dropbox import events share a run ID.

A successful run exits with status 0. Check that `errors=0` and `pending=0`. The `verified` count includes existing matches. Repeated rows count toward `duplicates` without adding another verification. Review skipped symlinks separately. Reconcile the manifest with the inventory and exceptions, then spot-check documents from the corresponding bond records.

An error exits with status 1. A transfer or verification failure stops further processing. Earlier uploads remain committed. A lost response can leave a successful upload counted as pending. Resolve the cause and rerun the same manifest to verify previously stored files and finish outstanding rows. A digest mismatch requires investigation of the source and destination before continuing. A changed file with the same name creates another attachment. Preserve the source copy and private reconciliation records until the migration has been reviewed.

For tests with local synthetic fixtures and a simulated API, run `node --test tests/import.test.mjs`.
