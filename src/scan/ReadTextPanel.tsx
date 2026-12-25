// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useRef, useState } from 'react';
import { SEARCH_QUERY_MAX_LENGTH } from '../../shared/constants.ts';
import {
  describeLabelMatch,
  fieldValue,
  type LabelMatch,
  readLabel,
} from '../../shared/label-match.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import { nodeHref } from '../../shared/navigation.ts';
import { describeApiFailure } from '../api/http.ts';
import { findLabelMatches, type LabelMatchSource } from '../api/label-match.ts';
import { NudgePad } from '../components/NudgePad.tsx';
import { SegmentedControl } from '../components/SegmentedControl.tsx';
import { StatusMessage } from '../components/StatusMessage.tsx';
import { OCR_BLOCK_CROP, OCR_LINE_CROP } from '../constants.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import { cameraRefusal, closeCamera, openCamera, type ScanBlocker } from './detect.ts';
import {
  type Crop,
  cropBetween,
  frameCrop,
  moveCrop,
  prepareLabel,
  stretchCrop,
  textReadingSupported,
} from './ocr-image.ts';
import { startOcr, type OcrReader, type TextShape } from './ocr.ts';
import styles from './ScanSheet.module.css';
import { TypeIt } from './TypeIt.tsx';
import type { ScanPurpose } from './ScanSheet.tsx';

// "Read text" in the camera sheet: the technician frames the label — a band for
// one line, a box for a sticker, or a rectangle of their own, dragged over the
// preview or set with the arrow buttons — and taps Read. The frame is cropped, enlarged, and cut to black and white, and
// the on-device OCR engine reads it (src/scan/ocr.ts, loaded with this panel
// and nowhere else). Filling a field, the panel shows the value the label gives
// that field; finding a record, it shows the record the text names, a pick list
// when more than one does, or none. Nothing is written or opened until the
// technician chooses, as with a barcode.

interface ReadTextPanelProps {
  readonly purpose: ScanPurpose;
  /** What the value is for ("Serial number"), when filling a field. */
  readonly label: string;
  readonly onUse: (value: string) => void;
}

/** What the panel has to show once the engine has read the frame. */
type Outcome =
  | { readonly kind: 'value'; readonly text: string; readonly value: string | null }
  | {
      readonly kind: 'matches';
      readonly text: string;
      readonly matches: readonly LabelMatch[];
      readonly source: LabelMatchSource;
    }
  | { readonly kind: 'failed'; readonly message: string };

const CAMERA_MESSAGES: Readonly<Record<ScanBlocker, string>> = {
  unsupported: 'Reading text is not supported on this browser; type the value.',
  denied:
    'This app was not allowed to use the camera, so it cannot read the label; allow it in the browser’s site settings, or type the value.',
  unavailable: 'The camera could not be started, so it cannot read the label; type the value.',
};

const SHAPE_OPTIONS = [
  { value: 'line', label: 'One line' },
  { value: 'block', label: 'Several lines' },
] as const satisfies readonly { value: TextShape; label: string }[];

const SHAPE_CROPS: Readonly<Record<TextShape, Crop>> = {
  line: OCR_LINE_CROP,
  block: OCR_BLOCK_CROP,
};

/** A pointer's place inside an element, as fractions of its box. */
function pointIn(element: HTMLElement, clientX: number, clientY: number) {
  const box = element.getBoundingClientRect();
  return {
    x: (clientX - box.left) / Math.max(1, box.width),
    y: (clientY - box.top) / Math.max(1, box.height),
  };
}

function percent(fraction: number): string {
  return `${String(fraction * 100)}%`;
}

/** What "Search for it" searches: the first line read, cut to what search takes. */
export function searchTextOf(text: string): string {
  const line = text
    .split('\n')
    .map((entry) => entry.trim())
    .find((entry) => entry !== '');
  return (line ?? '').slice(0, SEARCH_QUERY_MAX_LENGTH);
}

