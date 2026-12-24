#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
# SPDX-License-Identifier: AGPL-3.0-only

# Post-deploy smoke checks for the Worker: the deploy runbook's "smoke" step
# (wiki Deployment). Read-only: every request is a GET, or a POST
# without a token that the Worker must refuse, so it is safe against
# production at any time.
#
# Usage, from the repository root (Git Bash on Windows):
#   bash scripts/smoke.sh <origin> <version>
#   bash scripts/smoke.sh https://cablefolio.example.com 3.5.0
#
# The deployment's name comes from its Wrangler configuration
# (scripts/vite-app-name.ts), the one place it is set. Prints "ok" or "FAIL" per check; exits 1 if any
# check failed.
set -u
O=${1:?origin, e.g. https://cablefolio.example.com}
V=${2:?version, e.g. 3.5.0}
APP=$(node --input-type=module -e "import { readAppName } from './scripts/vite-app-name.ts'; process.stdout.write(readAppName());")
[ -n "$APP" ] || { echo "FAIL could not read APP_NAME from the Wrangler configuration"; exit 1; }
fail=0
check() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; fail=1; fi; }
hdr() { curl -s -D - -o /dev/null "$@" | tr -d '\r'; }

H=$(hdr "$O/api/health"); B=$(curl -s "$O/api/health")
check "health 200" "grep -q '^HTTP/[0-9.]* 200' <<<\"\$H\""
check "health body ok/$V/db ok" "grep -q '\"status\":\"ok\"' <<<\"\$B\" && grep -q '\"version\":\"$V\"' <<<\"\$B\" && grep -q '\"database\":\"ok\"' <<<\"\$B\""
check "health app name $APP" "grep -qF '\"app\":\"$APP\"' <<<\"\$B\""
check "health headers" "grep -qi '^strict-transport-security' <<<\"\$H\" && grep -qi '^cache-control: no-store' <<<\"\$H\" && grep -qi '^x-content-type-options: nosniff' <<<\"\$H\" && grep -qi '^referrer-policy: no-referrer' <<<\"\$H\""

for p in /api/clients /api/me /api/nodes /api/overview /api/attention /api/sync/manifest /api/presets /api/imports /api/backups /api/users/me/digest; do
  H=$(hdr "$O$p")
  check "401 $p" "grep -q '^HTTP/[0-9.]* 401' <<<\"\$H\" && grep -qi '^x-request-id' <<<\"\$H\" && grep -qi '^strict-transport-security' <<<\"\$H\""
done

H=$(hdr -X POST -H 'Content-Type: application/json' --data '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' "$O/api/mcp")
check "mcp 401 with Bearer challenge" "grep -q '^HTTP/[0-9.]* 401' <<<\"\$H\" && grep -qi '^www-authenticate: Bearer' <<<\"\$H\""

H=$(hdr "$O/share/notasecret")
check "share 404 noindex private" "grep -q '^HTTP/[0-9.]* 404' <<<\"\$H\" && grep -qi 'noindex' <<<\"\$H\" && grep -qi '^cache-control: private, no-store' <<<\"\$H\""

H=$(hdr "$O/share/unsubscribe/notatoken")
check "unsubscribe refuses a made-up token (4xx)" "grep -q '^HTTP/[0-9.]* 4[0-9][0-9]' <<<\"\$H\""

for p in / /sw.mjs /manifest.webmanifest; do
  H=$(hdr "$O$p")
  check "200 + CSP/COOP/CORP/PP $p" "grep -q '^HTTP/[0-9.]* 200' <<<\"\$H\" && grep -qi \"^content-security-policy:.*'wasm-unsafe-eval'\" <<<\"\$H\" && grep -qi '^cross-origin-opener-policy' <<<\"\$H\" && grep -qi '^cross-origin-resource-policy' <<<\"\$H\" && grep -qi '^permissions-policy' <<<\"\$H\""
done

SHELL_HTML=$(curl -s "$O/")
check "title $APP" "grep -qF '<title>$APP' <<<\"\$SHELL_HTML\""
check "manifest name $APP" "curl -s \"$O/manifest.webmanifest\" | grep -qE '\"name\": *\"$APP\"'"
ENTRY=$(grep -o '/assets/index-[^"]*\.js' <<<"$SHELL_HTML" | head -1)
check "entry chunk found ($ENTRY)" "[ -n \"$ENTRY\" ]"
check "entry names no source map" "! curl -s \"$O$ENTRY\" | grep -q 'sourceMappingURL'"
check ".map answers the app shell" "[ \"\$(curl -s \"$O$ENTRY.map\" | md5sum)\" = \"\$(curl -s \"$O/\" | md5sum)\" ]"
exit $fail
