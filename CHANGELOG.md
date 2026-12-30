# Changelog

All notable changes to Rookery are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [1.2.0] - 2026-12-30

Consolidated feature release summarizing everything added since `v1.0.0` (including the `v1.1.x` series).

### Added
- **Drop-in webhook adapters & compatibility endpoints (14 total):**
  - **Discord webhook drop-in:** `POST /api/v1/hooks/discord/{token}` (single URL, no custom headers; embed color → severity, recovery auto-resolve).
  - **Gotify drop-in:** `POST /message?token={token}` (supports `?token=` and `X-Gotify-Key`).
  - **Grafana Unified Alerting:** `/api/v1/hooks/grafana` (`fingerprint` auto-resolve).
  - **Trivy CVE scans:** `/api/v1/hooks/trivy` (`CRITICAL` CVEs flagged as `critical` with top 5 CVE IDs/packages; clean re-scan auto-resolves).
  - **TrueNAS SCALE / CORE:** `/api/v1/hooks/truenas` (`dismissed` auto-resolve).
  - **Sonarr / Radarr / Prowlarr:** `/api/v1/hooks/arr` (`HealthIssue` / `HealthRestored` auto-resolve).
  - **CrowdSec:** `/api/v1/hooks/crowdsec` (decisions/bans list; `critical` when `≥ 5` decisions).
  - **Frigate NVR:** `/api/v1/hooks/frigate` (camera, label, confidence %, `end` auto-resolve).
- **Webhook source management (`Admin → Webhook sources`):**
  - Inline **Edit** (`name`, `adapter`, `default_channel_id`, `auto_resolve`) without revoking the Bearer token.
  - **Bearer token rotation** (`POST /api/v1/admin/sources/{id}/rotate`) with confirmation prompt and one-time copy box.
  - Per-source **Auto-resolve** toggle (`sources.auto_resolve`, default ON), shown only for the 10 adapters that support recovery matching (Uptime Kuma, Alertmanager, Grafana, Trivy, Proxmox, TrueNAS, Arr, Frigate, Gitea, Discord).
- **Configuration mode (dry-run) with persistent toggles:**
  - Toggle any source between **Live** and **Configuration mode**; holds outbound **Push**, **SMS**, and **Signal** sends so rules can be dialed in safely.
  - Slim top banner across alert cards with persistent clickable `Push`, `SMS`, and `Signal` ON/OFF chips (`POST /api/v1/rules/toggle`).
- **Routing rules (`Preferences → Rules`):**
  - Per-alert exceptions overriding Notifications & Channel defaults for `severity`, `Push`, `SMS`, and `Signal` (`Channel default` / `Always` / `Off`).
  - Inline **Edit** (`PUT /api/v1/rules/{id}`), plain-English rule summaries, and 1-tap **Never text** button on alert cards.
- **Passkeys (WebAuthn / FIDO2) & browser-configurable OIDC SSO (`Admin → Security`):**
  - Native passkey sign-in and management plus OIDC Authorization Code + PKCE (`S256`) with live status pill and copyable Callback URI.
- **Optional `config.yaml` with `${VAR}` env interpolation:**
  - Load non-secret settings from `./data/config.yaml` while keeping secrets strictly in `.env` (`0600`).
- **Standalone channel folders & About / update checks:**
  - Collapsible channel folders with integrated dark `FolderSelect` combobox (`GET/POST/DELETE /api/v1/folders`).
  - **Admin → About** tab with runtime status, manual GitHub release check, and redacted diagnostics copy.

### Changed
- **Unified Delivery & Preferences layout:**
  - **Preferences → Notifications:** 4 clean cards (**Push notifications**, **Signal**, **SMS**, **Quiet hours**) holding all trigger modes (`If Push fails (0 devices)` / `Critical alerts` / `All firing alerts` / `Off`, including new `signal_mode: off`).
  - **Preferences → Channels:** Quiet, read-only 1-word `Push`, `SMS`, and `Signal` badges with instant hover tooltips; clicking **Edit** turns them into inline ON/OFF toggles with **Save** right next to the pencil.
  - **Admin → Delivery:** Streamlined strictly to gateway connections, credentials, sender/recipient numbers, message template, and test buttons.
