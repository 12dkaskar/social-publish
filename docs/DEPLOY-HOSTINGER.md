# Deploy on Hostinger (VPS + Docker)

## What to buy on Hostinger

| Product | Use for social-publish? |
|---------|-------------------------|
| **VPS with Ubuntu 24.04 + Docker template** | **Yes** — recommended ([Docker VPS template](https://www.hostinger.com/support/8306612-how-to-use-the-docker-vps-template-at-hostinger/)) |
| **Web / shared hosting** | **No** — no long-lived Node + Postgres + Docker Compose |
| **Hostinger Docker Manager** | Optional UI to run Compose ([blog](https://www.hostinger.com/blog/vps-docker-manager/)) |

Minimum practical size: **KVM 2** class (2 vCPU, ~8 GB RAM) if you run Postgres on the same VPS.

## What runs where

### A. Hermes also on the same Hostinger VPS (your setup)

```text
One Hostinger VPS
┌──────────────────────────────────────────────┐
│  Hermes Agent                                │
│    └── publish-mcp (small helper, stdio)     │
│           │ http://127.0.0.1:8090 (private)  │
│  Docker: postgres + publish-api              │
│  media volume                                │
└──────────────────────────────────────────────┘
         ▲
         │ HTTPS (approval UI from phone/laptop)
     Your browser
```

Hermes and the publishing stack live on **one rented server**. The helper talks to the API over **localhost** (not the public internet). You still open the approval page from anywhere via **HTTPS**.

**Sizing:** prefer **KVM 4** (or higher) if Hermes + Docker + Postgres run together.

Install **`social-publish` on disk** on the VPS (clone + `npm run build`), not only inside the API container, so Hermes can run `publish-mcp` via `node .../apps/publish-mcp/dist/index.js`.

Hermes `~/.hermes/config.yaml` on the VPS:

```yaml
env:
  PUBLISH_API_URL: "http://127.0.0.1:8090"
  MCP_SERVICE_TOKEN: "${env:PUBLISH_MCP_SERVICE_TOKEN}"
```

### B. Hermes on your PC, publishing on Hostinger

Hermes uses `PUBLISH_API_URL: "https://publish-api.yourdomain.com"` (see section 6 below).

---

**Docker Compose** runs **`publish-api` + Postgres** only. **`publish-mcp` is not a container** — it is started by Hermes on the same machine.

---

## 1. Prepare the repo (on your PC, once)

```powershell
cd C:\Users\parth\social-publish
$env:DATABASE_URL="postgresql://social_publish:social_publish@localhost:5433/social_publish"
docker compose -f docker/compose.yml up -d postgres
npm run db:migrate
# Commit packages/db/prisma/migrations/ to git
git init
git add .
git commit -m "Initial social-publish with migrations"
git push   # GitHub/GitLab, or upload to VPS via scp
```

---

## 2. VPS setup (SSH)

From [Hostinger hPanel](https://hpanel.hostinger.com): VPS → **Manage** → note **IP** and enable **SSH**.

```bash
ssh root@YOUR_VPS_IP
```

Install template **Ubuntu 24.04 with Docker** if not already selected.

```bash
docker --version
docker compose version
```

Firewall (hPanel **Firewall** or `ufw`):

- Allow **22** (SSH), **80**, **443**
- Do **not** expose **5433/5432** publicly
- Prefer **not** exposing **8090** publicly — put API behind reverse proxy on 443 only

---

## 3. Deploy application

```bash
mkdir -p /opt/social-publish
cd /opt/social-publish
git clone YOUR_REPO_URL .
```

Create `/opt/social-publish/.env` (never commit):

```bash
POSTGRES_USER=social_publish
POSTGRES_PASSWORD=         # openssl rand -hex 32
POSTGRES_DB=social_publish
MCP_SERVICE_TOKEN=         # openssl rand -hex 32
ADMIN_API_TOKEN=           # openssl rand -hex 32
APPROVAL_API_KEY=          # openssl rand -hex 32
LIVE_PUBLISH_ENABLED=false
LINKEDIN_ACCESS_TOKEN=     # only when ready for live posts
LINKEDIN_MEMBER_NETWORK_VISIBILITY=CONNECTIONS
```

Build and start:

```bash
cd /opt/social-publish
mkdir -p data/media
docker compose -f docker-compose.hostinger.yml up -d --build
docker compose -f docker-compose.hostinger.yml exec publish-api \
  npx prisma migrate deploy --schema=packages/db/prisma/schema.prisma
```

Local/dev (exposes Postgres on 5433): `docker compose -f docker/compose.yml up -d --build`

Health (on VPS):

```bash
curl -s http://127.0.0.1:8090/health
```

---

## 4. HTTPS (required for remote Hermes + approval UI)

Use **Hostinger domain** → DNS **A record** → VPS IP (e.g. `publish-api.yourdomain.com`).

On the VPS, use **Caddy** or **Nginx** as reverse proxy:

- Public: `https://publish-api.yourdomain.com`
- Backend: `http://127.0.0.1:8090`
- Let’s Encrypt via Caddy or Certbot

After TLS works:

```bash
curl -s https://publish-api.yourdomain.com/health
```

---

## 5. Bootstrap LinkedIn destination (once)

From your PC:

```bash
curl -X POST https://publish-api.yourdomain.com/v1/admin/platform-accounts \
  -H "Authorization: Bearer YOUR_ADMIN_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"platform":"linkedin","account_key":"YENWoZekVM","display_name":"Deepti Kaskar"}'
```

Save `destination_account_id` for Hermes `create_draft`.

---

## 6. Connect Hermes

**Same VPS as publishing (recommended for you):** paths and `PUBLISH_API_URL` as in section A.

**Hermes on your PC, API on Hostinger:** use your PC path and `https://publish-api.yourdomain.com`.

`~/.hermes/config.yaml` (on the machine where Hermes runs):

```yaml
mcp_servers:
  social-publish:
    command: node
    args:
      - "/opt/social-publish/apps/publish-mcp/dist/index.js"
    env:
      PUBLISH_API_URL: "http://127.0.0.1:8090"
      MCP_SERVICE_TOKEN: "${env:PUBLISH_MCP_SERVICE_TOKEN}"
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

`~/.hermes/.env`:

```bash
PUBLISH_MCP_SERVICE_TOKEN=same-as-VPS-MCP_SERVICE_TOKEN
```

Reload MCP per [Hermes MCP docs](https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp).

Approval UI: `https://publish-api.yourdomain.com/approval/` (use `APPROVAL_API_KEY`).

---

## 7. Going live on LinkedIn (manual)

On the VPS `.env` only:

```bash
LIVE_PUBLISH_ENABLED=true
LINKEDIN_ACCESS_TOKEN=...
```

```bash
docker compose -f docker-compose.hostinger.yml up -d publish-api
```

Approve in UI → **Publish now**. Keep `allow_mcp_trigger` off unless you explicitly want Hermes to trigger publish.

---

## 8. Hostinger Docker Manager (optional)

Instead of SSH Compose, you can use **Docker Manager → Compose from URL** with the raw file from your repo, e.g.  
`https://raw.githubusercontent.com/YOU/social-publish/main/docker-compose.hostinger.yml`  
Set env vars in `.env` on the VPS (or Docker Manager env UI). The **migrate deploy** step (section 3) is still required after the stack is up.

---

## Pre-launch checklist

- [ ] VPS Docker template, not shared hosting
- [ ] Prisma migrations applied (`migrate deploy`)
- [ ] Strong `MCP_SERVICE_TOKEN` / `APPROVAL_API_KEY`
- [ ] HTTPS on API subdomain; Postgres not public
- [ ] `LIVE_PUBLISH_ENABLED=false` until smoke dry-run
- [ ] Hermes `PUBLISH_API_URL` = `https://...`
- [ ] Backup: Postgres volume + `/data/media` mount