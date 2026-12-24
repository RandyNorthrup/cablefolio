// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { SegmentedControl } from '../components/SegmentedControl.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { StatusMessage } from '../components/StatusMessage.tsx';
import { SCAN_FRAME_INTERVAL_MS } from '../constants.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import {
  cameraRefusal,
  closeCamera,
  createDetector,
  openCamera,
  type ScanBlocker,
  scanFrame,
} from './detect.ts';
import { nfcSupported } from './nfc.ts';
import styles from './ScanSheet.module.css';
import { TapTagPanel } from './TapTagPanel.tsx';
import { TypeIt } from './TypeIt.tsx';
import type { FillField } from '../../shared/label-match.ts';
import type { NodeRef } from '../api/label-match.ts';

// The camera panel. It opens the rear camera, decodes a frame four times a
// second, and stops the moment it has something: a code read twice over is
// the same code, and a live preview that keeps re-reading makes the value
// flicker while the person is trying to read it.
//
// Nothing is written anywhere until "Use" is pressed. That is deliberate: a
// scanner that fills a serial number in on its own puts a misread digit
// into the record with nobody the wiser.
//
// Given a purpose, the sheet offers more than barcodes: "Text" reads the
// label's printed words with on-device OCR — its own lazy chunk, fetched only
// when chosen — and, when finding a record from the header, "Tag" reads an NFC
// tag on a phone that can. Every mode keeps the same rule: nothing is filled in
// or opened until the technician chooses.

/** What a reading is for: a single field, a record to find, or raw multi-line sticker text. */
export type ScanPurpose =
  | { readonly kind: 'fill'; readonly field: FillField }
  | { readonly kind: 'find'; readonly at: NodeRef | null }
  | { readonly kind: 'raw' };

interface ScanSheetProps {
  readonly title: string;
  /** What the found value is for, e.g. "Serial number"; shown above it. */
  readonly label: string;
  readonly onUse: (value: string) => void;
  readonly onClose: () => void;
  /** Left out, the sheet reads barcodes alone. */
  readonly purpose?: ScanPurpose | undefined;
}

type ScanMode = 'code' | 'text' | 'tag';

const MODE_OPTIONS = [
  { value: 'code', label: 'Code', icon: 'camera' },
  { value: 'text', label: 'Text', icon: 'file-text' },
  { value: 'tag', label: 'Tag', icon: 'reader' },
] as const;

/** The modes a purpose offers: barcodes always; text with a purpose; a tag when finding, where NFC is. */
function modesFor(purpose: ScanPurpose | undefined): readonly ScanMode[] {
  if (purpose === undefined) {
    return ['code'];
  }
  return purpose.kind === 'find' && nfcSupported() ? ['code', 'text', 'tag'] : ['code', 'text'];
}

const ReadTextPanel = lazy(async () => {
  const module = await import('./ReadTextPanel.tsx');
  return { default: module.ReadTextPanel };
});

const BLOCKED_MESSAGES: Readonly<Record<ScanBlocker, string>> = {
  unsupported: 'Scanning is not supported on this browser; type the value.',
  denied:
    'This app was not allowed to use the camera, so it cannot scan; allow it in the browser’s site settings, or type the value.',
  unavailable: 'The camera could not be started, so it cannot scan; type the value.',
};

