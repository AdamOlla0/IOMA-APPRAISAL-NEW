#!/usr/bin/env bash
# One-command production start: installs, builds, creates a secret on first run, then serves on $PORT.
set -e
cd "$(dirname "$0")"
[ -d node_modules ] || npm install
if [ ! -f .env ]; then
  cp .env.example .env
  secret=$(node -e "console.log(require('crypto').randomBytes(48).toString('hex'))")
  sed -i.bak "s/^GPP_JWT_SECRET=.*/GPP_JWT_SECRET=$secret/" .env && rm -f .env.bak
  echo "Created .env with a fresh session secret."
fi
npm run build
NODE_ENV=production npm start
