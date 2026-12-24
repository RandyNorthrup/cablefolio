// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  SECRET_LINK_DAY_PRESETS,
  SECRET_LINK_DEFAULT_DAYS,
  SECRET_LINK_MAX_DAYS,
  SECRET_LINK_MIN_DAYS,
  SHARE_LINK_DAY_PRESETS,
  SHARE_LINK_MAX_DAYS,
  SHARE_LINK_MIN_DAYS,
} from '../../../shared/constants.ts';
import { secretLinkInputSchema } from '../../../shared/schemas/secret-link.ts';
import { type ShareLinkInput, shareLinkInputSchema } from '../../../shared/schemas/share-link.ts';
import { t } from '../../i18n/index.ts';
import { NumberField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { type FormMutation, useEntityForm } from '../form/use-submit.ts';
import type * as z from 'zod/mini';

const DEFAULT_DAYS = 7;

/** How long a kind of link may live, and what the form says about it. */
export interface LinkLife {
  readonly schema: z.ZodMiniType<ShareLinkInput>;
  readonly min: number;
  readonly max: number;
  readonly presets: readonly number[];
  readonly defaultDays: number;
  readonly labelHint: string;
  readonly daysHint: string;
}

/** A read-only report link: up to a month. */
export const SHARE_LINK_LIFE: LinkLife = {
  schema: shareLinkInputSchema,
  min: SHARE_LINK_MIN_DAYS,
  max: SHARE_LINK_MAX_DAYS,
  presets: SHARE_LINK_DAY_PRESETS,
  defaultDays: DEFAULT_DAYS,
  labelHint: 'Who it is for, so you can tell your links apart — “For the landlord”',
  daysHint: `At most ${String(SHARE_LINK_MAX_DAYS)} days; the link stops working on its own`,
};

/** A one-time link to a stored login: a day by default, a week at most. */
export const SECRET_LINK_LIFE: LinkLife = {
  schema: secretLinkInputSchema,
  min: SECRET_LINK_MIN_DAYS,
  max: SECRET_LINK_MAX_DAYS,
  presets: SECRET_LINK_DAY_PRESETS,
  defaultDays: SECRET_LINK_DEFAULT_DAYS,
  labelHint: 'Who it is for, so the list says where it went — “For Dave at the ISP”',
  daysHint: `At most ${String(SECRET_LINK_MAX_DAYS)} days; unopened by then, it stops working`,
};

interface ShareLinkFormProps {
  readonly mutation: FormMutation<ShareLinkInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
  /** The kind of link; a share link's when left out. */
  readonly life?: LinkLife;
}

/**
 * What a new link needs: a label so the list says who it was for, and how
 * long it lives. The ceiling is the same constant the Worker enforces, so the
 * stepper cannot ask for a link the API would refuse.
 */
export function ShareLinkForm({
  mutation,
  submitLabel,
  onSaved,
  onCancel,
  life = SHARE_LINK_LIFE,
}: ShareLinkFormProps) {
  const [label, setLabel] = useState('');
  const [days, setDays] = useState(String(life.defaultDays));
  const frame = useEntityForm(
    life.schema,
    mutation,
    { label, expiresInDays: days === '' ? Number.NaN : Number(days) },
    onSaved,
  );
  const { errors } = frame;
  return (
    <FormFrame {...frame} submitLabel={submitLabel} onCancel={onCancel}>
      <TextField
        label={t('item_links.label')}
        value={label}
        onChange={setLabel}
        error={errors['label']}
        hint={life.labelHint}
      />
      <NumberField
        label={t('share_link_form.expires_in_days')}
        value={days}
        onChange={setDays}
        min={life.min}
        max={life.max}
        presets={life.presets}
        error={errors['expiresInDays']}
        hint={life.daysHint}
      />
    </FormFrame>
  );
}
