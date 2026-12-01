#!/bin/sh
set -eu
checkout=${1:?usage: bun run deploy <checkout> [account]}
account=${2:-}
git -C "$checkout" pull --quiet --ff-only
cd "$checkout"
bun install --frozen-lockfile --production --ignore-scripts
git log --oneline -1
if [ -n "$account" ]; then
  sudo -n -iu "$account" node "$checkout/packages/eld/src/bin.ts" restart
fi
