// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link } from 'wouter';
import { topologyDrawio } from '../../shared/drawio.ts';
import { topologyMermaid } from '../../shared/mermaid.ts';
import { APP_NAME } from '../app-name.ts';
import { GUIDE_SECTIONS } from '../docs/guide-sections.ts';
import { t } from '../i18n/index.ts';
import { saveBlob } from '../save-file.ts';
import buttons from '../styles/buttons.module.css';
import { CheckboxField } from './form/fields.tsx';
import { PopoverButton, POPOVER_CHOICE_CLASS } from './PopoverButton.tsx';
import { SegmentedControl } from './SegmentedControl.tsx';
import { Toolbar, ToolbarSelect } from './Toolbar.tsx';
import styles from './TopologyToolbar.module.css';
import type { Topology } from '../../shared/topology.ts';
import type { ReactNode } from 'react';

// The one row above the topology map. At its start, which picture is drawn and
// how much of the network it shows; at its end, how big it is, the views kept
// by name, and the files it can be taken away as. These stood in a column
// beside the map, seven controls of seven widths, with four download buttons
// under it.

/** The scope that draws the whole client rather than one property. */
export const WHOLE_CLIENT = '';

/** PNG exports are rendered at twice the drawn size so text stays crisp. */
const PNG_SCALE = 2;

/**
 * The four ways the same devices are drawn — the network as it is cabled, the
 * wiring map, the signal-flow diagram, and the layer-3 map. One choice, offered
 * as one segmented control, because two of them can never be true at once and
 * reading four separate toggles left it unclear which picture was on the
 * screen.
 */
const VIEW_MODES = [
  {
    mode: 'topology',
    label: 'Topology',
    hint: 'Draw the network as it is cabled, each link in the color of the medium it is made of.',
  },
  {
    mode: 'wiring',
    label: 'Wiring',
    hint: 'Color each run by its cable type — a wiring map rather than the network map.',
  },
  {
    mode: 'signal',
    label: 'Signal flow',
    hint: 'Draw each link by the signal it carries — video, audio, control, network — the way an AV interconnect diagram reads.',
  },
  {
    mode: 'layer3',
    label: 'Layer 3',
    hint: 'Draw the subnets as lanes, each device in the one its address falls in.',
  },
] as const;

export type ViewMode = (typeof VIEW_MODES)[number]['mode'];

/**
 * How big the map is drawn: fitted to its frame — the frame's width and the
 * height the screen leaves below the header — so the whole network is on the
 * screen at once, the way it opens; or at its own size, to read the small
 * print. Fitting enlarges a small map on a wide screen and stops shrinking a
 * large one where its words would no longer be readable: the frame scrolls
 * instead (`fitScale`). A per-session choice; a
 * saved view keeps where the devices are, not how big they are.
 */
const MAP_SIZES = [
  {
    value: 'fit',
    label: 'Fit',
    hint: 'Size the whole map to its frame, larger or smaller.',
  },
  { value: 'actual', label: 'Actual size', hint: 'Draw the map at its own size and scroll.' },
] as const;

export type MapSize = (typeof MAP_SIZES)[number]['value'];

function fileName(title: string, extension: string): string {
  return `${title.replaceAll(/[^\w.-]+/gu, '-').replaceAll(/^-|-$/gu, '')}.${extension}`;
}

/** Draw the SVG onto a canvas and save it; the image loads from a data URL, so it is not tainted. */
async function savePng(svg: string, width: number, height: number, name: string): Promise<void> {
  const image = new Image();
  const loaded = new Promise<void>((resolve, reject) => {
    image.addEventListener('load', () => {
      resolve();
    });
    image.addEventListener('error', () => {
      reject(new Error('The map image could not be drawn'));
    });
  });
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await loaded;
  const canvas = document.createElement('canvas');
  canvas.width = width * PNG_SCALE;
  canvas.height = height * PNG_SCALE;
  const context = canvas.getContext('2d');
  if (context === null) {
    throw new Error('Canvas drawing is not available here');
  }
  context.scale(PNG_SCALE, PNG_SCALE);
  context.drawImage(image, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/png');
  });
  if (blob === null) {
    throw new Error('The PNG could not be made');
  }
  saveBlob(blob, name);
}

interface TopologyDownloadsProps {
  readonly topology: Topology;
  readonly svg: string;
  /** Says why a picture could not be made, or clears what was said before. */
  readonly onProblem: (problem?: string) => void;
}