export function ScanSheet({ title, label, onUse, onClose, purpose }: ScanSheetProps) {
  const modes = modesFor(purpose);
  const [mode, setMode] = useState<ScanMode>('code');
  const videoRef = useRef<HTMLVideoElement>(null);
  const [found, setFound] = useState<string | null>(null);
  // Only the camera's own refusals are state; a browser with no decoder at
  // all is known while rendering, and is not something that changes.
  const [cameraBlocker, setCameraBlocker] = useState<ScanBlocker | null>(null);
  // Bumped by "Scan again", which restarts the camera and the frame loop.
  const [attempt, setAttempt] = useState(0);
  const detector = useMemo(() => createDetector(), []);
  const blocked: ScanBlocker | null = detector === null ? 'unsupported' : cameraBlocker;

  useEffect(() => {
    // Another mode has the camera, or nothing needs it now.
    if (mode !== 'code' || found !== null || detector === null) {
      return;
    }
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    // A mutable holder rather than a local: the cleanup flips it while a
    // frame or the camera is still being awaited, and the awaited code has
    // to see that it did.
    const run = { stopped: false };
    /** Read afresh after every await: the cleanup may have run in between. */
    const stopped = (): boolean => run.stopped;

    const stop = () => {
      run.stopped = true;
      if (timer !== null) {
        clearInterval(timer);
      }
      if (stream !== null) {
        closeCamera(stream);
      }
    };

    const read = async () => {
      const video = videoRef.current;
      if (video === null || stopped()) {
        return;
      }
      const value = await scanFrame(detector, video);
      if (value !== null && !stopped()) {
        setFound(value);
      }
    };

    const start = async () => {
      try {
        stream = await openCamera();
      } catch (error: unknown) {
        setCameraBlocker(cameraRefusal(error));
        return;
      }
      if (stopped()) {
        closeCamera(stream);
        return;
      }
      const video = videoRef.current;
      if (video !== null) {
        video.srcObject = stream;
      }
      setCameraBlocker(null);
      timer = setInterval(() => {
        void read().catch(() => {
          // A frame the decoder refuses is not a failed scan; the next one
          // is read in a quarter of a second.
        });
      }, SCAN_FRAME_INTERVAL_MS);
    };

    void start();
    return stop;
  }, [mode, found, attempt, detector]);

  const code = (
    <>
      {blocked === null ? (
        <>
          {/* Muted and inline: an autoplaying preview, never a recording. */}
          <video
            ref={videoRef}
            className={styles['frame']}
            aria-label={t('read_text_panel.camera_preview')}
            autoPlay
            muted
            playsInline
          />
          <p className={styles['lead']}>{t('scan_sheet.hold_the_label_in_the')}</p>
        </>
      ) : (
        // Not an error: the camera is not there to use, and the field below
        // is the way on (info, not a red alarm on a desktop browser).
        <div className={styles['blocked']}>
          <StatusMessage>{BLOCKED_MESSAGES[blocked]}</StatusMessage>
          <TypeIt label={label} onUse={onUse} />
        </div>
      )}
      {found === null ? null : (
        <div className={styles['found']}>
          <span className={styles['label']}>{label}</span>
          <span className={styles['value']}>{found}</span>
          <div className={styles['buttons']}>
            <button
              className={buttons['primary']}
              type="button"
              onClick={() => {
                onUse(found);
              }}
            >
              {t('drop_form.use')}
            </button>
            <button
              className={buttons['secondary']}
              type="button"
              onClick={() => {
                setFound(null);
                setAttempt((previous) => previous + 1);
              }}
            >
              {t('scan_sheet.scan_again')}
            </button>
          </div>
        </div>
      )}
    </>
  );

  return (
    <Sheet title={title} onClose={onClose}>
      {modes.length > 1 ? (
        <div className={styles['modes']}>
          <SegmentedControl
            label={t('scan_sheet.read_with')}
            value={mode}
            onChange={setMode}
            options={MODE_OPTIONS.filter((option) => modes.includes(option.value))}
          />
        </div>
      ) : null}
      {mode === 'code' ? code : null}
      {mode === 'text' && purpose !== undefined ? (
        <Suspense
          fallback={<StatusMessage>{t('scan_sheet.loading_the_text_reader')}</StatusMessage>}
        >
          <ReadTextPanel purpose={purpose} label={label} onUse={onUse} />
        </Suspense>
      ) : null}
      {mode === 'tag' ? <TapTagPanel onUse={onUse} /> : null}
    </Sheet>
  );
}
