// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useSheetHistory } from '../hooks/use-sheet-history.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import { Icon } from './Icon.tsx';
import { InsideSection } from './inside-section.ts';
import styles from './Sheet.module.css';

interface SheetProps {
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  /** Wider panel on desktop for tables and galleries. */
  readonly wide?: boolean;
  /**
   * A dialog centered near the top of a wide screen rather than a column at
   * its edge: for a short task that is not about the page behind it (the
   * command palette), where a column 34rem wide at the far right of a 3440px
   * monitor put it a long way from where the eye was. A phone still gets the
   * full-width sheet.
   */
  readonly centred?: boolean;
  /** Focus this element on open instead of the close button. */
  readonly initialFocus?: 'close' | 'first-field';
  /** Unsaved edits inside: closing asks first. Forms inside report this themselves. */
  readonly dirty?: boolean;
}

const FOCUSABLE = 'input, select, textarea, button, [href], [tabindex]:not([tabindex="-1"])';
/** The same list, scoped to the sheet's body (below the header). */
const BODY_FOCUSABLE = FOCUSABLE.split(', ')
  .map((selector) => `[data-sheet-body] ${selector}`)
  .join(', ');

/** How a form inside a sheet tells the sheet it holds unsaved edits. */
const SheetDirtyContext = createContext<((dirty: boolean) => void) | null>(null);

/** Reports a form's unsaved edits to the sheet around it; nothing to do outside one. */
export function useReportDirty(dirty: boolean): void {
  const report = useContext(SheetDirtyContext);
  useEffect(() => {
    if (report === null) {
      return;
    }
    report(dirty);
    return () => {
      report(false);
    };
  }, [report, dirty]);
}

/**
 * A slide-out side panel from the right edge: full height, the whole width of a
 * phone, a column beside the page on wider screens (or, `centered`, a dialog in
 * the middle of a wide one). Every form, confirm, viewer, port detail, and the
 * command palette opens in one. Traps focus by moving it in on open and back on
 * close, closes on Escape, a tap on the dimmed page, or the phone's back
 * button, and locks the page from scrolling behind it. With unsaved edits
 * inside, closing asks first.
 */
export function Sheet({
  title,
  onClose,
  children,
  wide = false,
  centred = false,
  initialFocus = 'close',
  dirty = false,
}: SheetProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const [reportedDirty, setReportedDirty] = useState(false);
  const [asking, setAsking] = useState(false);
  const unsaved = dirty || reportedDirty;

  // Escape, the scrim, the close button, and Back all come through here.
  const requestClose = useCallback((): boolean => {
    if (unsaved) {
      setAsking(true);
      return false;
    }
    onClose();
    return true;
  }, [unsaved, onClose]);

  useSheetHistory(requestClose);

  useEffect(() => {
    const previous = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const target =
      initialFocus === 'first-field'
        ? panelRef.current?.querySelector<HTMLElement>(BODY_FOCUSABLE)
        : null;
    (target ?? closeRef.current)?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      if (previous instanceof HTMLElement) {
        previous.focus();
      }
    };
  }, [initialFocus]);

  // The safe answer takes focus, so Enter keeps the edits rather than losing them.
  useEffect(() => {
    if (asking) {
      keepRef.current?.focus();
    }
  }, [asking]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (asking) {
          setAsking(false);
        } else {
          requestClose();
        }
      }
      if (event.key === 'Tab' && panelRef.current !== null) {
        const focusable = [...panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
          (element) => !element.hasAttribute('disabled'),
        );
        const first = focusable[0];
        const last = focusable.at(-1);
        if (first === undefined || last === undefined) {
          return;
        }
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [asking, requestClose]);

  // Portal to the document body: the panel must span the viewport, but an
  // ancestor with backdrop-filter/filter/transform (the sticky app header)
  // becomes the containing block for position:fixed, which would clip the
  // panel to that ancestor's box. Rendering at the body escapes it.
  return createPortal(
    <div className={styles['backdrop']} data-centred={centred ? '' : undefined}>
      <button
        className={styles['scrim']}
        type="button"
        tabIndex={-1}
        aria-label={t('sheet.dismiss')}
        // The scrim is the whole page around the panel, not a control to
        // point at: without this, resting the pointer anywhere outside the
        // panel showed a "Dismiss" tooltip at the top of the screen.
        data-tooltip=""
        onClick={requestClose}
      />
      <div
        ref={panelRef}
        className={[styles['panel'], wide ? styles['wide'] : '', centred ? styles['centred'] : '']
          .filter((name) => name !== undefined && name !== '')
          .join(' ')}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className={styles['header']}>
          <h2 id={titleId} className={styles['title']}>
            {title}
          </h2>
          <button
            ref={closeRef}
            className={`${buttons['ghost'] ?? ''} ${buttons['icon'] ?? ''}`}
            type="button"
            aria-label={t('service_history.close')}
            onClick={requestClose}
          >
            <Icon name="x" />
          </button>
        </div>
        {asking ? (
          <div className={styles['unsaved']} role="alert">
            <p className={styles['unsaved-text']}>{t('sheet.you_have_unsaved_changes')}</p>
            <div className={styles['unsaved-buttons']}>
              <button className={buttons['danger-filled']} type="button" onClick={onClose}>
                {t('sheet.discard')}
              </button>
              <button
                ref={keepRef}
                className={buttons['secondary']}
                type="button"
                onClick={() => {
                  setAsking(false);
                }}
              >
                {t('sheet.keep_editing')}
              </button>
            </div>
          </div>
        ) : null}
        <div className={styles['body']} data-sheet-body="">
          <SheetDirtyContext value={setReportedDirty}>
            <InsideSection value={false}>{children}</InsideSection>
          </SheetDirtyContext>
        </div>
      </div>
    </div>,
    document.body,
  );
}
