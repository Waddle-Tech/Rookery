<p align="center">
  <img src="docs/rookery-icon.png" alt="Rookery" width="112" height="112" />
</p>

<h1 align="center">Rookery</h1>

<p align="center">
  Self-hosted homelab alert hub and installable PWA with Web Push, SMS, and Signal routing.
</p>

<p align="center">
  <img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-4CC38A" />
  <img alt="Docker" src="https://img.shields.io/badge/docker-ghcr.io-2496ED" />
  <img alt="PWA" src="https://img.shields.io/badge/PWA-Web%20Push%20(VAPID)-FF6B00" />
</p>

---

**Rookery** gathers alerts from all of your monitoring tools into one quiet, fast, self-hosted inbox — and delivers them straight to your phone via native **Web Push** ($0/month, no third-party app required), with optional **SMS / Texting** and **Signal** backup channels.

> **Monitors vs. Inbox:** Rookery does not replace monitors like Uptime Kuma or Prometheus. Keep those tools as your *detectors*, and point all of their webhooks at Rookery as your single *inbox and pager*.

## Features

- **Unified alert feed** with real-time Server-Sent Events (SSE), severity filters, full-text search, deduplication (`×2`, `×3`), and active-only default view (resolved alerts move out of your main feed).
- **One-tap triage** — mark alerts as **Seen** (eye icon), **Resolve** (leaves the alert in place, moves it off Active), **Never text** (adds a channel-scoped SMS suppression rule), or **Ignore** (permanently mutes matching future webhooks; undo anytime under **Preferences → Ignored**).
- **Native Web Push (VAPID)** — installable on iOS, Android, and desktop as a Progressive Web App. Tapping a push notification always opens Rookery on the matching channel (`/?channel=<slug>`) rather than jumping straight to an external service link.
- **Channel folders & unified Preferences** — create standalone folders, manage channels and edit per-channel `Push`/`SMS`/`Signal` toggles right in the channel header bar, set minimum severity (`Info+` / `Warn+` / `Crit`), configure **Quiet Hours** (with critical override), and **Mute** channels for `1h`, `8h`, or a **custom duration** (`min` / `hr`).
- **3-layer delivery & Routing Rules** — manage gateway connections in **Admin → Delivery**, global trigger modes in **Preferences → Notifications**, channel defaults in **Preferences → Channels**, and per-alert exceptions in **Preferences → Rules** (with inline editing).
- **Configuration mode (dry-run)** — flip any webhook source between **Live** and **Configuration mode** in **Admin → Webhook sources** to hold outbound Push/SMS/Signal and tune rules safely using clickable `Push`, `SMS`, and `Signal` chips in a slim top banner on each alert card.
- **14 webhook adapters & drop-ins** — Uptime Kuma, Prometheus Alertmanager, Grafana Unified Alerting, Trivy CVE scans, TrueNAS SCALE/CORE, Sonarr/Radarr/Prowlarr, Frigate NVR, Gitea, DIUN, Proxmox VE/PBS, CrowdSec, **Discord webhook URL drop-in**, **Gotify `/message` drop-in**, and Generic / ntfy-style `POST` — with per-source **Auto-resolve** toggle, inline editing, and **Bearer token rotation**.
- **Pluggable SMS / Texting & optional Signal delivery** — supports **Twilio** and any **Generic HTTP / OAuth2 / Bearer / Basic** JSON SMS API plus optional `signal-cli-rest-api`. All secrets stay strictly in `.env` / `config.yaml` (never stored in SQLite).
- **Secret-free `config.yaml` with `${VAR}` interpolation** — keep all configuration tidy in `./data/config.yaml` while keeping secrets exclusively in `.env`.
- **Upgrade-safe Branding** — change the app name, tagline, logo, and theme colors from **Admin → Branding**. Dynamic `/manifest.webmanifest` and `./data/icons/` survive every container upgrade.
- **Passkeys & browser-configurable OIDC SSO** — native WebAuthn passkeys (Face ID, Touch ID, Android biometrics, YubiKey) plus OpenID Connect SSO with PKCE (`S256`) managed right in **Admin → Security**.
- **About & update checks** — clicking the version badge above **Sign out** (or in the mobile header) jumps straight to **Admin → About** with runtime status, manual update checks, and redacted diagnostics copy.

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

