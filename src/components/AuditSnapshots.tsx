// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useCallback, useRef, useState } from 'react';
import { SNAPSHOT_DEFAULT_ATTESTATION } from '../../shared/constants.ts';
import { formatWhen } from '../../shared/date-format.ts';
import { canManageUsers, isFieldAccount } from '../../shared/roles.ts';
import { formatFileSize } from '../../shared/schemas/attachment.ts';
import {
  isSnapshotSigned,
  type PropertySnapshot,
  shortSha256,
  SNAPSHOT_PURPOSE_LABELS,
  SNAPSHOT_PURPOSES,
  snapshotAttestationHref,
  snapshotDownloadHref,
  type SnapshotInput,
  snapshotInputSchema,
  type SnapshotPurpose,
  snapshotSignatureHref,
  snapshotSignoffFieldsSchema,
  type SnapshotVerification,
} from '../../shared/schemas/snapshot.ts';
import { SIGNED_OFF_MARK } from '../../shared/status-marks.ts';
import {
  useCreateSnapshot,
  useDeleteSnapshot,
  useSignOffSnapshot,
  useSnapshots,
  verifySnapshot,
} from '../api/snapshots.ts';
import { useSession } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import { hasInk, signaturePng, type Stroke } from '../photos/signature.ts';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './AuditSnapshots.module.css';
import { SelectField, TextField } from './form/fields.tsx';
import { FormFrame } from './form/FormFrame.tsx';
import { useSubmit } from './form/use-submit.ts';
import { errorsFromApi, type FieldErrors } from './form/validation.ts';
import { Icon } from './Icon.tsx';
import { LockedAction, PlanNote, usePlanFeature } from './PlanFeature.tsx';
import { RemoveSheet } from './RemoveSheet.tsx';
import { Section } from './Section.tsx';
import { Sheet } from './Sheet.tsx';
import signOffStyles from './SignOff.module.css';
import { SignatureCapture, SignerIdentityFields } from './SignOff.tsx';
import { StatusMark } from './StatusMark.tsx';
import type { SignoffMethod } from '../../shared/schemas/signoff.ts';

// Point-in-time sealed property snapshots and client sign-off (SaaS Business).
// Mounted on both the staff PropertyPage (`mode="staff"`) and the client portal
// PortalPropertyPage (`mode="portal"`). In portal mode, plan queries are never
// issued because `/api/organization` is staff-only.

const PURPOSE_OPTIONS = SNAPSHOT_PURPOSES.map((purpose) => ({
  value: purpose,
  label: SNAPSHOT_PURPOSE_LABELS[purpose],
}));

type VerifyState =
  | { readonly kind: 'checking' }
  | { readonly kind: 'done'; readonly result: SnapshotVerification }
  | { readonly kind: 'error' };

function FreezeSnapshotForm({
  propertyId,
  onSaved,
  onCancel,
}: {
  readonly propertyId: string;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}) {
  const create = useCreateSnapshot(propertyId);
  const [label, setLabel] = useState('');
  const [purpose, setPurpose] = useState<SnapshotPurpose>('handover');
  const [notes, setNotes] = useState('');
  const dirty = label !== '' || notes !== '';
  const { errors, submit } = useSubmit<SnapshotInput>(snapshotInputSchema, create);

  return (
    <FormFrame
      onSubmit={() => {
        submit({ label, purpose, notes }, onSaved);
      }}
      onCancel={onCancel}
      submitLabel={t('audit_snapshots.freeze_action')}
      pending={create.isPending}
      errors={errors}
      dirty={dirty}
    >
      <TextField
        label={t('audit_snapshots.label_field')}
        value={label}
        onChange={setLabel}
        error={errors['label']}
        placeholder="Q4 2026 cyber insurance package"
        required
      />
      <SelectField
        label={t('audit_snapshots.purpose_field')}
        value={purpose}
        onChange={(value) => {
          setPurpose(value as SnapshotPurpose);
        }}
        options={PURPOSE_OPTIONS}
      />
      <TextField
        label={t('audit_snapshots.notes_field')}
        value={notes}
        onChange={setNotes}
        error={errors['notes']}
        multiline
      />
    </FormFrame>
  );
}

