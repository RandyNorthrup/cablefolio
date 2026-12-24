// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useRef, useState } from 'react';
import { tagHref } from '../../shared/navigation.ts';
import { useRecordNfcTag } from '../api/nfc-tags.ts';
import { APP_NAME } from '../app-name.ts';
import { Icon } from '../components/Icon.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { StatusMessage } from '../components/StatusMessage.tsx';
import { COARSE_POINTER_QUERY } from '../constants.ts';
import { useMediaQuery } from '../hooks/use-media-query.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import {
  createNfcReader,
  lockSupported,
  nextTag,
  nfcProblem,
  nfcSupported,
  type NdefReaderLike,
  nodeTagMessage,
  type TagReading,
} from './nfc.ts';
import { nodePathFromScan } from './node-url.ts';
import styles from './ScanSheet.module.css';
import type { NodeType } from '../../shared/schemas/common.ts';

// "Write NFC tag" beside a node's labels. The tag gets the URL the node's QR
// label carries, so any phone that reads it opens the same page.
//
// The tag is read before anything is written: a blank tag is written on the
// next tap; one that already opens another record, or holds something else,
// is named first and replaced only once the technician says so. The tag's
// serial number goes into the node's history (queued with no signal), and
// locking it for good is a step of its own, asked twice, because it cannot
// be undone. Every tag action starts from a tap, as Chrome requires.

interface WriteNfcTagProps {
  readonly nodeType: NodeType;
  readonly nodeId: string;
  readonly name: string;
  /** The short ID, written as a second, text record when there is one. */
  readonly identifier: string;
}

/** Where the write has got to; the sheet shows one of these at a time. */
type Step =
  | { readonly kind: 'reading' }
  | { readonly kind: 'blank' }
  | { readonly kind: 'same' }
  | { readonly kind: 'replace'; readonly holds: string }
  | { readonly kind: 'writing' }
  | { readonly kind: 'written'; readonly serial: string; readonly canLock: boolean }
  | { readonly kind: 'confirm-lock'; readonly serial: string }
  | { readonly kind: 'locking'; readonly serial: string }
  | { readonly kind: 'locked'; readonly serial: string }
  | { readonly kind: 'failed'; readonly message: string };

/** " Its serial number, 04:…, is in the history.", or nothing for a tag that gave none. */
function serialText(serial: string): string {
  return serial === '' ? '' : ` Its serial number, ${serial}, is in the history.`;
}

/** What the tag held, in words, when it is not this node: "another record (/items/…)", or its URL or text. */
function describeHolding(tag: TagReading, origin: string): string {
  if (tag.url !== null) {
    return nodePathFromScan(tag.url, origin) === null
      ? `a link to ${tag.url}`
      : `another record in ${APP_NAME} (${tag.url})`;
  }
  return tag.text === null ? 'data this app does not read' : `the text “${tag.text}”`;
}

