// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { indexClient } from '../../shared/connections.ts';
import {
  AUDIT_RACKS_PER_PAGE,
  buildRackDoorSheet,
  chunkAuditPages,
  collectPropertyRacks,
  collectRoomRacks,
  type RackDoorSheet,
} from '../../shared/door-sheet.ts';
import { tCommon } from '../../shared/i18n/index.ts';
import { ITEM_TYPE_DEFINITIONS } from '../../shared/item-types.ts';
import { findRackTree, findRoomTree } from '../../shared/tree.ts';
import { useClientTree, useConnections, useProperty, useRack, useRoom } from '../api/hooks.ts';
import { usePresetPictures } from '../api/item-presets.ts';
import { Breadcrumb } from '../components/Breadcrumb.tsx';
import { CheckboxField } from '../components/form/fields.tsx';
import { findProperty } from '../components/forms/property-nodes.ts';
import { Icon } from '../components/Icon.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { RackElevation } from '../components/RackElevation.tsx';
import { QrCode } from '../components/security/QrCode.tsx';
import { SegmentedControl } from '../components/SegmentedControl.tsx';
import { Toolbar } from '../components/Toolbar.tsx';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { nodeHref, tagHref } from '../navigation.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './DoorSheetPage.module.css';
import { QueriesState, QueryState } from './query-state.tsx';
import type { PathEntry } from '../../shared/schemas/common.ts';
import type { Item } from '../../shared/schemas/item.ts';
import type { UseQueryResult } from '@tanstack/react-query';

// Rack and closet door sheets, and a four-rack audit print. Reuses
// RackElevation and QrCode directly on the client with print-only CSS page
// rules so technicians can tape a single-rack door sheet inside a cabinet or
// carry a 4-up landscape audit packet between closets. Never prints secrets.

export type DoorSheetScope = 'rack' | 'room' | 'property';
type PrintLayout = 'door' | 'four-up';

interface DoorSheetPageProps {
  readonly scope: DoorSheetScope;
  readonly id: string;
}

const PARENT_PATH_OFFSET = -2;

function uUsageText(sheet: RackDoorSheet): string {
  const used = sheet.usedUnits;
  if (sheet.freeUnits === null) {
    return t('door_sheet_page.units_no_height', { used });
  }
  return sheet.overflowUnits > 0
    ? t('door_sheet_page.units_over', { used, over: sheet.overflowUnits })
    : t('door_sheet_page.units_free', { used, free: sheet.freeUnits });
}

function AuditSignoff({
  pageNumber,
  totalPages,
}: {
  readonly pageNumber: number;
  readonly totalPages: number;
}) {
  return (
    <footer className={styles['signoff']}>
      <div className={styles['signoff-line']}>{t('door_sheet_page.checked_by')}</div>
      <div className={styles['signoff-line']}>{t('door_sheet_page.date')}</div>
      <div className={styles['signoff-line']}>
        {t('door_sheet_page.notes_page', { page: pageNumber, total: totalPages })}
      </div>
    </footer>
  );
}

