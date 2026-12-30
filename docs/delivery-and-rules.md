# Delivery, Configuration Mode & Routing Rules

Rookery separates **gateway plumbing** from **delivery behavior** so you always know why an alert did or didn't fire.

---

## The 3-Layer Delivery Order

1. **`Preferences → Notifications`** *(global trigger modes)*
   - Four clean cards: **Push notifications**, **Signal**, **SMS**, and **Quiet hours**.
   - Admins set global trigger modes for **Signal** and **SMS** here:
     - `If Push fails (0 devices)` (`fallback`)
     - `Critical alerts` (`critical_only`)
     - `All firing alerts` (`all`)
     - `Off` (`off`)
   - Standard users see the active global modes read-only.
   - Gateway URLs, credentials, sender numbers, and templates live strictly in **`Admin → Delivery`**.
2. **`Preferences → Channels`** *(per-channel defaults)*
   - Group channels into collapsible folders (standalone folders can be created independently of channels).
   - Each channel header displays quiet, read-only `Push`, `SMS`, and `Signal` badges with instant hover tooltips explaining the active global mode.
   - Click **Edit** (`Pencil`) on a channel to toggle `Push`, `SMS`, and `Signal` directly in the header bar, then click **Save** right next to the pencil.
   - Set per-channel **Min severity** (`Info` / `Warn` / `Critical`) and **Mute** (`1h`, `8h`, or custom `min` / `hr`).
3. **`Preferences → Rules`** *(per-alert exceptions)*
   - Overrides layers 1 and 2 for alerts matching specific text (global or channel-specific; channel-specific rules take priority).
   - Created manually in **Preferences → Rules** or automatically when you toggle a chip on an alert card in **Configuration mode** (or tap **Never text**).
   - Edit any existing rule inline (**Edit** → **Save**) without deleting and recreating it.

---

## Configuration Mode (Dry-Run)

When connecting a noisy new source (like Uptime Kuma), flip it to **Configuration mode** in **Admin → Webhook sources**:

- Outbound **Push**, **SMS**, and **Signal** sends are held.
- Every alert card shows a slim **Configuration mode** top bar with persistent clickable **Push**, **SMS**, and **Signal** ON/OFF chips.
- Toggling any chip saves a routing rule for that alert immediately (amber = ON, muted strikethrough = OFF).
- Once tuned, flip the source back to **Live**.

---

## SMS / Texting

Rookery supports **Twilio** and any **Generic HTTP / OAuth2 / Bearer / Basic** JSON SMS gateway.

**Security:** All SMS secrets (`twilio_token`, `client_secret`, `api_token`, `basic_pass`) are read strictly from `.env` (referenced via `${VAR}` in `./data/config.yaml`) and are **never stored in SQLite**.

### Option 1 — Twilio

1. Set the secret in `.env`:
   ```env
   SMS_TWILIO_TOKEN=your_twilio_auth_token
   ```
2. Add the `sms` section to `./data/config.yaml`:
   ```yaml
   sms:
     enabled: true
     mode: critical_only
     from_number: "+15551230000"
     to_number: "+15551239999"
     twilio_token: "${SMS_TWILIO_TOKEN}"
   ```
3. Restart: `docker compose restart rookery`.
4. Open **Admin → Delivery → SMS gateway**:
   - Set **Provider** to `Twilio` and enter your **Twilio Account SID** (`AC...`).
   - Verify the green `SMS_TWILIO_TOKEN configured in config.yaml / .env` badge.
   - Click **Save settings**, then **Send test SMS**.

### Option 2 — Generic HTTP / OAuth2 (JSON)

Works with custom PBX/VoIP SMS APIs, Telnyx, Plivo, or internal gateways.

1. Set only the secret(s) your auth mode uses in `.env`:
   ```env
   SMS_CLIENT_ID=your_client_id
   SMS_CLIENT_SECRET=your_client_secret
   # Or SMS_API_TOKEN=... (Bearer)
   # Or SMS_BASIC_PASS=... (Basic)
   ```
2. Add the `sms` section to `./data/config.yaml`:
   ```yaml
   sms:
     enabled: true
     mode: critical_only
     from_number: "5551230000"
     to_number: "5551239999"
     api_url: https://api.example.com/v1/sms
     token_url: https://api.example.com/auth/token
     client_id: "${SMS_CLIENT_ID}"
     client_secret: "${SMS_CLIENT_SECRET}"
     scope: sms:send
   ```
3. Restart: `docker compose restart rookery`.
4. Open **Admin → Delivery → SMS gateway**:
   - Set **Provider** to `Generic HTTP / OAuth2 (JSON)` and choose **Auth type** (`OAuth2`, `Bearer`, `Basic`, or `None`).
   - Customize the JSON payload template if needed:
     ```json
     {"fromNumber": "{from}", "toNumber": "{to}", "message": "{message}"}
     ```
     Placeholders: `{from}`, `{to}`, `{message}` (inserted safely after JSON parsing).
   - Click **Save settings**, then **Send test SMS**.

