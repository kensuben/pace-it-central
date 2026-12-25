# Production deployment

Docker Compose stack in `compose.prod.yaml`: PostgreSQL, app, three workers (`pdf-worker`, `soc-triage-worker`, `itam-sync-worker`), a one-shot `migrate` job and an optional Caddy HTTPS proxy.

> **Storage note:** single-host deployments store PDF drawings on the persistent `object_storage` Docker volume (`OBJECT_STORAGE_ALLOW_FILESYSTEM=true`, enabled by default in `compose.prod.yaml`). Multi-replica deployments require a shared/S3 object storage adapter instead.

## 1. Host prerequisites

- Patched Linux server with Docker Engine and Compose v2.
- Outbound HTTPS to `ghcr.io` (read-only token if the images are private).
- A DNS name, plus ports 80 and 443 if Caddy is used. Port 3000 binds to `APP_BIND_ADDRESS` (default `127.0.0.1`). If using an external reverse proxy (such as Nginx Proxy Manager on another host), set `APP_BIND_ADDRESS` to the host's private LAN IP, restrict port 3000 in the firewall to the proxy IP only, and disable proxy buffering for `/api/soc/alerts/stream` (SSE).

## 2. Configure

Copy the whole `deploy/` directory to the host, then:

```bash
cp env.example .env && chmod 600 .env
```

- `APP_IMAGE`, `MIGRATOR_IMAGE`, `PDF_WORKER_IMAGE`: tags from the **same commit**. The SOC and ITAM workers use the PDF worker image unless overridden.
- `POSTGRES_PASSWORD` and `DATABASE_URL` (URL-encode the password).
- `JWT_SECRET`, `ENCRYPTION_KEY`, `OBJECT_STORAGE_SIGNING_SECRET`: a separate `openssl rand -base64 48` for each. Set `ENCRYPTION_KEY` explicitly so that the session secret can be rotated on its own.
- `ALLOWED_ORIGIN`: the public origin, e.g. `https://it.example.com`.
- HTTPS: `COMPOSE_PROFILES=caddy`, `APP_DOMAIN`, `ACME_EMAIL`. The session cookie is `Secure`, so sign-in needs HTTPS.

## 3. TLS CA bundle for internal services

Keep certificate verification on. For Wazuh, GLPI, Jira or an LLM signed by a private CA:

1. Concatenate the CA certificates (PEM) into `certs/internal-ca.pem`, readable by the container users (`chmod 644`). Do not put private keys there.
2. Set `NODE_EXTRA_CA_CERTS=/certs/internal-ca.pem` in `.env`.
3. Run `docker compose --env-file .env -f compose.prod.yaml up -d` to recreate the app and workers. `certs/` is mounted read-only in the app, SOC and ITAM containers.

`WAZUH_TLS_VERIFY=false` disables verification for Wazuh; use it only for short-lived troubleshooting.

## 4. Deploy: migrate, start, seed

```bash
bash scripts/deploy.sh /absolute/path/to/deploy
```

The script pulls the images, runs `prisma migrate deploy` in the `migrate` job and starts the stack only if it succeeds, then waits for health checks.

On a **new database only**, create the first administrator. The seed also loads catalog and demo inventory data. Use the worker image (the migrator image lacks the password hashing code):

```bash
read -rs INITIAL_ADMIN_PASSWORD && export INITIAL_ADMIN_PASSWORD   # 12+ characters
docker compose --env-file .env -f compose.prod.yaml run --rm -e INITIAL_ADMIN_PASSWORD pdf-worker npm run db:seed
unset INITIAL_ADMIN_PASSWORD
```

Then sign in as `admin` and configure **Admin > Settings** (Wazuh, LLM, e-mail, webhooks) and **Admin > Integrations** (GLPI, Jira).

## 5. Verify

```bash
curl --fail http://127.0.0.1:3000/api/health/live
curl --fail http://127.0.0.1:3000/api/health/ready
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/api/assets   # expect 401
docker compose --env-file .env -f compose.prod.yaml ps
docker compose --env-file .env -f compose.prod.yaml logs --tail 50 soc-triage-worker itam-sync-worker
```

## 6. Wazuh rules and collector

Follow [`infra/wazuh/README.md`](../infra/wazuh/README.md): install the decoder and rules on the manager, validate with `wazuh-analysisd -t`, restart, then install `metrics-collector.sh` on each Ubuntu agent. Without them, rule-based metrics are simply absent.

## 7. Backup and restore

Back up before every migration and on a schedule, and copy off the host.

```bash
docker compose --env-file .env -f compose.prod.yaml exec -T postgres \
  sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > pace-$(date +%F).dump
```

Restore into an empty database (test this regularly), with the app and workers stopped:

```bash
docker compose --env-file .env -f compose.prod.yaml exec -T postgres \
  sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists' < pace-YYYY-MM-DD.dump
```

**Secrets:** integration secrets in the dump are encrypted and useless without `ENCRYPTION_KEY` (or `JWT_SECRET` when the former is empty). Keep the key in a password manager or vault, separate from the database backups.

## 8. Secret rotation

| Rotate | Effect | Procedure |
|---|---|---|
| `JWT_SECRET` (with `ENCRYPTION_KEY` set) | All users are signed out | Edit `.env`, `up -d` |
| `ENCRYPTION_KEY` | Stored integration secrets become unreadable. There is no re-encryption tool | Have every secret at hand, edit `.env`, `up -d`, then re-enter them in Admin > Settings and Integrations |
| `JWT_SECRET` while `ENCRYPTION_KEY` is empty | Both of the above | Same as `ENCRYPTION_KEY` |

## 9. Rollback

Set all image variables back to the previous approved commit and run the deploy script again. Database migrations are never downgraded automatically: confirm the old release works with the new schema, or restore the pre-deploy backup.
