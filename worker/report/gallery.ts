// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { GALLERY_PHOTO_MAX, GALLERY_PHOTOS_MAX_BYTES } from '../../shared/constants.ts';
import { DEFAULT_LOCALE, isRtlLocale, normalizeLocale } from '../../shared/i18n/core.ts';
import { formatPhotoPoint, formatTakenAt, type PhotoPoint } from '../../shared/schemas/photo.ts';
import { contentTypeOfKey, countPhotosUnderProperty, listPhotoTimeline } from '../db/photos.ts';
import { getProperty } from '../db/properties.ts';
import { tWorker } from '../i18n.ts';
import { EmbedBudget, embedPictures } from './embed.ts';
import { escapeHtml } from './escape.ts';
import { REPORT_PALETTE, sharedBannerHtml } from './page.ts';

// The read-only photo gallery behind a share link.
//
// It is the same feature as the shared report and is guarded by exactly the
// same things — the same secret, the same expiry and revocation, the same
// per-address rate limits, the same audit row per view and refusal, the same
// `default-src 'none'` document policy (worker/routes/shares.ts). It shows one
// property's current photos, which the shared report already embeds, laid out
// as a gallery instead of scattered under each device: nothing is visible here
// that the report does not already show the same recipient.
//
// What it deliberately does NOT carry, exactly as the client report does not:
// the notes log, the access facts, the Files lines, and the checklists. A
// photo's caption, its tags, when it was taken and (where one was recorded)
// where, and the name of the node it hangs off are what a gallery is for.
// Archived photos are out, as they are out of every other list.
//
// Every value below goes through `escapeHtml`, and every picture is a data URI
// of bytes this Worker read from its own bucket — the page fetches nothing,
// because under the report's policy it could not.

/** One photo as the gallery prints it. */
export interface GalleryPhoto {
  readonly caption: string;
  /** The node it hangs off, by name ("Core switch", "Server closet"). */
  readonly placeName: string;
  readonly takenAt: string | null;
  readonly point: PhotoPoint | null;
  readonly tags: readonly string[];
  readonly dataUri: string;
  readonly width: number;
  readonly height: number;
}

export interface GalleryInput {
  readonly appName: string;
  readonly title: string;
  /** The "Shared read-only copy · expires …" line, as the report carries it. */
  readonly banner: string;
  readonly photos: readonly GalleryPhoto[];
  /** Current photos the property holds beyond the ones embedded; 0 when none. */
  readonly omitted: number;
  /** Back to the shared report of the same property, under the same secret. */
  readonly reportHref: string;
  /** Document language tag (defaults to `'en'`). */
  readonly locale?: string;
}

/**
 * Everything the gallery prints, or null when the property is gone. The photos
 * come back in the same time order the timeline uses, so the shared gallery and
 * the app's own timeline read a visit the same way round.
 */
export async function loadGallery(
  db: D1Database,
  bucket: R2Bucket,
  propertyId: string,
  appName: string,
  banner: string,
  reportHref: string,
): Promise<GalleryInput | null> {
  const property = await getProperty(db, propertyId);
  if (property === null) {
    return null;
  }
  const rows = await listPhotoTimeline(db, propertyId, GALLERY_PHOTO_MAX);
  const total = await countPhotosUnderProperty(db, propertyId);
  const embedded = await embedPictures(
    bucket,
    rows.map(({ thumbKey }) => ({ key: thumbKey, contentType: contentTypeOfKey(thumbKey) })),
    new EmbedBudget(GALLERY_PHOTOS_MAX_BYTES),
  );
  // A photo whose row is there and whose bytes are not is left out rather
  // than drawn as a broken image, exactly as the report does.
  const photos = rows.flatMap((row, index): GalleryPhoto[] => {
    const picture = embedded[index];
    return picture?.state === 'drawn'
      ? [
          {
            caption: row.photo.caption,
            placeName: row.placeName,
            takenAt: row.photo.takenAt,
            point: row.photo.point,
            tags: row.photo.tags,
            dataUri: picture.dataUri,
            width: row.photo.width,
            height: row.photo.height,
          },
        ]
      : [];
  });
  const leftOut = embedded.filter((picture) => picture.state === 'left_out').length;
  return {
    appName,
    title: property.name,
    banner,
    photos,
    omitted: Math.max(total - rows.length, 0) + leftOut,
    reportHref,
  };
}

