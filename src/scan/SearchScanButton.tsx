// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { lazy, Suspense, useState } from 'react';
import { useLocation } from 'wouter';
import { Icon } from '../components/Icon.tsx';
import { StatusMessage } from '../components/StatusMessage.tsx';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import { deliverScanToAudit } from './audit-hook.ts';
import { nodeAtPath, nodePathFromScan } from './node-url.ts';
import styles from './SearchScanButton.module.css';

// Scan-to-find, beside the header search box on a phone. A QR label on a rack
// or a wall plate carries this app's URL for that node, so pointing the camera
// at one opens its page; a code that is not one of ours is searched for as
// text, which is what the search box would have done with it anyway. The same
// sheet reads a label's printed text, asking first about the property of the
// page it was opened on, and an NFC tag where the phone can; what either finds
// goes through the same check.

const ScanSheet = lazy(async () => {
  const module = await import('./ScanSheet.tsx');
  return { default: module.ScanSheet };
});

export function SearchScanButton() {
  const [location, navigate] = useLocation();
  const [scanning, setScanning] = useState(false);
  return (
    <>
      <button
        className={`${buttons['ghost'] ?? ''} ${buttons['icon'] ?? ''} ${styles['button'] ?? ''}`}
        type="button"
        aria-label={t('search_scan_button.scan_a_code')}
        // The glyph alone says "camera", not what the camera is for; the
        // tooltip tells a pointer what the name already tells a screen reader.
        data-tooltip="Scan a code"
        onClick={() => {
          setScanning(true);
        }}
      >
        <Icon name="camera" />
      </button>
      {scanning ? (
        <Suspense fallback={<StatusMessage>{t('fields.loading_the_camera')}</StatusMessage>}>
          <ScanSheet
            title={t('search_scan_button.scan_a_code')}
            label={t('second_factor.code')}
            purpose={{ kind: 'find', at: nodeAtPath(location) }}
            onUse={(value) => {
              setScanning(false);
              const path = nodePathFromScan(value, window.location.origin);
              // An open audit walk takes a node of its property as "seen" — a
              // label read or a tag tapped from the header counts the same as
              // one read on the audit page itself.
              if (path !== null && deliverScanToAudit(path)) {
                return;
              }
              navigate(path ?? `/search?q=${encodeURIComponent(value)}`);
            }}
            onClose={() => {
              setScanning(false);
            }}
          />
        </Suspense>
      ) : null}
    </>
  );
}
