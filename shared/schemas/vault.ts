// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  CREDENTIAL_NOTES_MAX_LENGTH,
  SECRET_MAX_LENGTH,
  SHORT_TEXT_MAX_LENGTH,
  VAULT_LABEL_MAX_LENGTH,
  VAULT_TOTP_SEED_MAX_LENGTH,
} from '../constants.ts';
import { commonRecord } from '../i18n/index.ts';
import { idSchema, timestampSchema } from './common.ts';

// The client-level credential vault: passwords that belong to a client rather
// than a device — the ISP portal, the registrar, DNS, the Microsoft 365 admin,
// the camera cloud. Each entry keeps a label, a category, and a username in the
// clear (so the list can name it without a reveal) and one AES-256-GCM sealed
// value holding the password, an optional TOTP seed, and notes
// (worker/crypto/aead.ts). The sealed value and its plaintext leave the Worker
// only through the reveal endpoint, never in the list, the client read, search,
// export, the report, or the history — the same rule device credentials and
// property access codes follow.

const secret = z.string().check(z.maxLength(SECRET_MAX_LENGTH));
const shortText = z.string().check(z.maxLength(SHORT_TEXT_MAX_LENGTH));

/** The kinds of client account the vault groups entries by. */
export const VAULT_CATEGORIES = [
  'isp',
  'registrar',
  'dns',
  'm365',
  'camera_cloud',
  'other',
] as const;
export type VaultCategory = (typeof VAULT_CATEGORIES)[number];
export const vaultCategorySchema = z.enum(VAULT_CATEGORIES);

/** Category key → label, in list order. */
export const VAULT_CATEGORY_LABELS: Readonly<Record<VaultCategory, string>> = commonRecord({
  isp: 'label.vault_category.isp',
  registrar: 'label.vault_category.registrar',
  dns: 'label.vault_category.dns',
  m365: 'label.vault_category.m365',
  camera_cloud: 'label.vault_category.camera_cloud',
  other: 'label.vault_category.other',
});

/**
 * A one-time-code seed as an authenticator app gives it: base32 (RFC 4648),
 * either case, spaces and trailing `=` padding tolerated, or blank for an
 * entry without a second factor. The Worker decodes it to compute the code
 * (worker/crypto/base32.ts); the shape check here keeps a non-base32 value
 * from ever reaching that decode.
 */
export const totpSeedSchema = z
  .string()
  .check(
    z.maxLength(VAULT_TOTP_SEED_MAX_LENGTH),
    z.regex(/^[A-Za-z2-7 =]*$/u, 'A one-time-code seed is base32 (letters and 2–7)'),
  );

/** The sealed part of an entry: what only the reveal returns. */
export const vaultSecretSchema = z.object({
  password: secret,
  /** Base32 seed for a rotating code, or blank. */
  totpSeed: totpSeedSchema,
  notes: z.string().check(z.maxLength(CREDENTIAL_NOTES_MAX_LENGTH)),
});
export type VaultSecret = z.infer<typeof vaultSecretSchema>;

/** The plain metadata every entry carries; readable in the list without a reveal. */
export const vaultMetaSchema = z.object({
  label: z.string().check(z.trim(), z.minLength(1), z.maxLength(VAULT_LABEL_MAX_LENGTH)),
  category: vaultCategorySchema,
  username: shortText,
});
export type VaultMeta = z.infer<typeof vaultMetaSchema>;

/** Creating or replacing an entry: the metadata and the secret in one body. */
export const vaultEntryInputSchema = z.object({
  label: vaultMetaSchema.shape.label,
  category: vaultMetaSchema.shape.category,
  username: vaultMetaSchema.shape.username,
  password: vaultSecretSchema.shape.password,
  totpSeed: vaultSecretSchema.shape.totpSeed,
  notes: vaultSecretSchema.shape.notes,
});
export type VaultEntryInput = z.infer<typeof vaultEntryInputSchema>;

/**
 * Whether an entry is the vault's own or a client's answer to a credential
 * request still waiting for a manager's review. A submitted entry is sealed
 * like any other; accepting it makes it 'accepted', and rejecting it deletes
 * it.
 */
