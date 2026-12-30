# Match local Dropbox files to Bond Services records

Run this inventory before the [attachment import](dropbox.md). It reads names and file sizes from a local source tree and writes a candidate manifest plus an exception report. It does not open document contents, change the source, access the Dropbox API or upload files. With an app URL, the destination records the index reads in its audit log.

## Prepare a private run

Use Node.js 22.16 or later on the computer holding the synced files. Select the folder **above** the bond directories. Make it available offline, let sync finish and keep the tree stable. The results cover only entries visible to this computer. Select a dedicated document folder and review it for credentials, unrelated customer materials and other private files.

Set `SOURCE` to the source directory, `PRIVATE` to an existing protected folder outside the source and repository, and `ORIGIN` to the intended **new** Bond Services instance. Keep the exports, manifest and report private. The report includes relative paths and the manifest identifies bonds and cases. Within this project the tool permits output only under the ignored `.secrets/` directory. It creates a new run directory with mode 0700 and files with mode 0600 on POSIX filesystems. Choose a fresh run name every time.

## Use the destination's bond index

First load and reconcile the intended bond records. Set `BOND_IMPORT_USER` and `BOND_IMPORT_PASSWORD` through a protected environment for an authenticated destination. Use HTTPS for remote services. HTTP works only for loopback development. A viewer account is sufficient for inventory if the server permits import index reads.

```sh
node tools/map-dropbox.mjs --root "$SOURCE" --url "$ORIGIN" --out "$PRIVATE/run-01"
```

The tool requests pages from `GET /api/import-index` using the same client as the importer. It does not write the workspace response to disk. Keep credentials out of the URL and command line.

## Use an offline list instead

Supply `--bonds` in place of `--url` for a fully offline run. Use a UTF-8 JSON array or a JSON object with a `bonds` array from the new application. Each bond needs a unique string ID and a string number. Keep leading zeros. Records with a blank number cannot receive a document through the importer. These examples use synthetic data.

```json
[
  {"id":"example-1","number":"SYN-001","caseNumber":"EX-01"},
  {"id":"example-2","number":"002","caseNumber":"EX-02"}
]
```

If an existing export identifies each file's bond, pass it as `--links` in either mode. Convert the links to this exact structure. Paths are relative to the source, preserve spelling and case, and use forward slashes. The case number is optional. Keep both JSON inputs outside the source directory.

```json
[
  {"path":"legacy/receipt-123.pdf","bondNumber":"SYN-001","caseNumber":"EX-01"},
  {"path":"scans/order-456.pdf","bondNumber":"002"}
]
```

```sh
node tools/map-dropbox.mjs --root "$SOURCE" --bonds "$PRIVATE/bonds.json" \
  --links "$PRIVATE/links.json" --out "$PRIVATE/run-02"
```

## Check assignments before importing

An explicit link takes priority. A supplied case number must match and can disambiguate a repeated bond number. A bad or contradictory link holds the file for review. Without a link, a complete folder name below the source root or the filename minus its final extension must equal a single bond number. Matching trims outer whitespace and ignores letter case. A filename such as `SYN-001.pdf` qualifies. A filename such as `SYN-001 renewal.pdf` needs an exact parent folder or an explicit link. Different recognized numbers in the path, filename or link always cause an exception.

- `manifest.json` contains the candidate rows accepted by the [importer](dropbox.md). Review assignments against the original index, including numeric folder names that might represent years or client IDs.
- `exceptions.json` contains `exceptions` and `summary`. Each exception gives the path and reason, plus bytes or a filesystem error code when available. A missing link target, unsupported path, read error, conflicting assignment or unresolved document needs review. Correct the export or stage a separate reviewed copy and run the inventory again.
- The summary counts regular files and logical bytes. Check that `mapped + unmapped = files` and `mappedBytes + unmappedBytes = bytes`. Counts exclude the contents of unreadable or skipped directories. Symbolic links, missing exported paths and directory issues can raise the exception count above the unmapped file count.
- Files must be nonempty and at most 32 MiB. Hard links, symbolic links, common secret names such as `.env` and `.secrets`, and system metadata such as `.dropbox.cache` are held out. The mapper never follows symlinks in the source. An exception for a protected directory represents its whole subtree.

Exit status 0 means the traversal finished without exceptions. Status 2 means the output needs reconciliation. Status 1 means the run failed. Discard partial output from failed runs. The importer reads only the manifest, so it cannot tell whether exceptions were resolved. After reviewing both files, continue with the [dry run and verification steps](dropbox.md#preview).

Run the synthetic inventory tests with `node --test tests/map.test.mjs`.
