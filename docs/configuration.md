# Configuration Guide

Rookery supports both environment variables (`.env`) and an optional YAML config file (`./data/config.yaml`) with `${VAR}` interpolation.

For copy-paste starter templates, see:
- [`docker-compose.yml`](../docker-compose.yml)
- [`.env.example`](../.env.example)
- [`config.example.yaml`](../config.example.yaml)

---

## Precedence & Secret Handling

Rookery resolves every setting in this order:

1. **Non-empty environment variables** (`.env` or `-e` flags)
2. **`./data/config.yaml`** (override path with `CONFIG_FILE`)
3. **Built-in defaults**

Inside `config.yaml`, use `${VAR}` or `${VAR:-default}` to pull secrets from `.env` (`env_file: - .env`):

```yaml
sms:
  client_id: "${SMS_CLIENT_ID}"
  client_secret: "${SMS_CLIENT_SECRET}"

oidc:
  client_secret: "${OIDC_CLIENT_SECRET}"
```

- **Keep secrets strictly in `.env` (`chmod 600 .env`).** That keeps `config.yaml` safe to back up or share.
- **No secrets in SQLite:** SMS, OIDC, JWT, and VAPID secrets are never stored in `rookery.db`. The Admin UI shows read-only status badges indicating whether each secret is configured.
- **`DATA_DIR=/data` is pinned** in `docker-compose.yml` under `environment:` so a host-level `DATA_DIR` in `.env` never overrides the container storage path when using `env_file`.
- Restart after editing `.env` or `config.yaml`: `docker compose restart rookery`.

---

## Quick Setup for `config.yaml`

```bash
mkdir -p ./data
curl -fsSL https://raw.githubusercontent.com/Waddle-Tech/Rookery/main/config.example.yaml -o ./data/config.yaml
chmod 600 ./data/config.yaml
```

Every section and key in `config.yaml` is optional — delete or comment out what you don't use.

---

## Reference Tables

### Core & Docker

| YAML key | Env var | Default | Description |
| --- | --- | --- | --- |
| — | `PORT` | `8000` | Host port mapped to container port `8000` |
| — | `APP_DOMAIN` | `alerts.example.com` | Hostname used by the optional built-in Traefik proxy (`--profile proxy`) |
| — | `ACME_EMAIL` | `alerts@example.com` | Let's Encrypt email for `--profile proxy` |
| — | `DATA_DIR` | `/data` | Container data path (keep pinned to `/data` in Compose) |
| — | `CONFIG_FILE` | `/data/config.yaml` | Optional alternate path to `config.yaml` |
| `app_url` | `APP_URL` | `http://localhost:8000` | Exact browser URL; use `https://` in production for Web Push |
| `tz` | `TZ` | `UTC` | Timezone used for Quiet Hours (e.g., `America/Denver`, `Europe/London`) |
| `vapid_subject` | `VAPID_SUBJECT` | `mailto:alerts@example.com` | Contact URI included in VAPID Web Push requests |
| `cookie_secure` | `COOKIE_SECURE` | auto | Overrides `Secure` cookie flag (defaults `true` for `https://` `app_url`) |
| `jwt_secret` | `JWT_SECRET` | auto-generated | Optional fixed signing key; defaults to `./data/jwt.secret` |

### Admin Bootstrap (first startup only)

| YAML key | Env var | Default | Description |
| --- | --- | --- | --- |
| `admin.username` | `ADMIN_USERNAME` | `admin` | Initial admin username |
| `admin.password` | `ADMIN_PASSWORD` | generated | Initial admin password |

### Signal Delivery