function SnapshotSignOffForm({
  snapshot,
  onDone,
}: {
  readonly snapshot: PropertySnapshot;
  readonly onDone: () => void;
}) {
  const sign = useSignOffSnapshot();
  const [signerName, setSignerName] = useState('');
  const [signerRole, setSignerRole] = useState('');
  const [signerEmail, setSignerEmail] = useState('');
  const [attestation, setAttestation] = useState<string>(SNAPSHOT_DEFAULT_ATTESTATION);
  const [method, setMethod] = useState<SignoffMethod>('drawn');
  const [strokes, setStrokes] = useState<readonly Stroke[]>([]);
  const [noCanvas, setNoCanvas] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const signing: SignoffMethod = noCanvas ? 'typed' : method;
  const dirty =
    signerName !== '' ||
    signerRole !== '' ||
    signerEmail !== '' ||
    strokes.length > 0 ||
    attestation !== SNAPSHOT_DEFAULT_ATTESTATION;

  const withoutCanvas = useCallback(() => {
    setNoCanvas(true);
  }, []);

  const handleSubmit = async () => {
    const parsed = snapshotSignoffFieldsSchema.safeParse({
      signerName,
      signerRole,
      signerEmail: signerEmail.trim(),
      method: signing,
      attestation,
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const field = String(issue.path[0] ?? '_form');
        next[field] ??= issue.message;
      }
      setErrors(next);
      return;
    }

    let image: Blob | null = null;
    if (signing === 'drawn') {
      const canvas = canvasRef.current;
      if (!hasInk(strokes) || canvas === null) {
        setErrors({ _form: 'Sign on the pad, or type the name instead' });
        return;
      }
      const png = await signaturePng(canvas);
      if (png === null) {
        setErrors({ _form: 'This browser could not keep the drawing; type the name instead' });
        return;
      }
      image = png;
    }

    setErrors({});
    sign.mutate(
      {
        id: snapshot.id,
        signerName: parsed.data.signerName,
        signerRole: parsed.data.signerRole,
        signerEmail: parsed.data.signerEmail,
        method: signing,
        attestation: parsed.data.attestation,
        image,
      },
      {
        onSuccess: onDone,
        onError: (error) => {
          setErrors(errorsFromApi(error));
        },
      },
    );
  };

  return (
    <FormFrame
      submitLabel={t('audit_snapshots.sign_off_action')}
      pending={sign.isPending}
      errors={errors}
      dirty={dirty}
      onSubmit={() => {
        void handleSubmit();
      }}
      onCancel={onDone}
    >
      <p className={signOffStyles['lead']}>{t('audit_snapshots.sign_off_intro')}</p>
      <p className={surfaces['facts']}>
        <code
          className={styles['hash-chip']}
        >{`SHA-256 ${shortSha256(snapshot.archiveSha256)}`}</code>
      </p>
      <SignerIdentityFields
        signerName={signerName}
        onSignerName={setSignerName}
        signerRole={signerRole}
        onSignerRole={setSignerRole}
        errors={errors}
      />
      <TextField
        label={t('audit_snapshots.signer_email')}
        value={signerEmail}
        onChange={setSignerEmail}
        error={errors['signerEmail']}
        inputMode="email"
        autoComplete="email"
      />
      <TextField
        label={t('audit_snapshots.attestation_label')}
        value={attestation}
        onChange={setAttestation}
        error={errors['attestation']}
        multiline
        required
      />
      <SignatureCapture
        signing={signing}
        onMethod={setMethod}
        noCanvas={noCanvas}
        strokes={strokes}
        onStrokes={setStrokes}
        canvasRef={canvasRef}
        onNoCanvas={withoutCanvas}
      />
    </FormFrame>
  );
}

function VerificationBadge({ state }: { readonly state: VerifyState }) {
  if (state.kind === 'checking') {
    return <p className={surfaces['facts']}>{t('audit_snapshots.verify_checking')}</p>;
  }
  if (state.kind === 'error') {
    return (
      <p className={styles['verify-fail']} role="status">
        {t('audit_snapshots.verify_error')}
      </p>
    );
  }
  const { result } = state;
  if (result.verified) {
    return (
      <p className={styles['verify-ok']} role="status">
        <Icon name="check" size="0.95em" />
        <span>{`${t('audit_snapshots.verify_ok')} (${shortSha256(result.expectedSha256)})`}</span>
      </p>
    );
  }
  const detail = result.objectPresent
    ? `${t('audit_snapshots.verify_failed')} (${shortSha256(result.actualSha256 ?? '')})`
    : t('audit_snapshots.verify_missing');
  return (
    <p className={styles['verify-fail']} role="alert">
      <span>{detail}</span>
    </p>
  );
}

