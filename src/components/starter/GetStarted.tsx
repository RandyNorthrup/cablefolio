// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { isPortalAccount } from '../../../shared/roles.ts';
import { useCreateClient } from '../../api/hooks.ts';
import { useAddSampleClient, useFirstRun, useRemoveSampleClient } from '../../api/starter.ts';
import { useManages, useMayWrite, useSession } from '../../auth/session.ts';
import { GET_STARTED_HIDDEN, GET_STARTED_STORAGE_KEY } from '../../constants.ts';
import { t } from '../../i18n/index.ts';
import { nodeHref } from '../../navigation.ts';
import buttons from '../../styles/buttons.module.css';
import surfaces from '../../styles/surfaces.module.css';
import { safeStorage } from '../../theme/theme.ts';
import { ClientForm } from '../forms/ClientForm.tsx';
import { Icon } from '../Icon.tsx';
import { Sheet } from '../Sheet.tsx';
import { Landing } from '../StatusMessage.tsx';
import styles from './GetStarted.module.css';
import { PropertyTemplateForm } from './PropertyTemplateForm.tsx';
import type { FirstRun } from '../../../shared/schemas/starter.ts';

// The guided path to a first documented site, meant to take a new account under
// ten minutes, report or share link included. Five steps, each read from what
// exists (GET /api/first-run) rather than checked by hand, the next one with the
// action that does it: add the client, make its property from a template, fill
// in its devices, record its runs, and hand it over by share link or report.
// Beside them, the sample client: add it to look around first, open it, or
// remove it in one action. The card leaves once every step is done, or when
// Hide is pressed on this device.

type Step = keyof FirstRun['steps'];
const STEP_ORDER: readonly Step[] = ['client', 'property', 'devices', 'runs', 'shared'];

const STEP_TEXT: Readonly<Record<Step, { readonly title: string; readonly why: string }>> = {
  client: { title: 'Add a client', why: 'Whoever the site belongs to.' },
  property: {
    title: 'Make its first property from a template',
    why: 'Rooms, a rack with standard devices, VLANs, and a checklist in one step.',
  },
  devices: {
    title: 'Fill in its devices',
    why: 'Each device’s make, model, serial, and address, as you find them on site.',
  },
  runs: { title: 'Record its cable runs', why: 'Panel port to wall jack, with the test result.' },
  shared: {
    title: 'Share it with the client',
    why: 'Make a share link: the client reads the property’s report with no account.',
  },
};

function readHidden(): boolean {
  return safeStorage()?.getItem(GET_STARTED_STORAGE_KEY) === GET_STARTED_HIDDEN;
}

type Opened = 'client' | 'property' | null;

const SMALL_SECONDARY = `${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`;

/** The next step's action: a button that opens its form, or a link to where it is done. */
function StepAction({
  step,
  run,
  onOpen,
}: {
  readonly step: Step;
  readonly run: FirstRun;
  readonly onOpen: (opened: Opened) => void;
}) {
  if (step === 'client') {
    return (
      <button
        className={SMALL_SECONDARY}
        type="button"
        onClick={() => {
          onOpen('client');
        }}
      >
        {t('get_started.add_your_first_client')}
      </button>
    );
  }
  if (step === 'property') {
    return run.clientId === null ? null : (
      <button
        className={SMALL_SECONDARY}
        type="button"
        onClick={() => {
          onOpen('property');
        }}
      >
        {t('get_started.choose_a_template')}
      </button>
    );
  }
  return run.propertyId === null ? null : (
    <Link className={SMALL_SECONDARY} href={nodeHref('property', run.propertyId)}>
      {t('get_started.open_the_property')}
    </Link>
  );
}

