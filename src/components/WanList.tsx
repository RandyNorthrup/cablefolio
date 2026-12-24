// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describeWan, wanName, wanText } from '../../shared/wan.ts';
import { t } from '../i18n/index.ts';
import factStyles from '../styles/facts.module.css';
import type { Wan } from '../../shared/item-types.ts';

// A gateway's WAN links as read: one row each, the tag beside the address
// it applies to, blank cells left out rather than shown as dashes. The
// ISP's support number gets a line of its own, dialed from the phone.

interface WanListProps {
  readonly wans: readonly Wan[];
}

export function WanList({ wans }: WanListProps) {
  return (
    <dl className={factStyles['grid']} aria-label={t('wan_list.wan_links')}>
      {wans.map((wan, index) => {
        const name = wanName(wan, index);
        const phone = wanText(wan.supportPhone);
        return (
          <div key={`${String(index)}-${name}`} className={factStyles['fact']} data-wide="row">
            <dt>{name}</dt>
            <dd>{describeWan(wan) || 'Nothing recorded'}</dd>
            {phone === '' ? null : (
              <dd>
                {t('circuits.support')} <a href={`tel:${phone}`}>{phone}</a>
              </dd>
            )}
          </div>
        );
      })}
    </dl>
  );
}