/** The map as a file: a picture, or a drawing another tool can go on with. */
export function TopologyDownloads({ topology, svg, onProblem }: TopologyDownloadsProps) {
  const formats: readonly { readonly label: string; readonly save: () => void }[] = [
    {
      label: 'PNG picture',
      save: () => {
        onProblem();
        savePng(svg, topology.width, topology.height, fileName(topology.title, 'png')).catch(
          (error: unknown) => {
            onProblem(error instanceof Error ? error.message : 'The PNG could not be made');
          },
        );
      },
    },
    {
      label: 'SVG drawing',
      save: () => {
        saveBlob(new Blob([svg], { type: 'image/svg+xml' }), fileName(topology.title, 'svg'));
      },
    },
    {
      label: 'draw.io diagram',
      save: () => {
        saveBlob(
          new Blob([topologyDrawio(topology, APP_NAME)], { type: 'application/xml' }),
          fileName(topology.title, 'drawio'),
        );
      },
    },
    {
      label: 'Mermaid text',
      save: () => {
        saveBlob(
          new Blob([topologyMermaid(topology, APP_NAME)], { type: 'text/plain;charset=utf-8' }),
          fileName(topology.title, 'mmd'),
        );
      },
    },
  ];
  return (
    <PopoverButton
      label={t('topology_page.download')}
      panelLabel={t('topology_page.download_the_map')}
      icon="download"
      end
    >
      {(close) =>
        formats.map((format) => (
          <button
            key={format.label}
            className={POPOVER_CHOICE_CLASS}
            type="button"
            onClick={() => {
              format.save();
              close();
            }}
          >
            {format.label}
          </button>
        ))
      }
    </PopoverButton>
  );
}

interface TopologyToolbarProps {
  readonly mode: ViewMode;
  readonly onMode: (mode: ViewMode) => void;
  /** The property drawn, or `WHOLE_CLIENT`. */
  readonly scope: string;
  readonly properties: readonly { readonly id: string; readonly name: string }[];
  readonly onScope: (scope: string) => void;
  /** The rooms, links, and runs drawn: a menu each. */
  readonly filters: ReactNode;
  readonly passthrough: boolean;
  readonly onPassthrough: (on: boolean) => void;
  /** Back to the automatic layout; absent while nothing has been moved. */
  readonly onResetLayout?: (() => void) | undefined;
  /** Offered only when fitting changes the map's size: otherwise both are one picture. */
  readonly size?:
    { readonly value: MapSize; readonly onChange: (size: MapSize) => void } | undefined;
  readonly savedViews: ReactNode;
  readonly downloads: ReactNode;
}

export function TopologyToolbar({
  mode,
  onMode,
  scope,
  properties,
  onScope,
  filters,
  passthrough,
  onPassthrough,
  onResetLayout,
  size,
  savedViews,
  downloads,
}: TopologyToolbarProps) {
  return (
    <Toolbar
      label={t('topology_page.map_tools')}
      className={styles['bar']}
      end={
        <>
          {size === undefined ? null : (
            <SegmentedControl
              label={t('topology_page.map_size')}
              value={size.value}
              onChange={size.onChange}
              options={MAP_SIZES}
            />
          )}
          {savedViews}
          {downloads}
        </>
      }
    >
      <SegmentedControl
        label={t('topology_page.view')}
        value={mode}
        onChange={onMode}
        options={VIEW_MODES.map((entry) => ({
          value: entry.mode,
          label: entry.label,
          hint: entry.hint,
        }))}
      />
      {/* A client with one property has nothing to choose between. */}
      {properties.length < 2 ? null : (
        <ToolbarSelect
          label={t('node_notices.show')}
          value={scope}
          onChange={(value) => {
            onScope(value);
          }}
        >
          <option value={WHOLE_CLIENT}>{t('topology_page.every_property')}</option>
          {properties.map((property) => (
            <option key={property.id} value={property.id}>
              {property.name}
            </option>
          ))}
        </ToolbarSelect>
      )}
      {filters}
      <PopoverButton
        label={t('topology_page.layout')}
        panelLabel={t('topology_page.map_options')}
        icon="layers"
      >
        {() => (
          <>
            <CheckboxField
              label={t('topology_page.pass_through_patch_panels')}
              hint={t('topology_page.pass_through_hint')}
              checked={passthrough}
              onChange={onPassthrough}
            />
            <p className={styles['note']}>
              {t('topology_page.leave_a_filter_empty_to')}
              {mode === 'layer3' ? '' : ` ${t('topology_page.drag_to_arrange')}`}{' '}
              <Link href={GUIDE_SECTIONS.topologyFilters}>{t('help.more_in_the_user_guide')}</Link>
            </p>
            <button
              className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              disabled={onResetLayout === undefined}
              onClick={onResetLayout}
            >
              {t('topology_page.reset_layout')}
            </button>
          </>
        )}
      </PopoverButton>
    </Toolbar>
  );
}
