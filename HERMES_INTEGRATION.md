# Hermes Agent integration — deployment readiness

Assessment date: 2025-12-03 (deployment-ready for Hermes Docker + Hostinger). This guide integrates **social-publish** with a self-hosted **Hermes Agent** on Docker (Hostinger VPS). It does not enable live LinkedIn publishing by itself.

**Related docs:** [docs/hermes-mcp-integration.md](./docs/hermes-mcp-integration.md) · [docs/DEPLOY-HOSTINGER.md](./docs/DEPLOY-HOSTINGER.md)

---

## 1. Current application architecture

Monorepo (npm workspaces, Node **≥ 22**, TypeScript strict):

```text
┌──────────────────────────────────────────────────────────────────────┐
│ Docker network: content-network (external, shared with Hermes)       │
│  ┌─────────────────────┐      ┌──────────────────────────────────┐ │
│  │ Hermes container      │      │ publish-api (container_name)      │ │
│  │  volume: mcp-runtime  │      │  :8090 on content-network       │ │
│  │  (read-only)          │──────│  127.0.0.1:8090 on host (proxy)  │ │
│  │  stdio → publish-mcp  │ HTTP │  /v1/internal/*  (MCP_SERVICE)   │ │
│  └─────────────────────┘      └───────────────┬──────────────────┘ │
└─────────────────────────────────────────────────┼────────────────────┘
                                                  │ social-publish-internal
                                                  ▼
                                    ┌─────────────────────────┐
                                    │ PostgreSQL 16 (private) │
                                    └─────────────────────────┘

Filesystem: MEDIA_ROOT (./data/media bind mount) — media bytes, not in DB
```

Hermes spawns **stdio MCP** from the **mcp-runtime bundle** (no LinkedIn/DB/approval secrets on disk). Runtime env: `MCP_SERVICE_TOKEN`, `PUBLISH_API_URL=http://publish-api:8090`.

| Package / app | Role |
|---------------|------|
| `apps/publish-api` | HTTP API, approval UI, LinkedIn adapter wiring |
| `apps/publish-mcp` | Thin MCP stdio server; proxies to publish-api |
| `packages/contracts` | Zod schemas for MCP tools and HTTP bodies |
| `packages/core` | Draft, approval, media, publication domain services |
| `packages/db` | Prisma schema + migrations |
| `packages/platform-adapters` | LinkedIn text publish (`POST /v2/ugcPosts`) |

**Control plane vs data plane:** Hermes only talks to **publish-mcp** (stdio). **LinkedIn tokens** and **live publish** live on **publish-api** only.

---

## 2. Implemented features and pending features

### Implemented (verified in source)

| Area | Status |
|------|--------|
| Draft create/update (versioned) | ✓ |
| Draft preview (text + attached media metadata) | ✓ |
| Attach media (filesystem under `MEDIA_ROOT`, DB metadata + fingerprint) | ✓ |
| Human approval + publication authorization (TTL, `allow_mcp_trigger` default **false**) | ✓ |
| Publication jobs (idempotency, duplicate window, dry-run vs live gate) | ✓ |
| LinkedIn **text-only** publish via UGC (`shareMediaCategory: NONE`) | ✓ when `LIVE_PUBLISH_ENABLED=true` + token |
| LinkedIn dry-run when `LIVE_PUBLISH_ENABLED=false` | ✓ |
| MCP tools (8) proxying to `/v1/internal/*` | ✓ |
| Admin bootstrap `POST /v1/admin/platform-accounts` (`ADMIN_API_TOKEN`) | ✓ |
| Reject publication when draft has media attachments (`MEDIA_PUBLISH_NOT_SUPPORTED`) | ✓ |
| `content-network` + private Postgres network (Hostinger compose) | ✓ |
| MCP runtime bundle (`npm run build:mcp-runtime` / Docker export) | ✓ |
| API `/ready` → **503** when DB down; compose healthcheck | ✓ |
| Separate `ADMIN_API_TOKEN` / `MCP_SERVICE_TOKEN` / `APPROVAL_API_KEY` | ✓ |
| Postgres credentials via `POSTGRES_*` env (not hardcoded) | ✓ |
| Integration tests (approval, MCP gate, duplicate, media, version) | ✓ |
| Docker: `postgres` + `publish-api` (`docker/compose.yml`, `docker-compose.hostinger.yml`) | ✓ |
| Vitest: config, hash, LinkedIn client/ugc-post unit tests | ✓ |

