# Deploying TechieQA API Studio to Hostinger

## ⚠️ Read this first — security

This tool was designed local-first. Its `/relay/proxy` endpoint makes HTTP requests to any URL you give it — that's the feature. On the public internet, an unprotected instance is an **open proxy** that strangers can abuse (SSRF, scanning internal networks, laundering traffic through your server).

**Before deploying anywhere public, always set both environment variables:**

```
STUDIO_USER=yourname
STUDIO_PASS=a-long-strong-password
```

With these set, every HTTP request requires Basic auth (the browser shows a login prompt once) and the WebSocket bridge requires the session cookie issued after login. Without them, the server runs open — fine on `localhost`, never fine on a public host.

Also note: each visitor's collections live in **their own browser's localStorage** — the server stores nothing. That means your data won't follow you between browsers/machines unless you use Export/Import, and teammates using the same URL never see each other's collections.

---

## Option A — Hostinger managed Node.js (Business / Cloud plans)

Hostinger's Business and Cloud hosting plans can run Node.js apps directly from hPanel — no server administration. Deploy from a GitHub repo (auto-redeploys on push), by uploading a .zip, or via the Hostinger Connector from your IDE.

1. In **hPanel → Websites → Add Website → Node.js Web App** (naming may vary slightly), choose your deploy method:
   - **GitHub**: push this project to a repo and connect it.
   - **Zip upload**: zip the project **without** `node_modules/` and `dist/` and upload it.
2. Framework: pick **Other** (this is a plain Express app). Hostinger runs `npm install`, `npm run build`, then `npm start` — all already configured in `package.json`. (`build` is a no-op here; there's no compile step. The `package`/`package:*` scripts build standalone desktop binaries and are for local use only — don't let the platform run those, they need Node 22.) The platform provides `PORT` automatically; the server reads it.
3. Set environment variables in the app's settings:
   ```
   STUDIO_USER=yourname
   STUDIO_PASS=a-long-strong-password
   NO_OPEN=1
   ```
4. Attach your domain/subdomain (e.g. `apistudio.yourdomain.com`) — SSL is managed by Hostinger on these plans.

**What works here:** the full HTTP side — requests, proxy, collections, runner, performance, mock data, Swagger import, gRPC (it's plain HTTP calls from the browser to your server, which then dials the gRPC target).

**What may not:** the **WebSocket bridge** needs the platform's proxy to pass `Upgrade` requests to your app. Managed shared platforms often don't. Test it after deploying; if WS connections fail there, that feature needs Option B. Outbound gRPC also depends on the platform allowing arbitrary outbound TCP — usually fine, but test against your real gRPC endpoint.

---

## Option B — Hostinger VPS (full control; everything works, including WebSockets)

A KVM VPS with Ubuntu 24.04 runs the complete feature set. ~20 minutes:

### 1. Install Node.js 22 and tooling

```bash
ssh root@your-vps-ip
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt-get install -y nodejs nginx
npm install -g pm2
```

### 2. Upload the project

```bash
# from your machine:
scp techieqa-api-studio-source.zip root@your-vps-ip:/opt/
# on the VPS:
cd /opt && unzip techieqa-api-studio-source.zip && cd api-studio
npm ci --omit=dev
```

### 3. Run it under PM2

```bash
STUDIO_USER=yourname STUDIO_PASS=a-long-strong-password NO_OPEN=1 PORT=4700 \
  pm2 start server.js --name api-studio --update-env
pm2 save
pm2 startup   # run the command it prints, so the app survives reboots
```

### 4. Nginx reverse proxy (with WebSocket upgrade)

`/etc/nginx/sites-available/api-studio`:

```nginx
server {
    listen 80;
    server_name apistudio.yourdomain.com;

    location / {
        proxy_pass http://127.0.0.1:4700;
        proxy_http_version 1.1;
        # required for the WebSocket bridge:
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 300s;
        client_max_body_size 30m;   # matches the app's upload limit
    }
}
```

```bash
ln -s /etc/nginx/sites-available/api-studio /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
```

### 5. DNS + free SSL

Point an `A` record for `apistudio.yourdomain.com` at the VPS IP (Hostinger hPanel → DNS), then:

```bash
apt-get install -y certbot python3-certbot-nginx
certbot --nginx -d apistudio.yourdomain.com
```

### 6. Firewall

```bash
ufw allow OpenSSH && ufw allow 'Nginx Full' && ufw enable
```

Done — `https://apistudio.yourdomain.com` prompts for your STUDIO_USER/PASS and serves the full app, WebSocket bridge included.

### Updating later

```bash
cd /opt/api-studio && <upload/replace files> && npm ci --omit=dev && pm2 restart api-studio
```

---

## Which option?

| | Managed Node.js (Business/Cloud) | VPS |
|---|---|---|
| Setup effort | Minutes, no server admin | ~20 min, you own the box |
| HTTP features / runner / gRPC | ✅ | ✅ |
| WebSocket bridge | ⚠️ platform-dependent — test it | ✅ |
| SSL | Managed | Certbot (free, 5 min) |
| Maintenance | Hostinger's problem | Yours (updates, backups) |

If the WebSocket view matters to your team, go VPS. If you mainly want the HTTP workbench reachable from anywhere, the managed plan is the lower-effort path.
