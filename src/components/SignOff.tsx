// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { formatWhen } from '../../shared/date-format.ts';
import { canManageUsers } from '../../shared/roles.ts';
import {
  reopenedByName,
  reopenInputSchema,
  type Signoff,
  signatureImageHref,
  signerNameSchema,
  signerRoleSchema,
  signerText,
  signoffLine,
  type SignoffMethod,
  standingSignoff,
} from '../../shared/schemas/signoff.ts';
import { SIGNED_OFF_MARK } from '../../shared/status-marks.ts';
import { type SignoffTarget, useReopenSignoff, useSignOff } from '../api/signoffs.ts';
import { useSession } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { normalisedPoint } from '../photos/annotate.ts';
import {
  hasInk,
  paintSignature,
  SIGNATURE_SIZE,
  signaturePng,
  type Stroke,
} from '../photos/signature.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import fields from './form/fields.module.css';
import { TextField } from './form/fields.tsx';
import { FormFrame } from './form/FormFrame.tsx';
import { useDirty } from './form/use-dirty.ts';
import { useSubmit } from './form/use-submit.ts';
import { errorsFromApi, type FieldErrors } from './form/validation.ts';
import { Icon } from './Icon.tsx';
import { SectionAction } from './Section.tsx';
import { SegmentedControl } from './SegmentedControl.tsx';
import { Sheet } from './Sheet.tsx';
import styles from './SignOff.module.css';
import { StatusMark } from './StatusMark.tsx';
import { StatusMessage } from './StatusMessage.tsx';

// The customer's sign-off on a checklist or a work order. Until someone signs,
// the section offers "Sign off": the signer's name and role, and a signature
// drawn on the pad with a finger or a mouse — or, where drawing is not possible
// (a keyboard, a screen reader, a browser with no canvas), the name typed is
// the signature. Once signed, the section shows the signature, who signed and
// in what capacity, when, and who captured it; the record above it is locked,
// and only a manager can re-open it, saying why. Every earlier sign-off stays
// listed under the one that stands.

const METHOD_OPTIONS = [
  { value: 'drawn', label: 'Draw' },
  { value: 'typed', label: 'Type the name' },
] as const;

interface SignOffProps {
  readonly target: SignoffTarget;
  /** "checklist" or "work order", for the words around the controls. */
  readonly what: string;
  readonly signoffs: readonly Signoff[];
  /** What is still open on the record ("3 steps are still open"), said before signing; '' for nothing. */
  readonly openNote: string;
}

/** The pad: strokes drawn with a pointer on a canvas the size of the stored image. */
function SignaturePad({
  strokes,
  onChange,
  canvasRef,
  onNoCanvas,
}: {
  readonly strokes: readonly Stroke[];
  readonly onChange: (strokes: readonly Stroke[]) => void;
  readonly canvasRef: RefObject<HTMLCanvasElement | null>;
  readonly onNoCanvas: () => void;
}) {
  const drawing = useRef(false);
  useEffect(() => {
    const context = canvasRef.current?.getContext('2d') ?? null;
    if (context === null) {
      onNoCanvas();
      return;
    }
    paintSignature(context, strokes, SIGNATURE_SIZE);
  }, [strokes, canvasRef, onNoCanvas]);

  const pointAt = (event: { clientX: number; clientY: number }) => {
    const canvas = canvasRef.current;
    return canvas === null
      ? null
      : normalisedPoint(canvas.getBoundingClientRect(), event.clientX, event.clientY);
  };

  return (
    <canvas
      ref={canvasRef}
      className={styles['pad']}
      width={SIGNATURE_SIZE.width}
      height={SIGNATURE_SIZE.height}
      aria-label={`Signature pad: ${hasInk(strokes) ? 'signed' : 'empty'}`}
      onPointerDown={(event) => {
        const at = pointAt(event);
        if (at === null) {
          return;
        }
        drawing.current = true;
        onChange([...strokes, [at]]);
      }}
      onPointerMove={(event) => {
        const at = pointAt(event);
        const last = strokes.at(-1);
        if (!drawing.current || at === null || last === undefined) {
          return;
        }
        onChange([...strokes.slice(0, -1), [...last, at]]);
      }}
      onPointerUp={() => {
        drawing.current = false;
      }}
      onPointerCancel={() => {
        drawing.current = false;
      }}
    />
  );
}