### Pending / not implemented

| Area | Notes |
|------|--------|
| **Instagram / Medium** | Enum in Prisma + `PlatformSchema`; MCP `CreateDraftInput` is `platform: "linkedin"` only; no adapters |
| **Image / video publish to LinkedIn** | `PlatformAdapter` interface declares capabilities; only `LinkedInAdapter.publishText` exists; UGC body always `shareMediaCategory: "NONE"` |
| **Media in live posts** | Attach + approval fingerprint supported; **publish rejected** until image/video adapter ships |
| **`CREDENTIALS_ENCRYPTION_KEY`** | Present in `.env.example` only — **not** loaded in `loadConfig()` |
| Per-account OAuth / token storage | Single `LINKEDIN_ACCESS_TOKEN` on API |
| `preflight` job status | Enum value unused in services |
| Publication list **cursor** pagination | `next_cursor` always `null` |
| MCP over HTTP (SSE / Streamable HTTP) | Not present |
| `publish-mcp` as API sidecar container | Not used — read-only bundle mount in Hermes |
| Auto-migrate on container start | Migrations are manual (`prisma migrate deploy`) |
| Rate limiting / RBAC beyond two static bearer tokens | Not present |

---

## 3. MCP server implementation details

- **Location:** `apps/publish-mcp/src/index.ts` → build output `apps/publish-mcp/dist/index.js`
- **SDK:** `@modelcontextprotocol/sdk` (`McpServer` + `StdioServerTransport`)
- **Server identity:** `name: "social-publish"`, `version: "0.1.0"`
- **Pattern:** Each tool validates args with Zod from `@social-publish/contracts`, then `fetch()`es publish-api with `Authorization: Bearer ${MCP_SERVICE_TOKEN}`
- **Startup:** Exits with code 1 if `MCP_SERVICE_TOKEN` is unset
- **Default API base:** `PUBLISH_API_URL` or `http://127.0.0.1:8090`
- **Tool annotations:** `readOnlyHint` on read tools; `destructiveHint: true` on `request_publication`
- **Hermes parallelism:** `supports_parallel_tool_calls: false` recommended (see §13)
- **API errors:** Failed publish-api calls surface as tool results with `isError: true` and JSON `{ error: { http_status, code, message, retryable } }` (no credentials or `Authorization` headers). Example: `AUTHORIZATION_REQUIRED` preserves **HTTP 412**, not a generic 500.

### Domain error mapping (`publish-api`)

- **Envelope:** `{ "error": { "code", "message", "details?" }, "correlation_id" }` on non-2xx responses.
- **Bootstrap order:** `registerAppErrorHandler` runs in `apps/publish-api/src/app.ts` **before** route registration and **before** `@fastify/static`. If routes (or `@fastify/static`) are registered first and `setErrorHandler` runs last, Fastify keeps the default handler for API routes — domain errors such as `AUTHORIZATION_REQUIRED` incorrectly become **HTTP 500** with `API_ERROR` / `retryable: true` in MCP (regression fixed post-`4298fb2`).
- **Recognition:** `isAppError` in `@social-publish/core` maps `AppError` by shape as well as `instanceof` (defense in depth).

---

## 4. Supported MCP transport

| Transport | Supported |
|-----------|-----------|
| **stdio** | **Yes** (only transport implemented) |
| **SSE** | No |
| **Streamable HTTP** | No |

There is **no network MCP listener**. Hermes (or MCP Inspector) must **spawn** the Node process and speak JSON-RPC over stdin/stdout.

---

