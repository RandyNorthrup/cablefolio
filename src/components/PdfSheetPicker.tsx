// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useRef, useState } from 'react';
import { ATTACHMENT_TITLE_MAX_LENGTH } from '../../shared/constants.ts';
import {
  type Attachment,
  attachmentFileHref,
  attachmentLabel,
  formatFileSize,
} from '../../shared/schemas/attachment.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { SelectField, TextField } from './form/fields.tsx';
import { Icon } from './Icon.tsx';
import { loadPdfDocument } from './pdf-loader.ts';
import {
  computeRenderScale,
  DEFAULT_PDF_PRESET,
  defaultSheetTitle,
  describePdfError,
  encodeCanvasForUpload,
  PDF_EXPORT_PRESETS,
  PDF_INPUT_MAX_BYTES,
  PDF_PREVIEW_MAX_EDGE,
  PDF_THUMBNAIL_MAX_EDGE,
  type PdfExportPresetId,
  type PdfLoader,
  type PdfSheetDocument,
  presetMaxEdge,
  sheetBatchRange,
} from './pdf-sheet.ts';
import styles from './PdfSheetPicker.module.css';
import { Sheet } from './Sheet.tsx';
import { StatusMessage } from './StatusMessage.tsx';

// Pick one sheet from a single- or multi-page PDF floor plan, preview it
// client-side via self-hosted pdfjs-dist, rasterize it to a white- backed image
// under ATTACHMENT_MAX_BYTES, and save it as a plan attachment linked to the
// active floor's underlay.

interface PdfSheetPickerProps {
  readonly floorName: string;
  /** Plan PDFs already filed on this property, offered alongside local files. */
  readonly planPdfs: readonly Attachment[];
  readonly onUseSheet: (file: File, title: string) => Promise<void>;
  readonly onClose: () => void;
  /** Test seam so unit tests exercise the sheet picker without a Web Worker. */
  readonly loadPdf?: PdfLoader;
}

interface LoadedPdf {
  readonly sourceName: string;
  readonly doc: PdfSheetDocument;
}

interface SheetSize {
  readonly width: number;
  readonly height: number;
}

interface SheetThumbProps {
  readonly doc: PdfSheetDocument;
  readonly sheetNumber: number;
  readonly selected: boolean;
  readonly onSelect: (sheetNumber: number) => void;
}

function SheetThumb({ doc, sheetNumber, selected, onSelect }: SheetThumbProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) {
      return;
    }
    const controller = new AbortController();
    void (async () => {
      try {
        const page = await doc.getPage(sheetNumber);
        if (controller.signal.aborted) {
          return;
        }
        const dimensions = computeRenderScale(page.width, page.height, PDF_THUMBNAIL_MAX_EDGE);
        if (dimensions === null) {
          return;
        }
        await page.renderToCanvas(canvas, dimensions.scale, controller.signal);
      } catch {
        // Individual thumbnail errors leave the paper frame blank; selecting the
        // sheet surfaces the full error message in the main preview panel.
      }
    })();
    return () => {
      controller.abort();
    };
  }, [doc, sheetNumber]);

  return (
    <button
      type="button"
      className={styles['thumb']}
      aria-pressed={selected}
      onClick={() => {
        onSelect(sheetNumber);
      }}
    >
      <span className={styles['thumb-frame']}>
        <canvas ref={canvasRef} className={styles['thumb-canvas']} aria-hidden="true" />
      </span>
      <span>{t('pdf_sheet.sheet_number', { number: sheetNumber })}</span>
    </button>
  );
}

