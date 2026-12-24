// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link } from 'wouter';
import { APP_NAME } from '../app-name.ts';
import { Icon } from './Icon.tsx';

/**
 * The product's mark and name, leading home: the first thing in the portal's
 * bar and in the bar of the app's pages about itself. Each frame sizes it with
 * its own class.
 */
export function BrandLink({ className }: { readonly className: string | undefined }) {
  return (
    <Link className={className} href="/">
      <Icon name="layers" size="1.1rem" />
      <span>{APP_NAME}</span>
    </Link>
  );
}