## 5. MCP endpoint URL and port

| Component | URL / port |
|-----------|------------|
| MCP | **N/A** — stdio child process, not HTTP |
| publish-api (from Hermes on `content-network`) | **`http://publish-api:8090`** |
| publish-api (host / reverse proxy) | **`http://127.0.0.1:8090`** |
| Hostinger compose binding | **`127.0.0.1:8090:8090`** (host only; not on `content-network` port publish) |
| Local dev compose | **`0.0.0.0:8090`** via `docker/compose.yml` |

Hermes `PUBLISH_API_URL` must reach publish-api from **where publish-mcp runs** (see §14).

---

## 6. Registered MCP tools and input schemas

All tools return MCP content: `{ type: "text", text: <JSON string of API response> }`.

### `create_draft`

Create LinkedIn draft version 1.

| Field | Type | Required | Constraints |
|-------|------|----------|-------------|
| `platform` | string | yes | literal `"linkedin"` |
| `destination_account_id` | string (UUID) | yes | |
| `body_text` | string | yes | 1–30000 chars |
| `content_session_id` | string (UUID) | no | |
| `metadata` | record string→string | no | |
| `client_request_id` | string | no | max 128 |

### `update_draft`

| Field | Type | Required | Constraints |
|-------|------|----------|-------------|
| `draft_id` | UUID | yes | |
| `expected_version` | integer | no | positive |
| `body_text` | string | yes | 1–30000 |

### `preview_draft`

| Field | Type | Required |
|-------|------|----------|
| `draft_id` | UUID | yes |
| `version` | integer | no (defaults to latest) |

### `attach_media`

| Field | Type | Required | Constraints |
|-------|------|----------|-------------|
| `draft_id` | UUID | yes | |
| `attachments` | array | yes | 1–20 items |
| `attachments[].storage_key` | string | yes | min 1; path relative to `MEDIA_ROOT` |
| `attachments[].sha256` | string | yes | 64-char hex |
| `attachments[].mime_type` | string | yes | |
| `attachments[].sort_order` | integer | yes | ≥ 0 |

### `get_draft_status`

| Field | Type | Required |
|-------|------|----------|
| `draft_id` | UUID | yes |

### `request_publication`

| Field | Type | Required | Constraints |
|-------|------|----------|-------------|
| `draft_id` | UUID | yes | |
| `version` | integer | yes | positive |
| `client_request_id` | string | yes | 8–128 chars (idempotency key) |

Requires active approval + authorization; MCP path also requires `allow_mcp_trigger=true` on authorization.

### `get_publication_status`

| Field | Type | Required |
|-------|------|----------|
| `publication_job_id` | UUID | yes |

### `list_publications`

| Field | Type | Required | Default |
|-------|------|----------|---------|
| `draft_id` | UUID | no | |
| `destination_account_id` | UUID | no | |
| `limit` | integer | no | 20 (1–50) |
| `cursor` | string | no | (ignored server-side today) |

**HTTP mapping:** see `apps/publish-api/src/routes/internal.ts`.

---

## 7. Required environment variables

Never commit real secrets. Placeholder names only.

### publish-api (Docker `.env` or compose `environment`)

| Variable | Required | Purpose |
|----------|----------|---------|
| `NODE_ENV` | recommended | `production` in Docker |
| `PORT` | no | Default **8090** |
| `POSTGRES_USER` | **yes** (Hostinger) | Postgres superuser name |
| `POSTGRES_PASSWORD` | **yes** (Hostinger) | Postgres password |
| `POSTGRES_DB` | **yes** (Hostinger) | Database name |
| `DATABASE_URL` | **yes** | Built from `POSTGRES_*` in compose for container |
| `MCP_SERVICE_TOKEN` | **yes** | Bearer for `/v1/internal/*` (min 16 chars) |
| `ADMIN_API_TOKEN` | **yes** | Bearer for `/v1/admin/*` only (min 16 chars) |
| `APPROVAL_API_KEY` | **yes** | Bearer for `/v1/approval/*` (min 16 chars) |
| `LIVE_PUBLISH_ENABLED` | no | `true` / `false`; default **false** |
| `DUPLICATE_WINDOW_DAYS` | no | Default **30** |
| `MEDIA_ROOT` | no | Default `./data/media`; Docker uses `/data/media` |
| `LINKEDIN_ACCESS_TOKEN` | for live | OAuth access token; **API only** |
| `LINKEDIN_MEMBER_NETWORK_VISIBILITY` | no | `CONNECTIONS` or `PUBLIC`; default `CONNECTIONS` |

