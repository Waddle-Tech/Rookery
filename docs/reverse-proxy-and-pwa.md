# Reverse Proxy & PWA Setup

Modern browsers require **HTTPS** for Service Workers and Web Push notifications (`http://localhost:8000` also works for local testing).

Put Rookery behind a reverse proxy forwarding to port `8000`, and set **`APP_URL=https://alerts.yourdomain.com`** in `.env` so `Secure` session cookies and notification links match your public URL.

---

## Reverse Proxy Examples

### Built-in Traefik Proxy (included in `docker-compose.yml`)

Set `APP_DOMAIN`, `ACME_EMAIL`, and `APP_URL=https://alerts.yourdomain.com` in `.env`, ensure ports `80` and `443` point to your host, and run:

```bash
docker compose --profile proxy up -d
```

### Caddy (external — automatic HTTPS & SSE)

```caddyfile
alerts.yourdomain.com {
    reverse_proxy rookery:8000
}
```

*(Replace `rookery:8000` with `127.0.0.1:8000` if Caddy runs on the host outside Docker.)*

### Nginx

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

### Nginx Proxy Manager (UI)

- **Domain Names:** `alerts.yourdomain.com`
- **Scheme / Forward Host / Port:** `http` / `rookery` (or your host IP) / `8000`
- **SSL tab:** Request a Let's Encrypt cert and enable **Force SSL**
- **Advanced tab:** Add `proxy_buffering off;` so live SSE updates don't stall

### External Traefik (Docker Labels)

Add these labels under `services.rookery` (attached to your Traefik `proxy` network):

```yaml
labels:
  - "traefik.enable=true"
  - "traefik.http.routers.rookery.entrypoints=https"
  - "traefik.http.routers.rookery.rule=Host(`alerts.yourdomain.com`)"
  - "traefik.http.routers.rookery.tls=true"
  - "traefik.http.routers.rookery.tls.certresolver=letsencrypt"
  - "traefik.http.services.rookery.loadbalancer.server.port=8000"
```

### Cloudflare Tunnel

1. In **Zero Trust → Networks → Tunnels**, add a **Public Hostname**: `alerts.yourdomain.com`.
2. Set **Service** to `HTTP` → `rookery:8000` (or `http://HOST_IP:8000`).
3. Ensure `APP_URL=https://alerts.yourdomain.com` is set in `.env`.

> **Tip:** If you run **CrowdSec** or a WAF in front of Rookery, whitelist your internal Docker/LAN subnet so webhook callers aren't accidentally rate-limited.

---

## Installing the PWA & Enabling Web Push

Tapping any Web Push notification always opens Rookery directly on the matching channel (`/?channel=<slug>`) — external links remain on the card's **Open** button.

### Android (Chrome / Edge / Firefox)

1. Open your Rookery HTTPS URL.
2. Tap **Install app** / **Add to Home screen**.
3. Open the installed app, go to **Preferences → Notifications → Push notifications**, and tap **Enable on this device**.
4. Tap **Test** to verify delivery.

### iPhone / iPad (iOS 16.4+)

**Safari is required on iOS** — Apple blocks third-party browsers (such as Firefox, Chrome, or Edge for iOS) from installing Web Push PWAs.

1. Open your Rookery HTTPS URL in **Safari**.
2. Tap **Share** → **Add to Home Screen** → **Add**.
3. Launch **Rookery** from your Home Screen icon (not inside Safari).
4. Go to **Preferences → Notifications → Push notifications**, tap **Enable on this device**, and allow notifications.
5. Tap **Test** to verify delivery.

### Desktop (Firefox / Chrome / Edge)

Open your Rookery HTTPS URL (or `http://localhost:8000`), go to **Preferences → Notifications → Push notifications**, and click **Enable on this device**. *(Firefox Private Browsing blocks Web Push by design.)*
