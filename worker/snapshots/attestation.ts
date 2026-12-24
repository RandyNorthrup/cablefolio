// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { formatFileSize } from '../../shared/schemas/attachment.ts';
import { type PropertySnapshot, SNAPSHOT_PURPOSE_LABELS } from '../../shared/schemas/snapshot.ts';
import { escapeHtml } from '../report/escape.ts';
import { formatGeneratedAt, type ReportBranding } from '../report/html.ts';
import { REPORT_PALETTE } from '../report/page.ts';

// Printable, script-free HTML attestation certificate for a point-in-time
// sealed property snapshot (SaaS Business tier). Served under `REPORT_CSP`
// (inline styles + data: images only, zero scripts, zero network) so auditors
// and cyber-insurers can save, print to PDF, and independently verify every
// SHA-256 digest in the downloaded ZIP archive.

const EXCLUSION_DESCRIPTIONS: Readonly<Record<string, string>> = {
  device_credentials:
    'Device admin logins, SSH keys, and passwords (encrypted ciphertext never exported)',
  vault_secrets: 'Client credential vault entries',
  property_access_codes: 'Property alarm, gate, and lockbox codes',
  internal_staff_notes: 'Internal technician notes and site-entry directions',
  vendor_invoices: 'Vendor invoices and cost-only attachments',
};

const ATTESTATION_STYLE = `${REPORT_PALETTE}
  * { box-sizing: border-box; }
  html { background: var(--page); }
  body {
    margin: 0 auto;
    max-width: 56rem;
    padding: 28px 20px 48px;
    font: 15px/1.55 system-ui, -apple-system, 'Segoe UI', sans-serif;
    color: var(--text);
    background: var(--page);
  }
  .sheet {
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 10px;
    padding: 32px;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    padding-bottom: 18px;
    border-bottom: 2px solid var(--line);
    margin-bottom: 22px;
  }
  .brand-logo { max-height: 44px; max-width: 180px; display: block; margin-bottom: 8px; }
  .eyebrow {
    margin: 0 0 4px;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--muted);
  }
  h1 { margin: 0 0 6px; font-size: 24px; line-height: 1.25; }
  h2 {
    margin: 26px 0 10px;
    font-size: 15px;
    font-weight: 700;
    letter-spacing: 0.02em;
    text-transform: uppercase;
    color: var(--muted);
    border-bottom: 1px solid var(--line);
    padding-bottom: 5px;
  }
  .sub { margin: 0; color: var(--muted); font-size: 14px; }
  .badges { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .pill {
    display: inline-block;
    padding: 4px 10px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 600;
    border: 1px solid var(--line);
    background: var(--fill);
    color: var(--text);
  }
  .pill-ok { background: var(--soft); color: var(--text); border-color: var(--ok); }
  .pill-pending { background: var(--warn-bg); color: var(--text); border-color: var(--warn); }
  .pill-warn { background: var(--danger-bg); color: var(--text); border-color: var(--danger); }
  .meta-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
    gap: 12px 18px;
    margin: 0;
  }
  .meta-grid div {
    background: var(--soft);
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 10px 12px;
  }
  .meta-grid dt { font-size: 12px; color: var(--muted); margin: 0 0 2px; }
  .meta-grid dd { margin: 0; font-weight: 600; word-break: break-word; }
  .digest-box {
    margin-top: 14px;
    padding: 12px 14px;
    background: var(--soft);
    border: 1px solid var(--line);
    border-radius: 6px;
  }
  .digest-label { font-size: 12px; color: var(--muted); margin: 0 0 4px; font-weight: 600; }
  code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 12.5px;
    word-break: break-all;
  }
  .notes {
    margin: 12px 0 0;
    padding: 10px 14px;
    border-left: 3px solid var(--info);
    background: var(--soft);
  }
  .signoff-card {
    padding: 16px 18px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--soft);
  }
  .signoff-card.signed { border-color: var(--ok); }
  .attestation-quote {
    margin: 10px 0 14px;
    padding: 10px 14px;
    border-left: 3px solid var(--ok);
    background: var(--bg);
    font-style: italic;
  }
  .sig-image-wrap {
    margin: 12px 0;
    padding: 10px;
    background: var(--tile);
    border: 1px solid var(--line);
    border-radius: 6px;
    display: inline-block;
  }
  .sig-image { max-height: 96px; max-width: 320px; display: block; }
  .sig-typed {
    margin: 10px 0;
    font: italic 22px/1.3 Georgia, 'Times New Roman', serif;
    color: var(--text);
  }
  .counts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .counts li {
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 8px 10px;
    background: var(--soft);
    text-align: center;
  }
  .counts strong { display: block; font-size: 18px; line-height: 1.2; }
  .counts span { font-size: 12px; color: var(--muted); }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
    margin-top: 8px;
  }
  th, td {
    text-align: left;
    padding: 7px 8px;
    border-bottom: 1px solid var(--line);
    vertical-align: top;
  }
  th {
    background: var(--fill);
    font-size: 12px;
    font-weight: 700;
    color: var(--muted);
  }
  td.num, th.num { text-align: right; white-space: nowrap; }
  ul.exclusions { margin: 8px 0 0; padding-left: 20px; }
  ul.exclusions li { margin: 3px 0; font-size: 13.5px; color: var(--muted); }
  .foot {
    margin-top: 28px;
    padding-top: 12px;
    border-top: 1px solid var(--line);
    font-size: 12px;
    color: var(--faint);
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 8px;
  }
  .hint { font-size: 13px; color: var(--muted); margin: 6px 0 0; }
  @media print {
    html, body { background: #fff; padding: 0; max-width: none; }
    .sheet { border: 0; border-radius: 0; padding: 0; }
    tr { break-inside: avoid; }
    .signoff-card { break-inside: avoid; }
  }
`;