function SnapshotCard({
  snapshot,
  canSign,
  canDelete,
  verification,
  onVerify,
  onSignOff,
  onDelete,
}: {
  readonly snapshot: PropertySnapshot;
  readonly canSign: boolean;
  readonly canDelete: boolean;
  readonly verification: VerifyState | undefined;
  readonly onVerify: (id: string) => void;
  readonly onSignOff: (snapshot: PropertySnapshot) => void;
  readonly onDelete: (snapshot: PropertySnapshot) => void;
}) {
  const signed = isSnapshotSigned(snapshot);
  const { signoff } = snapshot;
  const filesLabel = snapshot.fileCount === 1 ? '1 file' : `${String(snapshot.fileCount)} files`;

  return (
    <li className={styles['card']}>
      <div className={styles['header']}>
        <p className={styles['title']}>{snapshot.label}</p>
        <span className={`${surfaces['pill'] ?? ''} ${surfaces['pill-quiet'] ?? ''}`}>
          {SNAPSHOT_PURPOSE_LABELS[snapshot.purpose]}
        </span>
        {signed ? (
          <StatusMark mark={SIGNED_OFF_MARK} as="chip" />
        ) : (
          <span className={`${surfaces['pill'] ?? ''} ${surfaces['pill-quiet'] ?? ''}`}>
            {t('audit_snapshots.awaiting_signoff')}
          </span>
        )}
      </div>
      <p className={`${surfaces['facts'] ?? ''} ${surfaces['dotted'] ?? ''}`}>
        <span>{formatWhen(snapshot.capturedAt)}</span>
        <span>{`${filesLabel} · ${formatFileSize(snapshot.sizeBytes)}`}</span>
        <code className={surfaces['code']} title={snapshot.archiveSha256}>
          {shortSha256(snapshot.archiveSha256)}
        </code>
      </p>
      {snapshot.notes === '' ? null : <p className={styles['notes']}>{snapshot.notes}</p>}
      {signoff === null ? null : (
        <div className={styles['signoff-box']}>
          <span>
            {signoff.signerRole === ''
              ? signoff.signerName
              : `${signoff.signerName} (${signoff.signerRole})`}
          </span>
          <span className={`${surfaces['facts'] ?? ''} ${surfaces['dotted'] ?? ''}`}>
            <span>{formatWhen(signoff.signedAt)}</span>
            <span>
              {signoff.signedVia === 'portal'
                ? t('audit_snapshots.channel_portal')
                : t('audit_snapshots.channel_staff')}
            </span>
            <code className={styles['hash-chip']}>
              {`SHA-256 ${shortSha256(signoff.signedSha256)}`}
            </code>
          </span>
          {signoff.method === 'drawn' && signoff.hasImage ? (
            <img
              className={styles['sig-thumb']}
              src={snapshotSignatureHref(snapshot.id)}
              alt={`Signature of ${signoff.signerName}`}
            />
          ) : null}
        </div>
      )}
      {verification === undefined ? null : <VerificationBadge state={verification} />}
      <div className={styles['actions']}>
        <a
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          href={snapshotDownloadHref(snapshot.id)}
          download
        >
          <Icon name="download" size="1em" />
          <span>{t('audit_snapshots.download_zip')}</span>
        </a>
        <a
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          href={snapshotAttestationHref(snapshot.id)}
          target="_blank"
          rel="noopener noreferrer"
        >
          <Icon name="file-text" size="1em" />
          <span>{t('audit_snapshots.attestation_link')}</span>
        </a>
        <button
          className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          disabled={verification?.kind === 'checking'}
          onClick={() => {
            onVerify(snapshot.id);
          }}
        >
          <Icon name="shield" size="1em" />
          <span>{t('audit_snapshots.verify_action')}</span>
        </button>
        {!signed && canSign ? (
          <button
            className={`${buttons['primary'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            onClick={() => {
              onSignOff(snapshot);
            }}
          >
            <Icon name="pencil" size="1em" />
            <span>{t('audit_snapshots.sign_off_action')}</span>
          </button>
        ) : null}
        {!signed && canDelete ? (
          <button
            className={`${buttons['danger'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            aria-label={`Delete snapshot ${snapshot.label}`}
            onClick={() => {
              onDelete(snapshot);
            }}
          >
            {t('audit_snapshots.delete')}
          </button>
        ) : null}
      </div>
    </li>
  );
}

interface AuditSnapshotsProps {
  readonly propertyId: string;
  readonly mode: 'staff' | 'portal';
}

function SnapshotBody({
  propertyId,
  mode,
  canFreeze,
  planIncluded,
  canSign,
  canDelete,
  showPlanNote,
}: {
  readonly propertyId: string;
  readonly mode: 'staff' | 'portal';
  readonly canFreeze: boolean;
  readonly planIncluded: boolean;
  readonly canSign: boolean;
  readonly canDelete: boolean;
  readonly showPlanNote: boolean;
}) {
  const snapshots = useSnapshots(propertyId);
  const remove = useDeleteSnapshot();
  const [signing, setSigning] = useState<PropertySnapshot | null>(null);
  const [deleting, setDeleting] = useState<PropertySnapshot | null>(null);
  const [checks, setChecks] = useState<Readonly<Record<string, VerifyState>>>({});

  const handleVerify = (id: string) => {
    setChecks((prev) => ({ ...prev, [id]: { kind: 'checking' } }));
    verifySnapshot(id).then(
      (result) => {
        setChecks((prev) => ({ ...prev, [id]: { kind: 'done', result } }));
      },
      () => {
        setChecks((prev) => ({ ...prev, [id]: { kind: 'error' } }));
      },
    );
  };

  // A customer cannot make one, so the portal says nothing until one is shared.
  if (mode === 'portal' && snapshots.data?.snapshots.length === 0) {
    return null;
  }
  const freezeText = t('audit_snapshots.freeze_action');
  return (
    <Section
      title={t('audit_snapshots.heading')}
      count={snapshots.data?.snapshots.length}
      addLabel={canFreeze && planIncluded ? freezeText : undefined}
      addForm={
        canFreeze && planIncluded
          ? (close) => (
              <FreezeSnapshotForm propertyId={propertyId} onSaved={close} onCancel={close} />
            )
          : undefined
      }
      actions={
        canFreeze && !planIncluded ? (
          <LockedAction label={freezeText} feature="audit_snapshots" />
        ) : undefined
      }
    >
      {showPlanNote ? <PlanNote feature="audit_snapshots" /> : null}
      <p className={styles['intro']}>
        {mode === 'portal' ? t('audit_snapshots.intro_portal') : t('audit_snapshots.intro_staff')}
      </p>
      <QueryState
        query={snapshots}
        what="audit snapshots"
        render={({ snapshots: list }) =>
          list.length === 0 ? (
            <div className={surfaces['empty']}>
              <Icon name="shield" size="1.5rem" />
              <p>{t('audit_snapshots.empty_staff')}</p>
            </div>
          ) : (
            <ul className={styles['list']} aria-label={t('audit_snapshots.list_label')}>
              {list.map((entry) => (
                <SnapshotCard
                  key={entry.id}
                  snapshot={entry}
                  canSign={canSign}
                  canDelete={canDelete}
                  verification={checks[entry.id]}
                  onVerify={handleVerify}
                  onSignOff={setSigning}
                  onDelete={setDeleting}
                />
              ))}
            </ul>
          )
        }
      />
      {signing === null ? null : (
        <Sheet
          title={`${t('audit_snapshots.sign_off_action')} — ${signing.label}`}
          onClose={() => {
            setSigning(null);
          }}
        >
          <SnapshotSignOffForm
            snapshot={signing}
            onDone={() => {
              setSigning(null);
            }}
          />
        </Sheet>
      )}
      {deleting === null ? null : (
        <RemoveSheet
          title={`Delete snapshot “${deleting.label}”?`}
          verb="Delete"
          pendingLabel="Deleting…"
          id={deleting.id}
          mutation={remove}
          onClose={() => {
            setDeleting(null);
          }}
        >
          <p className={confirm['text']}>{t('audit_snapshots.delete_warning')}</p>
        </RemoveSheet>
      )}
    </Section>
  );
}

function StaffAuditSnapshots({ propertyId }: { readonly propertyId: string }) {
  const session = useSession();
  const plan = usePlanFeature('audit_snapshots');
  const role = session.data?.role;
  const manages = role !== undefined && canManageUsers(role);
  const canSign = role !== undefined && !isFieldAccount(role);
  return (
    <SnapshotBody
      propertyId={propertyId}
      mode="staff"
      canFreeze={manages}
      planIncluded={plan.included}
      canSign={canSign}
      canDelete={manages}
      showPlanNote={manages}
    />
  );
}

export function AuditSnapshots({ propertyId, mode }: AuditSnapshotsProps) {
  if (mode === 'portal') {
    return (
      <SnapshotBody
        propertyId={propertyId}
        mode="portal"
        canFreeze={false}
        planIncluded={false}
        canSign
        canDelete={false}
        showPlanNote={false}
      />
    );
  }
  return <StaffAuditSnapshots propertyId={propertyId} />;
}