- **Instant CSS `[data-tip]` tooltips** (75ms fade, hidden on touch devices) replacing delayed native browser `title` tooltips on source, channel, and alert card controls.
- **Hub-first Web Push clicks:** Tapping a push notification always opens Rookery on the matching channel (`/?channel=<slug>`).
- **Neutral Signal wording** throughout the UI and docs (no longer labeled "backup"-only).
- **Auto-resolve expansion:** Added recovery matching to **Proxmox VE / PBS**, **Gitea**, **Discord**, and **Trivy** (10 auto-resolving adapters total).
- **Admin nav reset:** Clicking **Admin** always starts on **Webhook sources**.

### Fixed & Security
- **Upgrade-safe branding & PWA icons:** Dynamic `/manifest.webmanifest` and `./data/icons/` resolution survive container upgrades.
- **Compose `DATA_DIR` pin:** Explicitly pinned `DATA_DIR=/data` when using `env_file` so host paths in `.env` never override container storage.
- **Zero secrets in SQLite:** SMS, OIDC, JWT, and VAPID secrets remain strictly in `.env` / `config.yaml` / `/data/` files.
- **Password confirmation** field with inline mismatch feedback in **Admin → Security**.

## [1.1.9] - 2026-12-30

### Changed
- **Configuration mode slim top banner:** Replaced the footer Maintenance pill with a compact icon-first top banner across alert cards (`Configuration mode` on left; `Push`, clickable `SMS`, and clickable `Signal` chips on right). Clicking `SMS` or `Signal` disables that delivery for matching alerts immediately while always keeping `Push` visible.
- **Settings callout (`Admin → Webhook sources`):** Added a clear amber callout box explaining that while in **Configuration mode**, SMS and Signal messages are held and each card only shows what it would have sent.
- Bumped application version to `1.1.9`.

## [1.1.8] - 2026-12-30

