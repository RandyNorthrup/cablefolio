-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0021: login protection. Failed sign-ins were counted per source
-- address and across every address; the second count meant twenty bad
-- guesses from anywhere locked everyone out for fifteen minutes, while an
-- attacker with many addresses could keep guessing one account forever.
-- Attempts now carry what they were for (`kind`: a sign-in, a reset
-- request, a reset by token) and whom they were about (`subject`: the
-- username tried, lower-cased), so the Worker can lock an account after a
-- few failures against it, lock a source after more, and cap reset mails
-- per account and per source, without a global count anyone can trip.
--
-- `must_change_password` marks an account whose password was set by
-- someone else (an admin creating it or resetting it): until the person
-- picks their own, every route but the password change answers 403.

ALTER TABLE login_attempts ADD COLUMN kind TEXT NOT NULL DEFAULT 'login';
ALTER TABLE login_attempts ADD COLUMN subject TEXT NOT NULL DEFAULT '';
CREATE INDEX idx_login_attempts_subject ON login_attempts (kind, subject, attempted_at);

ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;
