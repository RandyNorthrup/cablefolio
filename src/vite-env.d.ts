// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// CSS Modules are typed by vite/client as `{ readonly [key: string]: string }`.
// This file exists so editors that do not read tsconfig `types` still resolve
// the Vite client types for `*.module.css` and `import.meta.env`.
/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The deployment's name, wrangler.jsonc `vars.APP_NAME`, written in at build (src/app-name.ts). */
  readonly APP_NAME?: string;
}

// The Barcode Detection API, which the scan sheet reads equipment labels
// with (src/scan/). TypeScript's DOM library does not describe it because
// it is not on every engine: Chrome and Android WebView have it, Safari
// only from 17 and only for an installed site, Firefox not at all. It is
// declared here as an optional property of `window` so the code can ask
// whether it exists without a cast, and say so in words when it does not.

interface DetectedBarcode {
  /** The text the code carries: a serial, a MAC, or one of this app's URLs. */
  readonly rawValue: string;
  readonly format: string;
}

interface BarcodeDetectorOptions {
  readonly formats?: readonly string[];
}

interface BarcodeDetectorLike {
  detect: (source: CanvasImageSource) => Promise<DetectedBarcode[]>;
}

type BarcodeDetectorConstructor = new (options?: BarcodeDetectorOptions) => BarcodeDetectorLike;

interface Window {
  readonly BarcodeDetector?: BarcodeDetectorConstructor;
}
