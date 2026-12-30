# Webhook Sources & Adapters

Rookery supports **14 inbound webhook adapters and drop-in compatibility endpoints** out of the box — no extra ports required.

---

## Managing Sources (`Admin → Webhook sources`)

1. Create a source, pick an **adapter** and default **channel**, and optionally toggle **Auto-resolve alerts when recovery is received** (shown only for adapters that support recovery events).
2. Copy the generated URL and Bearer token — the token is shown **once** and stored hashed.
3. Manage existing sources anytime without losing integrations:
   - **Live / Configuration mode:** Hold outbound Push, SMS, and Signal sends while dialing in rules (see [Delivery & Routing Rules](delivery-and-rules.md#configuration-mode-dry-run)).
   - **Edit (`Pencil`):** Update the source name, adapter, default channel, or auto-resolve toggle **without** revoking its token.
   - **Rotate token (`Refresh`):** Immediately issues a new Bearer token (with confirmation) and displays the new token once.
   - **Delete (`Trash`):** Permanently revokes the source and token.

> Turning **Auto-resolve** off on a source logs recovery webhooks as regular `firing` entries without an `external_key`.

---

## Supported Adapters Reference

| Adapter | Endpoint | Auth | Auto-resolve |
| --- | --- | --- | --- |
| **Generic / ntfy-style** | `POST /api/v1/notify/{channel}` or `/ntfy/{channel}` | `Authorization: Bearer` / `Basic` / `?token=` | Manual (`status: "resolved"` + `key`) |
| **Discord (drop-in URL)** | `POST /api/v1/hooks/discord/{token}` | Token in URL path (no headers) | Yes (green embed or `UP` / `RESOLVED` / `OK`) |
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

---

## Setup Examples

### Discord Webhook Drop-In (No Custom Headers)

For apps that only accept a single Discord webhook URL:

1. Create a source with adapter **Discord webhook (drop-in URL)**.
2. Paste the generated URL directly:
   ```text
   https://alerts.yourdomain.com/api/v1/hooks/discord/YOUR_SOURCE_TOKEN
   ```
3. Treat this URL as a secret — the token is embedded in the path.

Red embeds map to `critical`, amber/orange/yellow to `warn`, and green embeds (or `UP:` / `RESOLVED:` / `OK:`) resolve prior alerts with the same subject.

### Gotify Drop-In

1. Create a source with adapter **Gotify `/message` (drop-in)**.
2. Point Gotify clients at `https://alerts.yourdomain.com` with token `YOUR_SOURCE_TOKEN` (or `POST /message?token=YOUR_SOURCE_TOKEN`, or pass header `X-Gotify-Key: YOUR_SOURCE_TOKEN`).

Priority `≥ 8` maps to `critical`, `4–7` to `warn`, and `< 4` to `info`.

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

Supported severities: `info`, `warn`, `critical`. To auto-resolve a generic alert later, include `"status": "resolved"` and the same `"key"` / `"external_key"`.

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

### Grafana Unified Alerting

- Create a **Webhook** contact point pointing to `https://alerts.yourdomain.com/api/v1/hooks/grafana`
- **HTTP Method:** `POST`
- **Authorization Header:** `Bearer YOUR_SOURCE_TOKEN`

### Trivy (CVE Scans)

Send Trivy JSON output (or Trivy-operator webhooks) to `https://alerts.yourdomain.com/api/v1/hooks/trivy` with `Authorization: Bearer YOUR_SOURCE_TOKEN`:

```bash
trivy image --format json nginx:latest | \
  curl -fsS -X POST "https://alerts.yourdomain.com/api/v1/hooks/trivy" \
    -H "Authorization: Bearer YOUR_SOURCE_TOKEN" \
    -H "Content-Type: application/json" \
    --data-binary @-
```

- Any `CRITICAL` CVE triggers a `critical` alert listing the top 5 CVE IDs and packages.
- `HIGH`-only scans trigger `warn`.
- A clean re-scan (0 Critical/High CVEs) automatically resolves the previous alert for that image.

### TrueNAS SCALE / CORE, Arr, Frigate, Proxmox, Gitea & CrowdSec

Point each app's webhook notification at:

```text
https://alerts.yourdomain.com/api/v1/hooks/<adapter>
```

with header `Authorization: Bearer YOUR_SOURCE_TOKEN`, replacing `<adapter>` with `truenas`, `arr`, `frigate`, `proxmox`, `gitea`, or `crowdsec`.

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
