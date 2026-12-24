-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0054: earlier replay middleware cached every mutation response, including issued
-- API tokens, MFA secrets/recovery codes, share URLs, and webhook signing keys.
-- Remove only records from online-only routes. Ordinary map replay records
-- remain intact so pending offline edits do not create duplicate objects.
DELETE FROM idempotency_keys
WHERE path GLOB '/api/users/*'
   OR path GLOB '/api/auth/*'
   OR path GLOB '/api/webhooks*'
   OR path GLOB '/api/shares*'
   OR path GLOB '/api/credentials*'
   OR path GLOB '/api/vault*'
   OR path GLOB '/api/*/*/credentials'
   OR path GLOB '/api/*/*/access'
   OR path GLOB '/api/*/*/vault'
   OR path GLOB '/api/*/*/shares';
