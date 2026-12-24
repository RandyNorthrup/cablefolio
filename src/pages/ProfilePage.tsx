// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useRef, useState } from 'react';
import { AVATAR_EDGE_PX } from '../../shared/constants.ts';
import { APP_LOCALES, LOCALE_LABELS, tCommon } from '../../shared/i18n/index.ts';
import { isPortalAccount } from '../../shared/roles.ts';
import { ROLE_LABELS, profilePatchSchema, type User } from '../../shared/schemas/user.ts';
import { describeApiFailure } from '../api/http.ts';
import {
  useIdentities,
  useLeaveOrganization,
  useMemberships,
  useSendEmailConfirmation,
} from '../api/identity.ts';
import { useMe, useRemoveAvatar, useUpdateProfile, useUploadAvatar } from '../api/profile.ts';
import { useChangePassword } from '../api/users.ts';
import { useSession } from '../auth/session.ts';
import { Avatar } from '../components/Avatar.tsx';
import { ConfirmSheet } from '../components/ConfirmSheet.tsx';
import { DigestSetting } from '../components/DigestSetting.tsx';
import {
  FormActions,
  SelectField,
  type SelectOption,
  TextField,
} from '../components/form/fields.tsx';
import { errorsFromApi, type FieldErrors, validate } from '../components/form/validation.ts';
import { PasswordForm } from '../components/forms/PasswordForm.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { Columns } from '../components/PageLayout.tsx';
import { Section } from '../components/Section.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t as tMsg, useT } from '../i18n/index.ts';
import { prepareAvatar, UnreadableImageError } from '../photos/prepare.ts';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './ProfilePage.module.css';
import { QueryState } from './query-state.tsx';
import type { MembershipEntry } from '../../shared/schemas/organization.ts';

// One's own profile: the name shown beside the username, a title, a phone
// number, the address the account signs in with and reset links go to (and
// whether it is confirmed, with a link to confirm it), a picture, the
// password, and, for somebody in several, the organizations they belong to,
// each of which but the one they own they may leave. The
// picture is cropped to a square and shrunk in the browser before upload,
// so a phone camera shot becomes a few kilobytes and carries no metadata.
// Devices and the second factor are on the Security page.

interface ProfileFields {
  readonly displayName: string;
  readonly title: string;
  readonly phone: string;
  readonly email: string;
  readonly locale: string;
}

function fieldsOf(user: User): ProfileFields {
  return {
    displayName: user.displayName,
    title: user.title,
    phone: user.phone,
    email: user.email,
    locale: user.locale ?? '',
  };
}

function localeOptions(): readonly SelectOption[] {
  return [
    { value: '', label: tCommon('locale.auto') },
    ...APP_LOCALES.map((code) => ({ value: code, label: LOCALE_LABELS[code] })),
  ];
}

function ProfileForm({ user }: { readonly user: User }) {
  const t = useT();
  const [values, setValues] = useState<ProfileFields>(() => fieldsOf(user));
  const [currentPassword, setCurrentPassword] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const update = useUpdateProfile();
  // A password reset goes to the address, so a new one needs the password in
  // use now. An account that signs in with Google or Microsoft may have none.
  const moves = values.email.trim() !== user.email;
  const identities = useIdentities(moves);
  const asksPassword = moves && identities.data?.password !== false;
  const set = (key: keyof ProfileFields) => (value: string) => {
    setValues((previous) => ({ ...previous, [key]: value }));
  };
  return (
    <form
      className={styles['form']}
      aria-label={tMsg('account_menu.profile')}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const initialLocale = user.locale ?? '';
        const candidate = {
          displayName: values.displayName,
          title: values.title,
          phone: values.phone,
          email: values.email,
          ...(values.locale === initialLocale
            ? {}
            : { locale: values.locale === '' ? null : values.locale }),
          ...(asksPassword && currentPassword !== '' ? { currentPassword } : {}),
        };
        const parsed = validate(profilePatchSchema, candidate);
        if (!parsed.ok) {
          setErrors(parsed.errors);
          return;
        }
        if (asksPassword && currentPassword === '') {
          setErrors({ currentPassword: tMsg('profile_page.enter_your_current_password') });
          return;
        }
        setErrors({});
        update.mutate(parsed.value, {
          onError: (error) => {
            setErrors(errorsFromApi(error));
          },
        });
      }}
    >
      <TextField
        label={tMsg('profile_page.display_name')}
        value={values.displayName}
        onChange={set('displayName')}
        error={errors['displayName']}
        hint={`Shown instead of "${user.username}" wherever you appear`}
        autoComplete="name"
      />
      <TextField
        label={tMsg('attachments.title')}
        value={values.title}
        onChange={set('title')}
        error={errors['title']}
        hint={tMsg('profile_page.field_technician_installer_office')}
        autoComplete="organization-title"
      />
      <TextField
        label={tMsg('profile_page.phone')}
        value={values.phone}
        onChange={set('phone')}
        error={errors['phone']}
        autoComplete="tel"
      />
      <TextField
        label={tMsg('user_form.email')}
        value={values.email}
        onChange={set('email')}
        error={errors['email']}
        hint={tMsg('profile_page.you_can_sign_in_with')}
        autoComplete="email"
        inputMode="email"
      />
      {moves ? null : <EmailStatus email={user.email} />}
      {asksPassword ? (
        <TextField
          label={tMsg('password_form.current_password')}
          type="password"
          value={currentPassword}
          onChange={setCurrentPassword}
          error={errors['currentPassword']}
          hint={tMsg('profile_page.a_new_email_needs_your_password')}
          autoComplete="current-password"
        />
      ) : null}
      <SelectField
        label={t('profile.locale_label')}
        value={values.locale}
        onChange={set('locale')}
        options={localeOptions()}
        error={errors['locale']}
        hint={t('profile.locale_hint')}
      />
      <FormActions
        submitLabel={tMsg('profile_page.save_profile')}
        pending={update.isPending}
        error={errors['_form']}
      />
    </form>
  );
}

