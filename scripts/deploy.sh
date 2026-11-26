#!/bin/sh
set -eu
checkout=${1:?usage: bun run deploy <checkout>}
git -C "$checkout" pull --quiet --ff-only
cd "$checkout"
bun install --frozen-lockfile --production --ignore-scripts
git log --oneline -1