function renderSignoffBlock(snapshot: PropertySnapshot, signatureDataUri: string): string {
  const { signoff } = snapshot;
  if (signoff === null) {
    return `<div class="signoff-card">
      <p><span class="pill pill-pending">Awaiting client sign-off</span></p>
      <p class="hint">This archive is sealed by its SHA-256 digest above, but no client representative has signed it yet. Until signed off, a manager may remove it; once signed, it is locked against deletion.</p>
    </div>`;
  }
  const bound = signoff.signedSha256 === snapshot.archiveSha256;
  const viaLabel =
    signoff.signedVia === 'portal' ? 'Signed directly in Client Portal' : 'Recorded by staff';
  const roleSuffix = signoff.signerRole === '' ? '' : ` — ${escapeHtml(signoff.signerRole)}`;
  const emailRow =
    signoff.signerEmail === ''
      ? ''
      : `<div><dt>Signer email</dt><dd>${escapeHtml(signoff.signerEmail)}</dd></div>`;
  const sigVisual =
    signoff.method === 'drawn' && signatureDataUri !== ''
      ? `<div class="sig-image-wrap"><img class="sig-image" src="${escapeHtml(signatureDataUri)}" alt="Drawn signature of ${escapeHtml(signoff.signerName)}"></div>`
      : `<p class="sig-typed">${escapeHtml(signoff.signerName)}</p><p class="hint">Typed signature</p>`;
  const bindingBadge = bound
    ? '<span class="pill pill-ok">Signature bound to archive SHA-256</span>'
    : '<span class="pill pill-warn">Warning: signed digest differs from archive SHA-256</span>';

  return `<div class="signoff-card signed">
    <div class="badges">
      <span class="pill pill-ok">Signed off</span>
      ${bindingBadge}
    </div>
    <blockquote class="attestation-quote">“${escapeHtml(signoff.attestation)}”</blockquote>
    ${sigVisual}
    <dl class="meta-grid">
      <div><dt>Signed by</dt><dd>${escapeHtml(signoff.signerName)}${roleSuffix}</dd></div>
      ${emailRow}
      <div><dt>Signed at (UTC)</dt><dd>${escapeHtml(formatGeneratedAt(signoff.signedAt))}</dd></div>
      <div><dt>Channel</dt><dd>${escapeHtml(viaLabel)}</dd></div>
      <div><dt>Account</dt><dd>${escapeHtml(signoff.signedByUsername)}</dd></div>
      <div><dt>Method</dt><dd>${signoff.method === 'drawn' ? 'Drawn' : 'Typed'}</dd></div>
    </dl>
    <div class="digest-box">
      <p class="digest-label">Signed SHA-256 digest (locked at sign-off)</p>
      <code>${escapeHtml(signoff.signedSha256)}</code>
    </div>
  </div>`;
}

