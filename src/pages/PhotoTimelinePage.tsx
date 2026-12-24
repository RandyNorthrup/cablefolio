// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { MAP_PHOTO_MAX_PINS } from '../../shared/constants.ts';
import { formatClock, formatDay } from '../../shared/date-format.ts';
import { hasLocation } from '../../shared/directions.ts';
import {
  ALL_PHOTOS,
  filterTimeline,
  pairForCompare,
  placedEntries,
  type TimelineFilter,
  timelineDays,
  timelineRooms,
  timelineRoomSuffix,
  timelineTags,
} from '../../shared/photo-timeline.ts';
import { plural } from '../../shared/plural.ts';
import {
  formatPhotoPoint,
  formatTakenAt,
  type PhotoTimelineEntry,
  photoThumbHref,
} from '../../shared/schemas/photo.ts';
import { useProperty } from '../api/hooks.ts';
import { usePhotoTimeline } from '../api/photos.ts';
import { useSession } from '../auth/session.ts';
import { Breadcrumb } from '../components/Breadcrumb.tsx';
import { Icon } from '../components/Icon.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { PhotoViewer } from '../components/PhotoViewer.tsx';
import { Section } from '../components/Section.tsx';
import { StatusMessage } from '../components/StatusMessage.tsx';
import { Toolbar, ToolbarSelect } from '../components/Toolbar.tsx';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { sectionHref } from '../navigation.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { useDarkPage } from '../theme/theme.ts';
import styles from './PhotoTimelinePage.module.css';
import { QueryState } from './query-state.tsx';
import type { Property } from '../../shared/schemas/property.ts';

// Every photo under one property in the order it was taken, cut into days,
// narrowed by room or tag, with any two of them set side by side as a before
// and an after. The ordering, the filters, the day headings, and the pairing
// are all pure (`shared/photo-timeline.ts`); this page draws them.
//
// A photo is opened in the same `PhotoViewer` the galleries use, so a caption
// is edited and a photo archived from here exactly as from its own node.

/** How many photos may be compared at once: a before and an after. */
const PAIR_SIZE = 2;

interface ChosenProps {
  readonly entry: PhotoTimelineEntry;
  readonly chosen: boolean;
  readonly onOpen: () => void;
  readonly onCompare: () => void;
}

/** One photo in the timeline: its thumbnail, where it hangs, when, and where. */
function TimelinePhoto({ entry, chosen, onOpen, onCompare }: ChosenProps) {
  const { photo } = entry;
  const name = photo.caption === '' ? entry.placeName : photo.caption;
  return (
    <li className={styles['entry']}>
      <button
        className={styles['thumb']}
        type="button"
        aria-label={`Open photo: ${name}`}
        onClick={onOpen}
      >
        <img
          className={styles['image']}
          src={photoThumbHref(photo.id)}
          alt=""
          loading="lazy"
          decoding="async"
        />
      </button>
      <div className={styles['facts']}>
        <p className={styles['name']}>{name}</p>
        <p className={styles['place']}>
          <a href={sectionHref(photo.nodeType, photo.nodeId, 'files')}>{entry.placeName}</a>
          {timelineRoomSuffix(entry)}
        </p>
        <p className={styles['when']}>{formatTakenAt(photo.takenAt, formatClock)}</p>
        {photo.point === null ? null : (
          <p className={styles['where']}>{formatPhotoPoint(photo.point)}</p>
        )}
        {photo.tags.length === 0 ? null : (
          <p className={styles['tags']}>{photo.tags.join(' · ')}</p>
        )}
        <button
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          aria-pressed={chosen}
          onClick={onCompare}
        >
          {chosen ? 'Chosen to compare' : 'Compare'}
        </button>
      </div>
    </li>
  );
}

