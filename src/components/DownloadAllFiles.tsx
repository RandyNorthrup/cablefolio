// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { FILES_ZIP_MAX_BYTES, FILES_ZIP_MAX_FILES } from '../../shared/constants.ts';
import { plural } from '../../shared/plural.ts';
import { formatFileSize } from '../../shared/schemas/attachment.ts';
import { filesZipHref, usePropertyFiles } from '../api/attachments.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import styles from './DownloadAllFiles.module.css';
import { Icon } from './Icon.tsx';

// "Download all" on a property's photos and files: every current photo and file
// under the property — its rooms, racks, devices, and runs too — as one zip,
// foldered as the map nests them. It is a plain link, so the browser streams
// the archive to disk with the session cookie along rather than holding it in
// the page. The control says how big the zip will be; one past the ceiling says
// so instead of offering a download the Worker would refuse; with nothing to
// download, or no signal, it is not shown.

export function DownloadAllFiles({ propertyId }: { readonly propertyId: string }) {
  const files = usePropertyFiles(propertyId);
  if (files.data === undefined) {
    return null;
  }
  const count = files.data.photos + files.data.files;
  if (count === 0) {
    return null;
  }
  const what = `${plural(count, 'file', 'files')}, ${formatFileSize(files.data.bytes)}`;
  if (count > FILES_ZIP_MAX_FILES || files.data.bytes > FILES_ZIP_MAX_BYTES) {
    return (
      <span className={styles['too-large']}>
        {t('download_all_files.too_large_for_one_zip')}
        {what}
        {t('download_all_files.at_most')} {String(FILES_ZIP_MAX_FILES)}{' '}
        {t('download_all_files.files')} {formatFileSize(FILES_ZIP_MAX_BYTES)})
      </span>
    );
  }
  return (
    <a
      className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
      href={filesZipHref(propertyId)}
      download
      aria-label={`Download all photos and files: ${what}`}
      data-tooltip={`Every photo and file of this property as one zip: ${what}`}
    >
      <Icon name="download" />
      <span>{t('download_all_files.download_all')}</span>
    </a>
  );
}