| Flag | Description |
|---|---|
| `-p 8000:8000` | Host port → container port (change left side if `8000` is busy) |
| `-v rookery-data:/data` | Persistent volume for SQLite DB, VAPID keys, and uploaded logo |
| `-e APP_URL` | Exact browser URL (use `https://...` in production for Web Push) |
| `-e ADMIN_USERNAME` | Initial admin username (default `admin`) |
| `-e ADMIN_PASSWORD` | Initial admin password (leave out to auto-generate in `docker logs rookery`) |
| `-e TZ` | Timezone used for Quiet Hours (e.g., `America/Denver`) |
| `--env-file .env` | Optional: load SMS / Signal settings from a local `.env` file |

With an existing **Traefik** reverse proxy (replace `proxy` with your Traefik Docker network name):

```bash
docker run -d \
  --name rookery \
  --restart unless-stopped \
  --network proxy \
  -v rookery-data:/data \
  -e APP_URL=https://alerts.yourdomain.com \
  -e ADMIN_USERNAME=admin \
  -e ADMIN_PASSWORD=your-strong-password \
  -e TZ=UTC \
  -l "traefik.enable=true" \
  -l "traefik.http.routers.rookery.entrypoints=websecure" \
  -l "traefik.http.routers.rookery.rule=Host(\`alerts.yourdomain.com\`)" \
  -l "traefik.http.routers.rookery.tls=true" \
  -l "traefik.http.routers.rookery.tls.certresolver=letsencrypt" \
  -l "traefik.http.services.rookery.loadbalancer.server.port=8000" \
  ghcr.io/waddle-tech/rookery:latest
```

### Option B — Docker Compose

Minimal copy-pasteable `docker-compose.yml`:

```yaml
services:
  rookery:
    image: ghcr.io/waddle-tech/rookery:latest
    container_name: rookery
    restart: unless-stopped
    security_opt:
      - no-new-privileges:true
    ports:
      - "8000:8000"
    environment:
      - TZ=UTC
      - APP_URL=https://alerts.yourdomain.com
      - VAPID_SUBJECT=mailto:you@yourdomain.com
      - ADMIN_USERNAME=admin
      - ADMIN_PASSWORD=your-strong-password
      # Optional Signal backup (enable with: docker compose --profile signal up -d)
      - SIGNAL_API_URL=http://signal-api:8080
      - SIGNAL_SENDER_NUMBER=
    volumes:
      - ./data:/data
    labels:
      - "traefik.enable=true"
      - "traefik.http.routers.rookery.entrypoints=websecure"
      - "traefik.http.routers.rookery.rule=Host(`alerts.yourdomain.com`)"
      - "traefik.http.routers.rookery.tls=true"
      - "traefik.http.routers.rookery.tls.certresolver=letsencrypt"
      - "traefik.http.services.rookery.loadbalancer.server.port=8000"

  # Optional built-in Traefik HTTPS reverse proxy (enable with: docker compose --profile proxy up -d)
  traefik:
    image: traefik:v3.2
    container_name: rookery-proxy
    restart: unless-stopped
    profiles:
      - proxy
    command:
      - "--providers.docker=true"
      - "--providers.docker.exposedbydefault=false"
      - "--entrypoints.web.address=:80"
      - "--entrypoints.web.http.redirections.entrypoint.to=websecure"
      - "--entrypoints.web.http.redirections.entrypoint.scheme=https"
      - "--entrypoints.websecure.address=:443"
      - "--certificatesresolvers.letsencrypt.acme.httpchallenge=true"
      - "--certificatesresolvers.letsencrypt.acme.httpchallenge.entrypoint=web"
      - "--certificatesresolvers.letsencrypt.acme.email=you@yourdomain.com"
      - "--certificatesresolvers.letsencrypt.acme.storage=/letsencrypt/acme.json"
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
      - ./data/traefik:/letsencrypt
    depends_on:
      - rookery

  # Optional Signal backup sidecar (enable with: docker compose --profile signal up -d)
  signal-api:
    image: bbernhard/signal-cli-rest-api:latest
    container_name: rookery-signal
    restart: unless-stopped
    profiles:
      - signal
    environment:
      - MODE=json-rpc
      - TZ=UTC
    volumes:
      - ./data/signal:/home/.local/share/signal-cli
```