### publish-mcp (Hermes `mcp_servers.social-publish.env`)

| Variable | Required | Purpose |
|----------|----------|---------|
| `MCP_SERVICE_TOKEN` | **yes** | Must match publish-api |
| `PUBLISH_API_URL` | **yes** in Hermes | **`http://publish-api:8090`** when Hermes shares `content-network` |

**MCP runtime bundle** must not ship `.env` files or `LINKEDIN_ACCESS_TOKEN`, `DATABASE_URL`, `APPROVAL_API_KEY`, or `ADMIN_API_TOKEN`. Only Hermes-injected `MCP_SERVICE_TOKEN` at process start.

### Unused in code (do not rely on)

| Variable | Note |
|----------|------|
| `CREDENTIALS_ENCRYPTION_KEY` | In `.env.example` only; not read by `loadConfig()` |

### Hermes-side

| Variable | Purpose |
|----------|---------|
| `PUBLISH_MCP_SERVICE_TOKEN` | Referenced from Hermes config as `${env:PUBLISH_MCP_SERVICE_TOKEN}` |

**Do not** put `LINKEDIN_ACCESS_TOKEN` in Hermes or publish-mcp env.

---

## 8. Database and persistent storage

### PostgreSQL

- **Engine:** PostgreSQL 16 (Alpine image in compose)
- **Credentials:** set `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` in `.env` (no hardcoded production password in compose)
- **Volume:** `social_publish_pg` → `/var/lib/postgresql/data`
- **Migrations:** `packages/db/prisma/migrations/20251203150000_init/`
- **Apply in production:**

```bash
docker compose -f docker-compose.hostinger.yml exec publish-api \
  npx prisma migrate deploy --schema=packages/db/prisma/schema.prisma
```

### Application data

| Store | Content |
|-------|---------|
| Postgres | Drafts, versions, approvals, authorizations, publication jobs, platform accounts, media **metadata** |
| `MEDIA_ROOT` volume | Binary files referenced by `storage_key` (e.g. `./data/media` on host, bind-mounted into API container) |

Back up: Postgres volume + `data/media` directory.

---

## 9. Dockerfile and Docker Compose readiness

### `docker/Dockerfile.api`

- Base `node:22-bookworm-slim` (+ `curl` for `/ready` healthchecks)
- Copies `tsconfig.base.json`, all `packages/*`, `apps/publish-api`, and minimal `apps/publish-mcp` (workspace `npm ci` only)
- Runs `npm ci` → `npm run db:generate` → **dependency-ordered** `npm run build:packages` → `npm run build -w @social-publish/publish-api`
- **CMD:** `node apps/publish-api/dist/main.js`

Root `npm run build` compiles packages before apps (`contracts` → `platform-adapters` → `db` → `core` → `publish-api` / `publish-mcp`). Docker does not use `npm run build --workspaces --if-present` (alphabetical order breaks TypeScript resolution).

### `docker/Dockerfile.mcp-runtime`

- Multi-stage build → Linux bundle under `mcp-runtime-bundle/` (BuildKit local export)
- Copies `tsconfig.base.json`, all `packages/*`, full `apps/publish-mcp`, minimal `apps/publish-api` manifest (workspace install)
- `npm ci` → `npm run build -w @social-publish/contracts -w @social-publish/publish-mcp` → `assemble-mcp-runtime.mjs`
- Contains `apps/publish-mcp/dist`, `packages/contracts/dist`, production `node_modules` (Linux)
- **No** API secrets on disk

