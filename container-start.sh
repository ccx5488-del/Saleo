#!/bin/sh
set -eu
mkdir -p "$(dirname "${SALEO_DATABASE_PATH:-./data/saleo.sqlite}")"
echo "Preparing SALEO SQLite schema..."
bunx drizzle-kit push --config=drizzle.config.ts
echo "Starting SALEO independent server..."
exec bun server/src/index.ts