function PictureSection({ user }: { readonly user: User }) {
  const upload = useUploadAvatar();
  const remove = useRemoveAvatar();
  const [problem, setProblem] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const busy = preparing || upload.isPending || remove.isPending;

  const pick = async (file: File | undefined) => {
    if (file === undefined) {
      return;
    }
    setProblem(null);
    setPreparing(true);
    try {
      const picture = await prepareAvatar(file);
      upload.mutate(picture, {
        onError: (error) => {
          setProblem(describeApiFailure(error));
        },
      });
    } catch (error: unknown) {
      setProblem(error instanceof UnreadableImageError ? error.message : describeApiFailure(error));
    } finally {
      setPreparing(false);
      if (input.current !== null) {
        input.current.value = '';
      }
    }
  };

  return (
    <Section title={tMsg('profile_page.picture')}>
      <div className={styles['picture']}>
        <Avatar user={user} size="6rem" className={styles['big']} />
        <div className={styles['picture-actions']}>
          <p className={styles['hint']}>
            {tMsg('profile_page.a_square_photo_works_best')} {AVATAR_EDGE_PX}{' '}
            {tMsg('profile_page.pixels_on_your_device_before')}
          </p>
          <input
            ref={input}
            className={surfaces['file-input']}
            type="file"
            accept="image/*"
            aria-label={tMsg('profile_page.choose_a_picture')}
            disabled={busy}
            onChange={(event) => {
              void pick(event.target.files?.[0]);
            }}
          />
          <div className={styles['buttons']}>
            <button
              className={buttons['secondary']}
              type="button"
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              {user.avatarUpdatedAt === null ? 'Choose a picture' : 'Change picture'}
            </button>
            {user.avatarUpdatedAt === null ? null : (
              <button
                className={buttons['ghost']}
                type="button"
                disabled={busy}
                onClick={() => {
                  setProblem(null);
                  remove.mutate(undefined, {
                    onError: (error) => {
                      setProblem(describeApiFailure(error));
                    },
                  });
                }}
              >
                {tMsg('presets_page.remove_picture')}
              </button>
            )}
          </div>
          {busy ? (
            <p className={styles['hint']} role="status">
              {tMsg('preferences.saving')}
            </p>
          ) : null}
          {problem === null ? null : (
            <p className={styles['problem']} role="alert">
              {problem}
            </p>
          )}
        </div>
      </div>
    </Section>
  );
}

/** Changing one's own password: the current one proves it is really them. */
function PasswordSection({ username }: { readonly username: string }) {
  const change = useChangePassword();
  // A saved password clears the form by remounting it.
  const [generation, setGeneration] = useState(0);
  return (
    <Section title={tMsg('vault.password')}>
      <div className={styles['form']}>
        <PasswordForm
          key={generation}
          askCurrent
          submitLabel={tMsg('profile_page.change_password')}
          pending={change.isPending}
          username={username}
          error={change.isError ? errorsFromApi(change.error)['_form'] : undefined}
          onSubmit={({ current, next }) => {
            change.mutate(
              { currentPassword: current, newPassword: next },
              {
                onSuccess: () => {
                  setGeneration((previous) => previous + 1);
                },
              },
            );
          }}
        />
      </div>
    </Section>
  );
}