export function PdfSheetPicker({
  floorName,
  planPdfs,
  onUseSheet,
  onClose,
  loadPdf = loadPdfDocument,
}: PdfSheetPickerProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const docRef = useRef<PdfSheetDocument | null>(null);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const openSequenceRef = useRef(0);

  const [selectedAttachmentId, setSelectedAttachmentId] = useState('');
  const [loaded, setLoaded] = useState<LoadedPdf | null>(null);
  const [loadingLabel, setLoadingLabel] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedSheet, setSelectedSheet] = useState(1);
  const [batchIndex, setBatchIndex] = useState(0);
  const [sheetSize, setSheetSize] = useState<SheetSize | null>(null);
  const [preset, setPreset] = useState<PdfExportPresetId>(DEFAULT_PDF_PRESET);
  const [title, setTitle] = useState('');
  const [titleEdited, setTitleEdited] = useState(false);

  useEffect(
    () => () => {
      openSequenceRef.current += 1;
      fetchAbortRef.current?.abort();
      const active = docRef.current;
      docRef.current = null;
      if (active !== null) {
        void active.destroy();
      }
    },
    [],
  );

  const replaceDocument = (next: LoadedPdf | null) => {
    const previous = docRef.current;
    docRef.current = next?.doc ?? null;
    setLoaded(next);
    if (previous !== null && previous !== next?.doc) {
      void previous.destroy();
    }
  };

  const openBytes = async (sourceName: string, bytes: Uint8Array, sequence: number) => {
    const doc = await loadPdf(bytes);
    if (sequence !== openSequenceRef.current) {
      await doc.destroy();
      return;
    }
    replaceDocument({ sourceName, doc });
    setSelectedSheet(1);
    setBatchIndex(0);
    setSheetSize(null);
    setTitleEdited(false);
    setTitle(defaultSheetTitle(sourceName, 1, doc.pageCount));
    setError(null);
  };

  const handleLocalFile = async (file: File) => {
    fetchAbortRef.current?.abort();
    const sequence = openSequenceRef.current + 1;
    openSequenceRef.current = sequence;
    setSelectedAttachmentId('');
    setError(null);
    if (file.size > PDF_INPUT_MAX_BYTES) {
      replaceDocument(null);
      setError(
        t('pdf_sheet.too_large', {
          name: file.name,
          size: formatFileSize(file.size),
          limit: formatFileSize(PDF_INPUT_MAX_BYTES),
        }),
      );
      return;
    }
    setLoadingLabel(t('pdf_sheet.opening_file', { name: file.name }));
    try {
      const buffer = await file.arrayBuffer();
      if (sequence !== openSequenceRef.current) {
        return;
      }
      await openBytes(file.name, new Uint8Array(buffer), sequence);
    } catch (error_: unknown) {
      if (sequence === openSequenceRef.current) {
        replaceDocument(null);
        setError(describePdfError(error_));
      }
    } finally {
      if (sequence === openSequenceRef.current) {
        setLoadingLabel(null);
      }
    }
  };

  const handleExistingAttachment = async (attachmentId: string) => {
    setSelectedAttachmentId(attachmentId);
    if (attachmentId === '') {
      return;
    }
    const found = planPdfs.find((entry) => entry.id === attachmentId);
    if (found === undefined) {
      return;
    }
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;
    const sequence = openSequenceRef.current + 1;
    openSequenceRef.current = sequence;
    const label = attachmentLabel(found);
    setError(null);
    setLoadingLabel(t('pdf_sheet.loading_file', { name: label }));
    try {
      const response = await fetch(attachmentFileHref(found.id), {
        credentials: 'same-origin',
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(
          t('pdf_sheet.could_not_download', { name: label, status: response.status }),
        );
      }
      const buffer = await response.arrayBuffer();
      if (sequence !== openSequenceRef.current) {
        return;
      }
      await openBytes(label, new Uint8Array(buffer), sequence);
    } catch (error_: unknown) {
      if (!controller.signal.aborted && sequence === openSequenceRef.current) {
        replaceDocument(null);
        setError(describePdfError(error_));
      }
    } finally {
      if (sequence === openSequenceRef.current) {
        setLoadingLabel(null);
      }
    }
  };

  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (loaded === null || canvas === null) {
      return;
    }
    const controller = new AbortController();
    setSheetSize(null);
    void (async () => {
      try {
        const page = await loaded.doc.getPage(selectedSheet);
        if (controller.signal.aborted) {
          return;
        }
        setSheetSize({ width: page.width, height: page.height });
        const dimensions = computeRenderScale(page.width, page.height, PDF_PREVIEW_MAX_EDGE);
        if (dimensions === null) {
          setError(t('pdf_sheet.invalid_dimensions', { number: selectedSheet }));
          return;
        }
        await page.renderToCanvas(canvas, dimensions.scale, controller.signal);
      } catch (error_: unknown) {
        if (!controller.signal.aborted) {
          setError(describePdfError(error_));
        }
      }
    })();
    return () => {
      controller.abort();
    };
  }, [loaded, selectedSheet]);

  const selectSheet = (sheetNumber: number) => {
    setSelectedSheet(sheetNumber);
    setError(null);
    if (loaded !== null && !titleEdited) {
      setTitle(defaultSheetTitle(loaded.sourceName, sheetNumber, loaded.doc.pageCount));
    }
  };

  const handleUseSheet = async () => {
    if (loaded === null || saving) {
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const page = await loaded.doc.getPage(selectedSheet);
      const dimensions = computeRenderScale(page.width, page.height, presetMaxEdge(preset));
      if (dimensions === null) {
        throw new Error(t('pdf_sheet.invalid_dimensions', { number: selectedSheet }));
      }
      const exportCanvas = document.createElement('canvas');
      await page.renderToCanvas(exportCanvas, dimensions.scale);
      const file = await encodeCanvasForUpload(exportCanvas, loaded.sourceName, selectedSheet);
      const trimmedTitle = title.trim();
      const finalTitle =
        trimmedTitle === ''
          ? defaultSheetTitle(loaded.sourceName, selectedSheet, loaded.doc.pageCount)
          : trimmedTitle;
      await onUseSheet(file, finalTitle);
      onClose();
    } catch (error_: unknown) {
      setError(describePdfError(error_));
    } finally {
      setSaving(false);
    }
  };

  const batch = loaded === null ? null : sheetBatchRange(batchIndex, loaded.doc.pageCount);
  const exportDimensions =
    sheetSize === null
      ? null
      : computeRenderScale(sheetSize.width, sheetSize.height, presetMaxEdge(preset));
  const busy = loadingLabel !== null || saving;

  return (
    <Sheet title={t('pdf_sheet.pick_a_sheet')} wide onClose={onClose}>
      <div className={styles['layout']}>
        <p className={styles['intro']}>{t('pdf_sheet.intro', { floor: floorName })}</p>

        <div className={styles['sources']}>
          <button
            type="button"
            className={buttons['secondary']}
            disabled={busy}
            onClick={() => {
              fileInputRef.current?.click();
            }}
          >
            <Icon name="upload" />
            <span>{t('pdf_sheet.choose_pdf_file')}</span>
          </button>
          <input
            ref={fileInputRef}
            className={surfaces['file-input']}
            type="file"
            accept="application/pdf,.pdf"
            aria-label={t('pdf_sheet.choose_floor_plan')}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file !== undefined) {
                void handleLocalFile(file);
              }
            }}
          />
          {planPdfs.length === 0 ? null : (
            <div className={styles['existing-picker']}>
              <SelectField
                label={t('pdf_sheet.or_open_property_pdf')}
                value={selectedAttachmentId}
                onChange={(id) => {
                  if (!busy) {
                    void handleExistingAttachment(id);
                  }
                }}
                options={[
                  { value: '', label: t('pdf_sheet.select_a_pdf') },
                  ...planPdfs.map((pdf) => ({
                    value: pdf.id,
                    label: `${attachmentLabel(pdf)} (${formatFileSize(pdf.sizeBytes)})`,
                  })),
                ]}
              />
            </div>
          )}
        </div>

        {loadingLabel === null ? null : <StatusMessage>{loadingLabel}</StatusMessage>}
        {error === null ? null : <StatusMessage tone="error">{error}</StatusMessage>}

        {loaded === null || batch === null ? null : (
          <>
            <div className={styles['summary']}>
              <span className={styles['source-name']}>
                {t('pdf_sheet.source_sheets', {
                  name: loaded.sourceName,
                  count: loaded.doc.pageCount,
                })}
              </span>
              {batch.batchCount <= 1 ? null : (
                <div className={styles['batch-nav']}>
                  <span>
                    {t('pdf_sheet.sheets_of', {
                      start: batch.start,
                      end: batch.end,
                      total: loaded.doc.pageCount,
                    })}
                  </span>
                  <button
                    type="button"
                    className={buttons['ghost']}
                    disabled={batch.batchIndex === 0 || busy}
                    onClick={() => {
                      setBatchIndex(batch.batchIndex - 1);
                    }}
                  >
                    {t('import_review_page.previous')}
                  </button>
                  <button
                    type="button"
                    className={buttons['ghost']}
                    disabled={batch.batchIndex >= batch.batchCount - 1 || busy}
                    onClick={() => {
                      setBatchIndex(batch.batchIndex + 1);
                    }}
                  >
                    {t('import_review_page.next')}
                  </button>
                </div>
              )}
            </div>

            {loaded.doc.pageCount > 1 ? (
              <div className={styles['thumbs']} role="group" aria-label={t('pdf_sheet.pdf_sheets')}>
                {batch.pages.map((sheetNumber) => (
                  <SheetThumb
                    key={sheetNumber}
                    doc={loaded.doc}
                    sheetNumber={sheetNumber}
                    selected={sheetNumber === selectedSheet}
                    onSelect={selectSheet}
                  />
                ))}
              </div>
            ) : null}

            <div className={styles['preview-box']}>
              <div className={styles['preview-head']}>
                <h3 className={styles['preview-title']}>
                  {t('pdf_sheet.sheet_of', {
                    number: selectedSheet,
                    total: loaded.doc.pageCount,
                  })}
                </h3>
                {exportDimensions === null ? null : (
                  <span className={styles['preview-meta']}>
                    {t('pdf_sheet.saves_at', {
                      width: exportDimensions.width,
                      height: exportDimensions.height,
                    })}
                  </span>
                )}
              </div>
              <div className={styles['preview-stage']}>
                <canvas
                  ref={previewCanvasRef}
                  className={styles['preview-canvas']}
                  aria-label={t('pdf_sheet.preview_of_sheet', { number: selectedSheet })}
                />
              </div>
            </div>

            <div className={styles['options']}>
              <TextField
                label={t('pdf_sheet.plan_title')}
                value={title}
                onChange={(next) => {
                  if (!saving) {
                    setTitle(next.slice(0, ATTACHMENT_TITLE_MAX_LENGTH));
                    setTitleEdited(true);
                  }
                }}
              />
              <SelectField
                label={t('pdf_sheet.resolution')}
                value={preset}
                onChange={(value) => {
                  if (!saving) {
                    setPreset(value as PdfExportPresetId);
                  }
                }}
                options={PDF_EXPORT_PRESETS.map((entry) => ({
                  value: entry.id,
                  label: t(entry.labelId, { pixels: entry.maxEdge }),
                }))}
              />
            </div>

            <p className={styles['hint']}>{t('pdf_sheet.saves_the_sheet', { floor: floorName })}</p>
          </>
        )}

        <div className={styles['actions']}>
          <button type="button" className={buttons['secondary']} onClick={onClose}>
            {t('checklist_steps.cancel')}
          </button>
          <button
            type="button"
            className={buttons['primary']}
            disabled={loaded === null || busy}
            onClick={() => {
              void handleUseSheet();
            }}
          >
            {saving
              ? t('pdf_sheet.saving_sheet')
              : t('pdf_sheet.use_sheet', { number: selectedSheet })}
          </button>
        </div>
      </div>
    </Sheet>
  );
}