### `docker/compose.yml` (local)

- `postgres` + `publish-api`
- Postgres published on **5433**
- API on **8090** (all interfaces)
- Default dev tokens if env unset

### `docker-compose.hostinger.yml` (VPS)

- **`content-network`** (external) — attach Hermes + `publish-api`
- **`social-publish-internal`** — Postgres + `publish-api` DB traffic only
- `container_name: publish-api` — stable DNS on `content-network`
- Postgres **not** published to host
- API **`127.0.0.1:8090:8090`** on host; **`publish-api:8090`** on `content-network`
- Requires `POSTGRES_*`, `MCP_SERVICE_TOKEN`, `ADMIN_API_TOKEN`, `APPROVAL_API_KEY` in `.env`
- **`healthcheck`** on `publish-api` hitting `/ready`

### Readiness checklist

| Item | Ready? |
|------|--------|
| API image builds (ordered TS + `tsconfig.base.json` in image) | Yes (after `build:packages` fix) |
| Postgres healthcheck | Yes |
| API healthcheck in compose | Yes |
| MCP runtime bundle (Linux) | `npm run build:mcp-runtime:linux` |
| Migrations automated | No — manual exec required |
| `publish-mcp` in API image | No (read-only bundle in Hermes) |

---

## 10. Health check endpoints

| Route | Behavior | HTTP status on failure |
|-------|----------|------------------------|
| `GET /health` | `{ "ok": true }` | Always 200 |
| `GET /ready` | Runs `SELECT 1` via Prisma | **503** with `{ "ok": false }` when DB unavailable |

Docker Compose `healthcheck` uses `curl -fsS http://127.0.0.1:8090/ready`.

Example:

```bash
curl -s http://127.0.0.1:8090/health
curl -s http://127.0.0.1:8090/ready
```

---

## 11. Local MCP testing commands

**Prerequisites:** Postgres up, migrations applied, `npm run build`, publish-api running (`npm run dev:api` or Docker), tokens set.

### A. MCP Inspector (stdio)

```bash
# From repo root
export MCP_SERVICE_TOKEN="<same-as-api>"
export PUBLISH_API_URL="http://127.0.0.1:8090"

npm run build -w @social-publish/publish-mcp
npx @modelcontextprotocol/inspector node apps/publish-mcp/dist/index.js
```

Windows PowerShell:

```powershell
$env:MCP_SERVICE_TOKEN="<same-as-api>"
$env:PUBLISH_API_URL="http://127.0.0.1:8090"
npm run build -w @social-publish/publish-mcp
npx @modelcontextprotocol/inspector node apps/publish-mcp/dist/index.js
```

### B. Direct HTTP (bypass MCP)

```bash
curl -s http://127.0.0.1:8090/health
curl -s -X POST http://127.0.0.1:8090/v1/admin/platform-accounts \
  -H "Authorization: Bearer $ADMIN_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"platform":"linkedin","account_key":"my-key","display_name":"My Profile"}'
```

### C. Dev MCP process (no inspector)

```bash
npm run dev:mcp
# Requires MCP_SERVICE_TOKEN in environment; blocks on stdio
```

**Safety:** Keep `LIVE_PUBLISH_ENABLED=false` for local tests. Tests in repo do not call live LinkedIn.

### D. Build MCP runtime bundle (Linux, for Hermes volume)

On the VPS (or any Linux host with Docker BuildKit):

```bash
cd /opt/social-publish
docker network create content-network   # skip if Hermes already created it
npm run build:mcp-runtime:linux
# Output: ./mcp-runtime-bundle/  (gitignored)
```

On Linux without Docker export, after `npm run build`:

```bash
npm run build:mcp-runtime
```

Mount in Hermes (read-only), e.g. `-v /opt/social-publish/mcp-runtime-bundle:/mcp/social-publish:ro`

Hermes must provide **Node 22+** on `PATH` to run `node apps/publish-mcp/dist/index.js`.

---

