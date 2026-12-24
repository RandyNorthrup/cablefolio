// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { TRANSCEIVER_STANDARDS } from '../../../shared/constants.ts';
import {
  type Transceiver,
  TRANSCEIVER_FIELD_LABELS,
  transceiverSchema,
} from '../../../shared/item-types.ts';
import { t } from '../../i18n/index.ts';
import { TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { useDirty } from '../form/use-dirty.ts';
import { type FormMutation, useSubmit } from '../form/use-submit.ts';

// The module in one port's cage: the optic's standard, its wavelength, who made
// it, its part number, and its serial. It edits the port's row in the ports
// table's draft rather than saving on its own, so it travels with "Save ports"
// like every other cell; the shared schema checks each field before the row
// takes it.

interface PortModuleFormProps {
  readonly module: Transceiver;
  /** Put the module into the port's row (the page saves the rows together). */
  readonly onKeep: (module: Transceiver) => void;
  readonly onCancel: () => void;
}

/** Taking a checked module needs no round trip: it is kept at once. */
const KEEP: FormMutation<Transceiver> = {
  isPending: false,
  mutate: (_checked, options) => {
    options?.onSuccess?.();
  },
};

export function PortModuleForm({ module, onKeep, onCancel }: PortModuleFormProps) {
  const [standard, setStandard] = useState(module.standard);
  const [wavelength, setWavelength] = useState(module.wavelength);
  const [vendor, setVendor] = useState(module.vendor);
  const [partNumber, setPartNumber] = useState(module.partNumber);
  const [serial, setSerial] = useState(module.serial);
  const values = { standard, partNumber, serial, wavelength, vendor };
  // Nothing is sent anywhere from here: the checked module goes into the
  // row's draft, so the "mutation" only reports that it was taken.
  const { errors, pending, submit } = useSubmit(transceiverSchema, KEEP);
  const dirty = useDirty(values);
  return (
    <FormFrame
      errors={errors}
      pending={pending}
      dirty={dirty}
      onSubmit={() => {
        submit(values, onKeep);
      }}
      submitLabel={t('port_module_form.keep_module')}
      onCancel={onCancel}
    >
      <TextField
        label={TRANSCEIVER_FIELD_LABELS.standard}
        value={standard}
        onChange={setStandard}
        error={errors['standard']}
        list={TRANSCEIVER_STANDARDS}
        hint={t('port_module_form.10gbase_lr_1000base_sx_dac')}
      />
      <TextField
        label={TRANSCEIVER_FIELD_LABELS.wavelength}
        value={wavelength}
        onChange={setWavelength}
        error={errors['wavelength']}
        placeholder={t('port_module_form.1310_nm')}
      />
      <TextField
        label={TRANSCEIVER_FIELD_LABELS.vendor}
        value={vendor}
        onChange={setVendor}
        error={errors['vendor']}
      />
      <TextField
        label={TRANSCEIVER_FIELD_LABELS.partNumber}
        value={partNumber}
        onChange={setPartNumber}
        error={errors['partNumber']}
      />
      <TextField
        label={TRANSCEIVER_FIELD_LABELS.serial}
        value={serial}
        onChange={setSerial}
        error={errors['serial']}
        hint={t('port_module_form.what_an_rma_asks_for')}
      />
    </FormFrame>
  );
}