function SingleRackSheet({
  sheet,
  siteLabel,
  origin,
  showRear,
  showLinks,
  showChecks,
  pictures,
  pageNumber,
  totalPages,
}: {
  readonly sheet: RackDoorSheet;
  readonly siteLabel: string;
  readonly origin: string;
  readonly showRear: boolean;
  readonly showLinks: boolean;
  readonly showChecks: boolean;
  readonly pictures: ReadonlyMap<string, string>;
  readonly pageNumber: number;
  readonly totalPages: number;
}) {
  const url = `${origin}${tagHref('rack', sheet.rack.id)}`;
  return (
    <article
      className={styles['sheet']}
      data-layout="door"
      aria-label={t('door_sheet_page.door_sheet_for', { name: sheet.rack.name })}
    >
      <header className={styles['sheet-head']}>
        <div className={styles['sheet-meta']}>
          <p className={styles['sheet-eyebrow']}>
            {siteLabel} · {sheet.roomName}
          </p>
          <h2 className={styles['sheet-title']}>{sheet.rack.name}</h2>
          <p className={styles['sheet-facts']}>
            {[
              sheet.facts,
              uUsageText(sheet),
              t('door_sheet_page.devices', { count: sheet.devices.length }),
            ]
              .filter((part) => part !== '')
              .join(' · ')}
          </p>
        </div>
        <div className={styles['qr-box']}>
          <QrCode
            value={url}
            label={t('qr_code.opening', { name: sheet.rack.name })}
            className={styles['qr']}
          />
          {sheet.rack.identifier === '' ? null : (
            <span className={styles['qr-caption']}>{sheet.rack.identifier}</span>
          )}
        </div>
      </header>

      <div className={styles['door-body']}>
        <div className={styles['elevations']}>
          <div>
            <h3 className={styles['face-heading']}>{t('door_sheet_page.front_elevation')}</h3>
            <RackElevation
              units={sheet.rack.units}
              numbering={sheet.rack.numbering}
              items={sheet.items}
              side="front"
              pictures={pictures}
            />
          </div>
          {showRear && sheet.hasRear ? (
            <div>
              <h3 className={styles['face-heading']}>{t('door_sheet_page.rear_elevation')}</h3>
              <RackElevation
                units={sheet.rack.units}
                numbering={sheet.rack.numbering}
                items={sheet.items}
                side="back"
                pictures={pictures}
              />
            </div>
          ) : null}
        </div>

        <div className={styles['tables']}>
          <section>
            <h3 className={styles['section-title']}>
              {t('door_sheet_page.mounted_equipment', { count: sheet.devices.length })}
            </h3>
            {sheet.devices.length === 0 ? (
              <p className={styles['empty-note']}>{t('door_sheet_page.no_devices_mounted')}</p>
            ) : (
              <div
                className={styles['scroll']}
                role="region"
                aria-label={t('door_sheet_page.mounted_equipment_in', { name: sheet.rack.name })}
              >
                <table className={styles['table']}>
                  <thead>
                    <tr>
                      {showChecks ? (
                        <th scope="col" className={styles['check-col']}>
                          {t('door_sheet_page.ok')}
                        </th>
                      ) : null}
                      <th scope="col">{t('rack_elevation.u')}</th>
                      <th scope="col">{t('devices_connections_panel.device')}</th>
                      <th scope="col">{tCommon('label.label_field.type')}</th>
                      <th scope="col">{t('item_form.model')}</th>
                      <th scope="col">{t('door_sheet_page.ip')}</th>
                      <th scope="col">{tCommon('label.label_field.serial')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sheet.devices.map((row) => (
                      <tr key={row.id}>
                        {showChecks ? (
                          <td className={styles['check-col']}>
                            <span className={styles['check-box']} aria-hidden="true" />
                          </td>
                        ) : null}
                        <td className={styles['mono']}>{row.position}</td>
                        <td className={row.nested ? styles['nested'] : undefined}>
                          <Link className={styles['item-link']} href={nodeHref('item', row.id)}>
                            {row.name}
                          </Link>
                          {row.status === '' ? '' : ` (${row.status})`}
                        </td>
                        <td>{row.type}</td>
                        <td>{row.model}</td>
                        <td className={styles['mono']}>{row.ipAddress}</td>
                        <td className={styles['mono']}>{row.serial}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {showLinks ? (
            <section>
              <h3 className={styles['section-title']}>
                {t('door_sheet_page.recorded_links', { count: sheet.links.length })}
              </h3>
              {sheet.links.length === 0 ? (
                <p className={styles['empty-note']}>{t('door_sheet_page.no_links_recorded')}</p>
              ) : (
                <div
                  className={styles['scroll']}
                  role="region"
                  aria-label={t('door_sheet_page.recorded_links_for', { name: sheet.rack.name })}
                >
                  <table className={styles['table']}>
                    <thead>
                      <tr>
                        <th scope="col">{t('door_sheet_page.local')}</th>
                        <th scope="col">{tCommon('label.label_field.farend')}</th>
                        <th scope="col">{t('door_sheet_page.medium')}</th>
                        <th scope="col">{t('item_links.label')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sheet.links.map((link) => (
                        <tr key={link.id}>
                          <td>
                            <Link
                              className={styles['item-link']}
                              href={nodeHref('item', link.localItemId)}
                            >
                              {link.local}
                            </Link>
                          </td>
                          <td>{link.remote}</td>
                          <td>{link.medium}</td>
                          <td>{link.label}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ) : null}
        </div>
      </div>

      {showChecks ? <AuditSignoff pageNumber={pageNumber} totalPages={totalPages} /> : null}
    </article>
  );
}

function FourRackAuditSheet({
  sheets,
  siteLabel,
  title,
  origin,
  showChecks,
  pictures,
  pageNumber,
  totalPages,
}: {
  readonly sheets: readonly RackDoorSheet[];
  readonly siteLabel: string;
  readonly title: string;
  readonly origin: string;
  readonly showChecks: boolean;
  readonly pictures: ReadonlyMap<string, string>;
  readonly pageNumber: number;
  readonly totalPages: number;
}) {
  return (
    <article
      className={styles['sheet']}
      data-layout="four-up"
      aria-label={t('door_sheet_page.four_rack_audit_sheet', { number: pageNumber })}
    >
      <header className={styles['sheet-head']}>
        <div className={styles['sheet-meta']}>
          <p className={styles['sheet-eyebrow']}>{siteLabel}</p>
          <h2 className={styles['sheet-title']}>
            {t('door_sheet_page.rack_audit_page', {
              name: title,
              page: pageNumber,
              total: totalPages,
            })}
          </h2>
          <p className={styles['sheet-facts']}>
            {t('door_sheet_page.up_to_racks_per_sheet', { count: AUDIT_RACKS_PER_PAGE })}
          </p>
        </div>
      </header>

      <div className={styles['four-grid']}>
        {sheets.map((sheet) => (
          <section key={sheet.rack.id} className={styles['audit-card']}>
            <div className={styles['audit-card-head']}>
              <div className={styles['sheet-meta']}>
                <h3 className={styles['audit-card-title']}>{sheet.rack.name}</h3>
                <p className={styles['audit-card-sub']}>{sheet.roomName}</p>
                <p className={styles['audit-card-sub']}>{uUsageText(sheet)}</p>
              </div>
              <QrCode
                value={`${origin}${tagHref('rack', sheet.rack.id)}`}
                label={t('qr_code.opening', { name: sheet.rack.name })}
                className={`${styles['qr'] ?? ''} ${styles['qr-small'] ?? ''}`}
              />
            </div>
            <RackElevation
              units={sheet.rack.units}
              numbering={sheet.rack.numbering}
              items={sheet.items}
              side="front"
              pictures={pictures}
            />
            {sheet.devices.length === 0 ? (
              <p className={styles['empty-note']}>{t('door_sheet_page.empty_rack')}</p>
            ) : (
              <table className={styles['table']}>
                <thead>
                  <tr>
                    {showChecks ? (
                      <th scope="col" className={styles['check-col']}>
                        {t('door_sheet_page.ok')}
                      </th>
                    ) : null}
                    <th scope="col">{t('rack_elevation.u')}</th>
                    <th scope="col">{t('devices_connections_panel.device')}</th>
                  </tr>
                </thead>
                <tbody>
                  {sheet.devices.map((row) => (
                    <tr key={row.id}>
                      {showChecks ? (
                        <td className={styles['check-col']}>
                          <span className={styles['check-box']} aria-hidden="true" />
                        </td>
                      ) : null}
                      <td className={styles['mono']}>{row.position}</td>
                      <td className={row.nested ? styles['nested'] : undefined}>{row.name}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        ))}
      </div>

      {showChecks ? <AuditSignoff pageNumber={pageNumber} totalPages={totalPages} /> : null}
    </article>
  );
}

function DoorSheetWorkspace({
  scope,
  title,
  path,
  reads,
  roomWallItems,
  roomDropCount,
  sheets,
}: {
  readonly scope: DoorSheetScope;
  readonly title: string;
  readonly path: readonly PathEntry[];
  /** What the sheets are drawn from: none is shown, or printed, until all have answered. */
  readonly reads: readonly UseQueryResult[];
  readonly roomWallItems: readonly Item[];
  readonly roomDropCount: number;
  readonly sheets: readonly RackDoorSheet[];
}) {
  const [layout, setLayout] = useState<PrintLayout>(scope === 'property' ? 'four-up' : 'door');
  const [showRear, setShowRear] = useState(true);
  const [showLinks, setShowLinks] = useState(true);
  const [showChecks, setShowChecks] = useState(scope === 'property');
  const pictures = usePresetPictures();
  const origin = window.location.origin;
  const siteLabel = path
    .slice(0, 2)
    .map((entry) => entry.name)
    .join(' › ');
  // Built at render, so the choices follow the language in use.
  const layoutOptions: readonly { readonly value: PrintLayout; readonly label: string }[] = [
    { value: 'door', label: t('door_sheet_page.door_sheet_one_per_page') },
    { value: 'four-up', label: t('door_sheet_page.four_rack_audit') },
  ];
  const auditPages = useMemo(() => chunkAuditPages(sheets, AUDIT_RACKS_PER_PAGE), [sheets]);
  const hasAnyRear = sheets.some((sheet) => sheet.hasRear);
  const linkCount = useMemo(
    () => new Set(sheets.flatMap((sheet) => sheet.links.map((link) => link.id))).size,
    [sheets],
  );
  const heading =
    scope === 'property'
      ? t('door_sheet_page.rack_audit_print_for', { name: title })
      : scope === 'room'
        ? t('door_sheet_page.closet_door_sheet_for', { name: title })
        : t('door_sheet_page.door_sheet_for', { name: title });

  return (
    <div className={styles['page']}>
      <div className={styles['controls']}>
        <Breadcrumb path={path} />
        <PageHeader
          title={heading}
          lead={t('door_sheet_page.lead')}
          actions={
            <button
              className={buttons['primary']}
              type="button"
              disabled={
                reads.some((read) => read.data === undefined) ||
                (sheets.length === 0 && roomWallItems.length === 0)
              }
              onClick={() => {
                window.print();
              }}
            >
              <Icon name="file-text" />
              <span>{t('labels_page.print')}</span>
            </button>
          }
        />
        <Toolbar label={t('door_sheet_page.sheet_options')} className={styles['choices']}>
          {scope === 'rack' ? null : (
            <SegmentedControl
              label={t('door_sheet_page.print_layout')}
              value={layout}
              onChange={setLayout}
              options={layoutOptions}
            />
          )}
          <CheckboxField
            label={t('door_sheet_page.audit_check_boxes_and_sign_off')}
            checked={showChecks}
            onChange={setShowChecks}
          />
          {layout === 'door' && hasAnyRear ? (
            <CheckboxField
              label={t('door_sheet_page.include_rear_elevation')}
              checked={showRear}
              onChange={setShowRear}
            />
          ) : null}
          {layout === 'door' ? (
            <CheckboxField
              label={t('door_sheet_page.include_links', { count: linkCount })}
              checked={showLinks}
              onChange={setShowLinks}
            />
          ) : null}
        </Toolbar>
      </div>

      <QueriesState
        queries={reads}
        what="rack details"
        render={() =>
          sheets.length === 0 && roomWallItems.length === 0 ? (
            <div className={surfaces['empty']}>
              <Icon name="rack" size="1.5rem" />
              <p>{t('door_sheet_page.no_racks_to_print')}</p>
            </div>
          ) : layout === 'four-up' && scope !== 'rack' ? (
            auditPages.map((group, index) => (
              <FourRackAuditSheet
                key={group[0]?.rack.id ?? String(index)}
                sheets={group}
                siteLabel={siteLabel}
                title={title}
                origin={origin}
                showChecks={showChecks}
                pictures={pictures}
                pageNumber={index + 1}
                totalPages={auditPages.length}
              />
            ))
          ) : (
            <>
              {scope === 'room' && (roomWallItems.length > 0 || roomDropCount > 0) ? (
                <article
                  className={styles['sheet']}
                  data-layout="door"
                  aria-label={t('door_sheet_page.closet_summary_for', { name: title })}
                >
                  <header className={styles['sheet-head']}>
                    <div className={styles['sheet-meta']}>
                      <p className={styles['sheet-eyebrow']}>{siteLabel}</p>
                      <h2 className={styles['sheet-title']}>
                        {t('door_sheet_page.closet_overview', { name: title })}
                      </h2>
                      <p className={styles['sheet-facts']}>
                        {t('door_sheet_page.room_facts', {
                          racks: sheets.length,
                          devices: roomWallItems.length,
                          runs: roomDropCount,
                        })}
                      </p>
                    </div>
                    <div className={styles['qr-box']}>
                      <QrCode
                        value={`${origin}${tagHref('room', path.at(PARENT_PATH_OFFSET)?.id ?? '')}`}
                        label={t('qr_code.opening', { name: title })}
                        className={styles['qr']}
                      />
                    </div>
                  </header>
                  {roomWallItems.length > 0 ? (
                    <div
                      className={styles['scroll']}
                      role="region"
                      aria-label={t('door_sheet_page.unracked_devices_in', { name: title })}
                    >
                      <table className={styles['table']}>
                        <thead>
                          <tr>
                            <th scope="col">{t('devices_connections_panel.device')}</th>
                            <th scope="col">{tCommon('label.label_field.type')}</th>
                            <th scope="col">{t('door_sheet_page.ip')}</th>
                            <th scope="col">{tCommon('label.label_field.serial')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {roomWallItems.map((item) => (
                            <tr key={item.id}>
                              <td>
                                <Link
                                  className={styles['item-link']}
                                  href={nodeHref('item', item.id)}
                                >
                                  {item.name}
                                </Link>
                              </td>
                              <td>{ITEM_TYPE_DEFINITIONS[item.type].label}</td>
                              <td className={styles['mono']}>{item.ipAddress}</td>
                              <td className={styles['mono']}>{item.serial}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </article>
              ) : null}
              {sheets.map((sheet, index) => (
                <SingleRackSheet
                  key={sheet.rack.id}
                  sheet={sheet}
                  siteLabel={siteLabel}
                  origin={origin}
                  showRear={showRear}
                  showLinks={showLinks}
                  showChecks={showChecks}
                  pictures={pictures}
                  pageNumber={index + 1}
                  totalPages={sheets.length}
                />
              ))}
            </>
          )
        }
      />
    </div>
  );
}

function RackDoorSheetRoute({ id }: { readonly id: string }) {
  const rack = useRack(id);
  const clientId = rack.data?.path[0]?.id ?? null;
  useReportCurrentClient(clientId);
  const tree = useClientTree(clientId);
  const connections = useConnections(clientId);
  useDocumentTitle(
    rack.data === undefined
      ? undefined
      : t('door_sheet_page.door_sheet_document_title', { name: rack.data.rack.name }),
  );

  return (
    <QueryState
      query={rack}
      what="rack"
      render={({ rack: data, path }) => {
        const links = connections.data?.connections ?? [];
        const sheets = (() => {
          if (tree.data === undefined) {
            return [];
          }
          const propertyId = path[1]?.id ?? '';
          const propTree = findProperty(tree.data, propertyId);
          const found = propTree === undefined ? undefined : findRackTree(propTree.rooms, data.id);
          if (found === undefined) {
            return [];
          }
          const roomName = path.at(PARENT_PATH_OFFSET)?.name ?? '';
          return [
            buildRackDoorSheet(
              { rack: found.rack, roomName, items: found.items },
              indexClient(tree.data),
              links,
            ),
          ];
        })();
        return (
          <DoorSheetWorkspace
            scope="rack"
            title={data.name}
            path={[...path, { type: 'rack', id: data.id, name: t('door_sheet_page.door_sheet') }]}
            reads={[tree, connections]}
            roomWallItems={[]}
            roomDropCount={0}
            sheets={sheets}
          />
        );
      }}
    />
  );
}

function RoomDoorSheetRoute({ id }: { readonly id: string }) {
  const room = useRoom(id);
  const clientId = room.data?.path[0]?.id ?? null;
  useReportCurrentClient(clientId);
  const tree = useClientTree(clientId);
  const connections = useConnections(clientId);
  useDocumentTitle(
    room.data === undefined
      ? undefined
      : t('door_sheet_page.door_sheet_document_title', { name: room.data.room.name }),
  );

  return (
    <QueryState
      query={room}
      what="room"
      render={({ room: data, path }) => {
        const links = connections.data?.connections ?? [];
        const propertyId = path[1]?.id ?? '';
        const propTree = tree.data === undefined ? undefined : findProperty(tree.data, propertyId);
        const branch = propTree === undefined ? undefined : findRoomTree(propTree.rooms, data.id);
        const index = tree.data === undefined ? null : indexClient(tree.data);
        const sheets =
          branch === undefined || index === null
            ? []
            : collectRoomRacks(branch).map((entry) => buildRackDoorSheet(entry, index, links));
        return (
          <DoorSheetWorkspace
            scope="room"
            title={data.name}
            path={[...path, { type: 'room', id: data.id, name: t('door_sheet_page.door_sheet') }]}
            reads={[tree, connections]}
            roomWallItems={branch?.items ?? []}
            roomDropCount={branch?.drops.length ?? 0}
            sheets={sheets}
          />
        );
      }}
    />
  );
}

function PropertyAuditRoute({ id }: { readonly id: string }) {
  const property = useProperty(id);
  const clientId = property.data?.path[0]?.id ?? null;
  useReportCurrentClient(clientId);
  const tree = useClientTree(clientId);
  const connections = useConnections(clientId);
  useDocumentTitle(
    property.data === undefined
      ? undefined
      : t('door_sheet_page.rack_audit_document_title', { name: property.data.property.name }),
  );

  return (
    <QueryState
      query={property}
      what="property"
      render={({ property: data, path }) => {
        const links = connections.data?.connections ?? [];
        const propTree = tree.data === undefined ? undefined : findProperty(tree.data, data.id);
        const index = tree.data === undefined ? null : indexClient(tree.data);
        const sheets =
          propTree === undefined || index === null
            ? []
            : collectPropertyRacks(propTree).map((entry) =>
                buildRackDoorSheet(entry, index, links),
              );
        return (
          <DoorSheetWorkspace
            scope="property"
            title={data.name}
            path={[
              ...path,
              { type: 'property', id: data.id, name: t('door_sheet_page.rack_audit') },
            ]}
            reads={[tree, connections]}
            roomWallItems={[]}
            roomDropCount={0}
            sheets={sheets}
          />
        );
      }}
    />
  );
}

export function DoorSheetPage({ scope, id }: DoorSheetPageProps) {
  if (scope === 'rack') {
    return <RackDoorSheetRoute id={id} />;
  }
  if (scope === 'room') {
    return <RoomDoorSheetRoute id={id} />;
  }
  return <PropertyAuditRoute id={id} />;
}
