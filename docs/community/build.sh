#!/bin/sh
# Build the image from this checkout, tag it with the Git version and start the
# stack. `build` replaces only the `local` tag, so earlier builds stay available
# for a rollback.
set -eu
cd "$(dirname "$0")/../.."

docker compose -f docs/community/docker-compose.yml build
docker tag localhost/autowonder-community:local \
  "localhost/autowonder-community:$(git describe --tags --always --dirty 2>/dev/null || echo local)"
docker compose -f docs/community/docker-compose.yml up -d --wait