## 12. Production deployment commands (Hostinger VPS)

Assumes Ubuntu + Docker, repo at `/opt/social-publish`, **existing Hermes container** on `content-network`.

```bash
# 0. Shared network (create once; Hermes must already use content-network)
docker network create content-network 2>/dev/null || true

# 1. Clone API stack
mkdir -p /opt/social-publish && cd /opt/social-publish
git clone YOUR_REPO_URL .
cp .env.example .env
# Edit: POSTGRES_*, MCP_SERVICE_TOKEN, ADMIN_API_TOKEN, APPROVAL_API_KEY, LIVE_PUBLISH_ENABLED=false
mkdir -p data/media

# 2. (Optional) Validate monorepo build on the VPS before Docker
npm ci
npm run db:generate
npm run build
npm test

# 3. Build MCP bundle for Hermes mount (Linux node_modules; does not include API secrets)
npm run build:mcp-runtime:linux

# 4. Start API + Postgres (image runs db:generate + ordered TypeScript build)
docker compose -f docker-compose.hostinger.yml up -d --build

# 5. Migrations (required after each deploy that changes schema)
docker compose -f docker-compose.hostinger.yml exec publish-api \
  npx prisma migrate deploy --schema=packages/db/prisma/schema.prisma

# 6. Verify (host)
curl -fsS http://127.0.0.1:8090/health
curl -fsS http://127.0.0.1:8090/ready

# 7. Verify from Hermes network namespace (optional)
docker run --rm --network content-network curlimages/curl:8.5.0 \
  -fsS http://publish-api:8090/ready

# 8. Domain error probe — unauthorized publication must be HTTP 412 (not 500)
# Use a draft that has approval but no active publication authorization (typical pre-authorize state).
curl -sS -w "\nHTTP_STATUS:%{http_code}\n" -X POST http://127.0.0.1:8090/v1/internal/publications \
  -H "Authorization: Bearer ${MCP_SERVICE_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{"draft_id":"YOUR_DRAFT_UUID","version":1,"client_request_id":"deploy-probe-01"}'
# Expect: HTTP_STATUS:412 and {"error":{"code":"AUTHORIZATION_REQUIRED","message":"Publication authorization required"},...}
```

### Hermes volume mount (do not change Hermes image — only add mount + MCP config)

```yaml
volumes:
  - /opt/social-publish/mcp-runtime-bundle:/mcp/social-publish:ro
```

Re-build bundle after upgrades: `npm run build:mcp-runtime:linux` on VPS, restart Hermes MCP reload.

**HTTPS (approval UI from phone/laptop):** Reverse proxy (Caddy/Nginx) on 443 → `127.0.0.1:8090`. See [docs/DEPLOY-HOSTINGER.md](./docs/DEPLOY-HOSTINGER.md).

**Going live on LinkedIn (manual, on VPS `.env` only):**

```bash
# LIVE_PUBLISH_ENABLED=true
# LINKEDIN_ACCESS_TOKEN=...
docker compose -f docker-compose.hostinger.yml up -d publish-api
```

Human flow: Approval UI → Approve → Authorize → **Publish now** (UI). MCP `request_publication` only if authorization has `allow_mcp_trigger: true`.

### Rollback (API only)

No database migration is required for the domain-error mapping fix.

```bash
cd /opt/social-publish
git checkout 4298fb2   # or previous known-good commit
docker compose -f docker-compose.hostinger.yml up -d --build publish-api
docker compose -f docker-compose.hostinger.yml exec publish-api \
  npx prisma migrate deploy --schema=packages/db/prisma/schema.prisma
curl -fsS http://127.0.0.1:8090/ready
```

MCP runtime bundle does **not** need rebuilding for this API-only fix unless you also changed `apps/publish-mcp`.

---

## 13. Exact Hermes MCP registration configuration

Add to existing `~/.hermes/config.yaml` (host or bind-mount). **Do not** change your Hermes container image.

### `~/.hermes/config.yaml`

