// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useRef, useState } from 'react';
import { midSentence } from '../../shared/mid-sentence.ts';
import { TextField } from '../components/form/fields.tsx';
import { NudgePad } from '../components/NudgePad.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { StatusMessage } from '../components/StatusMessage.tsx';
import { PHOTO_NUDGE_STEP } from '../constants.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import {
  type Annotation,
  ANNOTATION_TOOLS,
  type AnnotationTool,
  annotationCommands,
  defaultAnnotation,
  drawCommands,
  isDrag,
  normalisedPoint,
  nudgeAnnotation,
  type Point,
  stretchAnnotation,
} from './annotate.ts';
import styles from './PhotoAnnotator.module.css';
import type { Size } from './prepare.ts';

// Drawing on a photo before it is filed: an arrow at the port that was
// changed, a box round the damage, a word where a word is quicker than a
// caption. The marks are burned into the JPEG on upload rather than kept
// as a layer, so the report, the PDF, and anyone the picture is sent to all
// see the same thing.
//
// The picture itself is an <img>; the marks are a canvas over it at the
// picture's own pixel size, scaled by CSS. That keeps the preview honest —
// it is the same command list, at the same relative size, that preparePhoto
// burns in.

const TOOL_LABELS: Readonly<Record<AnnotationTool, string>> = {
  arrow: 'Arrow',
  rectangle: 'Box',
  text: 'Text',
};

interface PhotoAnnotatorProps {
  readonly title: string;
  readonly source: Blob;
  readonly onDone: (shapes: readonly Annotation[]) => void;
  readonly onCancel: () => void;
}

/** The shape a gesture with this tool makes; null when the gesture was a tap. */
function shapeFrom(tool: AnnotationTool, from: Point, to: Point, text: string): Annotation | null {
  if (tool === 'text') {
    return text.trim() === '' ? null : { tool: 'text', at: from, text: text.trim() };
  }
  if (!isDrag(from, to)) {
    return null;
  }
  return tool === 'arrow' ? { tool: 'arrow', from, to } : { tool: 'rectangle', from, to };
}

