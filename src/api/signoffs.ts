// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  type ReopenInput,
  SIGNOFF_FORM_FIELDS,
  signoffEnvelopeSchema,
  type SignoffFields,
} from '../../shared/schemas/signoff.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest } from './http.ts';

// Customer sign-off on a checklist or a work order. Signing needs a connection:
// the signature is acceptance evidence whose time is the Worker's, and the lock
// it sets has to reach every other device at once, so a sign-off is never
// queued for later the way a check is. Every write refetches everything, since
// signing or re-opening changes what the whole page allows.

/** What is being signed: a checklist or a work order, by id. */
export interface SignoffTarget {
  readonly kind: 'checklist' | 'work_order';
  readonly id: string;
}

const SEGMENT: Readonly<Record<SignoffTarget['kind'], string>> = {
  checklist: 'checklists',
  work_order: 'work-orders',
};

/** A sign-off as the sheet sends it: the signer, how they signed, and the drawn image if any. */
export interface SignoffUpload extends SignoffFields {
  /** The drawn signature as a PNG; null when the name was typed instead. */
  readonly image: Blob | null;
}

export function useSignOff(target: SignoffTarget) {
  return useInvalidatingMutation(
    async ({ signerName, signerRole, method, image }: SignoffUpload) => {
      const form = new FormData();
      form.set(SIGNOFF_FORM_FIELDS.signerName, signerName);
      form.set(SIGNOFF_FORM_FIELDS.signerRole, signerRole);
      form.set(SIGNOFF_FORM_FIELDS.method, method);
      if (image !== null) {
        form.set(SIGNOFF_FORM_FIELDS.file, image, 'signature.png');
      }
      return await apiRequest(
        `/api/${SEGMENT[target.kind]}/${target.id}/signoff`,
        signoffEnvelopeSchema,
        { method: 'POST', form },
      );
    },
    { done: 'Signed off' },
  );
}

export function useReopenSignoff(id: string) {
  return useInvalidatingMutation(
    async (input: ReopenInput) =>
      await apiRequest(`/api/signoffs/${id}/reopen`, signoffEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Re-opened' },
  );
}