### Changed
- **Always open Rookery on push notification tap:** Web Push notifications now always open the alert hub on the matching channel (`/?channel=<slug>`) instead of redirecting straight to external service links (external links remain on the card's **Open** button).
- **Channel delivery badges & unconfigured callouts (`Preferences → Channels`):** Each channel card now shows subtle `Signal` / `SMS` pills for the transports configured on it; when Direct SMS or Signal is not configured on the server, the forms call that out clearly instead of showing an active checkbox.
- **Neutral Signal wording:** Renamed `"Signal backup"` labels to `"Signal"` so users aren't pushed toward SMS or forced to treat Signal as backup-only.
- **Clearer Maintenance toggle (`Admin → Webhook sources`):** Updated the toggle labels to **`Live · Dry-run off`** (green dot) and **`Maintenance (holding SMS/Signal)`** (amber) with descriptive tooltips.
- Bumped application version to `1.1.8`.

## [1.1.7] - 2026-12-30

### Added
- **Maintenance (dry-run) mode on webhook sources:** Toggle any source between **Live** and **Maintenance** in **Admin → Webhook sources**. While in Maintenance, Rookery holds real SMS & Signal sends and tags each alert card with `Maintenance · Would send: SMS · Signal` (or `No text/Signal`) so you can dial in rules safely before going live.
- **Alert routing rules (`Preferences → Rules`):** Match alerts by text (global or per-channel) to override severity (`info` / `warn` / `critical`), SMS (`always` / `never`), and Signal (`always` / `never`). Channel-specific rules take priority over global rules.
- **Per-channel `SMS` toggle:** Enable or disable SMS delivery per channel in **Preferences → Channels**.
- **1-tap "Never text" button on alert cards:** Adds a channel-scoped SMS suppression rule directly from the alert feed.
- Bumped application version to `1.1.7`.

## [1.1.6] - 2026-12-30

### Fixed
- **Admin tab reset:** Navigating to **Admin** from the sidebar or mobile bottom nav now always opens on **Webhook sources** (clicking the version badge still jumps directly to **Admin → About**).
- **Compose `DATA_DIR` pin:** Explicitly pinned `DATA_DIR=/data` in `docker-compose.yml` so host `DATA_DIR` entries in `.env` never override the container data path when using `env_file`.

### Added
- **Password confirmation:** Added a **Confirm new password** field with inline mismatch feedback in **Admin → Security → Password**.
- Bumped application version to `1.1.6`.

## [1.1.5] - 2026-12-30

### Added
- **`${VAR}` / `${VAR:-default}` env interpolation in `config.yaml`:** Keep all secrets strictly inside `.env` (`0600`) and reference them from a secret-free `config.yaml` (loaded via `env_file: - .env`).
- **Browser-configurable OIDC SSO (`Admin → Security`):** Edit Display name, Issuer URL, Client ID, Scopes, Admin group, and Auto-provision directly in the UI with a live status pill (`Configured & active` / `Incomplete` / `Disabled`), copyable Callback URI, and read-only `OIDC_CLIENT_SECRET configured in .env` badge (secrets are never stored in SQLite).

### Changed
- Moved **Security** (**OIDC SSO**, **Passkeys**, and **Password**) into **Admin → Security**, trimming **Preferences** to `Notifications | Channels | Ignored`.
- Fixed the sidebar version badge highlight so switching away from **Admin → About** immediately clears the active state.
- Updated `config.example.yaml`, `.env.example`, and `docker-compose.yml` to keep secrets exclusively in `.env`.
- Bumped application version to `1.1.5`.

## [1.1.4] - 2026-12-30

### Added
- **Standalone Folders:** New `folders` table and APIs (`GET /api/v1/folders`, `POST /api/v1/admin/folders`, `DELETE /api/v1/admin/folders/{id}`) so folders can be created and removed independently of channels (with automatic backfill of existing channel folders).
- **Integrated dark `FolderSelect` combobox:** Replaced the native browser `<datalist>` dropdown with a matching dark combobox featuring live filtering, clear button, `No folder`, and inline `Create folder "..."`.

### Changed
- **Tabbed Preferences (`Notifications | Channels | Ignored | Security`):**
  - Unified all folder creation, channel creation/editing/deletion, and per-channel notification settings (subscribe, severity, mute) inside **Preferences → Channels**.
  - Moved **Passkeys** and **Change password** into **Preferences → Security**.
  - Removed the redundant **Channels** tab from **Admin**.
- **Direct About navigation:** Removed the separate About modal; clicking the version text above **Sign out** (or in the mobile header) jumps directly to **Admin → About**.
- Bumped application version to `1.1.4` (`/api/health`, FastAPI metadata, and frontend `package.json`).

## [1.1.3] - 2026-12-30

### Added
- **About modal & Admin → About tab:**
  - Clickable version badge (`v1.1.3`) in the sidebar footer and mobile header opens a quick **About** modal from anywhere without leaving the feed (with version, update status dot, config/branding/delivery summary, and Changelog/GitHub links).
  - New **Admin → About** tab with a 2×2 runtime status grid (`Config`, `Database`, `Delivery`, `Auth`), manual **Check updates** button (cached 6h against GitHub releases, fails gracefully offline), and a redacted **Copy diagnostics** button (zero secrets).
- **Channel Folders:**
  - Optional `folder` field on channels (`channels.folder` column with automatic idempotent migration).
  - Group channels into collapsible folders in the sidebar (collapse state persisted in `localStorage`) and filter the alert feed by folder on both desktop and mobile.
  - Manage folders directly in **Admin → Channels** (with autocomplete from existing folder names).

### Changed
- Made the desktop sidebar sticky to the viewport height (`md:sticky md:top-0 md:h-dvh`) with an independently scrolling Channels list so **Version** and **Sign out** always stay visible.
- Simplified update status wording to clearly show `Up to date` or `Not up to date — you are on release vX.Y.Z, the current release is vA.B.C` (with clickable release link).
- Bumped application version to `1.1.3` (`/api/health`, FastAPI metadata, and frontend `package.json`).

## [1.1.2] - 2026-12-30

### Fixed
- **Upgrade-safe branding & PWA icons:**
  - `/manifest.webmanifest` is now served dynamically from SQLite branding settings (`app_name`, `app_tagline`, `bg_color`) and `/data/brand_logo.*`, so installed PWA names, colors, and icons survive every container upgrade.
  - `/icons/{name}` now resolves in order: `./data/icons/{name}` → `./data/brand_logo.*` (for app icons, keeping `badge-96x96.png` monochrome unless explicitly overridden in `./data/icons/`) → built-in static defaults.
  - Bumped application version to `1.1.2` (`/api/health`, FastAPI metadata, and frontend `package.json`).

## [1.1.1] - 2026-12-30

### Added
- **Optional `/data/config.yaml` support:**
  - Load core, Signal, SMS, OIDC, admin bootstrap, JWT, and VAPID settings from `./data/config.yaml` via `PyYAML` (override path with `CONFIG_FILE`).
  - Precedence is **non-empty environment variables → `config.yaml` → built-in defaults**, keeping existing `.env`-only deployments and Docker one-liners 100% compatible.
  - Added [`config.example.yaml`](config.example.yaml) documenting every available option.

### Changed
- Slimmed down `docker-compose.yml` and `.env.example` to keep only core Docker/Traefik/bootstrap variables; optional Signal, SMS, and OIDC settings now live cleanly in `config.yaml`.
- Updated `AdminView.tsx` SMS secret status labels and `README.md` examples to reference `config.yaml`.
- Bumped application version to `1.1.1` (`/api/health`, FastAPI metadata, and frontend `package.json`).

## [1.1.0] - 2026-12-30

### Added
- **Passkeys (WebAuthn / FIDO2):**
  - Sign in with Face ID, Touch ID, Android biometrics, or hardware security keys via the new **Sign in with Passkey** button on the login screen (supports discoverable/usernameless login).
  - Manage passkeys under **Preferences → Passkeys** (add with custom label, view last-used date, and remove).
  - Single-use 5-minute WebAuthn challenges and `sign_count` verification via `webauthn` (`backend/sso.py`).
  - Zero new frontend npm dependencies (native browser WebAuthn API in `frontend/src/webauthn.ts`).
- **OIDC Single Sign-On:**
  - OpenID Connect Authorization Code Flow with **PKCE (`S256`)**, `HttpOnly` signed `state`/`nonce` cookie, and full JWKS ID token verification via `PyJWT`.
  - Compatible with Authentik, Pocket ID, Authelia, Keycloak, Google, and any standards-compliant OIDC provider.
  - Strictly `.env`-configured (`OIDC_ENABLED`, `OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_SCOPES`, `OIDC_DISPLAY_NAME`, `OIDC_AUTO_PROVISION`, `OIDC_ADMIN_GROUP`) — client secrets are never stored in SQLite.
  - Callback URI: `https://<your-domain>/api/v1/auth/oidc/callback`.
  - Automatic account linking by `oidc_sub` or matching username/email, optional auto-provisioning, and optional admin group mapping.
- **Documentation & Compose:**
  - Added `OIDC_*` variables to `docker-compose.yml` and `.env.example`, plus setup instructions in `README.md`.
  - Added step-by-step **Signal Backup** setup instructions covering both the server sidecar and phone recipient setup, plus `HTTP 429` rate-limit challenge troubleshooting.
  - Added the optional `signal-api` sidecar to the inline Docker Compose example in `README.md`.

### Changed
- Updated iOS, Android, and desktop PWA wording across `README.md`, `backend/main.py`, and `PreferencesView.tsx`.
- Added explicit detection for non-Safari iOS browsers (such as Firefox for iOS) to guide users to open Rookery in Safari before **Add to Home Screen**.
- Bumped application version to `1.1.0` (`/api/health`, FastAPI metadata, and frontend `package.json`).

### Security
- Added unique `oidc_sub` index migration on `users` and `passkeys` table with cascade delete.
- OIDC secrets remain exclusively in `.env` and are never exposed through any API endpoint.

## [1.0.0] - 2026-12-28

### Added
- Initial public release of **Rookery** under GNU AGPLv3.
- Real-time alert feed (SSE), deduplication, active-only default view, Seen (eyeball), Resolve, and Ignore rules.
- Native Web Push (VAPID) PWA for iOS (16.4+), Android, and desktop.
- Multi-provider SMS gateway (`Generic HTTP / OAuth2 / Bearer / Basic` JSON + `Twilio`) with `.env`-only secrets and customizable message templates.
- Optional Signal backup sidecar (`signal-cli-rest-api`, `--profile signal`).
- Optional built-in Traefik v3 reverse proxy (`--profile proxy`).
- Admin branding customization (app name, tagline, logo upload, and theme colors).
