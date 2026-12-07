# Ambulance Emergency Alert System

A three-app real-time ambulance emergency system built for **Android (Expo Go)** and **Web (Next.js)**:

1. **`apps/driver-app`** — Expo Go mobile app for ambulance drivers to trigger an urgent emergency and stream live GPS (with an indoor route simulator for testing).
2. **`apps/public-app`** — Expo Go mobile app for road users that plays a looping siren sound, vibrates, fires a local alert notification, and displays live distance/direction warnings when an emergency ambulance is nearby.
3. **`apps/admin-panel`** — Next.js web command dashboard for monitoring active emergencies on a live radar, managing ambulance units, resolving incidents, and configuring alert radii.
4. **`apps/server`** — Express + Socket.IO real-time dispatch server (`port 4000`) with JSON persistence.
5. **`packages/shared`** — Shared TypeScript contracts, Haversine distance/bearing math, and proximity alert classification.

## Folder Structure

```text
itd/
├── package.json
├── packages/
│   └── shared/          # @ambulance/shared types & geo proximity logic
└── apps/
    ├── server/          # Node + Express + Socket.IO realtime server (port 4000)
    ├── admin-panel/     # Next.js 16 web admin dashboard (port 3000)
    ├── driver-app/      # Expo Go (SDK 58) ambulance driver app
    └── public-app/      # Expo Go (SDK 58) public road warning & siren app
```

## Quick Start

Open 4 terminals (from `c:\Users\lashw\Desktop\itd`):

### 1. Start the Realtime Dispatch Server
```powershell
npm run dev:server
```
Look at the terminal output — it prints your PC's LAN URL, e.g.:
`LAN URL for Expo Go devices: http://192.168.1.25:4000`

### 2. Start the Next.js Admin Panel
```powershell
npm run dev:admin
```
Open `http://localhost:3000` in your browser.

### 3. Start the Driver Mobile App (Expo Go)
```powershell
npm run start:driver
```
Scan the QR code with **Expo Go** on Android.  
Enter your PC's LAN URL (`http://<YOUR_PC_IP>:4000`) in the **Dispatch Server URL** field and tap **Connect** (use `http://10.0.2.2:4000` if running on the Android Emulator).

### 4. Start the Public Alert Mobile App (Expo Go)
```powershell
npm run start:public
```
(When running both Expo apps simultaneously, Expo CLI will automatically prompt to use another Metro port like `8082`.)  
Scan the QR code with **Expo Go** on a second Android phone, enter `http://<YOUR_PC_IP>:4000`, and tap **Connect**.

## Testing the End-to-End Flow Indoors

1. In `driver-app`, sign in with one of the pre-seeded ambulance PINs (`KA-01-AMB-108` / PIN `1108`, `KA-01-AMB-112` / PIN `1112`, or `KA-02-AMB-204` / PIN `2204`).
2. Leave **Simulate Moving Route** enabled in `driver-app` and **Use Demo Road Location** enabled in `public-app`.
3. Either start an emergency directly in `driver-app`, OR send a dispatch request from **Dispatch Ambulance Unit** in `admin-panel` and tap **ACCEPT & START** in `driver-app`.
4. Within 1 second:
   - `public-app` switches to a red **CLEAR NEARBY ROAD** (or **ON AMBULANCE CORRIDOR**) banner with live distance, compass direction, ETA, vibration, local notification, and looping siren audio (`assets/siren.wav`).
   - `admin-panel` updates the **Live Street Corridor Map**, **Active Emergencies** feed, and **Emergency Analytics**.
5. Tap **END EMERGENCY** in `driver-app` (or **Resolve** in `admin-panel`) to silence the alert and return roads to clear.

## Expo Go Notes on Android

- **Foreground vs Background Alerts:** Expo Go on Android supports local notifications, audio playback (`expo-audio`), vibration, and live WebSockets while the app is active/open. For closed-app remote push alerts (FCM) or background location tracking in production, build a standalone Android APK / Expo Development Build via EAS (`npx eas build -p android`).

## Verification Commands

```powershell
npm run test:shared
npm run test:server
npm run build:admin
```
