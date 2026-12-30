# Temporary internet preview

This Compose project publishes fictional sample data through a TLS proxy. The Node service only has an internal network and its own encrypted volume. It has no access to local staging, the private deployment, the migration archive or any customer files. It requires a separate key and at least one expiring Viewer account. Signed-in users can inspect reports and simulated workflows. Only audit events can be written.

## Provision

1. Use a dedicated host with Docker Compose, an approved DNS record and inbound TCP ports 80 and 443. Check existing web services before binding either port. Use an exact, validated hostname in `PREVIEW_HOST`. The proxy manages TLS using [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https). For a temporary public IPv4 endpoint only, set the host to its verified address and `PREVIEW_TLS_MODE=shortlived_ip` to request the [short-lived ACME certificate profile](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability). Leave the mode unset for a DNS name. Never bypass certificate warnings.
2. Generate an independent, random 32-byte key with `openssl rand -hex 32`. Store only the resulting 64 hexadecimal characters and an optional final newline in a protected file. Keep all secret files outside the checkout. Never reuse a staging or production key.
3. Create a new Viewer file from a password manager or secure prompt. Pipe a random password of 20–256 printable ASCII characters without spaces to the helper. Its arguments are a unique username, an absolute path for a new verifier file and a lifetime of 1–30 days. It emits only the username and UTC expiry. Save the password in a password manager. Use a different account for each person.

```sh
node tools/create-viewer.mjs viewer "$PREVIEW_USERS_FILE" 7
```

The helper requires redirected input and refuses to overwrite an existing file. Give the container user (UID 1000 in the supplied image) read access only to the key and verifier, inside an operator-controlled directory. Set `PREVIEW_KEY_FILE` and `PREVIEW_USERS_FILE` to the absolute paths. Never put the password in an environment file, shell argument, Git, logs or an image.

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

The first two requests should return 401. The last command prompts for the password and should succeed. Check that HTTP redirects to HTTPS and the app displays sample data, a Viewer role and no write controls. Staging, intake, document and migration routes remain unavailable. Never send a password to the HTTP endpoint.

## End or rotate access

HTTP Basic credentials can be cached by the browser. Use a private window and close all private windows when finished. Credentials expire on each request, including previously verified accounts. To revoke earlier, replace the mounted viewer file and recreate the app and proxy with `docker compose -f compose.preview.yaml up -d --force-recreate --wait`. Use `docker compose -f compose.preview.yaml down` to stop the site while preserving its volumes. Use organizational sign-in and individual access policies before any real customer-data deployment.