export const VAULT_REVIEW_STATES = ['accepted', 'submitted'] as const;
export type VaultReview = (typeof VAULT_REVIEW_STATES)[number];

/** One entry as the list shows it: metadata only, never the sealed value. */
export const vaultEntrySchema = z.object({
  id: idSchema,
  clientId: idSchema,
  label: z.string(),
  category: vaultCategorySchema,
  username: z.string(),
  updatedAt: timestampSchema,
  /** An entry from before credential requests existed is the vault's own. */
  review: z._default(z.enum(VAULT_REVIEW_STATES), 'accepted'),
  /**
   * The import batch that made this entry while no one has verified it yet, so
   * the list can say so and link to the review; null for an entry typed here or
   * one a person has accepted.
   */
  importBatchId: z._default(z.nullable(idSchema), null),
});
export type VaultEntry = z.infer<typeof vaultEntrySchema>;

export const vaultListSchema = z.object({ entries: z.array(vaultEntrySchema) });
export type VaultList = z.infer<typeof vaultListSchema>;

/** The reply to a create or a replace. */
export const vaultEntryEnvelopeSchema = z.object({ entry: vaultEntrySchema });

/** One rotating code and when it stops being valid. */
export const vaultTotpCodeSchema = z.object({
  code: z.string(),
  expiresAt: timestampSchema,
});

/**
 * The rotating-code block on a reveal: the code now and the ones after it,
 * enough to cover the minute the reveal stays on screen, so the UI can tick
 * across that minute without a second reveal (which would write a second
 * audit row). Null when the entry has no seed.
 */
export const vaultTotpSchema = z.object({
  periodSeconds: z.number(),
  codes: z.array(vaultTotpCodeSchema).check(z.minLength(1)),
});
export type VaultTotp = z.infer<typeof vaultTotpSchema>;

/** The reveal reply: the entry's metadata, its sealed plaintext, and any live code. */
export const vaultRevealSchema = z.object({
  entry: vaultEntrySchema,
  secret: vaultSecretSchema,
  totp: z.nullable(vaultTotpSchema),
});
export type VaultReveal = z.infer<typeof vaultRevealSchema>;

/** Field key → label, for the reveal display and the changed-field history. */
export const VAULT_SECRET_LABELS: Readonly<Record<keyof VaultSecret, string>> = commonRecord({
  password: 'label.vault_secret.password',
  totpSeed: 'label.vault_secret.totpseed',
  notes: 'label.vault_secret.notes',
});

/** The metadata and secret fields whose value differs, by label only — never a value. */
export function changedVaultLabels(
  before: VaultMeta & VaultSecret,
  after: VaultMeta & VaultSecret,
): string[] {
  const meta: [keyof VaultMeta, string][] = [
    ['label', 'Label'],
    ['category', 'Category'],
    ['username', 'Username'],
  ];
  const metaChanged = meta.filter(([key]) => before[key] !== after[key]).map(([, label]) => label);
  const secretChanged = (Object.keys(VAULT_SECRET_LABELS) as (keyof VaultSecret)[])
    .filter((key) => before[key] !== after[key])
    .map((key) => VAULT_SECRET_LABELS[key]);
  return [...metaChanged, ...secretChanged];
}

/**
 * A vault entry's name for a log or an audit row: its label and category, never
 * a value ("Spectrum portal (ISP portal)"). A reveal's audit row names the
 * entry this way, which is how the credential exposure report traces a reveal
 * recorded before reveals named their entry by id.
 */
export function vaultEntryName(entry: {
  readonly label: string;
  readonly category: VaultCategory;
}): string {
  return `${entry.label} (${VAULT_CATEGORY_LABELS[entry.category]})`;
}

/** Split a create/replace body into its plain metadata and its sealable secret. */
export function splitVaultInput(input: VaultEntryInput): { meta: VaultMeta; secret: VaultSecret } {
  return {
    meta: { label: input.label, category: input.category, username: input.username },
    secret: { password: input.password, totpSeed: input.totpSeed, notes: input.notes },
  };
}
