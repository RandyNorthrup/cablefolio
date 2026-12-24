// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { itemTypeSchema } from '../item-types.ts';
import { idSchema, NODE_TYPES, pathSchema } from './common.ts';

// The nodes behind the dashboard's "Needs attention" counts, so each count
// leads to the devices, runs, and properties it was made of. Every row
// names the node, says what it is, and carries the path down to where it
// sits, the way a search hit does, so the page reads and links the same.

export const ATTENTION_GAPS = [
  'devicesWithoutIp',
  'warrantyEndingSoon',
  'pastSupportEnd',
  'dropsWithoutFarEnd',
  'dropsWithoutLength',
  'propertiesWithoutAddress',
  'propertiesUnplaced',
  'dropsNeverTested',
  'dropsFailedTest',
  'dropsMarginalTest',
  'duplicateIps',
  'devicesOutOfSubnet',
  'portsOnUnknownVlans',
  'recordsExpiringSoon',
  'recordsExpired',
  'portsFree',
  'portsLandedNotLinked',
  'portsNeverUsed',
  'runsOverLength',
  'pathwaysOverCapacity',
  'openDeficiencies',
  'dangerFlags',
  'devicesNotVerified',
  'powerOverCapacity',
  'articlesReviewOverdue',
  'checklistsOverdue',
  'backupsFailed',
] as const;
export type AttentionGap = (typeof ATTENTION_GAPS)[number];

/**
 * What a row stands for: a node of the map, or a backup destination whose
 * newest run failed, which is no node and opens the backups page.
 */
export const ATTENTION_ROW_TYPES = [...NODE_TYPES, 'backup'] as const;
/** Where a backup row opens. */
export const BACKUPS_HREF = '/backups';

export const attentionRowSchema = z.object({
  type: z.enum(ATTENTION_ROW_TYPES),
  id: idSchema,
  name: z.string(),
  /** What the node is: a device's type, a run's cable and length, a property's address. */
  detail: z.string(),
  /** From the client down to the node's container (not the node itself). */
  path: pathSchema,
  /**
   * Where the row opens when that is not the node's own page: an article past
   * its review date opens the article, not the client or property it is filed
   * under, and a device with free ports opens its connections. Absent when the
   * node's own page shows what is missing.
   */
  href: z.optional(z.string()),
  /**
   * A device's or part's own type (a switch, a camera), so the row draws its
   * icon rather than one icon for every device. Absent for every other kind of
   * node, and from a cache made before.
   */
  itemType: z.optional(itemTypeSchema),
});
export type AttentionRow = z.infer<typeof attentionRowSchema>;

export const attentionListSchema = z.object({
  /** The first ATTENTION_ROW_LIMIT by name. */
  rows: z.array(attentionRowSchema),
  /** How many there are in all. */
  total: z.int(),
});
export type AttentionList = z.infer<typeof attentionListSchema>;

export const attentionSchema = z.object({
  devicesWithoutIp: attentionListSchema,
  /** Devices (not retired) whose warranty ends within ATTENTION_WARRANTY_DAYS, or has ended. */
  warrantyEndingSoon: attentionListSchema,
  /** Devices (not retired) whose vendor support has ended. */
  pastSupportEnd: attentionListSchema,
  dropsWithoutFarEnd: attentionListSchema,
  dropsWithoutLength: attentionListSchema,
  propertiesWithoutAddress: attentionListSchema,
  propertiesUnplaced: attentionListSchema,
  dropsNeverTested: attentionListSchema,
  dropsFailedTest: attentionListSchema,
  /** Runs whose latest reading was marginal — among the tester's limits. */
  dropsMarginalTest: attentionListSchema,
  /** Devices of one property sharing an IP address; each row names the other. */
  duplicateIps: attentionListSchema,
  /** Devices whose address is in none of the subnets their VLAN table records. */
  devicesOutOfSubnet: attentionListSchema,
  /** Devices whose port or WAN carries a tag the property's VLAN table does not list. */
  portsOnUnknownVlans: attentionListSchema,
  /** Client records expiring within ATTENTION_RECORD_DAYS (an SSL certificate, a domain, a license). */
  recordsExpiringSoon: attentionListSchema,
  /** Client records whose expiry has already passed. */
  recordsExpired: attentionListSchema,
  /** Switches and panels with ports carrying no link. */
  portsFree: attentionListSchema,
  /** Switches and panels with a run landed on a port but nothing linked. */
  portsLandedNotLinked: attentionListSchema,
  /** Switches and panels with ports that have never carried a link or a run. */
  portsNeverUsed: attentionListSchema,
  /** Runs longer than their cable type's recommended maximum. */
  runsOverLength: attentionListSchema,
  /** Pathways holding more runs than their capacity allows. */
  pathwaysOverCapacity: attentionListSchema,
  /** Devices with a deficiency nobody has closed. */
  openDeficiencies: attentionListSchema,
  /** Pinned danger notes: a flag somebody raised and nobody has cleared. */
  dangerFlags: attentionListSchema,
  /**
   * Devices at an audited property not seen on site in VERIFY_STALE_MONTHS:
   * last verified before then, or never.
   */
  devicesNotVerified: attentionListSchema,
  /** UPS, PDU, and power strips feeding more watts than they can supply. */
  powerOverCapacity: attentionListSchema,
  /** Published articles past their review-by date; a draft is not judged. */
  articlesReviewOverdue: attentionListSchema,
  /** Checklists past the day they were due and not complete. */
  checklistsOverdue: attentionListSchema,
  /**
   * Backup destinations whose newest run failed. Only an owner or admin with
   * every client is told; for anyone else the list is empty.
   */
  backupsFailed: attentionListSchema,
});
export type Attention = z.infer<typeof attentionSchema>;
