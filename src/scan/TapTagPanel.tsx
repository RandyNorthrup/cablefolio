// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useRef, useState } from 'react';
import { StatusMessage } from '../components/StatusMessage.tsx';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import { createNfcReader, nextTag, nfcProblem, type TagReading } from './nfc.ts';
import styles from './ScanSheet.module.css';

// "Tap a tag" in the camera sheet: read an NFC tag held to the back of the
// phone and offer the record it opens. The tag's URL record goes through the
// same check a QR code does (src/scan/node-url.ts, in the caller): a tag that
// is not one of this app's node URLs is searched for as text, never followed.
// Listening starts from a tap, as Chrome requires, and stops when the sheet
// closes or the mode changes.

interface TapTagPanelProps {
  readonly onUse: (value: string) => void;
}

type Step =
  | { readonly kind: 'idle' }
  | { readonly kind: 'listening' }
  | { readonly kind: 'read'; readonly tag: TagReading }
  | { readonly kind: 'failed'; readonly message: string };

export function TapTagPanel({ onUse }: TapTagPanelProps) {
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const listening = useRef<AbortController | null>(null);

  const stop = () => {
    listening.current?.abort();
    listening.current = null;
  };
  useEffect(() => stop, []);

  const listen = () => {
    stop();
    const reader = createNfcReader();
    if (reader === null) {
      return;
    }
    const controller = new AbortController();
    listening.current = controller;
    setStep({ kind: 'listening' });
    nextTag(reader, controller.signal, () => {
      // Only the first tag is offered; listening ends with it.
    })
      .then((tag) => {
        stop();
        setStep({ kind: 'read', tag });
      })
      .catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          setStep({ kind: 'failed', message: nfcProblem(error) });
        }
      });
  };

  const value = step.kind === 'read' ? (step.tag.url ?? step.tag.text) : null;

  return (
    <>
      {step.kind === 'idle' || step.kind === 'failed' ? (
        <>
          <p className={styles['lead']}>{t('tap_tag_panel.tap_read_a_tag_then')}</p>
          {step.kind === 'failed' ? (
            <StatusMessage tone="error">{step.message}</StatusMessage>
          ) : null}
          <div className={styles['buttons']}>
            <button className={buttons['primary']} type="button" onClick={listen}>
              {t('tap_tag_panel.read_a_tag')}
            </button>
          </div>
        </>
      ) : null}
      {step.kind === 'listening' ? (
        <p className={styles['lead']} role="status">
          {t('tap_tag_panel.hold_the_tag_flat_against')}
        </p>
      ) : null}
      {step.kind === 'read' ? (
        <div className={styles['found']}>
          <span className={styles['label']}>{t('tap_tag_panel.the_tag_holds')}</span>
          <span className={styles['value']}>{value ?? 'nothing this app reads'}</span>
          <div className={styles['buttons']}>
            {value === null ? null : (
              <button
                className={buttons['primary']}
                type="button"
                onClick={() => {
                  onUse(value);
                }}
              >
                {t('drop_form.use')}
              </button>
            )}
            <button className={buttons['secondary']} type="button" onClick={listen}>
              {t('tap_tag_panel.read_another')}
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