/** Build the standalone, script-free HTML attestation certificate for a sealed snapshot. */
export function renderAttestationHtml(
  snapshot: PropertySnapshot,
  appName: string,
  branding: ReportBranding,
  signatureDataUri: string,
): string {
  const { manifest } = snapshot;
  const company = branding.company === '' ? manifest.organizationName : branding.company;
  const logoHtml =
    branding.logoDataUri === ''
      ? ''
      : `<img class="brand-logo" src="${escapeHtml(branding.logoDataUri)}" alt="${escapeHtml(company)}">`;
  const purposeLabel = SNAPSHOT_PURPOSE_LABELS[snapshot.purpose];
  const statusPill =
    snapshot.signoff === null
      ? '<span class="pill pill-pending">Unsigned</span>'
      : '<span class="pill pill-ok">Signed &amp; locked</span>';
  const notesHtml =
    snapshot.notes === ''
      ? ''
      : `<p class="notes"><strong>Snapshot notes:</strong> ${escapeHtml(snapshot.notes)}</p>`;
  const pdfNoteHtml = manifest.pdfIncluded
    ? '<p class="hint"><strong>PDF report:</strong> Included as <code>As-built-report.pdf</code> inside the ZIP archive.</p>'
    : `<p class="hint"><strong>PDF report:</strong> Not included (${escapeHtml(manifest.pdfNote === '' ? 'PDF renderer was unavailable when this snapshot was sealed' : manifest.pdfNote)}). Full HTML and Word (DOCX) as-built reports are included.</p>`;

  const countItems: readonly (readonly [string, number])[] = [
    ['Rooms', manifest.counts.rooms],
    ['Racks', manifest.counts.racks],
    ['Devices', manifest.counts.items],
    ['Cable runs', manifest.counts.drops],
    ['Links', manifest.counts.connections],
    ['Checklists', manifest.counts.checklists],
    ['Sign-offs', manifest.counts.signoffs],
    ['Photos', manifest.counts.photos],
  ];
  const countsHtml = countItems
    .map(
      ([label, value]) =>
        `<li><strong>${String(value)}</strong><span>${escapeHtml(label)}</span></li>`,
    )
    .join('');

  const filesHtml = manifest.files
    .map(
      (entry) => `<tr>
        <td><code>${escapeHtml(entry.path)}</code></td>
        <td class="num">${escapeHtml(formatFileSize(entry.sizeBytes))}</td>
        <td><code>${escapeHtml(entry.sha256)}</code></td>
      </tr>`,
    )
    .join('');

  const exclusionsHtml = manifest.exclusions
    .map((key) => `<li>${escapeHtml(EXCLUSION_DESCRIPTIONS[key] ?? key)}</li>`)
    .join('');

  const creator =
    snapshot.createdByDisplayName === ''
      ? snapshot.createdByUsername
      : `${snapshot.createdByDisplayName} (${snapshot.createdByUsername})`;
  const footerNote = branding.footer === '' ? appName : `${branding.footer} · ${appName}`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>Attestation — ${escapeHtml(snapshot.label)} · ${escapeHtml(manifest.propertyName)}</title>
  <style>${ATTESTATION_STYLE}</style>
</head>
<body>
  <main class="sheet">
    <header class="head">
      <div>
        ${logoHtml}
        <p class="eyebrow">Point-in-time documentation attestation</p>
        <h1>${escapeHtml(snapshot.label)}</h1>
        <p class="sub">${escapeHtml(manifest.clientName)} — ${escapeHtml(manifest.propertyName)}</p>
      </div>
      <div class="badges">
        <span class="pill">${escapeHtml(purposeLabel)}</span>
        ${statusPill}
      </div>
    </header>

    <section aria-labelledby="seal-heading">
      <h2 id="seal-heading">Archive seal</h2>
      <dl class="meta-grid">
        <div><dt>Snapshot ID</dt><dd><code>${escapeHtml(snapshot.id)}</code></dd></div>
        <div><dt>Organization</dt><dd>${escapeHtml(company)}</dd></div>
        <div><dt>Captured at (UTC)</dt><dd>${escapeHtml(formatGeneratedAt(snapshot.capturedAt))}</dd></div>
        <div><dt>Sealed by</dt><dd>${escapeHtml(creator)}</dd></div>
        <div><dt>Archive size</dt><dd>${escapeHtml(formatFileSize(snapshot.sizeBytes))}</dd></div>
        <div><dt>Files in archive</dt><dd>${String(snapshot.fileCount)}</dd></div>
      </dl>
      <div class="digest-box">
        <p class="digest-label">ZIP archive SHA-256 digest</p>
        <code>${escapeHtml(snapshot.archiveSha256)}</code>
      </div>
      <p class="hint">Verify locally with <code>sha256sum &lt;archive.zip&gt;</code> (Linux/macOS) or <code>Get-FileHash -Algorithm SHA256 &lt;archive.zip&gt;</code> (PowerShell) and compare against the digest above.</p>
      ${notesHtml}
      ${pdfNoteHtml}
    </section>

    <section aria-labelledby="signoff-heading">
      <h2 id="signoff-heading">Client sign-off</h2>
      ${renderSignoffBlock(snapshot, signatureDataUri)}
    </section>

    <section aria-labelledby="scope-heading">
      <h2 id="scope-heading">Documented scope at capture</h2>
      <ul class="counts">${countsHtml}</ul>
    </section>

    <section aria-labelledby="files-heading">
      <h2 id="files-heading">Archive manifest (${String(manifest.files.length)} sealed entries)</h2>
      <p class="hint"><code>manifest.json</code> itself is included inside the ZIP and excluded from this recursive file list to keep hashes acyclic.</p>
      <table>
        <thead>
          <tr>
            <th>File path</th>
            <th class="num">Size</th>
            <th>SHA-256 digest</th>
          </tr>
        </thead>
        <tbody>${filesHtml}</tbody>
      </table>
    </section>

    <section aria-labelledby="exclusions-heading">
      <h2 id="exclusions-heading">Explicit exclusions (client-safe scope)</h2>
      <p class="hint">Sealed snapshots use the client-audience report scope so archives can be shared directly with external auditors and cyber-insurers without exposing secrets:</p>
      <ul class="exclusions">${exclusionsHtml}</ul>
    </section>

    <footer class="foot">
      <span>${escapeHtml(footerNote)}</span>
      <span>Manifest schema v${String(manifest.schemaVersion)}</span>
    </footer>
  </main>
</body>
</html>`;
}
