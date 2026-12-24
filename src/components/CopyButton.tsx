// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useState } from 'react';
import { COPIED_FOR_MS } from '../constants.ts';
import buttons from '../styles/buttons.module.css';
import { Icon } from './Icon.tsx';
import { useToast } from './Toast.tsx';

interface CopyButtonProps {
  /** What is copied, for the accessible name ("Copy Password"). */
  readonly label: string;
  readonly value: string;
  readonly className?: string | undefined;
}

/** Puts `value` on the clipboard and says "Copied" for a moment. */
export function CopyButton({ label, value, className }: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const { notify } = useToast();
  const copy = async () => {
    setCopied(false);
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      notify(`${label} copied.`);
    } catch {
      // Clipboard errors may include the attempted value; never repeat them.
      notify('Could not copy. Select the value and copy it manually.', 'error');
    }
  };
  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = setTimeout(() => {
      setCopied(false);
    }, COPIED_FOR_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [copied]);
  return (
    <button
      className={className ?? `${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''}`}
      type="button"
      aria-label={`Copy ${label}`}
      onClick={() => {
        void copy();
      }}
    >
      <Icon name={copied ? 'check' : 'copy'} />
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}
