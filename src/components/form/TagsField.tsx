// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useId, useState } from 'react';
import {
  PHOTO_TAG_MAX_LENGTH,
  PHOTO_TAG_SUGGESTIONS,
  PHOTO_TAGS_MAX,
} from '../../../shared/constants.ts';
import { t } from '../../i18n/index.ts';
import buttons from '../../styles/buttons.module.css';
import { Icon } from '../Icon.tsx';
import fields from './fields.module.css';
import styles from './TagsField.module.css';

// Short labels on a photo, so a visit's pictures can be told apart later
// and found by search. The suggestions are the ones a site visit uses over
// and over; anything else is typed. A tag already on the photo is not
// offered again, and the field says when the photo is full rather than
// silently dropping what is typed next.

interface TagsFieldProps {
  readonly label: string;
  readonly tags: readonly string[];
  readonly onChange: (tags: readonly string[]) => void;
}

export function TagsField({ label, tags, onChange }: TagsFieldProps) {
  const id = useId();
  const [draft, setDraft] = useState('');
  const full = tags.length >= PHOTO_TAGS_MAX;

  const add = (tag: string) => {
    const trimmed = tag.trim();
    if (trimmed === '' || full || tags.includes(trimmed)) {
      return;
    }
    onChange([...tags, trimmed]);
    setDraft('');
  };

  return (
    <div className={styles['field']}>
      <label className={styles['label']} htmlFor={id}>
        {label}
      </label>
      {tags.length === 0 ? null : (
        <ul className={styles['chips']} aria-label={`${label}: chosen`}>
          {tags.map((tag) => (
            <li key={tag}>
              <button
                className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                type="button"
                aria-label={`Remove tag ${tag}`}
                onClick={() => {
                  onChange(tags.filter((entry) => entry !== tag));
                }}
              >
                {tag}
                <Icon name="x" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className={styles['entry']}>
        <input
          id={id}
          className={`${fields['input'] ?? ''} ${styles['grow'] ?? ''}`}
          value={draft}
          maxLength={PHOTO_TAG_MAX_LENGTH}
          placeholder={t('tags_field.add_a_tag')}
          autoComplete="off"
          disabled={full}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              // Inside a form, Enter would submit the upload instead.
              event.preventDefault();
              add(draft);
            }
          }}
        />
        <button
          className={buttons['secondary']}
          type="button"
          disabled={full || draft.trim() === ''}
          onClick={() => {
            add(draft);
          }}
        >
          {t('credentials.add')}
        </button>
      </div>
      <ul className={styles['suggestions']} aria-label={`${label}: suggestions`}>
        {PHOTO_TAG_SUGGESTIONS.filter((tag) => !tags.includes(tag)).map((tag) => (
          <li key={tag}>
            <button
              className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              disabled={full}
              onClick={() => {
                add(tag);
              }}
            >
              <Icon name="plus" />
              {tag}
            </button>
          </li>
        ))}
      </ul>
      {full ? (
        <p className={styles['hint']}>
          {t('tags_field.that_is_the_most_tags')}
          {String(PHOTO_TAGS_MAX)}
          {t('tags_field.remove_one_to_add_another')}
        </p>
      ) : null}
    </div>
  );
}
