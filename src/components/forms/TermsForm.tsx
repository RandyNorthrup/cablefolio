// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { useAcceptTerms } from '../../api/identity.ts';
import { t } from '../../i18n/index.ts';
import { CheckboxField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { errorsFromApi } from '../form/validation.ts';
import { TermsLink } from '../TermsLink.tsx';
import styles from './TermsForm.module.css';
import type { OrganizationTerms } from '../../../shared/schemas/terms.ts';

// Agreeing to the service's terms for an organization: the one form behind the
// page that stands in place of the app until it is done (auth/TermsGate.tsx)
// and the page a later version is agreed to on (pages/TermsPage.tsx). The box
// starts empty and the button waits for it: a box ticked for somebody is not
// their agreement. The version sent is the one these links were shown for, and
// the Worker refuses it once another has come into force.

interface TermsFormProps {
  readonly terms: OrganizationTerms;
  readonly organizationName: string;
}

export function TermsForm({ terms, organizationName }: TermsFormProps) {
  const accept = useAcceptTerms();
  const [agreed, setAgreed] = useState(false);
  return (
    <FormFrame
      submitLabel={t('terms.continue')}
      pending={accept.isPending}
      disabled={!agreed}
      errors={accept.isError ? errorsFromApi(accept.error) : {}}
      dirty={false}
      onSubmit={() => {
        accept.mutate({ version: terms.version });
      }}
    >
      <CheckboxField
        checked={agreed}
        onChange={setAgreed}
        label={
          <>
            {t('terms.i_agree_to_the')} <TermsLink terms={terms} page="terms" />{' '}
            {t('terms.and_the')} <TermsLink terms={terms} page="dpa" /> {t('terms.for')}{' '}
            {organizationName}
            {t('terms.and_i_am_allowed')}
          </>
        }
      />
      <p className={styles['privacy']}>
        {t('terms.the')} <TermsLink terms={terms} page="privacy" />{' '}
        {t('terms.explains_your_own_details')}
      </p>
    </FormFrame>
  );
}
