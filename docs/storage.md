# Operating a private Bond Services workspace

The default demo is for synthetic records. Use the private configuration below for staging, and complete the [readiness checklist](workflows.md) before a production migration.

## Keys and identity

The private service expects two read-only secret files outside this repository. Mount files that the container's non-root Node user can read. Restrict access on the host. Never put their contents in Compose, a shell history entry or a build argument.

- `BOND_KEY_FILE` points to a file containing exactly 32 cryptographically random bytes encoded as 64 hexadecimal characters. Provision a unique key per deployment. Keep a separate protected recovery copy in a secret manager. The application cannot reconstruct a missing key.
- `BOND_USERS_FILE` points to a JSON array of accounts. Each account has a unique `id`, a display `name`, a `role` and a password `hash`. Roles are `Administrator`, `Staff` and `Viewer`. The first two can write. Viewers can read, download and export across offices. Office selection is a filter. It does not enforce access restrictions.

For a new deployment on a POSIX host, set the two variables to fresh absolute paths inside a protected directory and export them in the shell. One way to generate the key is shown below. The exclusive write fails if the target exists.

```sh
node --input-type=module -e "import {randomBytes} from 'node:crypto'; import {writeFileSync} from 'node:fs'; writeFileSync(process.env.BOND_KEY_FILE,randomBytes(32).toString('hex'),{flag:'wx',mode:0o600})"
```

Pipe each operator's password from a protected prompt or secret manager to `node server/hash.mjs`. The helper requires at least 12 characters and returns a salted scrypt verifier. Paste only the verifier into the corresponding account entry. This is an example of the file shape.

```json
[
  {
    "id": "operator-01",
    "name": "Example Operator",
    "role": "Staff",
    "hash": "<replace with the complete output from the hash helper>"
  }
]
```

Launch with the secret paths exported. The private workspace starts empty. It fails startup on missing configuration or an unreadable database key.

```sh
docker compose -f compose.private.yaml up --build -d --wait
docker compose -f compose.private.yaml ps
```

The service listens on [loopback port 4288](http://127.0.0.1:4288) and uses browser HTTP Basic authentication. Keep it private. Terminate HTTPS at a trusted proxy for any non-loopback connection, including uploads and phone use. Preserve the Authorization header, disable request-body logging and plaintext body spooling, and accommodate up to 44 MiB of JSON for a 32 MiB scan. Browsers may cache Basic credentials. Use individual accounts and separate profiles. Recreate the container after changing mounted account files. Replace Basic authentication with the organization's identity and sign-out controls before broader use.

The demo and authenticated deployment have distinct database names, derived keys and object namespaces. Outside Docker, omitting `BOND_USERS_FILE` enables demo mode. The desktop demo key lives in the ignored `.secrets/` directory. The Docker demo key lives in its own named volume. Neither is a substitute for a managed production secret.

## What happens when a user attaches a scan

1. The API checks the account, bond ID, filename, size and content. A duplicate SHA-256 digest on the same bond is rejected.
2. The service derives domain-separated database and document keys from the deployment secret. It encrypts the scan in memory using AES-256-GCM with a new file salt and IV. It binds the ciphertext to the deployment scope, bond, attachment, original filename, byte count and digest. See the [Node cryptography API](https://nodejs.org/docs/latest-v22.x/api/crypto.html).
3. Only encrypted bytes go to the object store. The object key is `objects/<scope>/<opaque bond identifier>/<opaque file identifier>.bsv`. Filenames and customer names do not appear in those paths.
4. After the write succeeds, the database commits attachment metadata and the upload event together. A failed commit attempts to remove the new unlinked object. A process crash can leave an orphan. Reconcile before removing anything.
5. A download goes through the app. It authenticates the account in private mode, retrieves and verifies the file, records the download and returns an attachment with no-store headers. The user receives the original file. Protect downloads, printouts, CSV exports and migration manifests separately.

The database, including filenames, audit entries and contact information, uses SQLite3 Multiple Ciphers in ChaCha20 mode. SQLite temporary storage is in memory. The tests exercise restart, wrong-key failure, database and WAL contents, altered metadata and damaged ciphertext. Encryption at rest cannot protect data from a compromised running service or a user with export permission.

## Choose a document store

**Local disk** is the default. The private records volume holds both SQLite and the `objects/` tree. This is a simple first deployment for a single server.

**Private S3-compatible storage** is the preferred deployment for a large scan archive. It separates file capacity, backup and retention from the application server. Set `BOND_S3_BUCKET` and `BOND_S3_REGION` together. For a compatible provider, also set `BOND_S3_ENDPOINT` to a credential-free HTTPS endpoint. Custom endpoints use path-style addressing. The client requires conditional object creation and a response content length. See [S3 PutObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html) and [S3 encryption](https://docs.aws.amazon.com/AmazonS3/latest/userguide/UsingEncryption.html).

Provision the bucket separately. Block public access and enable versioning, retention policies and provider-side encryption as appropriate. Give the container an AWS SDK workload identity limited to the intended object prefix. It needs get and put permissions, plus delete for compensating cleanup after a failed metadata transaction. For a non-AWS provider, supply the SDK credential chain through a deployment-specific secret mount. No credentials or cloud resources ship with this project. Test the target provider in staging. The automated tests exercise SDK commands with a simulated provider.

Choose the endpoint before import. Changing settings does not move existing objects. To move from disk to S3, pause writes, take a coordinated backup, copy ciphertext preserving the complete object paths, switch the settings with the same key and verify reads before resuming. Keep the original backup.

## Backup and recovery

Pause writes and stop the service before a cold snapshot. Back up the full records volume including database sidecars and, for S3, retain a consistent snapshot or version inventory of the object prefix. Keep the recovery key and user directory separately protected. Restore into an isolated environment, check the audit sequence, test representative downloads and reconcile counts and file hashes before reopening access. Never replace a lost key with a new one for an existing database. Key rotation for existing files requires a controlled re-encryption migration.