### Message Template (Signal & SMS)

Edit **Message template (Signal & SMS)** in **Admin → Delivery**:

```text
[{severity}] #{channel} — {title}
{message}
```

Supported placeholders: `{severity}`, `{channel}`, `{source}`, `{title}`, `{message}`, `{url}`.

> SMS carriers split messages over 160 characters into multiple segments — keep the template concise if your provider bills per segment.

---

## Signal Delivery

Rookery includes an optional `signal-cli-rest-api` sidecar behind the `signal` Compose profile.

> **Prerequisite:** Signal requires a **dedicated sender phone number** (e.g., Google Voice or a spare VoIP/SIM line) separate from your personal number, in E.164 format (`+15550001111`).

### Part 1 — Server / Service Setup

1. **Create the data directory** (`signal-cli-rest-api` runs as UID `1000`):
   ```bash
   mkdir -p ./data/signal
   sudo chown -R 1000:1000 ./data/signal
   ```
   *(Do not add `no-new-privileges:true` to `signal-api`; its `s6-overlay` init requires it off. The shipped `docker-compose.yml` handles this.)*

2. **Start the sidecar and verify reachability:**
   ```bash
   docker compose --profile signal up -d
   docker exec rookery python3 -c "import urllib.request; print(urllib.request.urlopen('http://signal-api:8080/v1/about').read().decode())"
   ```

3. **Generate a registration captcha:**
   - Open `https://signalcaptchas.org/registration/generate.html` in a desktop browser.
   - Solve the captcha, then **right-click "Open Signal" → Copy link address** (`signalcaptcha://...`).

4. **Register your dedicated sender number** (executed inside the Docker network so `signal-api` never needs a public port):
   ```bash
   docker exec rookery python3 -c "import json,urllib.request; req=urllib.request.Request('http://signal-api:8080/v1/register/+15550001111', data=json.dumps({'captcha':'PASTE_SIGNALCAPTCHA_HERE','use_voice':False}).encode(), headers={'Content-Type':'application/json'}); print(urllib.request.urlopen(req).status)"
   ```
   *(Expected: `201`. If SMS doesn't arrive on a VoIP number, retry with `'use_voice': True`.)*

5. **Verify the sender number** with the 6-digit code:
   ```bash
   docker exec rookery python3 -c "import urllib.request; req=urllib.request.Request('http://signal-api:8080/v1/register/+15550001111/verify/123456', method='POST'); print(urllib.request.urlopen(req).status)"
   ```
   *(Expected: `201`.)*

6. **Set a sender display name (recommended):**
   ```bash
   docker exec rookery python3 -c "import json,urllib.request; req=urllib.request.Request('http://signal-api:8080/v1/profiles/+15550001111', data=json.dumps({'name':'Rookery Alerts'}).encode(), headers={'Content-Type':'application/json'}, method='PUT'); print(urllib.request.urlopen(req).status)"
   ```
   *(Expected: `204`.)*

7. **Enable Signal in Rookery:**
   - Go to **Admin → Delivery**: check **Enable Signal delivery**, set **Signal API URL** (`http://signal-api:8080`) and **Signal sender number** (`+15550001111`), and click **Save settings**.
   - Go to **Preferences → Notifications → Signal**: choose your trigger **Mode** (`If Push fails (0 devices)` / `Critical alerts` / `All firing alerts` / `Off`).
   - Go to **Preferences → Channels**: click **Edit** on each channel you want on Signal, toggle **Signal** on in the top bar, and click **Save**.

### Part 2 — Phone Setup (Recipient)

1. Install **Signal** on your phone with your personal number (e.g., `+15550002222`).
2. In **Preferences → Notifications → Signal**, enter `+15550002222` in **Your Signal number** and click **Save**.
3. Send a test from **Admin → Delivery → Send test Signal**.
4. When it arrives: **accept** the message request, save the sender as a contact, and send a quick reply (e.g., `"hi"`) to reduce future rate limits.

### Troubleshooting: HTTP `429` Rate-Limit Challenge

New VoIP sender numbers can trigger a temporary Signal `HTTP 429` with a `challenge_tokens` array:

1. Open `https://signalcaptchas.org/challenge/generate.html`, solve the captcha, and copy the `signalcaptcha://...` link.
2. Submit the challenge token:
   ```bash
   docker exec rookery python3 -c "import json,urllib.request; req=urllib.request.Request('http://signal-api:8080/v1/accounts/+15550001111/rate-limit-challenge', data=json.dumps({'challenge_token':'PASTE_CHALLENGE_TOKEN','captcha':'PASTE_SIGNALCAPTCHA_HERE'}).encode(), headers={'Content-Type':'application/json'}); print(urllib.request.urlopen(req).status)"
   ```
   *(Expected: `204`.)*
3. Re-send a test from **Admin → Delivery** and reply once from your phone.