export function ReadTextPanel({ purpose, label, onUse }: ReadTextPanelProps) {
  const supported = textReadingSupported();
  const videoRef = useRef<HTMLVideoElement>(null);
  const engine = useRef<OcrReader | null>(null);
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const [cameraBlocked, setCameraBlocked] = useState<ScanBlocker | null>(null);
  const [engineState, setEngineState] = useState<'starting' | 'ready' | 'failed'>('starting');
  const [shape, setShape] = useState<TextShape>(purpose.kind === 'raw' ? 'block' : 'line');
  const [crop, setCrop] = useState<Crop>(purpose.kind === 'raw' ? OCR_BLOCK_CROP : OCR_LINE_CROP);
  const [reading, setReading] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const blocked: ScanBlocker | null = supported ? cameraBlocked : 'unsupported';

  // The camera, for as long as the panel is open.
  useEffect(() => {
    if (!supported) {
      return;
    }
    let stream: MediaStream | null = null;
    const run = { stopped: false };
    const start = async () => {
      try {
        stream = await openCamera();
      } catch (error: unknown) {
        setCameraBlocked(cameraRefusal(error));
        return;
      }
      if (run.stopped) {
        closeCamera(stream);
        return;
      }
      const video = videoRef.current;
      if (video !== null) {
        video.srcObject = stream;
      }
    };
    void start();
    return () => {
      run.stopped = true;
      if (stream !== null) {
        closeCamera(stream);
      }
    };
  }, [supported]);

  // The engine, started as the panel opens so the first Read does not wait for it.
  useEffect(() => {
    if (!supported) {
      return;
    }
    const run = { stopped: false };
    startOcr()
      .then((reader) => {
        if (run.stopped) {
          void reader.stop();
          return;
        }
        engine.current = reader;
        setEngineState('ready');
      })
      .catch(() => {
        setEngineState('failed');
      });
    return () => {
      run.stopped = true;
      void engine.current?.stop();
      engine.current = null;
    };
  }, [supported]);

  const fieldToFill = purpose.kind === 'fill' ? purpose.field : null;

  const read = async () => {
    const video = videoRef.current;
    const reader = engine.current;
    if (video === null || reader === null) {
      return;
    }
    const image = prepareLabel(
      video,
      frameCrop(
        crop,
        { width: video.clientWidth, height: video.clientHeight },
        { width: video.videoWidth, height: video.videoHeight },
      ),
    );
    if (image === null) {
      setOutcome({ kind: 'failed', message: 'The camera has no picture yet; try again.' });
      return;
    }
    setReading(true);
    let result: { text: string; confidence: number };
    try {
      result = await reader.read(image, shape, fieldToFill);
    } catch {
      setReading(false);
      setOutcome({ kind: 'failed', message: 'The label could not be read; try again.' });
      return;
    }
    const { text, confidence } = result;
    try {
      if (purpose.kind === 'fill') {
        setOutcome({ kind: 'value', text, value: fieldValue(readLabel(text), purpose.field) });
      } else if (purpose.kind === 'raw') {
        const trimmed = text.trim();
        setOutcome({ kind: 'value', text, value: trimmed === '' ? null : trimmed });
      } else {
        const found = await findLabelMatches(text, purpose.at, confidence);
        setOutcome({ kind: 'matches', text, ...found });
      }
    } catch (error: unknown) {
      setOutcome({ kind: 'failed', message: describeApiFailure(error) });
    } finally {
      setReading(false);
    }
  };

  /** The box follows the finger from where it went down; a tap leaves it as it was. */
  const dragTo = (element: HTMLElement, clientX: number, clientY: number) => {
    const start = dragStart.current;
    const dragged = start === null ? null : cropBetween(start, pointIn(element, clientX, clientY));
    if (dragged !== null) {
      setCrop(dragged);
    }
  };

  const open = (match: LabelMatch) => {
    onUse(`${window.location.origin}${nodeHref(match.candidate.type, match.candidate.id)}`);
  };

  if (blocked !== null) {
    // As with a barcode: not an error, and the field below is the way on.
    return (
      <div className={styles['blocked']}>
        <StatusMessage>{CAMERA_MESSAGES[blocked]}</StatusMessage>
        <TypeIt label={label} onUse={onUse} />
      </div>
    );
  }

  const readAgain = (
    <button
      className={buttons['secondary']}
      type="button"
      onClick={() => {
        setOutcome(null);
      }}
    >
      {t('read_text_panel.read_again')}
    </button>
  );

  return (
    <>
      <div className={styles['modes']}>
        <SegmentedControl
          label={t('read_text_panel.text_on_the_label')}
          value={shape}
          onChange={(next) => {
            setShape(next);
            setCrop(SHAPE_CROPS[next]);
          }}
          options={SHAPE_OPTIONS}
        />
      </div>
      <div
        className={styles['viewfinder']}
        onPointerDown={(event) => {
          dragStart.current = pointIn(event.currentTarget, event.clientX, event.clientY);
        }}
        onPointerMove={(event) => {
          dragTo(event.currentTarget, event.clientX, event.clientY);
        }}
        onPointerUp={(event) => {
          dragTo(event.currentTarget, event.clientX, event.clientY);
          dragStart.current = null;
        }}
        // Dragged off the preview: the box ends at its edge.
        onPointerLeave={(event) => {
          dragTo(event.currentTarget, event.clientX, event.clientY);
          dragStart.current = null;
        }}
        onPointerCancel={() => {
          dragStart.current = null;
        }}
      >
        {/* Muted and inline: an autoplaying preview, never a recording. */}
        <video
          ref={videoRef}
          className={styles['frame']}
          aria-label={t('read_text_panel.camera_preview')}
          autoPlay
          muted
          playsInline
        />
        <div
          className={styles['crop']}
          style={{
            left: percent(crop.x),
            top: percent(crop.y),
            width: percent(crop.width),
            height: percent(crop.height),
          }}
        />
      </div>
      <div className={styles['pads']}>
        <NudgePad
          label={t('read_text_panel.move_the_box')}
          onMove={(dx, dy) => {
            setCrop((current) => moveCrop(current, dx, dy));
          }}
        />
        <NudgePad
          label={t('photo_annotator.move_the_boxs_corner')}
          onMove={(dx, dy) => {
            setCrop((current) => stretchCrop(current, dx, dy));
          }}
        />
      </div>
      <p className={styles['lead']}>
        {t('read_text_panel.fit_the_label_s_text')}{' '}
        {purpose.kind === 'fill' ? 'filled in' : 'opened'} {t('read_text_panel.until_you_choose')}
      </p>
      {engineState === 'failed' ? (
        <>
          <StatusMessage tone="error">
            {t('read_text_panel.the_text_reader_could_not')}
          </StatusMessage>
          <TypeIt label={label} onUse={onUse} />
        </>
      ) : null}
      {outcome === null ? (
        <div className={styles['buttons']}>
          <button
            className={buttons['primary']}
            type="button"
            disabled={engineState !== 'ready' || reading}
            onClick={() => {
              void read();
            }}
          >
            {reading ? 'Reading…' : 'Read'}
          </button>
          {engineState === 'starting' ? (
            <span className={styles['note']} role="status">
              {t('read_text_panel.getting_the_reader_ready')}
            </span>
          ) : null}
        </div>
      ) : null}
      {outcome?.kind === 'failed' ? (
        <div className={styles['found']}>
          <StatusMessage tone="error">{outcome.message}</StatusMessage>
          <div className={styles['buttons']}>{readAgain}</div>
        </div>
      ) : null}
      {outcome?.kind === 'value' ? (
        <div className={styles['found']}>
          {outcome.value === null ? (
            <p className={styles['lead']}>
              {t('read_text_panel.no')} {midSentence(label)} {t('read_text_panel.in_what_was_read')}
              {outcome.text.trim()}”.
            </p>
          ) : (
            <>
              <span className={styles['label']}>{label}</span>
              <span className={styles['value']}>{outcome.value}</span>
            </>
          )}
          <div className={styles['buttons']}>
            {outcome.value === null ? null : (
              <button
                className={buttons['primary']}
                type="button"
                onClick={() => {
                  if (outcome.value !== null) {
                    onUse(outcome.value);
                  }
                }}
              >
                {t('drop_form.use')}
              </button>
            )}
            {readAgain}
          </div>
        </div>
      ) : null}
      {outcome?.kind === 'matches' ? (
        <div className={styles['found']}>
          {outcome.source === 'kept' ? (
            <p className={styles['lead']}>{t('read_text_panel.no_signal_matched_against_the')}</p>
          ) : null}
          {outcome.matches.length === 0 ? (
            <p className={styles['lead']}>
              {t('read_text_panel.nothing_matched')}
              {outcome.text.trim()}”.
            </p>
          ) : (
            <>
              <p className={styles['lead']}>
                {outcome.matches.length === 1
                  ? 'The label names:'
                  : 'More than one record matches; choose the right one:'}
              </p>
              <ul className={styles['matches']}>
                {outcome.matches.map((match) => (
                  <li key={`${match.candidate.type}:${match.candidate.id}`}>
                    <span className={styles['label']}>
                      {describeLabelMatch(match)}
                      {match.candidate.path === '' ? '' : ` · ${match.candidate.path}`}
                      {match.candidate.detail === '' ? '' : ` · ${match.candidate.detail}`}
                    </span>
                    <button
                      className={buttons['primary']}
                      type="button"
                      onClick={() => {
                        open(match);
                      }}
                    >
                      {t('node_notices.open')} {match.candidate.name}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className={styles['buttons']}>
            {outcome.matches.length === 0 && searchTextOf(outcome.text) !== '' ? (
              <button
                className={buttons['secondary']}
                type="button"
                onClick={() => {
                  onUse(searchTextOf(outcome.text));
                }}
              >
                {t('read_text_panel.search_for_it')}
              </button>
            ) : null}
            {readAgain}
          </div>
        </div>
      ) : null}
    </>
  );
}
