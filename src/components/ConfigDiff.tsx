// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { CONFIG_DIFF_MAX_BYTES, CONFIG_DIFF_MAX_LINES } from '../../shared/constants.ts';
import { formatWhen } from '../../shared/date-format.ts';
import { diffLines, summarizeDiff } from '../../shared/diff.ts';
import {
  type Attachment,
  attachmentFileHref,
  attachmentLabel,
  formatFileSize,
} from '../../shared/schemas/attachment.ts';
import { shownName } from '../../shared/schemas/user.ts';
import { useAttachments } from '../api/attachments.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import surfaces from '../styles/surfaces.module.css';
import styles from './ConfigDiff.module.css';
import { SelectField } from './form/fields.tsx';
import { Icon } from './Icon.tsx';
import { StatusMessage } from './StatusMessage.tsx';

// Config snapshots with a diff: the device's config uploads as a timeline, and
// a line-by-line comparison of any two of them. A config is an attachment of
// kind "config", or any text file. The bytes are read through the file route
// (which needs the session) and diffed in the browser with the shared LCS diff
// — no dependency. Reachable from the device's Files section.

interface ConfigDiffProps {
  readonly itemId: string;
}

const TEXT_TYPES: ReadonlySet<string> = new Set(['text/plain', 'text/csv', 'application/json']);

/** A config-comparable file: one uploaded as a config, or any text file. */
function isConfig(attachment: Attachment): boolean {
  return attachment.kind === 'config' || TEXT_TYPES.has(attachment.contentType);
}

interface ConfigText {
  readonly text: string;
  /** Whether the file went past the limit, so the end of it is not compared. */
  readonly cut: boolean;
}

/** One config file's bytes as text, bounded so a stray large file cannot hang the tab. */
async function fetchConfigText(id: string): Promise<ConfigText> {
  const response = await fetch(attachmentFileHref(id), { credentials: 'same-origin' });
  if (!response.ok) {
    throw new Error('The config file could not be read.');
  }
  const text = await response.text();
  return { text: text.slice(0, CONFIG_DIFF_MAX_BYTES), cut: text.length > CONFIG_DIFF_MAX_BYTES };
}

function Timeline({ configs }: { readonly configs: readonly Attachment[] }) {
  return (
    <ol className={styles['timeline']} aria-label={t('config_diff.config_uploads')}>
      {configs.map((config) => (
        <li key={config.id} className={styles['upload']}>
          <Icon name="file-text" size="1rem" />
          <span className={styles['upload-name']}>{attachmentLabel(config)}</span>
          <span className={styles['upload-meta']}>
            {config.username === '' ? '' : `${shownName(config)} · `}
            <time dateTime={config.createdAt}>{formatWhen(config.createdAt)}</time>
          </span>
        </li>
      ))}
    </ol>
  );
}

function DiffView({ older, newer }: { readonly older: string; readonly newer: string }) {
  const lines = diffLines(older, newer);
  const summary = summarizeDiff(lines);
  if (summary.identical) {
    return <p className={styles['note']}>{t('config_diff.the_two_files_are_identical')}</p>;
  }
  const shown = lines
    .slice(0, CONFIG_DIFF_MAX_LINES)
    .map((line, index) => ({ key: String(index), line }));
  const sign = { same: ' ', added: '+', removed: '-' } as const;
  return (
    <div>
      <p className={styles['summary']}>
        <span className={styles['added-count']}>+{summary.added}</span>{' '}
        <span className={styles['removed-count']}>−{summary.removed}</span> {t('config_diff.lines')}
      </p>
      <div
        className={styles['diff']}
        role="group"
        aria-label={t('config_diff.line_by_line_difference')}
      >
        {shown.map((entry) => (
          <div
            key={entry.key}
            className={`${styles['line'] ?? ''} ${styles[entry.line.kind] ?? ''}`}
          >
            <span className={styles['num']}>{entry.line.before ?? ''}</span>
            <span className={styles['num']}>{entry.line.after ?? ''}</span>
            <span className={styles['sign']}>{sign[entry.line.kind]}</span>
            <span className={styles['text']}>{entry.line.text === '' ? ' ' : entry.line.text}</span>
          </div>
        ))}
      </div>
      {lines.length > CONFIG_DIFF_MAX_LINES ? (
        <p className={styles['note']}>
          {t('config_diff.showing_the_first')} {CONFIG_DIFF_MAX_LINES} {t('config_diff.lines_of')}{' '}
          {lines.length}.
        </p>
      ) : null}
    </div>
  );
}

function Compare({ configs }: { readonly configs: readonly Attachment[] }) {
  // Newest first for the timeline; the pickers default to comparing the two newest.
  const [newerId, setNewerId] = useState(configs[0]?.id ?? '');
  const [olderId, setOlderId] = useState(configs[1]?.id ?? '');
  const ready = olderId !== '' && newerId !== '' && olderId !== newerId;
  const diff = useQuery({
    queryKey: ['config-diff', olderId, newerId],
    enabled: ready,
    queryFn: async () => ({
      older: await fetchConfigText(olderId),
      newer: await fetchConfigText(newerId),
    }),
  });
  const options = configs.map((config) => ({
    value: config.id,
    label: `${attachmentLabel(config)} · ${formatWhen(config.createdAt)}`,
  }));
  return (
    <div className={styles['compare']}>
      <Timeline configs={configs} />
      <div className={styles['pickers']}>
        <SelectField
          label={t('config_diff.older')}
          value={olderId}
          onChange={setOlderId}
          options={options}
        />
        <SelectField
          label={t('config_diff.newer')}
          value={newerId}
          onChange={setNewerId}
          options={options}
        />
      </div>
      {ready ? (
        <QueryState
          query={diff}
          what="config files"
          render={({ older, newer }) => (
            <>
              {older.cut || newer.cut ? (
                <StatusMessage>
                  {t('config_diff.only_the_start', { size: formatFileSize(CONFIG_DIFF_MAX_BYTES) })}
                </StatusMessage>
              ) : null}
              <DiffView older={older.text} newer={newer.text} />
            </>
          )}
        />
      ) : (
        <p className={styles['note']}>{t('config_diff.pick_two_different_uploads_to')}</p>
      )}
    </div>
  );
}

export function ConfigDiff({ itemId }: ConfigDiffProps) {
  const attachments = useAttachments('item', itemId);
  return (
    <QueryState
      query={attachments}
      what="config files"
      render={({ attachments: list }) => {
        // The list arrives oldest first; show and default to the newest.
        const configs = list
          .filter((attachment) => isConfig(attachment))
          .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
        // The one empty state every section draws (surfaces .empty), not a gray
        // line of its own.
        if (configs.length < 2) {
          return (
            <div className={surfaces['empty']}>
              <Icon name="file-text" size="1.5rem" />
              <p>{t('config_diff.upload_two_or_more_config')}</p>
            </div>
          );
        }
        return <Compare configs={configs} />;
      }}
    />
  );
}