/** The two chosen photos, the earlier labeled Before and the later After. */
function ComparePair({
  pair,
  onClear,
}: {
  readonly pair: readonly [PhotoTimelineEntry, PhotoTimelineEntry];
  readonly onClear: () => void;
}) {
  const { before, after } = pairForCompare(pair[0], pair[1]);
  return (
    <Section title={t('photo_timeline_page.before_and_after')}>
      <div className={styles['compare']}>
        {[
          { label: 'Before', entry: before },
          { label: 'After', entry: after },
        ].map(({ label, entry }) => {
          // What the person wrote about the photo comes first, then where and
          // when it was taken. The caption is the whole reason a pair reads as
          // one story ("Empty rack" against "Rack loaded"), so it is shown
          // rather than left for a screen reader to find in the alt text.
          const facts = [
            entry.photo.caption,
            entry.placeName,
            formatTakenAt(entry.photo.takenAt, formatClock),
          ].filter((part) => part !== '');
          return (
            <figure key={label} className={styles['side']}>
              <img
                className={styles['big']}
                src={photoThumbHref(entry.photo.id)}
                alt={
                  entry.photo.caption === '' ? `${label}: ${entry.placeName}` : entry.photo.caption
                }
              />
              <figcaption className={styles['side-caption']}>
                <strong>{label}</strong> · {facts.join(' · ')}
              </figcaption>
            </figure>
          );
        })}
      </div>
      <button className={buttons['secondary']} type="button" onClick={onClear}>
        {t('photo_timeline_page.clear_the_comparison')}
      </button>
    </Section>
  );
}

/** The property's map with a numbered pin per placed photo, and the legend that names them. */
function PlacedOnMap({
  propertyId,
  entries,
}: {
  readonly propertyId: string;
  readonly entries: readonly PhotoTimelineEntry[];
}) {
  const drawn = entries.slice(0, MAP_PHOTO_MAX_PINS);
  // The dark map on a dark page, as the property map and the place card ask.
  const dark = useDarkPage();
  return (
    <Section title={t('photo_timeline_page.where_these_were_taken')}>
      <img
        className={styles['map']}
        src={`/api/properties/${propertyId}/map?photos=1${dark ? '&theme=dark' : ''}`}
        alt={`Map of the property, marked with ${String(drawn.length)} numbered positions`}
        loading="lazy"
      />
      <ol className={styles['legend']}>
        {drawn.map((entry) => (
          <li key={entry.photo.id}>
            {entry.photo.caption === '' ? entry.placeName : entry.photo.caption} ·{' '}
            {formatPhotoPoint(entry.photo.point)}
          </li>
        ))}
      </ol>
      {entries.length > drawn.length ? (
        <p className={styles['note']}>
          {String(entries.length - drawn.length)}{' '}
          {t('photo_timeline_page.more_photos_recorded_a_position')}
        </p>
      ) : null}
    </Section>
  );
}

