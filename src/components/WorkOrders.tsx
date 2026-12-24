// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  workOrderProgress,
  workOrderSubtitle,
  type WorkOrderSummary,
} from '../../shared/schemas/work-order.ts';
import { useWorkOrders } from '../api/work-orders.ts';
import { t } from '../i18n/index.ts';
import { workOrderHref } from '../navigation.ts';
import { QueryState } from '../pages/query-state.tsx';
import { NodeList, type NodeListEntry } from './NodeList.tsx';

// A property's work orders as tappable rows: the title, its state, day, and
// assignee, who made it, how many lines are done, and a check for one that is
// done. Each opens the work order's own page.

interface WorkOrdersProps {
  readonly propertyId: string;
}

function entryOf(order: WorkOrderSummary): NodeListEntry {
  return {
    id: order.id,
    href: workOrderHref(order.id),
    title: order.title,
    subtitle: workOrderSubtitle(order),
    icon: order.state === 'done' ? 'check' : 'file-text',
    meta: workOrderProgress(order),
  };
}

export function WorkOrders({ propertyId }: WorkOrdersProps) {
  const orders = useWorkOrders(propertyId);
  return (
    <QueryState
      query={orders}
      what="work orders"
      render={({ workOrders }) => (
        <NodeList
          label={t('work_orders.work_orders')}
          entries={workOrders.map((order) => entryOf(order))}
          emptyText={t('work_orders.no_work_orders_yet_add')}
          emptyIcon="file-text"
        />
      )}
    />
  );
}
