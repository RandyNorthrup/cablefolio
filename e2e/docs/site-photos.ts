// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { Page } from '@playwright/test';

// Site photos for the demo estate, drawn on a canvas in the page rather than
// downloaded: each scene is a plain illustration of what a technician would
// photograph (a rack, a labeled panel, a ceiling AP, a camera, a closet),
// encoded as a JPEG with a thumbnail, exactly what the app's own uploader sends.

export type SitePhotoScene = 'rack' | 'patch-panel' | 'ceiling-ap' | 'camera' | 'closet';

export interface SitePhoto {
  readonly full: Buffer;
  readonly thumb: Buffer;
}

export async function drawSitePhoto(page: Page, scene: SitePhotoScene): Promise<SitePhoto> {
  const encoded = await page.evaluate(async (which: SitePhotoScene) => {
    const width = 1200;
    const height = 900;
    const canvas = new OffscreenCanvas(width, height);
    const g = canvas.getContext('2d');
    if (g === null) {
      throw new Error('This browser has no 2D canvas');
    }

    const backdrop = (top: string, bottom: string): void => {
      const fill = g.createLinearGradient(0, 0, 0, height);
      fill.addColorStop(0, top);
      fill.addColorStop(1, bottom);
      g.fillStyle = fill;
      g.fillRect(0, 0, width, height);
    };
    const box = (x: number, y: number, w: number, h: number, colour: string): void => {
      g.fillStyle = colour;
      g.fillRect(x, y, w, h);
    };
    const cable = (x1: number, y1: number, x2: number, y2: number, colour: string): void => {
      g.strokeStyle = colour;
      g.lineWidth = 7;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(x1, y1);
      g.bezierCurveTo(x1, y1 + 90, x2, y2 - 90, x2, y2);
      g.stroke();
    };
    const jacks = (x: number, y: number, count: number, pitch: number, size: number): void => {
      for (let index = 0; index < count; index += 1) {
        box(x + index * pitch, y, size, size * 0.8, '#111417');
      }
    };

    switch (which) {
      case 'rack': {
        backdrop('#4a4f55', '#1c1f22');
        box(340, 30, 520, 850, '#121417');
        box(360, 30, 22, 850, '#2c3137');
        box(818, 30, 22, 850, '#2c3137');
        const unit = 26;
        const rows: readonly (readonly [number, number, string])[] = [
          [2, 1, '#c9ccd1'],
          [3, 1, '#1a1d20'],
          [4, 1, '#2d333a'],
          [5, 1, '#1a1d20'],
          [6, 1, '#c9ccd1'],
          [8, 1, '#2d333a'],
          [10, 1, '#7a1f1f'],
          [11, 2, '#3b4148'],
          [15, 2, '#24292e'],
          [17, 2, '#30363d'],
          [26, 2, '#1d2125'],
        ];
        for (const [row, units, colour] of rows) {
          box(384, 40 + row * unit, 432, units * unit - 3, colour);
        }
        jacks(404, 40 + 2 * unit + 6, 24, 17, 12);
        jacks(404, 40 + 6 * unit + 6, 24, 17, 12);
        jacks(404, 40 + 4 * unit + 6, 24, 17, 12);
        jacks(404, 40 + 8 * unit + 6, 24, 17, 12);
        for (let index = 0; index < 12; index += 1) {
          const x = 410 + index * 17;
          cable(
            x,
            40 + 2 * unit + 16,
            x + 4,
            40 + 4 * unit + 6,
            index % 4 === 3 ? '#e0b419' : '#2f6fd6',
          );
        }
        for (let index = 0; index < 24; index += 1) {
          box(406 + index * 17, 40 + 4 * unit + 18, 4, 3, index % 3 === 0 ? '#f0a020' : '#3ad16b');
        }
        box(700, 40 + 26 * unit + 14, 70, 22, '#2b7a3d');
        break;
      }
      case 'patch-panel': {
        backdrop('#3d4247', '#22262a');
        box(60, 300, 1080, 260, '#c7cacf');
        box(60, 300, 1080, 34, '#b2b6bc');
        g.fillStyle = '#1f2328';
        g.font = '600 26px sans-serif';
        for (let index = 0; index < 12; index += 1) {
          const x = 120 + index * 84;
          g.fillText(String(index + 1), x + 10, 380);
          box(x, 400, 56, 52, '#121518');
          box(x + 14, 440, 28, 12, '#d9d9d9');
          if (index < 10) {
            cable(x + 28, 452, x + 40 + (index % 3) * 20, 900, index === 3 ? '#e07a1f' : '#2f6fd6');
          }
        }
        box(80, 500, 400, 40, '#f4f1e8');
        g.fillStyle = '#1f2328';
        g.font = '600 24px monospace';
        g.fillText('PP-A1   PORTS 1–24', 96, 528);
        break;
      }
      case 'ceiling-ap': {
        backdrop('#ecebe6', '#cfcdc6');
        g.strokeStyle = '#b9b7b0';
        g.lineWidth = 8;
        for (let x = 0; x <= width; x += 300) {
          g.beginPath();
          g.moveTo(x, 0);
          g.lineTo(x, height);
          g.stroke();
        }
        for (let y = 0; y <= height; y += 300) {
          g.beginPath();
          g.moveTo(0, y);
          g.lineTo(width, y);
          g.stroke();
        }
        g.fillStyle = 'rgba(0, 0, 0, 0.12)';
        g.beginPath();
        g.roundRect(470, 340, 280, 280, 46);
        g.fill();
        g.fillStyle = '#fbfbfa';
        g.beginPath();
        g.roundRect(455, 320, 280, 280, 46);
        g.fill();
        g.strokeStyle = '#3d8bf2';
        g.lineWidth = 6;
        g.beginPath();
        g.arc(595, 460, 34, 0, Math.PI * 2);
        g.stroke();
        break;
      }
      case 'camera': {
        backdrop('#d9cdb8', '#a99a82');
        box(560, 0, 36, 300, '#8f8f8f');
        g.fillStyle = '#f2f2f0';
        g.beginPath();
        g.arc(578, 420, 170, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = '#26292d';
        g.beginPath();
        g.arc(578, 430, 120, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = 'rgba(255, 255, 255, 0.35)';
        g.beginPath();
        g.ellipse(540, 390, 40, 22, -0.6, 0, Math.PI * 2);
        g.fill();
        break;
      }
      case 'closet': {
        backdrop('#9b8e7c', '#5d554b');
        box(160, 80, 880, 700, '#c9a26b');
        g.strokeStyle = 'rgba(120, 80, 30, 0.35)';
        g.lineWidth = 3;
        for (let y = 110; y < 780; y += 46) {
          g.beginPath();
          g.moveTo(160, y);
          g.bezierCurveTo(400, y + 12, 700, y - 12, 1040, y + 6);
          g.stroke();
        }
        box(300, 260, 420, 80, '#2d333a');
        jacks(330, 290, 16, 24, 16);
        for (let ring = 0; ring < 4; ring += 1) {
          g.strokeStyle = '#2f6fd6';
          g.lineWidth = 8;
          g.beginPath();
          g.ellipse(840, 520, 90 - ring * 12, 140 - ring * 14, 0, 0, Math.PI * 2);
          g.stroke();
        }
        box(220, 0, 50, 160, '#7c7c7c');
        box(320, 0, 50, 160, '#7c7c7c');
        break;
      }
    }

    // A soft vignette, as a phone camera leaves in a dim room.
    const vignette = g.createRadialGradient(width / 2, height / 2, 200, width / 2, height / 2, 760);
    vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vignette.addColorStop(1, 'rgba(0, 0, 0, 0.35)');
    g.fillStyle = vignette;
    g.fillRect(0, 0, width, height);

    const thumbnail = new OffscreenCanvas(320, 240);
    thumbnail.getContext('2d')?.drawImage(canvas, 0, 0, 320, 240);
    const base64 = async (source: OffscreenCanvas): Promise<string> => {
      const blob = await source.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      // Bytes become Latin-1 code points a slice at a time, as btoa wants them.
      const chunk = 32_768;
      for (let start = 0; start < bytes.length; start += chunk) {
        binary += String.fromCodePoint(...bytes.subarray(start, start + chunk));
      }
      return btoa(binary);
    };
    return { full: await base64(canvas), thumb: await base64(thumbnail) };
  }, scene);
  return { full: Buffer.from(encoded.full, 'base64'), thumb: Buffer.from(encoded.thumb, 'base64') };
}