function Timeline({ property }: { readonly property: Property }) {
  const timeline = usePhotoTimeline(property.id);
  const lookups = useSession().data?.addressLookup === true;
  const [filter, setFilter] = useState<TimelineFilter>(ALL_PHOTOS);
  const [openId, setOpenId] = useState<string | null>(null);
  const [compared, setCompared] = useState<readonly string[]>([]);

  const entries = timeline.data?.entries ?? [];
  const shown = filterTimeline(entries, filter);
  const chosen = compared
    .map((id) => entries.find((entry) => entry.photo.id === id))
    .filter((entry): entry is PhotoTimelineEntry => entry !== undefined);
  const open = entries.find((entry) => entry.photo.id === openId);
  // The map stands above the filters and shows the whole property, so its
  // numbers match its own list whichever room or tag the photos are narrowed to.
  const placed = lookups && hasLocation(property) ? placedEntries(entries) : [];

  /** Tapping a third photo starts a new pair from it, rather than refusing. */
  const toggleCompare = (id: string) => {
    setCompared((was) => {
      if (was.includes(id)) {
        return was.filter((entry) => entry !== id);
      }
      return was.length >= PAIR_SIZE ? [id] : [...was, id];
    });
  };

  return (
    <>
      {/* The Worker keeps the newest photos past its cap, so what it left out is older. */}
      {timeline.data !== undefined && timeline.data.omitted > 0 ? (
        <StatusMessage>
          {plural(timeline.data.omitted, 'older photo is', 'older photos are')}{' '}
          {t('photo_timeline_page.in_the_app_but_not')}
        </StatusMessage>
      ) : null}
      {chosen.length === PAIR_SIZE && chosen[0] !== undefined && chosen[1] !== undefined ? (
        <ComparePair
          pair={[chosen[0], chosen[1]]}
          onClear={() => {
            setCompared([]);
          }}
        />
      ) : null}
      {placed.length === 0 ? null : <PlacedOnMap propertyId={property.id} entries={placed} />}
      <Section title={t('photo_timeline_page.photos')} count={shown.length}>
        <Toolbar label={t('photo_timeline_page.photo_filters')}>
          <ToolbarSelect
            label={t('work_order_template_form.room')}
            value={filter.roomId}
            onChange={(value) => {
              setFilter((was) => ({ ...was, roomId: value }));
            }}
          >
            <option value="">{t('photo_timeline_page.every_room')}</option>
            {timelineRooms(entries).map((room) => (
              <option key={room.id} value={room.id}>
                {room.name}
              </option>
            ))}
          </ToolbarSelect>
          <ToolbarSelect
            label={t('vlans.tag')}
            value={filter.tag}
            onChange={(value) => {
              setFilter((was) => ({ ...was, tag: value }));
            }}
          >
            <option value="">{t('photo_timeline_page.every_tag')}</option>
            {timelineTags(entries).map((tag) => (
              <option key={tag} value={tag}>
                {tag}
              </option>
            ))}
          </ToolbarSelect>
          <span className={styles['count']} role="status">
            {timeline.isPending
              ? 'Loading the photos…'
              : `${String(shown.length)} ${shown.length === 1 ? 'photo' : 'photos'}${
                  shown.length === entries.length ? '' : ` of ${String(entries.length)}`
                }`}
          </span>
        </Toolbar>
        {timeline.data !== undefined && shown.length === 0 ? (
          <div className={surfaces['empty']}>
            <Icon name={entries.length === 0 ? 'camera' : 'filter'} size="1.5rem" />
            <p>
              {entries.length === 0
                ? 'No photos under this property yet.'
                : 'No photos match that room and tag.'}
            </p>
          </div>
        ) : null}
        <div className={styles['days']}>
          {timelineDays(shown).map((day) => (
            <section
              key={day.day}
              className={styles['day']}
              aria-label={`Photos from ${formatDay(day.day)}`}
            >
              <h2 className={styles['day-title']}>
                <time dateTime={day.day}>{formatDay(day.day)}</time>
              </h2>
              <ul className={styles['entries']}>
                {day.entries.map((entry) => (
                  <TimelinePhoto
                    key={entry.photo.id}
                    entry={entry}
                    chosen={compared.includes(entry.photo.id)}
                    onOpen={() => {
                      setOpenId(entry.photo.id);
                    }}
                    onCompare={() => {
                      toggleCompare(entry.photo.id);
                    }}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      </Section>
      {open === undefined ? null : (
        <PhotoViewer
          photo={open.photo}
          onClose={() => {
            setOpenId(null);
          }}
        />
      )}
    </>
  );
}

/** The Photos page of one property: its whole visit history, in time order. */
export function PhotoTimelinePage({ id }: { readonly id: string }) {
  const property = useProperty(id);
  useReportCurrentClient(property.data?.path[0]?.id ?? null);
  useDocumentTitle(
    property.data === undefined ? undefined : `${property.data.property.name} photos`,
  );
  return (
    <QueryState
      query={property}
      what="property"
      render={({ property: data, path }) => (
        <>
          <Breadcrumb
            path={[...path, { type: 'property', id, name: 'Photos' }]}
            back={sectionHref('property', id, 'files')}
          />
          <PageHeader
            title={
              <>
                {t('photo_timeline_page.photos_at')} {data.name}
              </>
            }
            lead={t('photo_timeline_page.every_photo_under_this_property')}
          />
          <Timeline property={data} />
        </>
      )}
    />
  );
}