See [Delivery & Routing Rules](delivery-and-rules.md#signal-delivery) for sidecar and phone registration steps.

| YAML key | Env var | Default | Description |
| --- | --- | --- | --- |
| `signal.api_url` | `SIGNAL_API_URL` | `http://signal-api:8080` | Internal URL for `signal-cli-rest-api` |
| `signal.sender_number` | `SIGNAL_SENDER_NUMBER` | `""` | Dedicated sender phone number in E.164 format (quote in YAML) |
| `signal.mode` | `SIGNAL_MODE` | `fallback` | `fallback` · `critical_only` · `all` · `off` (also editable in **Preferences → Notifications**) |

### SMS / Texting Gateway

See [Delivery & Routing Rules](delivery-and-rules.md#sms--texting) for Twilio and Generic HTTP setup.

| YAML key | Env var | Default | Description |
| --- | --- | --- | --- |
| `sms.enabled` | `SMS_ENABLED` | `false` | Enable outbound SMS gateway |
| `sms.mode` | `SMS_MODE` | `critical_only` | `critical_only` · `fallback` · `all` · `off` (also editable in **Preferences → Notifications**) |
| `sms.from_number` | `SMS_FROM_NUMBER` | `""` | Sender phone number (quote in YAML) |
| `sms.to_number` | `SMS_TO_NUMBER` | `""` | Default recipient phone number (quote in YAML) |
| `sms.api_url` | `SMS_API_URL` | `""` | Generic HTTP POST endpoint |
| `sms.token_url` | `SMS_TOKEN_URL` | `""` | OAuth2 token URL (`client_credentials`) |
| `sms.client_id` | `SMS_CLIENT_ID` | `""` | OAuth2 client ID (keep in `.env`) |
| `sms.client_secret` | `SMS_CLIENT_SECRET` | `""` | OAuth2 client secret (keep in `.env`) |
| `sms.scope` | `SMS_SCOPE` | `sms:send` | OAuth2 scope |
| `sms.api_token` | `SMS_API_TOKEN` | `""` | Static Bearer token (keep in `.env`) |
| `sms.basic_pass` | `SMS_BASIC_PASS` | `""` | HTTP Basic password (keep in `.env`; username is set in **Admin → Delivery**) |
| `sms.twilio_token` | `SMS_TWILIO_TOKEN` | `""` | Twilio Auth Token (keep in `.env`; Account SID is set in **Admin → Delivery**) |

### OIDC Single Sign-On

Non-secret OIDC options can also be edited directly in **Admin → Security**. See [Auth & Security](auth-and-security.md#oidc-single-sign-on).

| YAML key | Env var | Default | Description |
| --- | --- | --- | --- |
| `oidc.enabled` | `OIDC_ENABLED` | `false` | Enable OIDC sign-in button on the login screen |
| `oidc.issuer_url` | `OIDC_ISSUER_URL` | `""` | Provider issuer URL (used for `.well-known/openid-configuration`) |
| `oidc.client_id` | `OIDC_CLIENT_ID` | `""` | OAuth2 / OIDC client ID |
| `oidc.client_secret` | `OIDC_CLIENT_SECRET` | `""` | Client secret (keep in `.env`, never in SQLite) |
| `oidc.scopes` | `OIDC_SCOPES` | `openid email profile` | Requested scopes (add `groups` if using `admin_group`) |
| `oidc.display_name` | `OIDC_DISPLAY_NAME` | `SSO` | Button label (`Sign in with <display_name>`) |
| `oidc.auto_provision` | `OIDC_AUTO_PROVISION` | `false` | Auto-create member accounts on first SSO login |
| `oidc.admin_group` | `OIDC_ADMIN_GROUP` | `""` | Optional group name granting the `admin` role |

### Custom VAPID Keys (Optional)

Leave blank to auto-generate and persist in `./data/vapid.json`:

| YAML key | Env var | Default | Description |
| --- | --- | --- | --- |
| `vapid.private_key` | `VAPID_PRIVATE_KEY` | auto-generated | Base64URL VAPID private key (keep in `.env`) |
| `vapid.public_key` | `VAPID_PUBLIC_KEY` | auto-generated | Base64URL VAPID public key |

---

## Branding & Upgrade-Safe Persistence

Open **Admin → Branding** to customize Rookery without rebuilding the container:

- **App name & tagline** (updates login screen, sidebar, mobile header, and browser tab title)
- **Logo upload** (PNG, JPEG, WebP, or SVG up to 2 MB; SVGs are served sandboxed)
- **Accent, background, and card colors** with live preview and one-click reset

Everything in `./data/` survives upgrades:
- `rookery.db` (users, channels, folders, alerts, routing rules, branding settings)
- `jwt.secret` and `vapid.json`
- `config.yaml` and `brand_logo.*`
- Optional icon overrides under `./data/icons/` (`badge-96x96.png`, `apple-touch-icon.png`, `favicon-32x32.png`)
- `/manifest.webmanifest` is generated dynamically from your saved branding settings and logo

---

## Upgrading & Backups

Back up `.env` and `./data/` (contains your database, keys, config, and custom branding). To upgrade:

```bash
docker compose pull
docker compose up -d
```

Check your running version anytime by clicking the version badge above **Sign out** (opens **Admin → About** with runtime status, manual GitHub release check, and redacted diagnostics copy).
