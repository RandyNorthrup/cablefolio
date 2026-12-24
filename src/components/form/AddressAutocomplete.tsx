// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useId, useRef, useState } from 'react';
import { useAddressSuggestions } from '../../api/address.ts';
import { t } from '../../i18n/index.ts';
import styles from './AddressAutocomplete.module.css';
import fields from './fields.module.css';
import type { AddressSuggestion } from '../../../shared/schemas/address.ts';

// The "Address line 1" field as an accessible combobox (WAI-ARIA 1.2 pattern):
// typing asks the Worker for Mapbox suggestions, arrow keys move a highlight,
// and picking one fills line 1, city, region, and postcode in a single tap.
// When no token is configured the lookup returns nothing and this behaves
// exactly like the plain text field it replaces.

interface AddressAutocompleteProps {
  readonly label: string;
  readonly value: string;
  /** Typing into the field, character by character. */
  readonly onChange: (value: string) => void;
  /** A suggestion was chosen: fill every address field it carries. */
  readonly onSelect: (suggestion: AddressSuggestion) => void;
  readonly error?: string | undefined;
  readonly autoComplete?: string;
}

const NONE = -1;

export function AddressAutocomplete({
  label,
  value,
  onChange,
  onSelect,
  error,
  autoComplete = 'address-line1',
}: AddressAutocompleteProps) {
  const inputId = useId();
  const listboxId = useId();
  const optionId = (index: number) => `${listboxId}-option-${String(index)}`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(NONE);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const { suggestions, loading } = useAddressSuggestions(value);

  const showList = open && (suggestions.length > 0 || loading);
  const errorId = error === undefined ? undefined : `${inputId}-error`;

  function choose(suggestion: AddressSuggestion) {
    onSelect(suggestion);
    onChange(suggestion.addressLine1);
    setOpen(false);
    setActive(NONE);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setActive((current) =>
        suggestions.length === 0 ? NONE : (current + 1) % suggestions.length,
      );
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      setActive((current) =>
        suggestions.length === 0 ? NONE : (current <= 0 ? suggestions.length : current) - 1,
      );
      return;
    }
    if (event.key === 'Enter' && open && active >= 0) {
      const picked = suggestions[active];
      if (picked !== undefined) {
        event.preventDefault();
        choose(picked);
      }
      return;
    }
    if (event.key === 'Escape' && showList) {
      event.preventDefault();
      setOpen(false);
      setActive(NONE);
    }
  }

  return (
    <div className={fields['field']}>
      <label className={fields['label']} htmlFor={inputId}>
        {label}
      </label>
      <div className={styles['wrap']}>
        <input
          id={inputId}
          className={fields['input']}
          type="text"
          role="combobox"
          value={value}
          autoComplete={autoComplete}
          aria-expanded={showList}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? optionId(active) : undefined}
          aria-invalid={error === undefined ? undefined : true}
          aria-describedby={errorId}
          onChange={(event) => {
            onChange(event.target.value);
            setOpen(true);
            setActive(NONE);
          }}
          onFocus={() => {
            setOpen(true);
          }}
          onBlur={() => {
            blurTimer.current = setTimeout(() => {
              setOpen(false);
              setActive(NONE);
            }, 0);
          }}
          onKeyDown={onKeyDown}
        />
        {showList ? (
          <div className={styles['listbox']} id={listboxId} role="listbox" aria-label={label}>
            {suggestions.length === 0 ? (
              <div className={styles['status']}>{t('address_autocomplete.searching')}</div>
            ) : (
              suggestions.map((suggestion, index) => (
                // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- WAI-ARIA 1.2 combobox: options are chosen from the input via aria-activedescendant, not individually focusable; pointer click is a convenience and a per-option key handler would be unreachable.
                <div
                  key={suggestion.id}
                  id={optionId(index)}
                  className={`${styles['option'] ?? ''} ${index === active ? (styles['active'] ?? '') : ''}`}
                  role="option"
                  aria-selected={index === active}
                  // Keep focus on the input so the blur race never eats the click.
                  onMouseDown={(event) => {
                    event.preventDefault();
                  }}
                  onMouseEnter={() => {
                    setActive(index);
                  }}
                  onClick={() => {
                    if (blurTimer.current !== undefined) {
                      clearTimeout(blurTimer.current);
                    }
                    choose(suggestion);
                  }}
                >
                  {suggestion.label}
                </div>
              ))
            )}
          </div>
        ) : null}
      </div>
      {error === undefined ? null : (
        <p id={errorId} className={fields['error']} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
