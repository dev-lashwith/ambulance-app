# Production Deployment Guide (`https://ambulance.redignex.in`)

This guide covers deploying the backend + Next.js Admin Panel on a **Linux VPS using aaPanel** and building **Android APKs** for `driver-app` and `public-app`.

---

## Part 1: Deploy Backend & Admin Panel on Linux VPS (aaPanel)

### 1. Prerequisites on VPS
- **DNS:** Point `ambulance.redignex.in` (`A` record) to your VPS public IPv4 address.
- **Node.js 24+** (minimum `v22.5+`, required for `node:sqlite` and native `.ts` execution):
  - In aaPanel → **App Store** / **Website → Node project → Node version manager**, install **Node v24.x** (and set it as CLI default, or install `pm2` globally).
- **Open Firewall Ports:** Only ports `80` and `443` need to be public (Nginx proxies to `127.0.0.1:7925` for Admin Panel and `127.0.0.1:7629` for Backend Server).

### 2. Upload Project to aaPanel
1. Upload the project folder (`packages/shared`, `apps/server`, `apps/admin-panel`, `deploy/aapanel`, `package.json`) to:
   `/www/wwwroot/ambulance.redignex.in`
2. SSH into your VPS and run:
   ```bash
   cd /www/wwwroot/ambulance.redignex.in
   chmod +x deploy/aapanel/setup-vps.sh
   ./deploy/aapanel/setup-vps.sh
   ```
   *(If you use aaPanel's Node Project UI instead of PM2, create two Node projects with Node v24: one running `PORT=7629 node src/index.ts` in `apps/server` on port `7629`, and one running `npx next start -p 7925 -H 127.0.0.1` in `apps/admin-panel` on port `7925`.)*

### 3. Create Website, SSL & Nginx Reverse Proxy in aaPanel
1. In aaPanel → **Website → Add site**:
   - Domain: `ambulance.redignex.in`
   - PHP version: **Pure static**
2. Open the site settings → **SSL → Let's Encrypt** → Apply & enable **Force HTTPS**.
3. Open **Config** (Nginx config for `ambulance.redignex.in`):
   - Remove or comment out aaPanel's default `location ~ .*\.(gif|jpg|jpeg|png|bmp|swf)$` and `location ~ .*\.(js|css)?$` blocks (otherwise Next.js `/_next/static/*.js` and `.css` files will 404).
   - Paste the location blocks from [nginx-ambulance.conf](file:///c:/Users/lashw/Desktop/itd/deploy/aapanel/nginx-ambulance.conf) so `/socket.io/`, `/api/`, `/health` proxy to `127.0.0.1:7629` and `/` proxies to `127.0.0.1:7925`.
4. Reload Nginx in aaPanel and verify:
   - `https://ambulance.redignex.in/health` returns `{"ok":true,...}`
   - `https://ambulance.redignex.in` loads the Admin Panel showing **Connected**.

---

## Part 2: Build Android APKs (`driver-app` & `public-app`)

Both mobile apps are pre-configured to connect to **`https://ambulance.redignex.in`** (`app.json`, `.env`, and `eas.json`):
- Driver App package: `in.redignex.ambulance.driver`
- Public App package: `in.redignex.ambulance.alert`

### Option A: Local Android APK Build (Gradle)
From `c:\Users\lashw\Desktop\itd` (requires Android SDK + Java 17):
```powershell
# Driver App APK
cd apps\driver-app
npx expo prebuild --platform android
cd android
.\gradlew assembleRelease
# Output: apps\driver-app\android\app\build\outputs\apk\release\app-release.apk

# Public App APK
cd ..\..\..\apps\public-app
npx expo prebuild --platform android
cd android
.\gradlew assembleRelease
# Output: apps\public-app\android\app\build\outputs\apk\release\app-release.apk
```

### Option B: Expo EAS Cloud APK Build
```powershell
npm install -g eas-cli
eas login

cd apps\driver-app
eas build -p android --profile preview

cd ..\public-app
eas build -p android --profile preview
```
