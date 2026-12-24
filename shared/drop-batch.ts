// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { DROP_BATCH_COUNTER, DROP_BATCH_PORT } from './constants.ts';
import type { CableDropInput } from './schemas/cable-drop.ts';
import type { DropBatchInput } from './schemas/drop-batch.ts';

// The runs a batch stands for, worked out the same way by the form (for
// its preview) and by the Worker (for what it saves).

/** "7" padded to `padding` digits: "007". */
function padded(value: number, padding: number): string {
  return String(value).padStart(padding, '0');
}

/** The label of run `index` (0-based) in the batch. */
function labelAt(input: DropBatchInput, index: number): string {
  const port = input.fromNode?.port ?? null;
  return input.pattern
    .replaceAll(DROP_BATCH_COUNTER, padded(input.start + index, input.padding))
    .replaceAll(DROP_BATCH_PORT, port === null ? '' : padded(port + index, input.padding));
}

/** Every run the batch makes, in order, as the input a single "Add run" would send. */
export function dropBatchRows(input: DropBatchInput): CableDropInput[] {
  return Array.from({ length: input.count }, (_, index) => ({
    // Each run's cable ID is generated from the property's sequence as it is
    // saved, so a batch never has to guess one up front.
    cableId: '',
    label: labelAt(input, index),
    lengthValue: null,
    lengthUnit: input.lengthUnit,
    cableType: input.cableType,
    terminationType: input.terminationType,
    fromLocationText: '',
    fromNode:
      input.fromNode === null
        ? null
        : {
            ...input.fromNode,
            port: input.fromNode.port === null ? null : input.fromNode.port + index,
          },
    toNode: null,
    color: input.color,
    status: input.status,
    // A run made from a pattern has not been tested yet.
    testedOn: null,
    testResult: '',
    measuredLength: null,
  }));
}

/** The labels a batch would make: the first few and the last, for a preview. */
export function previewLabels(
  input: DropBatchInput,
  shown: number,
): { readonly first: string[]; readonly last: string | null } {
  const labels = dropBatchRows(input).map((row) => row.label);
  const first = labels.slice(0, shown);
  const last = labels.length > shown ? (labels.at(-1) ?? null) : null;
  return { first, last };
}