export function PhotoAnnotator({ title, source, onDone, onCancel }: PhotoAnnotatorProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [url] = useState(() => URL.createObjectURL(source));
  const [size, setSize] = useState<Size | null>(null);
  const [tool, setTool] = useState<AnnotationTool>('arrow');
  const [text, setText] = useState('');
  const [shapes, setShapes] = useState<readonly Annotation[]>([]);
  const [draft, setDraft] = useState<Annotation | null>(null);
  const [noCanvas, setNoCanvas] = useState(false);

  useEffect(
    () => () => {
      URL.revokeObjectURL(url);
    },
    [url],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null || size === null) {
      return;
    }
    const context = canvas.getContext('2d');
    if (context === null) {
      setNoCanvas(true);
      return;
    }
    context.clearRect(0, 0, size.width, size.height);
    const shown = draft === null ? shapes : [...shapes, draft];
    drawCommands(context, annotationCommands(shown, size));
  }, [shapes, draft, size]);

  const pointAt = (event: { clientX: number; clientY: number }): Point | null => {
    const canvas = canvasRef.current;
    return canvas === null
      ? null
      : normalisedPoint(canvas.getBoundingClientRect(), event.clientX, event.clientY);
  };
  const startRef = useRef<Point | null>(null);
  const last = shapes.at(-1);
  /** Change the last mark made, by one step of an arrow button. */
  const changeLast =
    (change: (mark: Annotation, dx: number, dy: number) => Annotation) =>
    (dx: number, dy: number) => {
      setShapes((previous) =>
        previous.map((mark, index) =>
          index === previous.length - 1
            ? change(mark, dx * PHOTO_NUDGE_STEP, dy * PHOTO_NUDGE_STEP)
            : mark,
        ),
      );
    };

  const finish = (at: Point) => {
    const from = startRef.current;
    startRef.current = null;
    setDraft(null);
    if (from === null) {
      return;
    }
    const shape = shapeFrom(tool, from, at, text);
    if (shape !== null) {
      setShapes((previous) => [...previous, shape]);
    }
  };

  return (
    <Sheet title={title} onClose={onCancel} wide>
      <div className={styles['tools']} role="group" aria-label={t('plan_palette.drawing_tools')}>
        {ANNOTATION_TOOLS.map((name) => (
          <button
            key={name}
            className={`${(tool === name ? buttons['primary'] : buttons['secondary']) ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            aria-pressed={tool === name}
            onClick={() => {
              setTool(name);
            }}
          >
            {TOOL_LABELS[name]}
          </button>
        ))}
        <button
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          disabled={tool === 'text' && text.trim() === ''}
          onClick={() => {
            const added = defaultAnnotation(tool, text);
            if (added !== null) {
              setShapes((previous) => [...previous, added]);
            }
          }}
        >
          {t('a11y.place_mark')}
        </button>
        <button
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          disabled={shapes.length === 0}
          onClick={() => {
            setShapes((previous) => previous.slice(0, -1));
          }}
        >
          {t('plan_palette.undo')}
        </button>
        <button
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          disabled={shapes.length === 0}
          onClick={() => {
            setShapes([]);
          }}
        >
          {t('client_table.clear')}
        </button>
      </div>
      {tool === 'text' ? (
        <TextField
          label={t('photo_annotator.text_to_place')}
          value={text}
          onChange={setText}
          hint={t('photo_annotator.type_the_words_then_tap')}
        />
      ) : (
        <p className={styles['lead']}>
          {t('photo_annotator.drag_on_the_photo_to')} {midSentence(TOOL_LABELS[tool])}.
        </p>
      )}
      {last === undefined ? null : (
        <div className={styles['pads']}>
          <NudgePad label={t('a11y.move_last_mark')} onMove={changeLast(nudgeAnnotation)} />
          {last.tool === 'text' ? null : (
            <NudgePad
              label={
                last.tool === 'arrow'
                  ? t('photo_annotator.move_the_arrows_point')
                  : t('photo_annotator.move_the_boxs_corner')
              }
              onMove={changeLast(stretchAnnotation)}
            />
          )}
        </div>
      )}
      {noCanvas ? (
        <StatusMessage tone="error">
          {t('photo_annotator.this_browser_cannot_draw_on')}
        </StatusMessage>
      ) : null}
      <div className={styles['stage']}>
        <img
          className={styles['backdrop']}
          src={url}
          alt={t('photo_annotator.what_the_marks_are_drawn')}
          onLoad={(event) => {
            setSize({
              width: event.currentTarget.naturalWidth,
              height: event.currentTarget.naturalHeight,
            });
          }}
        />
        <canvas
          ref={canvasRef}
          className={styles['marks']}
          width={size?.width ?? 0}
          height={size?.height ?? 0}
          aria-label={`Marks on the photo: ${String(shapes.length)}`}
          onPointerDown={(event) => {
            const at = pointAt(event);
            if (at === null) {
              return;
            }
            startRef.current = at;
            if (tool === 'text') {
              finish(at);
            }
          }}
          onPointerMove={(event) => {
            const from = startRef.current;
            const at = pointAt(event);
            if (from === null || at === null || tool === 'text') {
              return;
            }
            setDraft(shapeFrom(tool, from, at, text));
          }}
          onPointerUp={(event) => {
            const at = pointAt(event);
            if (at !== null && tool !== 'text') {
              finish(at);
            }
          }}
        />
      </div>
      <div className={styles['buttons']}>
        <button
          className={buttons['primary']}
          type="button"
          onClick={() => {
            onDone(shapes);
          }}
        >
          {t('column_picker.done')}
        </button>
        <button className={buttons['secondary']} type="button" onClick={onCancel}>
          {t('checklist_steps.cancel')}
        </button>
      </div>
    </Sheet>
  );
}