/** The sheet behind "Sign off": who signs, in what capacity, and the signature itself. */
function SignOffForm({
  target,
  what,
  openNote,
  onDone,
}: {
  readonly target: SignoffTarget;
  readonly what: string;
  readonly openNote: string;
  readonly onDone: () => void;
}) {
  const sign = useSignOff(target);
  const [signerName, setSignerName] = useState('');
  const [signerRole, setSignerRole] = useState('');
  const [method, setMethod] = useState<SignoffMethod>('drawn');
  const [strokes, setStrokes] = useState<readonly Stroke[]>([]);
  const [noCanvas, setNoCanvas] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dirty = useDirty({ signerName, signerRole, strokes });
  const signing: SignoffMethod = noCanvas ? 'typed' : method;
  const withoutCanvas = useCallback(() => {
    setNoCanvas(true);
  }, []);
  /** The drawn signature as a PNG, or why there is none to send. */
  const drawnImage = async (): Promise<Blob | string> => {
    const canvas = canvasRef.current;
    if (!hasInk(strokes) || canvas === null) {
      return 'Sign on the pad, or type the name instead';
    }
    return (
      (await signaturePng(canvas)) ??
      'This browser could not keep the drawing; type the name instead'
    );
  };
  const submit = async () => {
    const name = signerNameSchema.safeParse(signerName);
    const role = signerRoleSchema.safeParse(signerRole);
    if (!name.success || !role.success) {
      setErrors({
        ...(name.success ? {} : { signerName: name.error.issues[0]?.message ?? '' }),
        ...(role.success ? {} : { signerRole: role.error.issues[0]?.message ?? '' }),
      });
      return;
    }
    const image = signing === 'drawn' ? await drawnImage() : null;
    if (typeof image === 'string') {
      setErrors({ _form: image });
      return;
    }
    setErrors({});
    sign.mutate(
      { signerName: name.data, signerRole: role.data, method: signing, image },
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
      submitLabel={t('sign_off.sign_off')}
      pending={sign.isPending}
      errors={errors}
      dirty={dirty}
      onSubmit={() => {
        void submit();
      }}
      onCancel={onDone}
    >
      <p className={styles['lead']}>
        {t('sign_off.the_customer_accepts_this')} {what} {t('sign_off.as_it_stands_once_signed')}
      </p>
      {openNote === '' ? null : <StatusMessage>{openNote}</StatusMessage>}
      <SignerIdentityFields
        signerName={signerName}
        onSignerName={setSignerName}
        signerRole={signerRole}
        onSignerRole={setSignerRole}
        errors={errors}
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

/** Signer's name and optional role inputs shared by checklist/work-order and snapshot sign-offs. */
export function SignerIdentityFields({
  signerName,
  onSignerName,
  signerRole,
  onSignerRole,
  errors,
}: {
  readonly signerName: string;
  readonly onSignerName: (value: string) => void;
  readonly signerRole: string;
  readonly onSignerRole: (value: string) => void;
  readonly errors: FieldErrors;
}) {
  return (
    <>
      <TextField
        label={t('sign_off.signer_s_name')}
        value={signerName}
        onChange={onSignerName}
        error={errors['signerName']}
        autoComplete="name"
        required
      />
      <TextField
        label={t('sign_off.role')}
        value={signerRole}
        onChange={onSignerRole}
        error={errors['signerRole']}
        hint={t('sign_off.site_manager_owner_it_lead')}
        autoComplete="organization-title"
      />
    </>
  );
}

/** Method toggle (Draw vs Type) and canvas pad shared by all sign-off forms. */
export function SignatureCapture({
  signing,
  onMethod,
  noCanvas,
  strokes,
  onStrokes,
  canvasRef,
  onNoCanvas,
}: {
  readonly signing: SignoffMethod;
  readonly onMethod: (method: SignoffMethod) => void;
  readonly noCanvas: boolean;
  readonly strokes: readonly Stroke[];
  readonly onStrokes: (strokes: readonly Stroke[]) => void;
  readonly canvasRef: RefObject<HTMLCanvasElement | null>;
  readonly onNoCanvas: () => void;
}) {
  return (
    <>
      <SegmentedControl<SignoffMethod>
        label={t('sign_off.how_they_sign')}
        value={signing}
        onChange={onMethod}
        options={METHOD_OPTIONS.filter((option) => !noCanvas || option.value === 'typed')}
      />
      {signing === 'drawn' ? (
        <div className={styles['pad-frame']}>
          <p className={fields['hint']}>{t('sign_off.sign_inside_the_box_with')}</p>
          <SignaturePad
            strokes={strokes}
            onChange={onStrokes}
            canvasRef={canvasRef}
            onNoCanvas={onNoCanvas}
          />
          <button
            className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            disabled={strokes.length === 0}
            onClick={() => {
              onStrokes([]);
            }}
          >
            <Icon name="undo" />
            <span>{t('client_table.clear')}</span>
          </button>
        </div>
      ) : (
        <p className={fields['hint']}>
          {noCanvas ? 'This browser cannot draw a signature here. ' : ''}
          {t('sign_off.the_name_typed_above_is')}
        </p>
      )}
    </>
  );
}

/** The sheet behind "Re-open": a manager says why the signed record must change. */
function ReopenForm({
  signoff,
  onDone,
}: {
  readonly signoff: Signoff;
  readonly onDone: () => void;
}) {
  const reopen = useReopenSignoff(signoff.id);
  const [reason, setReason] = useState('');
  const { errors, pending, submit } = useSubmit(reopenInputSchema, reopen);
  const dirty = useDirty(reason);
  return (
    <FormFrame
      submitLabel={t('sign_off.re_open')}
      pending={pending}
      errors={errors}
      dirty={dirty}
      onSubmit={() => {
        submit({ reason }, onDone);
      }}
      onCancel={onDone}
    >
      <p className={styles['lead']}>
        {signerText(signoff)}
        {t('sign_off.s_sign_off_stays_in')}
      </p>
      <TextField
        label={t('sign_off.why_it_is_being_re')}
        value={reason}
        onChange={setReason}
        error={errors['reason']}
        multiline
        required
      />
    </FormFrame>
  );
}

/** A signature as it was given: the drawn image, or the typed name. */
function Signature({ signoff }: { readonly signoff: Signoff }) {
  return signoff.method === 'drawn' ? (
    <img
      className={styles['signature']}
      src={signatureImageHref(signoff.id)}
      alt={`Signature of ${signoff.signerName}`}
      width={signoff.width ?? undefined}
      height={signoff.height ?? undefined}
    />
  ) : (
    <p className={styles['typed']}>
      <span className={styles['hidden']}>{t('sign_off.typed_signature')} </span>
      {signoff.signerName}
    </p>
  );
}

export function SignOff({ target, what, signoffs, openNote }: SignOffProps) {
  const session = useSession();
  const role = session.data?.authenticated === true ? session.data.role : undefined;
  const manages = role !== undefined && canManageUsers(role);
  const standing = standingSignoff(signoffs);
  const earlier = signoffs.filter((signoff) => signoff.reopenedAt !== null);
  const [sheet, setSheet] = useState<'sign' | 'reopen' | null>(null);
  const close = () => {
    setSheet(null);
  };
  return (
    <div className={styles['signoff']}>
      {standing === null ? (
        <>
          <SectionAction>
            <button
              className={`${buttons['accent'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              onClick={() => {
                setSheet('sign');
              }}
            >
              <Icon name="pencil" />
              {t('sign_off.sign_off')}
            </button>
          </SectionAction>
          <div className={surfaces['empty']}>
            <p>{t('sign_off.not_signed_off_yet_the')}</p>
          </div>
        </>
      ) : (
        <figure className={styles['standing']}>
          <StatusMark mark={SIGNED_OFF_MARK} as="chip" />
          <Signature signoff={standing} />
          <figcaption className={styles['caption']}>
            <span>{signoffLine(standing)}</span>
            <time dateTime={standing.signedAt}>{formatWhen(standing.signedAt)}</time>
          </figcaption>
          {manages ? (
            <SectionAction>
              <button
                className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                type="button"
                onClick={() => {
                  setSheet('reopen');
                }}
              >
                <Icon name="undo" />
                {t('sign_off.re_open')}
              </button>
            </SectionAction>
          ) : (
            <p className={styles['note']}>
              {t('sign_off.this')} {what} {t('sign_off.is_locked_a_manager_can')}
            </p>
          )}
        </figure>
      )}
      {earlier.length === 0 ? null : (
        <details>
          <summary>
            {t('sign_off.earlier_sign_offs')}
            {earlier.length})
          </summary>
          <ul className={styles['earlier-list']} aria-label={t('sign_off.earlier_sign_offs_2')}>
            {earlier.map((signoff) => (
              <li key={signoff.id}>
                <Signature signoff={signoff} />
                <p className={styles['caption']}>
                  {signoffLine(signoff)} {t('sign_off.signed')}{' '}
                  <time dateTime={signoff.signedAt}>{formatWhen(signoff.signedAt)}</time>
                </p>
                {signoff.reopenedAt === null ? null : (
                  <p className={styles['caption']}>
                    {t('sign_off.re_opened_by')} {reopenedByName(signoff)} ·{' '}
                    <time dateTime={signoff.reopenedAt}>{formatWhen(signoff.reopenedAt)}</time>:{' '}
                    {signoff.reopenReason}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {sheet === 'sign' ? (
        <Sheet title={t('sign_off.customer_sign_off')} onClose={close} initialFocus="first-field">
          <SignOffForm target={target} what={what} openNote={openNote} onDone={close} />
        </Sheet>
      ) : null}
      {sheet === 'reopen' && standing !== null ? (
        <Sheet title={`Re-open this ${what}`} onClose={close} initialFocus="first-field">
          <ReopenForm signoff={standing} onDone={close} />
        </Sheet>
      ) : null}
    </div>
  );
}
