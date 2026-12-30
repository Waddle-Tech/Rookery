# Authentication & Security

---

## Passkeys (WebAuthn / FIDO2)

Works out of the box on HTTPS (or `http://localhost:8000`) — no extra configuration required.

1. Sign in to Rookery and open **Admin → Security**.
2. Enter a device label (e.g., `iPhone`, `Pixel`, `YubiKey`) and click **Add passkey**.
3. Next time you sign in, tap **Sign in with Passkey** on the login screen (supports discoverable / usernameless login).

---

## OIDC Single Sign-On

Supports any standards-compliant OpenID Connect provider (Authentik, Pocket ID, Authelia, Keycloak, Google, etc.) using Authorization Code Flow with **PKCE (`S256`)**.

1. Create an OIDC application in your identity provider with:
   - **Redirect / Callback URI:** `https://alerts.yourdomain.com/api/v1/auth/oidc/callback`
   - **Scopes:** `openid email profile` *(add `groups` if using `admin_group`)*
2. Set `OIDC_CLIENT_SECRET` in `.env` (`chmod 600 .env`) and restart if changed:
   ```env
   OIDC_CLIENT_SECRET=your_client_secret
   ```
   *(Client secrets are never stored in SQLite.)*
3. Configure the remaining fields either:
   - **In the browser (`Admin → Security`):** Edit Display name, Issuer URL, Client ID, Scopes, Admin group, and Auto-provision with a live status pill (`Configured & active` / `Incomplete` / `Disabled`) and copyable Callback URI.
   - **Or in `./data/config.yaml`:**
     ```yaml
     oidc:
       enabled: true
       issuer_url: https://auth.yourdomain.com/application/o/rookery/
       client_id: your-client-id
       client_secret: "${OIDC_CLIENT_SECRET}"
       scopes: openid email profile
       display_name: Authentik
       auto_provision: false
       admin_group: ""
     ```
4. A **Sign in with Authentik** button appears automatically on the login screen.

---

## Security Design

- **Password hashing:** Argon2; changing a password requires confirmation and increments `token_version` to invalidate older sessions.
- **Session cookies:** Signed `HttpOnly` / `SameSite=Lax` cookies; `Secure` is automatically enabled when `APP_URL` starts with `https://`.
- **Origin checking:** Cookie-authenticated requests validate request origin to block cross-site requests.
- **Hashed webhook tokens:** Source tokens are hashed before storage and shown only once at creation or rotation.
- **Zero secrets in SQLite:** SMS, OIDC, JWT, and VAPID credentials live exclusively in `.env` / `config.yaml` / `./data/` files.
- **Uploaded SVG safety:** Custom SVG logos are served with `Content-Security-Policy: sandbox` and `X-Content-Type-Options: nosniff`.
- **Container hardening:** Runs with `no-new-privileges:true` as non-root UID `1000`, with all persistent data isolated in `./data`.
