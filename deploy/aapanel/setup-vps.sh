#!/usr/bin/env bash
set -euo pipefail

# Run inside your VPS project directory (e.g. /www/wwwroot/ambulance.redignex.in)
# Requires Node.js v22.5+ or v24+ (for built-in node:sqlite & native TypeScript)

echo "1. Checking Node.js version..."
node -v

echo "2. Building @ambulance/shared..."
npm --prefix packages/shared install
npm --prefix packages/shared run build

echo "3. Installing server dependencies..."
npm --prefix apps/server install

echo "4. Installing and building Next.js admin panel..."
npm --prefix apps/admin-panel install
NEXT_PUBLIC_SERVER_URL="https://ambulance.redignex.in" npm --prefix apps/admin-panel run build

echo "5. Starting PM2 processes..."
if command -v pm2 >/dev/null 2>&1; then
  pm2 startOrReload deploy/aapanel/ecosystem.config.cjs --update-env
  pm2 save
else
  echo "PM2 not found. Install it with: npm install -g pm2"
  echo "Or add apps/server and apps/admin-panel in aaPanel -> Website -> Node project."
fi

echo "Done! Verify backend locally with: curl -s http://127.0.0.1:7629/health"