```yaml
mcp_servers:
  social-publish:
    command: node
    args:
      - "/mcp/social-publish/apps/publish-mcp/dist/index.js"
    cwd: "/mcp/social-publish"
    env:
      PUBLISH_API_URL: "http://publish-api:8090"
      MCP_SERVICE_TOKEN: "${env:PUBLISH_MCP_SERVICE_TOKEN}"
    enabled: true
    timeout: 120
    connect_timeout: 60
    supports_parallel_tool_calls: false
    trust: untrusted
    tools:
      include:
        - create_draft
        - update_draft
        - preview_draft
        - attach_media
        - get_draft_status
        - request_publication
        - get_publication_status
        - list_publications
```

### `~/.hermes/.env`

```bash
PUBLISH_MCP_SERVICE_TOKEN=<same as publish-api MCP_SERVICE_TOKEN in /opt/social-publish/.env>
```

Reload MCP per [Hermes MCP docs](https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp).

### Local Windows dev (no Docker network)

```yaml
    args:
      - "C:/Users/parth/social-publish/apps/publish-mcp/dist/index.js"
    cwd: "C:/Users/parth/social-publish"
    env:
      PUBLISH_API_URL: "http://127.0.0.1:8090"
```

---

## 14. Docker networking requirements

```text
content-network (external)
  Hermes ──stdio──► publish-mcp (in bundle mount)
                        │ HTTP MCP_SERVICE_TOKEN
                        ▼
                  publish-api:8090
                        │ social-publish-internal
                        ▼
                  postgres:5432 (not on content-network)
```

| Scenario | `PUBLISH_API_URL` |
|----------|-------------------|
| **Hermes + publish-api on `content-network` (recommended)** | `http://publish-api:8090` |
| Hermes on host, API in Docker | `http://127.0.0.1:8090` |
| Remote API | `https://publish-api.yourdomain.com` |
| Approval UI / admin curl from laptop | HTTPS → host `127.0.0.1:8090` proxy |

**Setup (once):**

```bash
docker network create content-network
```

Attach **existing Hermes** to `content-network` (Hermes compose / run command — your deployment). social-publish compose joins the same network; it does **not** modify Hermes.

**Constraints:**

- Postgres is only on `social-publish-internal` — not reachable from Hermes.
- Host port `127.0.0.1:8090` is for reverse proxy / SSH tunnel, not for Hermes.
- Media files must exist under API `MEDIA_ROOT` mount (`/opt/social-publish/data/media` on host).

---

## 15. LinkedIn publishing and human approval — implementation status

### Human-in-the-loop (implemented)

1. Hermes creates/updates draft via MCP.
2. Human opens **`/approval/`** (static UI), enters `APPROVAL_API_KEY` + `draft_id`.
3. **Approve exact version** — hash check on `body_sha256` + `media_fingerprint_sha256`.
4. **Authorize publication** — TTL (default 300s), optional **Allow Hermes MCP trigger**.
5. **Publish now** — `triggeredBy: "approval_ui"` (always allowed if approval + authorization valid).

### MCP publish path (implemented, gated)

- `request_publication` → `triggeredBy: "mcp"`.
- Blocked with `MCP_PUBLISH_NOT_ALLOWED` unless `allow_mcp_trigger` is true on active authorization.
- Default authorization: **`allow_mcp_trigger: false`**.

### LinkedIn live publish (implemented for text only)

- `LIVE_PUBLISH_ENABLED=false` → jobs end `dry_run_complete` without HTTP POST to LinkedIn.
- `true` + valid `LINKEDIN_ACCESS_TOKEN` → `GET /v2/userinfo`, `POST /v2/ugcPosts`, text only.
- Duplicate detection: same `body_sha256` + destination within `DUPLICATE_WINDOW_DAYS` (live successes only; dry-run history is excluded).
- **Concurrency:** PostgreSQL partial unique indexes ensure at most one `executing` or `ambiguous` job per `(draft_id, version)` and per `(body_sha256, platform_account_id)`. Parallel `client_request_id` values cannot invoke LinkedIn twice for the same in-flight publication.
- **Ambiguous outcomes:** Timeout on POST → job status `ambiguous`, authorization **not** consumed, **no** auto-retry. New publication requests (even with a new `client_request_id`) are rejected with **`AMBIGUOUS_PUBLICATION_UNRESOLVED`** (409) until the ambiguous job is reconciled out of band.
- In-flight conflicts return **`PUBLICATION_IN_PROGRESS`** or **`CONTENT_PUBLICATION_IN_PROGRESS`** (409).
- `PlatformAccount.account_key` is a **label** only; author URN comes from token `userinfo.sub`.

