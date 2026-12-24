// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { FormMutation } from '../components/form/use-submit.ts';

/** A form mutation that records what it was given and reports success at once. */
export function fakeMutation<TInput>(): FormMutation<TInput> & { readonly calls: TInput[] } {
  const calls: TInput[] = [];
  return {
    calls,
    isPending: false,
    mutate(variables, options) {
      calls.push(variables);
      options?.onSuccess?.();
    },
  };
}