/**
 * The gallery's stylesheet: inline, because the document may load nothing.
 * It paints with the report's palette (REPORT_PALETTE), so a shared gallery
 * follows a dark screen as its report does, and holds a wide screen to the
 * report's column.
 */
const STYLE = `${REPORT_PALETTE}
  body { margin: 0; padding: 24px; font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--text); background: var(--bg); }
  h1 { margin: 0 0 4px; font-size: 24px; }
  .banner { margin: 0 0 4px; padding: 8px 12px; border: 1px solid var(--line); border-radius: 4px; background: var(--soft); font-size: 14px; }
  .meta { margin: 0 0 16px; color: var(--muted); font-size: 14px; }
  .grid { display: grid; gap: 16px; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); margin: 0; padding: 0; list-style: none; }
  figure { margin: 0; page-break-inside: avoid; }
  img { display: block; width: 100%; height: auto; border: 1px solid var(--line); border-radius: 4px; background: var(--soft); }
  figcaption { margin-top: 4px; font-size: 14px; }
  .place { color: var(--muted); font-size: 13px; }
  .when, .where, .tags { margin: 0; color: var(--faint); font-size: 12px; }
  .where { font-variant-numeric: tabular-nums; }
  .empty { color: var(--muted); }
  a { color: var(--link); text-underline-offset: 2px; }
  @media screen { html { background: var(--bg); } body { max-width: 75rem; margin: 0 auto; } }
`;

/** One photo's figure: the picture, its caption, where it hangs, when, and where. */
function figure(photo: GalleryPhoto): string {
  const caption =
    photo.caption === '' ? '' : `<figcaption>${escapeHtml(photo.caption)}</figcaption>`;
  const place = `<p class="place">${escapeHtml(photo.placeName)}</p>`;
  const when = `<p class="when">${escapeHtml(formatTakenAt(photo.takenAt))}</p>`;
  const where =
    photo.point === null ? '' : `<p class="where">${escapeHtml(formatPhotoPoint(photo.point))}</p>`;
  const tags =
    photo.tags.length === 0 ? '' : `<p class="tags">${escapeHtml(photo.tags.join(' · '))}</p>`;
  const alt = photo.caption === '' ? photo.placeName : photo.caption;
  return `<li><figure><img src="${photo.dataUri}" alt="${escapeHtml(alt)}" width="${String(photo.width)}" height="${String(photo.height)}">${caption}${place}${when}${where}${tags}</figure></li>`;
}

/**
 * The whole gallery as one self-contained HTML document. Every piece of text
 * is escaped; the only thing not escaped is a data URI this Worker built from
 * its own bucket's bytes.
 */
export function buildGalleryHtml(input: GalleryInput): string {
  const locale = input.locale ?? DEFAULT_LOCALE;
  const resolved = normalizeLocale(locale) ?? DEFAULT_LOCALE;
  const banner = sharedBannerHtml(input.banner, locale);
  const count = tWorker('page.gallery_count', { count: input.photos.length }, resolved);
  const more =
    input.omitted === 0 ? '' : tWorker('page.gallery_more', { count: input.omitted }, resolved);
  const body =
    input.photos.length === 0
      ? `<p class="empty">${escapeHtml(tWorker('page.no_photos', undefined, resolved))}</p>`
      : `<ul class="grid">${input.photos.map((photo) => figure(photo)).join('')}</ul>`;
  const dirAttr = isRtlLocale(locale) ? ' dir="rtl"' : '';
  const backLabel = escapeHtml(tWorker('page.back_to_report', undefined, resolved));
  return `<!doctype html><html lang="${escapeHtml(locale)}"${dirAttr}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${escapeHtml(`${input.title} photos — ${input.appName}`)}</title><style>${STYLE}</style></head><body><h1>${escapeHtml(input.title)} — photos</h1>${banner}<p class="meta">${escapeHtml(count)}${escapeHtml(more)} · <a href="${escapeHtml(input.reportHref)}">${backLabel}</a></p>${body}</body></html>`;
}