---

## 16. Image and video publishing — implementation status

| Capability | Status |
|------------|--------|
| Store media metadata + attach to draft | **Implemented** |
| Include media in preview / approval fingerprint | **Implemented** |
| Upload to LinkedIn / image post / video post | **Not implemented** — **`MEDIA_PUBLISH_NOT_SUPPORTED`** (422) if attachments present |
| `shareMediaCategory` IMAGE/VIDEO | Always **`NONE`** in `buildLinkedInUgcTextPostBody` |
| `PlatformAdapter.publishSingleImage` / `publishMultiImage` / `publishVideo` | **Not implemented** on LinkedIn |

Attaching media is allowed for preview/approval; **publish is blocked** so text-only posts never ship silently.

---

## 17. Security risks and outstanding blockers

### Risks

| Risk | Severity | Detail |
|------|----------|--------|
| MCP vs admin tokens | Low | `ADMIN_API_TOKEN` separate from `MCP_SERVICE_TOKEN` |
| Postgres password in `.env` | Medium | Protect `/opt/social-publish/.env`; not in MCP bundle |
| API on loopback only (Hostinger file) | Low | Good default; misconfiguration exposing 8090 bypasses TLS intent |
| Approval API key in browser | Medium | Static UI stores key in page memory; use HTTPS and strong key |
| No rate limiting / lockout | Medium | Brute force on bearer tokens possible if endpoint reachable |
| LinkedIn token in API env | High | Single long-lived token; no refresh flow in app |
| Media posts without adapter | Low | Blocked at publish time with explicit error code |
| Hermes `trust: untrusted` | — | Correct default; still limit `allow_mcp_trigger` |

### Deployment blockers (before production Hermes loop)

1. **`content-network`** exists and Hermes is attached.
2. **Run migrations** after every API deploy (includes `20251204193000_publication_concurrency_guards` partial unique indexes).
3. **Rebuild MCP bundle** (`build:mcp-runtime:linux`) and remount read-only in Hermes.
4. **Bootstrap** `destination_account_id` via admin API (`ADMIN_API_TOKEN`) before `create_draft`.
5. **Remove media** from drafts before publish (or wait for image/video adapter).
6. **Generate strong** `MCP_SERVICE_TOKEN`, `ADMIN_API_TOKEN`, `APPROVAL_API_KEY`, `POSTGRES_PASSWORD` (≥16 chars).
7. Keep **`LIVE_PUBLISH_ENABLED=false`** until dry-run approval flow is validated.

### Optional hardening (not in codebase)

- TLS termination and IP allowlisting for admin routes
- Auto-run `prisma migrate deploy` on container start
- Rate limiting on bearer-authenticated routes

---

## End-to-end smoke (dry-run, no live LinkedIn)

1. `curl /health` on API.
2. Create platform account (admin POST).
3. Hermes: `create_draft` → note `draft_id`.
4. Approval UI: load → approve → authorize (MCP trigger off).
5. Approval UI: **Publish now** → expect `dry_run_complete` with `LIVE_PUBLISH_ENABLED=false`.
6. Hermes: `get_publication_status` / `list_publications`.

---

## Version reference

| Artifact | Value |
|----------|--------|
| MCP server name | `social-publish` |
| MCP version | `0.1.0` |
| Registered tools | 8 |
| Default API port | 8090 |
| Phase 1 platform | LinkedIn text only |