Or download the full `docker-compose.yml`, `.env.example`, and optional `config.example.yaml`:

```bash
mkdir rookery && cd rookery
curl -fsSL https://raw.githubusercontent.com/Waddle-Tech/Rookery/main/docker-compose.yml -o docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/Waddle-Tech/Rookery/main/.env.example -o .env
chmod 600 .env
```

#### Optional `config.yaml`

Instead of juggling dozens of environment variables for SMS, Signal, or OIDC, put them in `./data/config.yaml` (see [`config.example.yaml`](config.example.yaml) for every available option):

```bash
mkdir -p ./data
curl -fsSL https://raw.githubusercontent.com/Waddle-Tech/Rookery/main/config.example.yaml -o ./data/config.yaml
chmod 600 ./data/config.yaml
```

Configuration precedence is: **non-empty environment variables → `./data/config.yaml` (with `${VAR}` / `${VAR:-default}` expansion from `.env`) → built-in defaults**. Keep all secrets strictly in `.env` (`chmod 600 .env`) and reference them with `${SECRET_NAME}` inside `config.yaml`.

Edit `.env` (`APP_URL`, `VAPID_SUBJECT`, `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `TZ`), then start:

```bash
docker compose pull
docker compose up -d
docker compose logs -f rookery
```

Verify it's healthy:

```bash
curl http://localhost:8000/api/health
# {"status":"ok","service":"rookery","version":"1.1.9"}
```

Open `APP_URL` in your browser and sign in with `ADMIN_USERNAME` / `ADMIN_PASSWORD`.

---

## HTTPS & Installing the PWA on Your Phone

Modern browsers require **HTTPS** to register Service Workers and deliver Web Push notifications (`http://localhost:8000` also works for local testing).

Put Rookery behind a reverse proxy forwarding to port `8000`, and set **`APP_URL=https://alerts.yourdomain.com`** in `.env` so `Secure` session cookies and notification links match your HTTPS URL.

### Reverse Proxy Examples

#### Built-in Traefik proxy (included in `docker-compose.yml`)
Set `APP_DOMAIN=alerts.yourdomain.com`, `ACME_EMAIL=you@yourdomain.com`, and `APP_URL=https://alerts.yourdomain.com` in `.env`, ensure ports `80` and `443` point to your host, then run:
```bash
docker compose --profile proxy up -d
```

#### Caddy (external — automatic HTTPS & SSE)
```caddyfile
alerts.yourdomain.com {
    reverse_proxy rookery:8000
}
```
*(Replace `rookery:8000` with `127.0.0.1:8000` if Caddy runs on the host outside Docker.)*

#### Nginx
```nginx
server {
    listen 443 ssl http2;
    server_name alerts.yourdomain.com;

    ssl_certificate     /path/to/fullchain.pem;
    ssl_certificate_key /path/to/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;

        # Required for live Server-Sent Events (/api/v1/stream)
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 3600s;
    }
}
```

#### Nginx Proxy Manager (UI)
- **Domain Names:** `alerts.yourdomain.com`
- **Scheme / Forward Host / Port:** `http` / `rookery` (or your host IP) / `8000`
- **SSL tab:** Request a Let's Encrypt cert and enable **Force SSL**
- **Advanced tab:** add `proxy_buffering off;` so live SSE updates don't stall

#### Traefik (Docker labels)
Add these labels under `services.rookery` (with Rookery attached to your Traefik `proxy` network):
```yaml
labels:
  - "traefik.enable=true"
  - "traefik.http.routers.rookery.entrypoints=https"
  - "traefik.http.routers.rookery.rule=Host(`alerts.yourdomain.com`)"
  - "traefik.http.routers.rookery.tls=true"
  - "traefik.http.routers.rookery.tls.certresolver=letsencrypt"
  - "traefik.http.services.rookery.loadbalancer.server.port=8000"
```

#### Cloudflare Tunnel
1. In **Zero Trust → Networks → Tunnels**, add a **Public Hostname**: `alerts.yourdomain.com`.
2. Set **Service** to `HTTP` → `rookery:8000` (or `http://HOST_IP:8000`).
3. Ensure `APP_URL=https://alerts.yourdomain.com` is set in Rookery's `.env`.

> **Tip:** If you use **CrowdSec** or a WAF in front of Rookery, whitelist your internal Docker/LAN subnet so webhook callers (like Uptime Kuma or Alertmanager) aren't accidentally rate-limited.

Once reachable over HTTPS:

### Android (Chrome / Edge / Firefox)
1. Open your Rookery URL in Chrome on Android.
2. Tap **Install app** / **Add to Home screen**.
3. Open the installed app, go to **Preferences → Push notifications**, and click **Enable on this device**.
4. Click **Send test push** to confirm delivery.

### iPhone / iPad (iOS 16.4+)
**Safari is required on iOS** — Apple blocks third-party browsers (such as Firefox, Chrome, or Edge for iOS) from installing Web Push PWAs.
1. Open your Rookery HTTPS URL in **Safari** on iPhone or iPad.
2. Tap the **Share** button (square with arrow) → **Add to Home Screen** → **Add**.
3. Launch **Rookery** from your Home Screen icon (do not stay in Safari).
4. Go to **Preferences → Push notifications**, tap **Enable on this device**, and allow notifications when prompted.
5. Tap **Send test push** to verify delivery.

### Desktop (Firefox / Chrome / Edge)
Open your Rookery HTTPS URL (or `http://localhost:8000`), go to **Preferences → Push notifications**, and click **Enable on this device**. No Home Screen install is required. *(Note: Firefox Private Browsing blocks Web Push by design.)*

---

## Connecting Webhook Sources

1. Go to **Admin → Webhook sources**.
2. Create a source, choose its **adapter** and default **channel**, and optionally toggle **Auto-resolve alerts when recovery is received** (shown for adapters that support recovery events).
3. Copy the generated URL & Bearer token (shown once and stored hashed).
4. Manage existing sources anytime with **Live / Configuration mode**, inline **Edit** (name, adapter, channel, auto-resolve without revoking the token), **Rotate bearer token**, and **Delete**.

### Supported Adapters & Drop-In Endpoints

| Adapter | Endpoint | Auth | Auto-resolve |
| --- | --- | --- | --- |
| **Generic / ntfy-style** | `POST /api/v1/notify/{channel}` or `/ntfy/{channel}` | `Authorization: Bearer` / `Basic` / `?token=` | Manual (`status: "resolved"` + `key`) |
| **Discord (drop-in URL)** | `POST /api/v1/hooks/discord/{token}` | Token in URL path (no headers) | Yes (green embed or `UP`/`RESOLVED`/`OK`) |
| **Gotify (drop-in)** | `POST /message?token={token}` | `?token=` or `X-Gotify-Key` | No |
| **Uptime Kuma** | `POST /api/v1/hooks/uptime-kuma` | `Authorization: Bearer` | Yes (monitor ID) |
| **Prometheus Alertmanager** | `POST /api/v1/hooks/alertmanager` | `Authorization: Bearer` | Yes (fingerprint) |
| **Grafana Unified Alerting** | `POST /api/v1/hooks/grafana` | `Authorization: Bearer` | Yes (fingerprint) |
| **Trivy (CVE scans)** | `POST /api/v1/hooks/trivy` | `Authorization: Bearer` | Yes (clean re-scan clears image) |
| **Proxmox VE / PBS** | `POST /api/v1/hooks/proxmox` | `Authorization: Bearer` | Yes (job prefix match) |
| **TrueNAS SCALE / CORE** | `POST /api/v1/hooks/truenas` | `Authorization: Bearer` | Yes (`dismissed: true`) |
| **Sonarr / Radarr / Prowlarr** | `POST /api/v1/hooks/arr` | `Authorization: Bearer` | Yes (`HealthRestored`) |
| **Frigate NVR** | `POST /api/v1/hooks/frigate` | `Authorization: Bearer` | Yes (`end` event) |
| **Gitea** | `POST /api/v1/hooks/gitea` | `Authorization: Bearer` | Yes (`closed` issue / `closed` or `merged` PR) |
| **DIUN** | `POST /api/v1/hooks/diun` | `Authorization: Bearer` | No |
| **CrowdSec** | `POST /api/v1/hooks/crowdsec` | `Authorization: Bearer` | No |

### Discord Webhook Drop-In (No Custom Headers)
For apps that only support pasting a single Discord Webhook URL:
- Create a source in **Admin → Webhook sources** with adapter **Discord webhook (drop-in URL)**.
- Paste the generated URL directly: `https://alerts.yourdomain.com/api/v1/hooks/discord/YOUR_SOURCE_TOKEN`
- Red embeds map to `critical`, amber/orange/yellow to `warn`, and green embeds (or `UP:`/`RESOLVED:`/`OK:`) resolve prior alerts with the same subject.

### Gotify Drop-In
- Create a source with adapter **Gotify `/message` (drop-in)**.
- Point Gotify clients at `https://alerts.yourdomain.com` with token `YOUR_SOURCE_TOKEN` (or POST directly to `/message?token=YOUR_SOURCE_TOKEN` or send `X-Gotify-Key: YOUR_SOURCE_TOKEN`).
- Priority `≥ 8` maps to `critical`, `4–7` to `warn`, and `< 4` to `info`.

### Grafana, Trivy, TrueNAS, Arr, CrowdSec & Frigate
- Point each app's webhook notification at `https://alerts.yourdomain.com/api/v1/hooks/<adapter>` with header `Authorization: Bearer YOUR_SOURCE_TOKEN`.
- **Trivy** scans automatically flag any `CRITICAL` CVE as `critical` (listing the top 5 CVE IDs and package names) and `HIGH`-only scans as `warn`.

### Generic / `curl` / ntfy-style

```bash
curl -X POST "https://alerts.yourdomain.com/api/v1/notify/general" \
  -H "Authorization: Bearer YOUR_SOURCE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "title": "Backup completed",
    "message": "Nightly snapshot finished in 42s",
    "severity": "info"
  }'
```

Supported severities: `info`, `warn`, `critical`.

### Uptime Kuma
- **Notification Type:** `Webhook`
- **Post URL:** `https://alerts.yourdomain.com/api/v1/hooks/uptime-kuma`
- **Request Body:** `Preset - application/json`
- **Additional Headers:**
  ```json
  { "Authorization": "Bearer YOUR_SOURCE_TOKEN" }
  ```

### Prometheus Alertmanager
```yaml
receivers:
  - name: rookery
    webhook_configs:
      - url: http://rookery:8000/api/v1/hooks/alertmanager
        send_resolved: true
        http_config:
          authorization:
            type: Bearer
            credentials_file: /etc/alertmanager/rookery.token
```

### DIUN
```env
DIUN_NOTIF_WEBHOOK_ENDPOINT=https://alerts.yourdomain.com/api/v1/hooks/diun
DIUN_NOTIF_WEBHOOK_METHOD=POST
DIUN_NOTIF_WEBHOOK_HEADERS_AUTHORIZATION=Bearer YOUR_SOURCE_TOKEN
```

### Home Assistant
In `configuration.yaml`:
```yaml
rest_command:
  rookery:
    url: "https://alerts.yourdomain.com/api/v1/notify/{{ channel | default('general') }}"
    method: POST
    headers:
      Authorization: !secret rookery_auth
      Content-Type: application/json
    payload: >-
      {"title": "{{ title }}", "message": "{{ message }}", "severity": "{{ severity | default('info') }}"}
```

---

## Delivery Order, Configuration Mode & Routing Rules

Rookery evaluates delivery in **3 clear layers**:

1. **Preferences → Notifications** *(global trigger modes)*
   - Set **Signal** and **SMS** modes: `If Push fails (0 devices)` · `Critical alerts` · `All firing alerts` · `Off`.
   - Manage registered Web Push devices, your Signal recipient number, and **Quiet Hours**.
   - Gateway URLs, credentials, sender numbers, and templates live strictly in **Admin → Delivery**.
2. **Preferences → Channels** *(per-channel defaults)*
   - Each channel shows quiet, read-only `Push`, `SMS`, and `Signal` badges with instant hover tooltips explaining the active global mode.
   - Click **Edit** on a channel to toggle `Push`, `SMS`, and `Signal` directly in the top bar (and click **Save** right next to the pencil).
3. **Preferences → Rules** *(per-alert exceptions)*
   - Override severity (`Info` / `Warn` / `Critical`), `Push`, `SMS`, or `Signal` (`Channel default` / `Always` / `Off`) for alerts matching specific text.
   - Rules are created here or automatically whenever you toggle a chip on an alert card in **Configuration mode** (or tap **Never text**).
   - Rules can be edited inline anytime without deleting and recreating them.

### Configuration Mode (Dry-Run)
Flip any webhook source to **Configuration mode** in **Admin → Webhook sources** while dialing in new alerts. Outbound **Push**, **SMS**, and **Signal** sends are held, and each alert card shows a slim top bar with persistent ON/OFF toggle chips (`Push`, `SMS`, `Signal`) so you can tune rules before switching back to **Live**.

---

## Configuring SMS / Texting

Rookery supports **Twilio** and any **Generic HTTP / OAuth2 / Bearer / Basic** JSON SMS gateway.

**Security design:** All SMS secrets (`twilio_token`, `client_secret`, `api_token`, `basic_pass`) are read strictly from `./data/config.yaml` or environment variables and are **never stored in SQLite**. The Admin UI displays read-only status badges showing whether each secret is configured.

### Delivery Modes (`sms.mode` / `SMS_MODE` or **Preferences → Notifications**)
| Mode | Behavior |
|---|---|
| `critical_only` | Texts you for `critical` alerts (recommended default) |
| `fallback` | Texts you only when Web Push reaches `0` devices |
| `all` | Texts you on every firing alert |
| `off` | Disables SMS delivery |

### Option 1 — Twilio

1. Add the `sms` section to `./data/config.yaml` *(equivalent `SMS_*` env vars also work)*:
   ```yaml
   sms:
     enabled: true
     mode: critical_only
     from_number: "+15551230000"
     to_number: "+15551239999"
     twilio_token: "your_twilio_auth_token"
   ```
2. Restart the container: `docker compose restart rookery`.
3. In Rookery, open **Admin → Delivery → SMS gateway**:
   - Set **Provider** to `Twilio`.
   - Enter your **Twilio Account SID** (`AC...`).
   - Confirm `SMS_TWILIO_TOKEN configured in config.yaml / .env` shows green.
   - Click **Save settings**, then **Send test SMS**.

### Option 2 — Generic HTTP / OAuth2 (JSON)

Works with custom PBX/VoIP SMS APIs, Telnyx, Plivo, or internal messaging gateways.

1. Add the `sms` section to `./data/config.yaml` (set only the secret matching your auth type; equivalent `SMS_*` env vars also work):
   ```yaml
   sms:
     enabled: true
     mode: critical_only
     from_number: "5551230000"
     to_number: "5551239999"

     api_url: https://api.example.com/v1/sms
     # For OAuth2 (client_credentials):
     token_url: https://api.example.com/auth/token
     client_id: your_client_id
     client_secret: your_client_secret
     scope: sms:send

     # Or for static Bearer auth:
     # api_token: your_bearer_token

     # Or for HTTP Basic auth (set username in Admin UI):
     # basic_pass: your_password
   ```
2. Restart the container: `docker compose restart rookery`.
3. In Rookery, open **Admin → Delivery → SMS gateway**:
   - Set **Provider** to `Generic HTTP / OAuth2 (JSON)`.
   - Choose **Auth type** (`OAuth2`, `Bearer`, `Basic`, or `None`).
   - Adjust the **JSON payload template** if your provider uses different field names:
     ```json
     {"fromNumber": "{from}", "toNumber": "{to}", "message": "{message}"}
     ```
     Supported placeholders: `{from}`, `{to}`, `{message}` (inserted safely after JSON parsing so quotes/newlines never break the payload).
   - Click **Save settings**, then **Send test SMS**.

### Customizing the Message Template (Signal & SMS)

In **Admin → Delivery**, edit **Message template (Signal & SMS)**:

```text
[{severity}] #{channel} — {title}
{message}
```

Supported placeholders: `{severity}`, `{channel}`, `{source}`, `{title}`, `{message}`, `{url}`.

> **Tip:** SMS carriers split messages over 160 characters into multiple segments. Keep your template concise if your provider bills per segment.

---

## Optional Signal Backup

Rookery includes an optional `signal-cli-rest-api` sidecar behind the `signal` Compose profile so you can receive free backup alerts in the **Signal** app.

> **Prerequisite:** Signal requires a **dedicated sender phone number** (for example, a free Google Voice number or spare VoIP/SIM line) separate from your personal cell. Use E.164 format (e.g., `+15550001111`) for all Signal numbers.

### Part 1 — Server / Service Setup

1. **Create the data directory with the right permissions** (`signal-cli-rest-api` runs as UID `1000`):
   ```bash
   mkdir -p ./data/signal
   sudo chown -R 1000:1000 ./data/signal
   ```
   *(Do not add `no-new-privileges:true` to `signal-api` — its `s6-overlay` init requires it off. The provided `docker-compose.yml` is already configured properly.)*

2. **Start the Signal sidecar and verify it is reachable:**
   ```bash
   docker compose --profile signal up -d
   docker exec rookery python3 -c "import urllib.request; print(urllib.request.urlopen('http://signal-api:8080/v1/about').read().decode())"
   ```

3. **Generate a Signal registration captcha:**
   - Open `https://signalcaptchas.org/registration/generate.html` in a desktop browser.
   - Solve the captcha, then **right-click "Open Signal" → Copy link address** to copy the `signalcaptcha://...` link.

4. **Register your dedicated sender number** (executed through `rookery` on the internal Docker network so `signal-api` never needs a public port):
   ```bash
   docker exec rookery python3 -c "import json,urllib.request; req=urllib.request.Request('http://signal-api:8080/v1/register/+15550001111', data=json.dumps({'captcha':'PASTE_SIGNALCAPTCHA_HERE','use_voice':False}).encode(), headers={'Content-Type':'application/json'}); print(urllib.request.urlopen(req).status)"
   ```
   *(Expected: `201`. If the SMS code never arrives on a VoIP number, retry with `'use_voice': True` to receive a voice call.)*

5. **Verify the sender number** with the 6-digit code you received:
   ```bash
   docker exec rookery python3 -c "import urllib.request; req=urllib.request.Request('http://signal-api:8080/v1/register/+15550001111/verify/123456', method='POST'); print(urllib.request.urlopen(req).status)"
   ```
   *(Expected: `201`.)*

6. **Set a friendly sender display name (recommended):**
   ```bash
   docker exec rookery python3 -c "import json,urllib.request; req=urllib.request.Request('http://signal-api:8080/v1/profiles/+15550001111', data=json.dumps({'name':'Rookery Alerts'}).encode(), headers={'Content-Type':'application/json'}, method='PUT'); print(urllib.request.urlopen(req).status)"
   ```
   *(Expected: `204`.)*

7. **Enable Signal in Rookery:**
   - Go to **Admin → Delivery**.
   - Check **Enable Signal backup delivery**.
   - Set **Signal API URL** to `http://signal-api:8080`.
   - Set **Signal sender number** to `+15550001111`.
   - Choose your **Signal backup mode** (`fallback`, `critical_only`, or `all`).
   - Click **Save settings**.
   - *(If using `fallback` mode, open **Admin → Channels** and check **Signal backup** on the channels you want to escalate.)*

### Part 2 — Phone Setup (Recipient)

1. Install **Signal** on your iPhone or Android and register your **personal** phone number (e.g., `+15550002222`).
2. In Rookery, open **Preferences**, enter `+15550002222` in **Signal phone number**, and click **Save preferences**.
3. Go to **Admin → Delivery**, enter `+15550002222` next to **Send test Signal**, and click **Send test Signal**.
4. When the test message arrives in Signal on your phone:
   - **Accept** the message request.
   - **Save** the sender number as a contact (e.g., **Rookery Alerts**).
   - **Send a quick reply** (like `"hi"`). Two-way messaging establishes trust with Signal and sharply reduces future rate limits.

### Troubleshooting: HTTP `429` Rate-Limit Challenge

Brand-new VoIP sender numbers can occasionally trigger a temporary Signal rate limit (`HTTP 429`) with a `challenge_tokens` array:

1. Open `https://signalcaptchas.org/challenge/generate.html`, solve the captcha, and copy the `signalcaptcha://...` link.
2. Submit it along with the token from the error:
   ```bash
   docker exec rookery python3 -c "import json,urllib.request; req=urllib.request.Request('http://signal-api:8080/v1/accounts/+15550001111/rate-limit-challenge', data=json.dumps({'challenge_token':'PASTE_CHALLENGE_TOKEN','captcha':'PASTE_SIGNALCAPTCHA_HERE'}).encode(), headers={'Content-Type':'application/json'}); print(urllib.request.urlopen(req).status)"
   ```
   *(Expected: `204`.)*
3. Re-send the test message from **Admin → Delivery**, then reply once from your phone.

---

## Passkeys & OIDC Single Sign-On

### Passkeys (WebAuthn / FIDO2)
Works out of the box on HTTPS (or `http://localhost:8000`) — no extra `.env` configuration required.
1. Sign in to Rookery and open **Admin → Security**.
2. Enter a label (e.g., `iPhone`, `Pixel`, `YubiKey`) and tap **Add passkey**.
3. Next time you sign in, tap **Sign in with Passkey** on the login screen.

### OIDC Single Sign-On
Supports any standards-compliant OpenID Connect provider (Authentik, Pocket ID, Authelia, Keycloak, Google, etc.) using Authorization Code Flow + **PKCE (`S256`)**. `client_secret` is read strictly from `.env` (referenced via `${OIDC_CLIENT_SECRET}` in `config.yaml`) and is never stored in SQLite.

1. In your identity provider, create an OIDC application with:
   - **Redirect / Callback URI:** `https://alerts.yourdomain.com/api/v1/auth/oidc/callback`
   - **Scopes:** `openid email profile` *(add `groups` if using `admin_group`)*
2. Set `OIDC_CLIENT_SECRET` in `.env` and configure the rest either right in the browser under **Admin → Security** (with a live status pill and copyable Callback URI) or in `./data/config.yaml`:
   ```yaml
   oidc:
     enabled: true
     issuer_url: https://auth.yourdomain.com/application/o/rookery/
     client_id: your-client-id
     client_secret: "${OIDC_CLIENT_SECRET}"
     scopes: openid email profile
     display_name: Authentik
     # Optional: auto-create member accounts on first SSO login
     auto_provision: false
     # Optional: grant admin role to users in this OIDC group
     admin_group: ""
   ```
3. A **Sign in with Authentik** button appears automatically on the login screen.

---

## Branding & Customization

Open **Admin → Branding** to customize your instance without editing files:

- **App name** & **Tagline** (updates login screen, sidebar, mobile header, and browser tab title)
- **Logo upload** (PNG, JPEG, WebP, or SVG up to 2 MB; SVGs are served with `Content-Security-Policy: sandbox` and `X-Content-Type-Options: nosniff`)
- **Accent, Background, and Card colors** with live preview and one-click reset
- **Persistent across upgrades:** All branding settings, uploaded logos (`./data/brand_logo.*`), the dynamic PWA manifest (`/manifest.webmanifest`), and optional custom icon overrides in `./data/icons/` (e.g., monochrome `badge-96x96.png`, `apple-touch-icon.png`, `favicon-32x32.png`) live in `./data/` and survive every container upgrade.

---

## Security Notes

- Passwords are hashed with **Argon2**; sessions use signed `HttpOnly` / `SameSite=Lax` cookies (`Secure` automatically enabled when `APP_URL` starts with `https://`).
- Changing a user's password increments `token_version`, invalidating older sessions.
- Webhook source tokens are hashed before storage and shown only at creation time.
- SMS and OIDC credentials are read strictly from `config.yaml` / environment variables and never persisted in SQLite.
- Container runs with `no-new-privileges:true` and stores all persistent data inside `./data`.

## Building From Source

```bash
git clone https://github.com/Waddle-Tech/Rookery.git
cd Rookery
docker build -t rookery:local .
```

## License

GNU AGPLv3 — see [LICENSE](LICENSE).
