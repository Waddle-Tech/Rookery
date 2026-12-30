<p align="center">
  <img src="docs/rookery-icon.png" alt="Rookery" width="112" height="112" />
</p>

<h1 align="center">Rookery</h1>

<p align="center">
  Self-hosted homelab alert hub and installable PWA with Web Push, SMS, and Signal routing.
</p>

<p align="center">
  <img alt="Release: v1.2.0" src="https://img.shields.io/badge/release-v1.2.0-FF6B00" />
  <img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-4CC38A" />
  <img alt="Docker" src="https://img.shields.io/badge/docker-ghcr.io-2496ED" />
  <img alt="PWA" src="https://img.shields.io/badge/PWA-Web%20Push%20(VAPID)-FF6B00" />
</p>

---

**Rookery** gathers alerts from your monitoring tools into one quiet, fast, self-hosted inbox — and delivers them straight to your phone via native **Web Push** ($0/month, no third-party app required), with optional **SMS / Texting** and **Signal** delivery.

> **Monitors vs. Inbox:** Rookery does not replace monitors like Uptime Kuma or Prometheus. Keep those tools as your *detectors*, and point their webhooks at Rookery as your single *inbox and pager*.

## Features

- **Unified alert feed** — real-time SSE updates, severity filters, full-text search, deduplication (`×2`, `×3`), and active-only default view.
- **Native Web Push (VAPID)** — installable on iOS (Safari), Android, and desktop. Tapping a push notification always opens Rookery on the matching channel.
- **14 webhook adapters & drop-ins** — Uptime Kuma, Alertmanager, Grafana, Trivy CVEs, TrueNAS, Sonarr/Radarr/Prowlarr, Frigate, Gitea, DIUN, Proxmox VE/PBS, CrowdSec, **Discord drop-in URL**, **Gotify `/message`**, and Generic / ntfy-style `POST`.
- **Per-source controls** — inline editing (no token reset), **Bearer token rotation**, per-source **Auto-resolve** toggle, and **Configuration mode** (dry-run).
- **3-layer delivery & Routing Rules** — clean separation between gateway setup (`Admin → Delivery`), trigger modes (`Preferences → Notifications`), channel defaults (`Preferences → Channels`), and per-alert overrides (`Preferences → Rules`).
- **Secret-free `config.yaml`** — manage settings in `./data/config.yaml` with `${VAR}` interpolation so secrets stay strictly in `.env` (never in SQLite).
- **Passkeys & OIDC SSO** — WebAuthn passkeys and PKCE (`S256`) OIDC SSO configured right in **Admin → Security**.
- **Upgrade-safe Branding & About** — dynamic PWA manifest, persistent custom logos/icons, collapsible channel folders, update checks, and redacted diagnostics copy.

---

## Quick Start

### Option A — One-line Docker run

```bash
docker run -d \
  --name rookery \
  --restart unless-stopped \
  -p 8000:8000 \
  -v rookery-data:/data \
  -e APP_URL=http://localhost:8000 \
  -e ADMIN_USERNAME=admin \
  -e ADMIN_PASSWORD=your-strong-password \
  -e TZ=UTC \
  ghcr.io/waddle-tech/rookery:latest
```

### Option B — Docker Compose (recommended)

```bash
mkdir rookery && cd rookery
curl -fsSL https://raw.githubusercontent.com/Waddle-Tech/Rookery/main/docker-compose.yml -o docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/Waddle-Tech/Rookery/main/.env.example -o .env
chmod 600 .env
```

Optional: download [`config.example.yaml`](config.example.yaml) to `./data/config.yaml` for SMS, Signal, or OIDC settings:

```bash
mkdir -p ./data
curl -fsSL https://raw.githubusercontent.com/Waddle-Tech/Rookery/main/config.example.yaml -o ./data/config.yaml
chmod 600 ./data/config.yaml
```

Edit `.env` (`APP_URL`, `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `TZ`), then start:

```bash
docker compose pull
docker compose up -d
```

Verify health:

```bash
curl http://localhost:8000/api/health
# {"status":"ok","service":"rookery","version":"1.2.0"}
```

Optional Compose profiles:
- **Built-in Traefik HTTPS proxy:** `docker compose --profile proxy up -d`
- **Signal sidecar (`signal-cli-rest-api`):** `docker compose --profile signal up -d`

---

## Documentation

| Guide | What it covers |
| --- | --- |
| [**Configuration**](docs/configuration.md) | `.env` vs. `config.yaml` (`${VAR}` interpolation), full option tables, branding persistence, backups, and upgrades |
| [**Webhook Sources & Adapters**](docs/webhooks.md) | All 14 adapters, Discord & Gotify drop-in URLs, auto-resolve toggle, token rotation, and copy-paste examples |
| [**Delivery, Config Mode & Rules**](docs/delivery-and-rules.md) | 3-layer delivery order, Configuration mode (dry-run), Routing rules, Twilio/Generic SMS, and Signal setup |
| [**Reverse Proxy & PWA**](docs/reverse-proxy-and-pwa.md) | Traefik, Caddy, Nginx, NPM, Cloudflare Tunnel, and installing Web Push on Android, iOS, and desktop |
| [**Auth & Security**](docs/auth-and-security.md) | Passkeys (WebAuthn), browser-configurable OIDC SSO, and security design |

Starter files & release history:
- [`config.example.yaml`](config.example.yaml) · [`.env.example`](.env.example) · [`docker-compose.yml`](docker-compose.yml) · [`CHANGELOG.md`](CHANGELOG.md)

---

## Building From Source

```bash
git clone https://github.com/Waddle-Tech/Rookery.git
cd Rookery
docker build -t rookery:local .
```

## License

GNU AGPLv3 — see [LICENSE](LICENSE).
