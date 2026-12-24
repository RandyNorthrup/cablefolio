// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { FILES_ZIP_NAME_MAX_LENGTH } from '../../shared/constants.ts';
import type { NodeType } from '../../shared/schemas/common.ts';

// Names inside a zip of a property's photos and files: one folder per room,
// rack, device, and run, nested as the map nests them, and each file under the
// node it hangs off. A name is made safe for every file system the archive may
// be opened on — no path separators, no characters Windows refuses, no device
// names like CON, no trailing dots or spaces, bounded in length with its
// extension kept — and unique within its folder, ignoring case as Windows and
// macOS do: a second "Photo 2026-10-01.jpg" becomes "Photo 2026-10-01 (2).jpg",
// a second room "Office" "Office (2)". Everything here is pure.

/** The characters Windows refuses in a name, both slashes among them. */
const UNSAFE = /[<>:"/\\|?*]+/gu;
/** Below this code point a character is a control character; DELETE is one too. */
const FIRST_PRINTABLE = 0x20;
const DELETE = 0x7f;
/** Names Windows keeps for devices, with or without an extension. */
const DEVICE_NAMES = /^(?:con|prn|aux|nul|com\d|lpt\d)$/iu;
/** An extension worth keeping: a dot and up to ten letters or digits at the end. */
const EXTENSION = /\.[a-z\d]{1,10}$/iu;

/** A name's base and its extension (with the dot), or '' when it has none worth keeping. */
function splitExtension(name: string): { base: string; extension: string } {
  const extension = EXTENSION.exec(name)?.[0] ?? '';
  return { base: name.slice(0, name.length - extension.length), extension };
}

/** Text safe as one segment of a path: unsafe characters as spaces, spaces closed up, ends trimmed. */
function clean(text: string): string {
  const printable = Array.from(text, (character) => {
    const code = character.codePointAt(0) ?? 0;
    return code < FIRST_PRINTABLE || code === DELETE ? ' ' : character;
  }).join('');
  return printable
    .replaceAll(UNSAFE, ' ')
    .replaceAll(/\s+/gu, ' ')
    .replaceAll(/^[.\s]+|[.\s]+$/gu, '');
}

/** The first `count` characters of `text`, by code point, so none outside the basic plane is split. */
function firstCharacters(text: string, count: number): string {
  let kept = '';
  let taken = 0;
  for (const character of text) {
    if (taken === count) {
      break;
    }
    kept += character;
    taken += 1;
  }
  return kept;
}

/**
 * One segment of a path in the archive: `name` made safe and bounded, its
 * extension kept, or `fallback` when nothing of it is left; a Windows device
 * name gets an underscore so it can be written at all.
 */
export function safeSegment(name: string, fallback: string, keepExtension = false): string {
  const { base, extension } = keepExtension
    ? splitExtension(name.trim())
    : { base: name, extension: '' };
  const room = FILES_ZIP_NAME_MAX_LENGTH - extension.length;
  const bounded = clean(firstCharacters(clean(base), room));
  const safeBase = bounded === '' ? fallback : bounded;
  return `${DEVICE_NAMES.test(safeBase) ? `${safeBase}_` : safeBase}${extension.toLowerCase()}`;
}

/** What a folder is called when its node's name leaves nothing usable. */
const FOLDER_FALLBACK: Readonly<Record<NodeType, string>> = {
  client: 'Client',
  property: 'Property',
  room: 'Room',
  rack: 'Rack',
  item: 'Device',
  drop: 'Run',
};

/** A node on the way down to a file, as a path names it. */
export interface FolderNode {
  readonly type: NodeType;
  readonly id: string;
  readonly name: string;
}

/** The archive's names as they are handed out: unique per folder, a node's folder the same every time. */
export class ArchiveNames {
  /** Each folder's names so far, case-folded; '' is the top of the archive. */
  private readonly taken = new Map<string, Set<string>>();
  /** Each node's folder, 'Closet/Rack A/', once given. */
  private readonly folders = new Map<string, string>();

  /** `name` in `folder`, or the first "name (n)" no other entry there has taken. */
  private claim(folder: string, base: string, extension: string): string {
    const used = this.taken.get(folder) ?? new Set<string>();
    let name = `${base}${extension}`;
    for (let copy = 2; used.has(name.toLowerCase()); copy += 1) {
      name = `${base} (${String(copy)})${extension}`;
    }
    used.add(name.toLowerCase());
    this.taken.set(folder, used);
    return name;
  }

  /** Hold a name at the top of the archive before any file can take it (the contents list). */
  reserve(name: string): string {
    const { base, extension } = splitExtension(name);
    return this.claim('', base, extension);
  }

  /** The folder of the last node of `nodes` (those below the property, top first): 'Closet/Rack A/'. */
  folderOf(nodes: readonly FolderNode[]): string {
    let folder = '';
    for (const node of nodes) {
      const known = this.folders.get(node.id);
      if (known === undefined) {
        const name = this.claim(folder, safeSegment(node.name, FOLDER_FALLBACK[node.type]), '');
        folder = `${folder}${name}/`;
        this.folders.set(node.id, folder);
      } else {
        folder = known;
      }
    }
    return folder;
  }

  /** A file's full path in `folder`, its name made safe and unique there. */
  fileIn(folder: string, name: string, fallback: string): string {
    const { base, extension } = splitExtension(safeSegment(name, fallback, true));
    return `${folder}${this.claim(folder, base, extension)}`;
  }
}