/** Whether the address is proven, and the link that proves it. */
function EmailStatus({ email }: { readonly email: string }) {
  const session = useSession();
  const send = useSendEmailConfirmation();
  // With no mail there is no link to send, so an unproven address is not news.
  if (
    email === '' ||
    session.data === undefined ||
    !(session.data.emailVerified || session.data.mail)
  ) {
    return null;
  }
  if (session.data.emailVerified) {
    return (
      <p className={`${styles['hint'] ?? ''} ${styles['email-status'] ?? ''}`}>
        {email} {tMsg('profile_page.is_confirmed')}
      </p>
    );
  }
  return (
    <div className={`${styles['buttons'] ?? ''} ${styles['email-status'] ?? ''}`}>
      <p className={styles['hint']}>
        {email} {tMsg('profile_page.is_not_confirmed_yet')}
      </p>
      <button
        className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
        type="button"
        disabled={send.isPending || send.isSuccess}
        onClick={() => {
          send.mutate();
        }}
      >
        {send.isSuccess ? 'Link sent' : 'Send a confirmation link'}
      </button>
      {send.isError ? (
        <p className={styles['problem']} role="alert">
          {describeApiFailure(send.error)}
        </p>
      ) : null}
    </div>
  );
}

/** The organizations the person belongs to; leaving one is never the owner's. */
function OrganizationsSection() {
  const memberships = useMemberships();
  const leave = useLeaveOrganization();
  const [leaving, setLeaving] = useState<MembershipEntry | null>(null);
  const close = () => {
    setLeaving(null);
    leave.reset();
  };
  return (
    <Section
      title={tMsg('profile_page.organisations')}
      count={memberships.data?.organizations.length}
    >
      <QueryState
        query={memberships}
        what="organizations"
        render={({ organizations }) => (
          <ul className={surfaces['rows']} aria-label={tMsg('profile_page.your_organisations')}>
            {organizations.map((entry) => (
              <li key={entry.organizationId} className={surfaces['row']}>
                <p className={styles['hint']}>
                  <strong>{entry.name}</strong> · {ROLE_LABELS[entry.role]}
                  {entry.current ? ' · this session' : ''}
                </p>
                {entry.role === 'owner' || organizations.length === 1 ? null : (
                  <button
                    className={`${buttons['danger'] ?? ''} ${buttons['small'] ?? ''}`}
                    type="button"
                    aria-label={`Leave ${entry.name}`}
                    onClick={() => {
                      setLeaving(entry);
                    }}
                  >
                    {tMsg('profile_page.leave')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      />
      {leaving === null ? null : (
        <ConfirmSheet
          title={`Leave ${leaving.name}?`}
          confirmLabel={leave.isPending ? 'Leaving…' : 'Leave'}
          disabled={leave.isPending}
          error={leave.isError ? errorsFromApi(leave.error)['_form'] : undefined}
          onConfirm={() => {
            leave.mutate(leaving.organizationId, { onSuccess: close });
          }}
          onClose={close}
        >
          <p className={confirm['text']}>{tMsg('profile_page.you_stop_being_a_member')}</p>
        </ConfirmSheet>
      )}
    </Section>
  );
}

export function ProfilePage() {
  useDocumentTitle('Profile');
  const me = useMe();
  // Somebody in one organization has nothing to choose or leave.
  const several = (useSession().data?.organizations.length ?? 0) > 1;
  return (
    <>
      <PageHeader
        title={tMsg('account_menu.profile')}
        lead={
          me.data === undefined ? undefined : (
            <>
              {tMsg('password_change_gate.signed_in_as')} <strong>{me.data.user.username}</strong>
              {tMsg('profile_page.what_you_set_here_is')}
            </>
          )
        }
      />
      <QueryState
        query={me}
        what="profile"
        render={({ user }) => (
          <>
            {/* Two columns where the page has room for two forms side by side:
                who you are, then what is sent to you and how you sign in. */}
            <Columns
              first={
                <>
                  <PictureSection user={user} />
                  <Section title={tMsg('profile_page.about_you')}>
                    <ProfileForm key={user.updatedAt} user={user} />
                  </Section>
                </>
              }
              second={
                <>
                  {/* The digest is for staff: a portal account's request for it answers 403. */}
                  {isPortalAccount(user.role) ? null : <DigestSetting />}
                  <PasswordSection username={user.username} />
                  {several ? <OrganizationsSection /> : null}
                </>
              }
            />
          </>
        )}
      />
    </>
  );
}
