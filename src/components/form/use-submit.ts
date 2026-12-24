// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { useDirty } from './use-dirty.ts';
import { errorsFromApi, type FieldErrors, validate } from './validation.ts';
import type * as z from 'zod/mini';

// Shared submit flow for every entity form: validate locally with the shared
// schema, send through the mutation, and surface field or form errors from
// either step. The caller only wires values in and a success callback out.

/**
 * What a form needs from a mutation. Structural so that an update mutation
 * (whose variables are a partial patch) can back a form that always sends
 * the full input.
 */
export interface FormMutation<TInput> {
  readonly isPending: boolean;
  mutate(
    variables: TInput,
    options?: { onSuccess?: () => void; onError?: (error: Error) => void },
  ): void;
}

interface SubmitState<TInput> {
  readonly errors: FieldErrors;
  readonly pending: boolean;
  readonly submit: (raw: unknown, onSuccess: (input: TInput) => void) => void;
}

export function useSubmit<TInput>(
  schema: z.ZodMiniType<TInput>,
  mutation: FormMutation<TInput>,
): SubmitState<TInput> {
  const [errors, setErrors] = useState<FieldErrors>({});
  const submit = (raw: unknown, onSuccess: (input: TInput) => void) => {
    const checked = validate(schema, raw);
    if (!checked.ok) {
      setErrors(checked.errors);
      return;
    }
    setErrors({});
    mutation.mutate(checked.value, {
      onSuccess: () => {
        onSuccess(checked.value);
      },
      onError: (error: Error) => {
        setErrors(errorsFromApi(error));
      },
    });
  };
  return { errors, pending: mutation.isPending, submit };
}

/** What FormFrame needs from a form: the errors, and whether it is busy or edited. */
export interface FrameState {
  readonly errors: FieldErrors;
  readonly pending: boolean;
  readonly dirty: boolean;
  readonly onSubmit: () => void;
}

/**
 * The whole submit flow for a form whose values are ready as rendered
 * (client, property, room, rack): validate and send `values` on submit, and
 * track whether they differ from what the form opened with. A form that
 * builds its input at submit time uses `useSubmit` and `useDirty` itself.
 */
export function useEntityForm<TInput>(
  schema: z.ZodMiniType<TInput>,
  mutation: FormMutation<TInput>,
  values: unknown,
  onSaved: () => void,
): FrameState {
  const { errors, pending, submit } = useSubmit(schema, mutation);
  const dirty = useDirty(values);
  return {
    errors,
    pending,
    dirty,
    onSubmit: () => {
      submit(values, onSaved);
    },
  };
}
