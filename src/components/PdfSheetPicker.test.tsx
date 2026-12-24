// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { planAttachment } from '../test-utils/plans.ts';
import { PDF_INPUT_MAX_BYTES, type PdfSheetDocument, type PdfSheetPage } from './pdf-sheet.ts';
import { PdfSheetPicker } from './PdfSheetPicker.tsx';

const DEFAULT_DIMENSIONS = { width: 1000, height: 500 };

function makeFakeDoc(pageCount: number, dimensions = DEFAULT_DIMENSIONS) {
  const renderCalls: { sheet: number; scale: number }[] = [];
  const destroy = vi.fn(async () => {
    await Promise.resolve();
  });
  const doc: PdfSheetDocument = {
    pageCount,
    async getPage(sheetNumber: number): Promise<PdfSheetPage> {
      await Promise.resolve();
      return {
        sheetNumber,
        width: dimensions.width,
        height: dimensions.height,
        async renderToCanvas(_canvas, scale) {
          renderCalls.push({ sheet: sheetNumber, scale });
          await Promise.resolve();
        },
      };
    },
    destroy,
  };
  return { doc, renderCalls, destroy };
}

function pdfFile(name: string, bytes = '%PDF-1.7\n'): File {
  return new File([bytes], name, { type: 'application/pdf' });
}

