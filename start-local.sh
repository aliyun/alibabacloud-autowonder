#!/usr/bin/env bash
# Start both frontend dev server and Java backend locally (for development).
# Usage: ./start-local.sh
# Requires: Java 21, Maven, Node.js 18+
# Prerequisites from src/main/resources/application-local.yml:
#   MySQL (127.0.0.1:3306, db autowonder), Redis (6379), and an object store
#   configured through the OSS_* keys. The backend refuses to start unless
#   AUTOWONDER_JWT_SECRET and AUTOWONDER_SECRET_MASTER_KEY are exported. The
#   community dependencies compose file publishes other ports and credentials,
#   so export SPRING_DATASOURCE_URL, SPRING_DATASOURCE_PASSWORD and REDIS_PORT
#   to match.
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "$0")" && pwd)"

cleanup() {
  echo ""
  echo "==> Stopping services..."
  kill $BACKEND_PID $FRONTEND_PID 2>/dev/null || true
  wait $BACKEND_PID $FRONTEND_PID 2>/dev/null || true
  echo "==> All stopped."
}
trap cleanup EXIT INT TERM

echo "==> Starting Java backend (port 7001)..."
cd "$PROJECT_ROOT"
# The frontend side below installs frontend/ itself; a concurrent npm run here
# would rewrite package-lock.json and fail `npm ci`.
mvn spring-boot:run -Dspring-boot.run.profiles=local -DskipFrontend=true &
BACKEND_PID=$!

echo "==> Starting frontend dev server (port 3000, proxy → localhost:7001)..."
cd "$PROJECT_ROOT/frontend"
npm ci
npx vite --port 3000 &
FRONTEND_PID=$!

echo ""
echo "============================================"
echo "  Backend:  http://localhost:7001"
echo "  Frontend: http://localhost:3000"
echo "  (Ctrl+C to stop both)"
echo "============================================"
echo ""

wait
