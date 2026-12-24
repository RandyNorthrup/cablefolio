// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';

// The file an import wizard starts from: the text it holds, where that text
// came from, and what went wrong reading or parsing it. The device import (a
// room's page) and the property import both begin this way, so a file that
// cannot be read is reported in one place and in one form.
//
// The file itself never leaves the browser: it is read here, and only the
// rows the next step maps are sent.

/** What a step after the first calls text that was pasted rather than chosen. */
const PASTED_SOURCE = 'the pasted text';

/** What a failure carrying no message of its own is reported as. */
const UNREADABLE = 'Could not read the file';

/** A failure while reading or parsing, in the words the pick step shows. */
function describeFailure(error: unknown): string {
  return error instanceof Error ? error.message : UNREADABLE;
}

/** The text an import wizard is working from, and how it got there. */
export interface ImportFile {
  /** The chosen file's contents, or what was pasted into the box. */
  readonly text: string;
  /** The chosen file's name; empty while the text was pasted. */
  readonly fileName: string;
  /** Why the file could not be read or parsed; null while nothing has failed. */
  readonly error: string | null;
  /** What the next step calls this source: the file's name, or the pasted text. */
  readonly label: string;
  readonly setText: (text: string) => void;
  /** Read a chosen file in; a file that cannot be read is reported, not thrown. */
  readonly read: (file: File) => Promise<void>;
  /**
   * Run `read` over what was read, reporting a failure where a failed read is
   * reported. What a successful parse does with the table is the caller's: it
   * is the caller that knows which step comes next.
   */
  readonly parse: (run: () => void) => void;
  /** Forget the file, for a wizard starting again on another one. */
  readonly forget: () => void;
}

export function useImportFile(): ImportFile {
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  return {
    text,
    fileName,
    error: problem,
    label: fileName === '' ? PASTED_SOURCE : fileName,
    setText,
    read: async (file: File) => {
      try {
        setText(await file.text());
        setFileName(file.name);
        setProblem(null);
      } catch (error) {
        setProblem(describeFailure(error));
      }
    },
    parse: (run: () => void) => {
      try {
        run();
        setProblem(null);
      } catch (error) {
        setProblem(describeFailure(error));
      }
    },
    forget: () => {
      setText('');
      setFileName('');
    },
  };
}