/** The sample client's line: add it, or open and remove it; on the guided path and the gallery. */
export function SampleClient({
  run,
  manages,
}: {
  readonly run: FirstRun;
  readonly manages: boolean;
}) {
  const add = useAddSampleClient();
  const remove = useRemoveSampleClient();
  const [, navigate] = useLocation();
  if (run.sample !== null) {
    return (
      <div className={styles['sample']}>
        <p className={styles['sample-text']}>
          <Icon name="info" size="1rem" />
          {t('get_started.the_sample_client_is_here')}
        </p>
        <div className={styles['actions']}>
          <Link className={SMALL_SECONDARY} href={nodeHref('client', run.sample.clientId)}>
            {t('get_started.open_it')}
          </Link>
          {manages ? (
            <button
              className={`${buttons['danger'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              disabled={remove.isPending}
              onClick={() => {
                remove.mutate();
              }}
            >
              <Icon name="trash" size="1rem" />
              {remove.isPending ? 'Removing…' : 'Remove the sample'}
            </button>
          ) : null}
        </div>
      </div>
    );
  }
  return manages ? (
    <div className={styles['sample']}>
      <p className={styles['sample-text']}>{t('get_started.want_to_see_it_full')}</p>
      <div className={styles['actions']}>
        <button
          className={SMALL_SECONDARY}
          type="button"
          disabled={add.isPending}
          onClick={() => {
            add.mutate(undefined, {
              onSuccess: (made) => {
                navigate(nodeHref('client', made.clientId));
              },
            });
          }}
        >
          {add.isPending ? 'Adding…' : 'Add a sample client'}
        </button>
      </div>
    </div>
  ) : null;
}

export function GetStarted() {
  const session = useSession();
  const role = session.data?.authenticated === true ? session.data.role : undefined;
  const unscoped = (session.data?.clientScope ?? null) === null;
  // The path starts by adding a client, which a field seat does not.
  const mayWrite = useMayWrite();
  const adds = mayWrite({ method: 'POST', path: '/api/clients' });
  const eligible = role !== undefined && !isPortalAccount(role) && unscoped && adds;
  const manages = useManages();
  const firstRun = useFirstRun(eligible);
  const createClient = useCreateClient();
  const [hidden, setHidden] = useState(readHidden);
  const [opened, setOpened] = useState<Opened>(null);
  const run = firstRun.data;
  if (eligible && firstRun.isPending) {
    return <Landing />;
  }
  if (!eligible || run === undefined) {
    return null;
  }
  const done = STEP_ORDER.filter((step) => run.steps[step]).length;
  const finished = done === STEP_ORDER.length;
  if ((finished || hidden) && run.sample === null) {
    return null;
  }
  const next = STEP_ORDER.find((step) => !run.steps[step]);
  const close = () => {
    setOpened(null);
  };
  return (
    <section
      className={`${surfaces['card'] ?? ''} ${styles['card'] ?? ''}`}
      aria-label={t('get_started.get_started')}
    >
      {finished || hidden ? null : (
        <>
          <div className={styles['head']}>
            <div>
              <h2 className={styles['title']}>{t('get_started.document_your_first_site')}</h2>
              <p className={styles['lead']}>
                {t('get_started.about_ten_minutes_from_here')} {done} {t('completeness.of')}{' '}
                {STEP_ORDER.length} {t('get_started.done')}
              </p>
            </div>
            <button
              className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              onClick={() => {
                safeStorage()?.setItem(GET_STARTED_STORAGE_KEY, GET_STARTED_HIDDEN);
                setHidden(true);
              }}
            >
              {t('credentials.hide')}
            </button>
          </div>
          <ol className={styles['steps']}>
            {STEP_ORDER.map((step) => (
              <li
                key={step}
                className={styles['step']}
                aria-current={step === next ? 'step' : undefined}
                data-done={run.steps[step] ? 'true' : 'false'}
              >
                <span className={styles['mark']} aria-hidden="true">
                  {run.steps[step] ? <Icon name="check" size="1rem" /> : null}
                </span>
                <div className={styles['text']}>
                  <p className={styles['step-title']}>
                    {STEP_TEXT[step].title}
                    {run.steps[step] ? (
                      <span className={surfaces['visually-hidden']}>
                        {' '}
                        {t('get_started.done_2')}
                      </span>
                    ) : null}
                  </p>
                  <p className={styles['why']}>{STEP_TEXT[step].why}</p>
                </div>
                {step === next ? <StepAction step={step} run={run} onOpen={setOpened} /> : null}
              </li>
            ))}
          </ol>
        </>
      )}
      <SampleClient run={run} manages={manages} />
      {opened === 'client' ? (
        <Sheet
          title={t('get_started.your_first_client')}
          onClose={close}
          initialFocus="first-field"
        >
          <ClientForm
            mutation={createClient}
            submitLabel={t('get_started.add_client')}
            onSaved={close}
            onCancel={close}
          />
        </Sheet>
      ) : null}
      {opened === 'property' && run.clientId !== null ? (
        <Sheet
          title={t('get_started.new_property_from_a_template')}
          onClose={close}
          initialFocus="first-field"
        >
          <PropertyTemplateForm clientId={run.clientId} onDone={close} />
        </Sheet>
      ) : null}
    </section>
  );
}
