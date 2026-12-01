#!/bin/sh
# Create docs/community/.env from application.env.example with fresh secrets.
# An existing .env is left untouched: AUTOWONDER_SECRET_MASTER_KEY must stay the
# same for as long as the database is used.
set -eu
cd "$(dirname "$0")"

if [ -e .env ]; then
  echo ".env already exists; keeping it." >&2
  exit 0
fi

umask 077
if command -v openssl >/dev/null 2>&1; then
  awk -v master="$(openssl rand -base64 32)" -v jwt="$(openssl rand -base64 48)" '
    /^AUTOWONDER_SECRET_MASTER_KEY=/ { print "AUTOWONDER_SECRET_MASTER_KEY=" master; next }
    /^AUTOWONDER_JWT_SECRET=/ { print "AUTOWONDER_JWT_SECRET=" jwt; next }
    { print }
  ' application.env.example > .env
else
  echo "openssl not found: generate AUTOWONDER_SECRET_MASTER_KEY and AUTOWONDER_JWT_SECRET yourself." >&2
  cp application.env.example .env
fi

echo "Created $(pwd)/.env"
echo "Next: fill in OSS_ENDPOINT, OSS_PUBLIC_ENDPOINT, OSS_BUCKET, OSS_ACCESS_KEY_ID and OSS_ACCESS_KEY_SECRET,"
echo "then: docker compose -f docs/community/docker-compose.yml up -d --build --wait"