export function WriteNfcTag({ nodeType, nodeId, name, identifier }: WriteNfcTagProps) {
  const touch = useMediaQuery(COARSE_POINTER_QUERY);
  const [step, setStep] = useState<Step | null>(null);
  const reader = useRef<NdefReaderLike | null>(null);
  const listening = useRef<AbortController | null>(null);
  // The latest serial a reading reported: a write learns its tag's from it.
  const serial = useRef('');
  const record = useRecordNfcTag(nodeType, nodeId);
  const origin = window.location.origin;
  const url = `${origin}${tagHref(nodeType, nodeId)}`;

  const stop = () => {
    listening.current?.abort();
    listening.current = null;
  };
  // Closing the sheet, or leaving the page, stops listening for tags.
  useEffect(() => stop, []);

  if (!nfcSupported()) {
    // On a desk there is no tag to tap; on a phone without Web NFC, say why.
    return touch ? (
      <p className={styles['note']}>{t('write_nfc_tag.writing_nfc_tags_needs_chrome')}</p>
    ) : null;
  }

  const fail = (error: unknown) => {
    if (!(error instanceof DOMException && error.name === 'AbortError')) {
      setStep({ kind: 'failed', message: nfcProblem(error) });
    }
  };

  /** Read the tag held to the phone (from a tap), and say what it holds. */
  const read = () => {
    stop();
    const next = createNfcReader();
    if (next === null) {
      return;
    }
    reader.current = next;
    const controller = new AbortController();
    listening.current = controller;
    serial.current = '';
    setStep({ kind: 'reading' });
    nextTag(next, controller.signal, (tag) => {
      serial.current = tag.serialNumber;
    })
      .then((tag) => {
        if (tag.records === 0) {
          setStep({ kind: 'blank' });
        } else if (tag.url === url) {
          setStep({ kind: 'same' });
        } else {
          setStep({ kind: 'replace', holds: describeHolding(tag, origin) });
        }
      })
      .catch(fail);
  };

  /** Write the node's URL (from a tap): over a blank tag only, unless told to replace. */
  const write = (overwrite: boolean) => {
    const current = reader.current;
    if (current === null) {
      return;
    }
    setStep({ kind: 'writing' });
    current
      .write(nodeTagMessage(url, identifier), {
        overwrite,
        ...(listening.current === null ? {} : { signal: listening.current.signal }),
      })
      .then(() => {
        record.mutate({ serialNumber: serial.current, event: 'written' });
        setStep({ kind: 'written', serial: serial.current, canLock: lockSupported(current) });
      })
      .catch(fail);
  };

  /** Lock the tag for good (from a tap, after the second ask). */
  const lock = (tagSerial: string) => {
    const current = reader.current;
    if (current?.makeReadOnly === undefined) {
      return;
    }
    setStep({ kind: 'locking', serial: tagSerial });
    current
      .makeReadOnly(listening.current === null ? {} : { signal: listening.current.signal })
      .then(() => {
        record.mutate({ serialNumber: tagSerial, event: 'locked' });
        setStep({ kind: 'locked', serial: tagSerial });
      })
      .catch(fail);
  };

  const close = () => {
    stop();
    setStep(null);
  };

  return (
    <>
      <button className={buttons['secondary']} type="button" onClick={read}>
        <Icon name="reader" />
        <span>{t('write_nfc_tag.write_nfc_tag')}</span>
      </button>
      {step === null ? null : (
        <Sheet title={`NFC tag for ${name}`} onClose={close}>
          {step.kind === 'reading' ? (
            <p className={styles['lead']} role="status">
              {t('tap_tag_panel.hold_the_tag_flat_against')}
            </p>
          ) : null}
          {step.kind === 'blank' ? (
            <div className={styles['found']}>
              <p className={styles['lead']}>{t('write_nfc_tag.the_tag_is_blank')}</p>
              <div className={styles['buttons']}>
                <button
                  className={buttons['primary']}
                  type="button"
                  onClick={() => {
                    write(false);
                  }}
                >
                  {t('write_nfc_tag.write_the_tag')}
                </button>
              </div>
            </div>
          ) : null}
          {step.kind === 'same' ? (
            <p className={styles['lead']} role="status">
              {t('write_nfc_tag.this_tag_already_opens')} {name}
              {t('write_nfc_tag.there_is_nothing_to_write')}
            </p>
          ) : null}
          {step.kind === 'replace' ? (
            <div className={styles['found']}>
              <StatusMessage tone="error">
                {t('write_nfc_tag.this_tag_holds')} {step.holds}
                {t('write_nfc_tag.writing_replaces_it_with')} {name}.
              </StatusMessage>
              <div className={styles['buttons']}>
                <button
                  className={buttons['danger']}
                  type="button"
                  onClick={() => {
                    write(true);
                  }}
                >
                  {t('write_nfc_tag.replace_it')}
                </button>
                <button className={buttons['secondary']} type="button" onClick={close}>
                  {t('write_nfc_tag.keep_the_tag_as_it')}
                </button>
              </div>
            </div>
          ) : null}
          {step.kind === 'writing' ? (
            <p className={styles['lead']} role="status">
              {t('write_nfc_tag.hold_the_tag_to_the')}
            </p>
          ) : null}
          {step.kind === 'written' ? (
            <div className={styles['found']}>
              <p className={styles['lead']} role="status">
                {t('write_nfc_tag.written_the_tag_opens')} {name}{' '}
                {t('write_nfc_tag.on_any_phone_that_reads')}
                {serialText(step.serial)}
              </p>
              {step.canLock ? (
                <div className={styles['buttons']}>
                  <button
                    className={buttons['secondary']}
                    type="button"
                    onClick={() => {
                      setStep({ kind: 'confirm-lock', serial: step.serial });
                    }}
                  >
                    {t('write_nfc_tag.lock_the_tag')}
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
          {step.kind === 'confirm-lock' ? (
            <div className={styles['found']}>
              <StatusMessage tone="error">
                {t('write_nfc_tag.locking_cannot_be_undone_the')} {name}{' '}
                {t('write_nfc_tag.for_as_long_as_it')}
              </StatusMessage>
              <div className={styles['buttons']}>
                <button
                  className={buttons['danger']}
                  type="button"
                  onClick={() => {
                    lock(step.serial);
                  }}
                >
                  {t('write_nfc_tag.lock_it_for_good')}
                </button>
                <button className={buttons['secondary']} type="button" onClick={close}>
                  {t('write_nfc_tag.leave_it_writable')}
                </button>
              </div>
            </div>
          ) : null}
          {step.kind === 'locking' ? (
            <p className={styles['lead']} role="status">
              {t('write_nfc_tag.hold_the_tag_to_the_2')}
            </p>
          ) : null}
          {step.kind === 'locked' ? (
            <p className={styles['lead']} role="status">
              {t('write_nfc_tag.locked_the_tag_will_always')} {name}.
            </p>
          ) : null}
          {step.kind === 'failed' ? (
            <div className={styles['found']}>
              <StatusMessage tone="error">{step.message}</StatusMessage>
              <div className={styles['buttons']}>
                <button className={buttons['secondary']} type="button" onClick={read}>
                  {t('offline_page.try_again')}
                </button>
              </div>
            </div>
          ) : null}
        </Sheet>
      )}
    </>
  );
}
