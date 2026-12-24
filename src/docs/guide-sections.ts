// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// The user guide's sections a page's own help points at: a `Help` popover ends
// with "More in the user guide" leading here. Each is a page and a heading
// anchor of docs/guide/; src/docs/guide-sections.test.ts holds every one
// against the guide as built, so a renamed heading fails a test rather than
// leaving a link to nowhere.

export const GUIDE_SECTIONS = {
  accounts: '/help/accounts-and-security#manage-accounts',
  photos: '/help/photos-files-and-notes#take-or-add-photos',
  files: '/help/photos-files-and-notes#add-a-file',
  notes: '/help/photos-files-and-notes#write-a-note',
  presets: '/help/places-and-devices#save-a-model-as-a-preset',
  rack: '/help/places-and-devices#work-with-a-rack',
  ports: '/help/ports-and-links#link-from-the-ports-screen',
  patchPanels: '/help/ports-and-links#patch-panels',
  topology: '/help/topology#read-the-map',
  topologyFilters: '/help/topology#narrow-the-map',
} as const;
