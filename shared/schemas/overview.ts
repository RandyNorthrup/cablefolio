// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { cableTypeSchema } from '../cable.ts';
import { itemTypeSchema } from '../item-types.ts';

// The figures across every client for the home page's dashboard, added up
// by the database in one request: what is under one's care, how the
// devices and the cable split, how full the switches and racks are, how
// busy the last weeks were, and what still misses a detail a technician
// wants on site.

export const overviewSchema = z.object({
  clients: z.int(),
  /** Properties by kind. */
  business: z.int(),
  residential: z.int(),
  rooms: z.int(),
  racks: z.int(),
  items: z.int(),
  drops: z.int(),
  spareDrops: z.int(),
  links: z.int(),
  /** Photos still on show (archived ones are left out). */
  photos: z.int(),
  /** Devices and parts per type, only types that occur, most common first. */
  itemsByType: z.array(z.object({ type: itemTypeSchema, count: z.int() })),
  /** Cable runs per cable type, most common first. */
  dropsByCable: z.array(z.object({ cableType: cableTypeSchema, count: z.int() })),
  /** Cable length as entered, per unit; the drops without one are counted. */
  cableFeet: z.number(),
  cableMeters: z.number(),
  dropsWithoutLength: z.int(),
  /** Switch ports declared across every switch, and how many carry a link or a run. */
  switchPorts: z.object({ capacity: z.int(), used: z.int() }),
  /**
   * Rack units across racks whose height is known, and how many are taken. The
   * taken count is a number, not an integer: a device mounted at a half unit
   * takes half a unit, so an estate can be 403.5 U in use.
   */
  rackUnits: z.object({ capacity: z.int(), used: z.number().check(z.nonnegative()) }),
  /** PoE budget declared across every switch, and the watts their ports draw between them. */
  poeWatts: z.object({ capacity: z.int(), used: z.number() }),
  /**
   * Changes per half hour (UTC, 'YYYY-MM-DDTHH:MM') over the last
   * ACTIVITY_DAYS days and a day more; half hours with none are left out.
   * Half hours, so the browser can add them up into its own days whatever
   * its zone's offset (a quarter-hour zone is a quarter hour out).
   */
  activity: z.array(z.object({ slot: z.string(), changes: z.int() })),
  /** What is still missing a detail worth having before a site visit. */
  gaps: z.object({
    /** Network devices (a switch, a router, a camera…) with no IP address recorded. */
    devicesWithoutIp: z.int(),
    /** Devices not retired whose warranty ends within ATTENTION_WARRANTY_DAYS, or has ended. */
    warrantyEndingSoon: z.int(),
    /** Devices not retired whose vendor support has ended. */
    pastSupportEnd: z.int(),
    /** Active runs with nowhere they go to. */
    dropsWithoutFarEnd: z.int(),
    propertiesWithoutAddress: z.int(),
    /** Properties with an address the map could not place. */
    propertiesUnplaced: z.int(),
    /** Active runs no tester has ever certified. */
    dropsNeverTested: z.int(),
    /** Runs whose last test failed. */
    dropsFailedTest: z.int(),
    /** Runs whose latest reading was marginal — among the tester's limits. */
    dropsMarginalTest: z.int(),
    /** Devices of one property recorded with the same IP address. */
    duplicateIps: z.int(),
    devicesOutOfSubnet: z.int(),
    /**
     * Devices carrying a VLAN tag their property's table does not list.
     * Counted only where the property has a table at all: with no table
     * there is nothing to be missing from.
     */
    portsOnUnknownVlans: z.int(),
    /** Client records expiring within ATTENTION_RECORD_DAYS. */
    recordsExpiringSoon: z.int(),
    /** Client records whose expiry has already passed. */
    recordsExpired: z.int(),
    /** Switch and panel ports carrying no link, across the estate. */
    portsFree: z.int(),
    /** Ports with a run landed but nothing linked. */
    portsLandedNotLinked: z.int(),
    /** Ports that have never carried a link or a run. */
    portsNeverUsed: z.int(),
    /** Runs longer than their cable type's recommended maximum. */
    runsOverLength: z.int(),
    /** Pathways holding more runs than their capacity allows. */
    pathwaysOverCapacity: z.int(),
    openDeficiencies: z.int(),
    /** Pinned danger notes. */
    dangerFlags: z.int(),
    /** Devices at an audited property not seen on site in VERIFY_STALE_MONTHS. */
    devicesNotVerified: z.int(),
    /** UPS, PDU, and power strips feeding more watts than they can supply. */
    powerOverCapacity: z.int(),
    /** Published articles past their review-by date. */
    articlesReviewOverdue: z.int(),
    /** Checklists past their due date and not complete. */
    checklistsOverdue: z.int(),
    /** Backup destinations whose newest run failed; 0 for anyone but an unscoped manager. */
    backupsFailed: z.int(),
  }),
});
export type Overview = z.infer<typeof overviewSchema>;
