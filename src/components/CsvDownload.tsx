// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useSaveDownload } from '../api/downloads.ts';
import { describeApiFailure } from '../api/http.ts';
import buttons from '../styles/buttons.module.css';
import styles from './CsvDownload.module.css';
import { Icon } from './Icon.tsx';

// "Download CSV" of an audited export — the audit log and one account's
// credential exposure report. The page fetches the file itself and saves it, so
// a refusal (more rows than one file carries, say) reads as the Worker's words
// beside the button rather than as a broken download.

interface CsvDownloadProps {
  /** The export's URL path, filters and all. */
  readonly path: string;
  /** What the saved file is called when the reply does not name it. */
  readonly fallbackName: string;
}

export function CsvDownload({ path, fallbackName }: CsvDownloadProps) {
  const save = useSaveDownload();
  return (
    <>
      <button
        className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
        type="button"
        disabled={save.isPending}
        onClick={() => {
          save.mutate({ path, fallbackName });
        }}
      >
        <Icon name="download" />
        <span>{save.isPending ? 'Preparing CSV…' : 'Download CSV'}</span>
      </button>
      {save.isError ? (
        <p className={styles['refused']} role="alert">
          {describeApiFailure(save.error)}
        </p>
      ) : null}
    </>
  );
}