describe('PdfSheetPicker', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback, type) => {
      callback(new Blob([new Uint8Array(64)], { type: type ?? 'image/png' }));
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('opens a local multi-sheet PDF, switches sheets, honors manual title edits, changes resolution, uploads the rendered image, and destroys the PDF on unmount', async () => {
    const fake = makeFakeDoc(3);
    const loadPdf = vi.fn(async () => {
      await Promise.resolve();
      return fake.doc;
    });
    const onUseSheet = vi.fn(async () => {
      await Promise.resolve();
    });
    const onClose = vi.fn();

    const { unmount } = render(
      <PdfSheetPicker
        floorName="Ground floor"
        planPdfs={[]}
        loadPdf={loadPdf}
        onUseSheet={onUseSheet}
        onClose={onClose}
      />,
    );

    const submit = screen.getByRole('button', { name: 'Use sheet 1' });
    expect(submit).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Choose a PDF floor plan'), {
      target: { files: [pdfFile('Clinic Blueprints.pdf')] },
    });

    expect(await screen.findByText('Clinic Blueprints.pdf · 3 sheets')).toBeInTheDocument();
    expect(screen.getByLabelText('Plan title')).toHaveValue('Clinic Blueprints — Sheet 1');
    expect(await screen.findByText('Saves at 2400 × 1200 px')).toBeInTheDocument();

    // Selecting Sheet 2 updates the default title automatically before any manual edit.
    fireEvent.click(screen.getByRole('button', { name: 'Sheet 2' }));
    expect(screen.getByLabelText('Plan title')).toHaveValue('Clinic Blueprints — Sheet 2');

    // Editing the title locks it against subsequent sheet switches.
    fireEvent.change(screen.getByLabelText('Plan title'), {
      target: { value: 'North wing telecom' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sheet 3' }));
    expect(screen.getByLabelText('Plan title')).toHaveValue('North wing telecom');

    // Switching to Detail preset updates target pixel dimensions to 3200 x 1600.
    fireEvent.change(screen.getByLabelText('Resolution'), { target: { value: 'detail' } });
    expect(await screen.findByText('Saves at 3200 × 1600 px')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Use sheet 3' }));
    await waitFor(() => {
      expect(onUseSheet).toHaveBeenCalledTimes(1);
    });
    const [uploadedFile, uploadedTitle] = onUseSheet.mock.calls[0] as unknown as [File, string];
    expect(uploadedFile.name).toBe('clinic-blueprints-sheet-3.png');
    expect(uploadedFile.type).toBe('image/png');
    expect(uploadedTitle).toBe('North wing telecom');
    expect(onClose).toHaveBeenCalledTimes(1);

    unmount();
    expect(fake.destroy).toHaveBeenCalledTimes(1);
  });

  it('paginates thumbnail batches past 12 sheets and supports opening an existing property plan PDF', async () => {
    const first = makeFakeDoc(15);
    const second = makeFakeDoc(1);
    const loadPdf = vi.fn().mockResolvedValueOnce(first.doc).mockResolvedValueOnce(second.doc);
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(new Uint8Array([37, 80, 68, 70]), { status: 200 }));

    const existingPdf = planAttachment({
      id: 'aaaa1111-aaaa-4aaa-8aaa-aaaaaaaa9999',
      title: 'Campus Set',
      filename: 'campus.pdf',
      contentType: 'application/pdf',
      sizeBytes: 2048,
    });

    render(
      <PdfSheetPicker
        floorName="Level 1"
        planPdfs={[existingPdf]}
        loadPdf={loadPdf}
        onUseSheet={vi.fn(async () => {
          await Promise.resolve();
        })}
        onClose={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Or open a plan PDF on this property'), {
      target: { value: existingPdf.id },
    });

    expect(await screen.findByText('Sheets 1–12 of 15')).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith(
      `/api/attachments/${existingPdf.id}/file`,
      expect.objectContaining({ credentials: 'same-origin' }),
    );
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Sheets 13–15 of 15')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sheet 15' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(screen.getByText('Sheets 1–12 of 15')).toBeInTheDocument();

    // Switching to a 1-page local PDF destroys the previous document and omits the thumbnail strip.
    fireEvent.change(screen.getByLabelText('Choose a PDF floor plan'), {
      target: { files: [pdfFile('Single.pdf')] },
    });
    expect(await screen.findByText('Single.pdf · 1 sheet')).toBeInTheDocument();
    expect(first.destroy).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('group', { name: 'PDF sheets' })).toBeNull();
    expect(screen.getByLabelText('Plan title')).toHaveValue('Single');
  });

  it('reports password-protected, oversized, download-failed, and upload-failed states honestly', async () => {
    const locked = new Error('password');
    locked.name = 'PasswordException';
    const good = makeFakeDoc(1);
    const loadPdf = vi.fn().mockRejectedValueOnce(locked).mockResolvedValueOnce(good.doc);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('missing', { status: 404 }));
    const onClose = vi.fn();
    const onUseSheet = vi.fn(async () => {
      await Promise.resolve();
      throw new Error('Server rejected upload');
    });

    const existingPdf = planAttachment({
      id: 'aaaa1111-aaaa-4aaa-8aaa-aaaaaaaa8888',
      title: 'Missing Set',
      filename: 'missing.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1024,
    });

    render(
      <PdfSheetPicker
        floorName="Basement"
        planPdfs={[existingPdf]}
        loadPdf={loadPdf}
        onUseSheet={onUseSheet}
        onClose={onClose}
      />,
    );

    // Oversized file refused before invoking loader.
    const huge = pdfFile('Huge.pdf');
    Object.defineProperty(huge, 'size', { value: PDF_INPUT_MAX_BYTES + 1 });
    fireEvent.change(screen.getByLabelText('Choose a PDF floor plan'), {
      target: { files: [huge] },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(/above the 100\.0 MB PDF limit/u);
    expect(loadPdf).not.toHaveBeenCalled();

    // Password-protected PDF.
    fireEvent.change(screen.getByLabelText('Choose a PDF floor plan'), {
      target: { files: [pdfFile('Locked.pdf')] },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(/password-protected/u);

    // Failed property attachment fetch.
    fireEvent.change(screen.getByLabelText('Or open a plan PDF on this property'), {
      target: { value: existingPdf.id },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(/HTTP 404/u);

    // Upload failure keeps the dialog open and shows the error.
    fireEvent.change(screen.getByLabelText('Choose a PDF floor plan'), {
      target: { files: [pdfFile('Valid.pdf')] },
    });
    expect(await screen.findByText('Valid.pdf · 1 sheet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Use sheet 1' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Server rejected upload');
    expect(onClose).not.toHaveBeenCalled();
  });
});
