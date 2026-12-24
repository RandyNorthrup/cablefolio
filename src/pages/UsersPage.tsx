// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { Link } from 'wouter';
import { formatDay } from '../../shared/date-format.ts';
import {
  type Actor,
  canDeleteUser,
  canEditUser,
  canSetPassword,
  canTransferOwnership,
  isPortalAccount,
  ownershipRefusal,
} from '../../shared/roles.ts';
import { INVITATION_STATE_LABELS, type Invitation } from '../../shared/schemas/invitation.ts';
import {
  describeFieldSeats,
  describeSeats,
  type Organization,
  PLAN_FEATURE_LABELS,
  PLAN_TIER_LABELS,
} from '../../shared/schemas/organization.ts';
import { ROLE_LABELS, shownName, type User } from '../../shared/schemas/user.ts';
import { useRemoveUserMfa, useRevokeUserSessions } from '../api/admin.ts';
import { useClients } from '../api/hooks.ts';
import {
  useInvitations,
  useInvite,
  useOrganization,
  useOrganizationSignIn,
  useResendInvitation,
  useRevokeInvitation,
} from '../api/identity.ts';
import {
  exposureHref,
  useCreateUser,
  useDeleteUser,
  useSetUserPassword,
  useTransferOwnership,
  useUpdateUser,
  useUsers,
} from '../api/users.ts';
import { useManages, useSession } from '../auth/session.ts';
import { Avatar } from '../components/Avatar.tsx';
import { ConfirmSheet as ConfirmSheetBase } from '../components/ConfirmSheet.tsx';
import { CheckboxField } from '../components/form/fields.tsx';
import { errorsFromApi } from '../components/form/validation.ts';
import { PasswordForm } from '../components/forms/PasswordForm.tsx';
import { InvitationForm, UserEditForm, UserForm } from '../components/forms/UserForm.tsx';
import { Help } from '../components/Help.tsx';
import { Icon, type IconName } from '../components/Icon.tsx';
import { ActionStrip, MoreActions } from '../components/MoreActions.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { Section } from '../components/Section.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { AccountCheck, Landing } from '../components/StatusMessage.tsx';
import { UserTokensSheet } from '../components/tokens/UserTokensSheet.tsx';
import { GUIDE_SECTIONS } from '../docs/guide-sections.ts';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import surfaces from '../styles/surfaces.module.css';
import { QueriesState, QueryState } from './query-state.tsx';
import styles from './UsersPage.module.css';

// Accounts, for admins and the owner: who has which role, whether their second
// factor is on and whether they still have to set their own password, adding
// one, inviting someone by email with the staff seats the organization's plan
// allows, the organization's sign-in setting where Google or Microsoft sign-in
// is set up, and per account: edit, set a password, sign out everywhere, remove
// the second factor, see and revoke API tokens, make owner (the owner only),
// remove, and the credential exposure report of what the account revealed. The
// rules in shared/roles.ts decide which buttons show; the Worker applies the
// same rules again. Beneath the accounts: the export of the whole map (a plain
// download, so the browser saves the file with the session cookie along), the
// one control that closes every read-only share link at once (the README
// runbook's answer to a leaked URL), and the security audit log.

type Action =
  | { readonly kind: 'edit'; readonly user: User }
  | { readonly kind: 'password'; readonly user: User }
  | { readonly kind: 'remove'; readonly user: User }
  | { readonly kind: 'transfer'; readonly user: User }
  | { readonly kind: 'sign-out'; readonly user: User }
  | { readonly kind: 'remove-mfa'; readonly user: User }
  | { readonly kind: 'tokens'; readonly user: User };

interface RowAction {
  readonly kind: Action['kind'];
  readonly label: string;
  /** The accessible name, which says whose row the button is on. */
  readonly name: string;
  /** Its glyph in the More menu, where every entry carries one. */
  readonly icon: IconName;
  readonly danger?: boolean;
}

/**
 * The buttons a row offers `me`. Ending someone's sessions, removing
 * their second factor, and seeing their API tokens follow the edit rule
 * (managers, never the owner) and, like a removal, are not offered on
 * one's own row: one's own sessions, factor, and tokens are managed from
 * Settings, where the current session is kept.
 */
function rowActions(me: Actor, user: User): RowAction[] {
  const actions: RowAction[] = [];
  if (canEditUser(me, user)) {
    actions.push({ kind: 'edit', label: 'Edit', name: `Edit ${user.username}`, icon: 'pencil' });
  }
  if (canSetPassword(me, user)) {
    actions.push({
      kind: 'password',
      label: 'Set password',
      name: `Set password for ${user.username}`,
      icon: 'key',
    });
  }
  if (canEditUser(me, user) && user.id !== me.id) {
    actions.push(
      {
        kind: 'sign-out',
        label: 'Sign out everywhere',
        name: `Sign out everywhere: ${user.username}`,
        icon: 'log-out',
      },
      {
        kind: 'tokens',
        label: 'API tokens',
        name: `API tokens: ${user.username}`,
        icon: 'terminal',
      },
    );
    if (user.mfaEnabled) {
      actions.push({
        kind: 'remove-mfa',
        label: 'Remove second factor',
        name: `Remove second factor: ${user.username}`,
        icon: 'shield',
      });
    }
  }
  // Offered only where the Worker would accept it: never a portal sign-in,
  // and a limited account only once its limit is lifted (ownershipRefusal).
  if (canTransferOwnership(me.role) && user.id !== me.id && ownershipRefusal(user) === null) {
    actions.push({
      kind: 'transfer',
      label: 'Make owner',
      name: `Make owner: ${user.username}`,
      icon: 'star',
    });
  }
  if (canDeleteUser(me, user)) {
    actions.push({
      kind: 'remove',
      label: 'Remove',
      name: `Remove ${user.username}`,
      icon: 'trash',
      danger: true,
    });
  }
  return actions;
}

/**
 * A row's actions: Edit and the exposure report, the two reached for every
 * visit, stay on the row; the rest are behind More, Remove last and in the
 * danger color. Seven buttons on a row wrapped three ways — one line on a wide
 * screen, two or three on a phone — and put Remove mid-row beside Make owner. A
 * row with nothing behind More (one's own) shows no More, but keeps its room,
 * so the row's Exposure report stands where every other row's does rather than
 * a More's width further right.
 */
function RowActions({
  me,
  user,
  onAction,
}: {
  readonly me: Actor;
  readonly user: User;
  readonly onAction: (kind: Action['kind']) => void;
}) {
  const all = rowActions(me, user);
  const onRow = all.filter((row) => row.kind === 'edit');
  const behindMore = all.filter((row) => row.kind !== 'edit');
  // In the More menu every entry carries its glyph; on the row, Edit is a word.
  const button = (row: RowAction, size: string, inMenu: boolean) => (
    <button
      key={row.kind}
      className={`${(row.danger === true ? buttons['danger'] : buttons['secondary']) ?? ''} ${size}`}
      type="button"
      aria-label={row.name}
      onClick={() => {
        onAction(row.kind);
      }}
    >
      {inMenu ? <Icon name={row.icon} /> : null}
      {row.label}
    </button>
  );
  return (
    // Edit, the exposure report, and More.
    <ActionStrip>
      {onRow.map((row) => button(row, buttons['small'] ?? '', false))}
      <Link
        className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
        href={exposureHref(user.id)}
        aria-label={`Exposure report: ${user.username}`}
      >
        {t('users_page.exposure_report')}
      </Link>
      <MoreActions label={`More actions: ${user.username}`} small holdPlace>
        {behindMore.map((row) => button(row, '', true))}
      </MoreActions>
    </ActionStrip>
  );
}

interface SheetProps {
  readonly user: User;
  readonly onClose: () => void;
}

function EditSheet({ user, onClose }: SheetProps) {
  const update = useUpdateUser(user.id);
  return (
    <Sheet title={`Edit ${user.username}`} onClose={onClose} initialFocus="first-field">
      <UserEditForm user={user} mutation={update} onSaved={onClose} onCancel={onClose} />
    </Sheet>
  );
}

function PasswordSheet({ user, onClose }: SheetProps) {
  const set = useSetUserPassword(user.id);
  return (
    <Sheet title={`New password for ${user.username}`} onClose={onClose} initialFocus="first-field">
      <PasswordForm
        askCurrent={false}
        allowGenerate
        submitLabel={t('password_change_gate.set_password')}
        pending={set.isPending}
        error={set.isError ? errorsFromApi(set.error)['_form'] : undefined}
        onSubmit={({ next }) => {
          set.mutate({ password: next }, { onSuccess: onClose });
        }}
        onCancel={onClose}
      />
    </Sheet>
  );
}

interface ConfirmSheetProps extends SheetProps {
  readonly title: string;
  readonly text: string;
  readonly confirmLabel: string;
  readonly pending: boolean;
  readonly error: string | undefined;
  readonly onConfirm: () => void;
}

function ConfirmSheet({
  user,
  title,
  text,
  confirmLabel,
  pending,
  error,
  onConfirm,
  onClose,
}: ConfirmSheetProps) {
  return (
    <ConfirmSheetBase
      title={title}
      confirmLabel={confirmLabel}
      disabled={pending}
      error={error}
      onConfirm={onConfirm}
      onClose={onClose}
    >
      <p className={confirm['text']}>
        <strong>{user.username}</strong> {text}
      </p>
    </ConfirmSheetBase>
  );
}

function SignOutSheet({ user, onClose }: SheetProps) {
  const revoke = useRevokeUserSessions(user.id);
  return (
    <ConfirmSheet
      user={user}
      title={`Sign ${user.username} out everywhere?`}
      text="is signed out on every device and has to sign in again. Their password stays as it is."
      confirmLabel={revoke.isPending ? 'Signing out…' : 'Sign out everywhere'}
      pending={revoke.isPending}
      error={revoke.isError ? errorsFromApi(revoke.error)['_form'] : undefined}
      onConfirm={() => {
        revoke.mutate(undefined, { onSuccess: onClose });
      }}
      onClose={onClose}
    />
  );
}

function RemoveMfaSheet({ user, onClose }: SheetProps) {
  const remove = useRemoveUserMfa(user.id);
  return (
    <ConfirmSheet
      user={user}
      title={`Remove the second factor of ${user.username}?`}
      text="signs in with their password alone until they set up an authenticator app again. Only do this for someone who has lost their phone and their recovery codes."
      confirmLabel={remove.isPending ? 'Removing…' : 'Remove second factor'}
      pending={remove.isPending}
      error={remove.isError ? errorsFromApi(remove.error)['_form'] : undefined}
      onConfirm={() => {
        remove.mutate(undefined, { onSuccess: onClose });
      }}
      onClose={onClose}
    />
  );
}

/**
 * Whether a staff seat given up now is a paid one: a subscription past its
 * trial pays for the organization's seats. Giving one back lowers what the next
 * renewal bills, with no credit for the rest of this period (the S3 decision,
 * worker/routes/billing.ts `releaseSeats`).
 */
function paysPerSeat(organization: Organization | undefined): boolean {
  return (
    organization !== undefined &&
    organization.billing.paidSeats !== null &&
    organization.billing.status !== 'trialing'
  );
}

/** What happens to a paid seat that is given up, as the confirmations say it. */
const PAID_SEAT_GIVEN_BACK =
  'its paid seat is given back from the next renewal, with no credit for the rest of this period';

/**
 * "3 of 5 staff seats used, 1 of 5 field seats used · Pro trial until 27 Nov
 * 2026": the plan as the people list needs it (field seats only where the
 * plan has them or some are in use). Nothing where there is no plan, since
 * nobody is counting.
 */
function SeatsLine() {
  const organization = useOrganization();
  if (organization.data === undefined) {
    return organization.isPending ? <Landing /> : null;
  }
  const { tier, trialEndsAt } = organization.data.organization;
  if (tier === null) {
    return null;
  }
  const used = describeSeats(organization.data.organization);
  const field = describeFieldSeats(organization.data.organization);
  const plan =
    trialEndsAt === null
      ? ` · ${PLAN_TIER_LABELS[tier]} plan`
      : ` · ${PLAN_TIER_LABELS[tier]} trial until ${formatDay(trialEndsAt)}`;
  return (
    <p className={surfaces['lead']}>
      {used}
      {field === null ? null : `, ${field}`}
      {plan}
      {t('users_page.members_and_open_invitations_take')}
    </p>
  );
}

/** One open invitation: who, as what, until when, and its two actions. */
function InvitationRow({ invitation }: { readonly invitation: Invitation }) {
  const resend = useResendInvitation();
  const [revoking, setRevoking] = useState(false);
  const revoke = useRevokeInvitation();
  const organization = useOrganization().data?.organization;
  return (
    <li className={surfaces['row']}>
      <div className={styles['who']}>
        <Icon name="mail" className={styles['glyph']} />
        <div className={styles['text']}>
          <p className={styles['name']}>{invitation.email}</p>
          <p className={styles['meta']}>
            <span className={styles['role']}>{ROLE_LABELS[invitation.role]}</span>
            <span className={styles['badge']}>{INVITATION_STATE_LABELS[invitation.state]}</span>
            <span>
              {invitation.state === 'expired' ? 'Expired' : 'Expires'}{' '}
              {formatDay(invitation.expiresAt)}
            </span>
          </p>
        </div>
      </div>
      <ActionStrip>
        <button
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          aria-label={`Send again: ${invitation.email}`}
          disabled={resend.isPending}
          onClick={() => {
            resend.mutate(invitation.id);
          }}
        >
          {t('users_page.send_again')}
        </button>
        <button
          className={`${buttons['danger'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          aria-label={`Revoke: ${invitation.email}`}
          onClick={() => {
            setRevoking(true);
          }}
        >
          {t('credential_exchange.revoke')}
        </button>
      </ActionStrip>
      {revoking ? (
        <ConfirmSheetBase
          title={`Revoke the invitation of ${invitation.email}?`}
          confirmLabel={revoke.isPending ? 'Revoking…' : 'Revoke'}
          disabled={revoke.isPending}
          error={revoke.isError ? errorsFromApi(revoke.error)['_form'] : undefined}
          onConfirm={() => {
            revoke.mutate(invitation.id, {
              onSuccess: () => {
                setRevoking(false);
              },
            });
          }}
          onClose={() => {
            setRevoking(false);
          }}
        >
          <p className={confirm['text']}>
            {/* A client's portal invitation never took a seat. */}
            {isPortalAccount(invitation.role)
              ? 'The link in the invitation stops working.'
              : `The link in the invitation stops working, and ${paysPerSeat(organization) ? PAID_SEAT_GIVEN_BACK : 'its seat is free again'}.`}
          </p>
        </ConfirmSheetBase>
      ) : null}
    </li>
  );
}

/** Invitations by email: the open ones, and inviting another (only where mail works). */
function InvitationsSection({ mail }: { readonly mail: boolean }) {
  const invitations = useInvitations(mail);
  const invite = useInvite();
  if (!mail) {
    return (
      <Section title={t('users_page.invitations')}>
        <p className={surfaces['lead']}>{t('users_page.invitations_are_sent_by_email')}</p>
      </Section>
    );
  }
  return (
    <Section
      title={t('users_page.invitations')}
      count={invitations.data?.invitations.length}
      addLabel={t('user_form.invite_by_email')}
      addForm={(done) => <InvitationForm mutation={invite} onSaved={done} onCancel={done} />}
    >
      <QueryState
        query={invitations}
        what="invitations"
        render={({ invitations: list }) =>
          list.length === 0 ? (
            <p className={surfaces['lead']}>{t('users_page.no_invitations_are_waiting')}</p>
          ) : (
            <ul className={surfaces['rows']} aria-label={t('users_page.invitations')}>
              {list.map((invitation) => (
                <InvitationRow key={invitation.id} invitation={invitation} />
              ))}
            </ul>
          )
        }
      />
    </Section>
  );
}

/**
 * The organization's sign-in setting: whether a Google or Microsoft sign-in
 * still asks for this app's code. A Business feature; another tier sees why it
 * is off. Shown only where a provider is set up.
 */
function SignInSection() {
  const organization = useOrganization();
  const save = useOrganizationSignIn();
  if (organization.data === undefined) {
    return null;
  }
  const { trustProviderMfa, features } = organization.data.organization;
  const included = features.includes('provider_mfa_trust');
  return (
    <Section title={t('users_page.sign_in')}>
      <p className={surfaces['lead']}>{t('users_page.someone_with_an_authenticator_app')}</p>
      {included || trustProviderMfa ? (
        <CheckboxField
          label={t('users_page.accept_a_google_or_microsoft')}
          checked={trustProviderMfa}
          onChange={(checked) => {
            save.mutate({ trustProviderMfa: checked });
          }}
        />
      ) : (
        <p className={surfaces['lead']}>
          {PLAN_FEATURE_LABELS.provider_mfa_trust} {t('users_page.comes_with_the_business_plan')}
        </p>
      )}
      <div role="alert" className={confirm['error']}>
        {save.isError ? errorsFromApi(save.error)['_form'] : null}
      </div>
    </Section>
  );
}

export function UsersPage() {
  const session = useSession();
  useDocumentTitle('Accounts');
  const me =
    session.data?.authenticated === true && session.data.userId !== undefined
      ? { id: session.data.userId, role: session.data.role ?? 'user' }
      : null;
  const allowed = useManages();
  const users = useUsers(allowed);
  // Names for the "limited to" badges, so the list waits for them too.
  const clients = useClients();
  const clientName = (id: string) =>
    clients.data?.clients.find((client) => client.id === id)?.name ?? 'one client';
  const create = useCreateUser();
  const remove = useDeleteUser();
  const transfer = useTransferOwnership();
  const organization = useOrganization().data?.organization;
  const [action, setAction] = useState<Action | null>(null);
  const close = () => {
    setAction(null);
  };

  if (session.isPending || me === null || !allowed) {
    return (
      <AccountCheck
        pending={session.isPending}
        refusal="Only the owner, or an admin not limited to one client, manages accounts."
      />
    );
  }

  return (
    <>
      <PageHeader
        title={t('exposure_page.accounts')}
        lead={t('users_page.lead')}
        help={
          <Help label={t('users_page.what_each_role_may_do')} guide={GUIDE_SECTIONS.accounts}>
            <p>{t('users_page.the_owner_and_admins_manage')}</p>
            <p>{t('users_page.only_the_owner_and_admins')}</p>
          </Help>
        }
      />
      {/* The page is Accounts; its list of them is named for who is in it,
          so the heading under the title does not say "Accounts" again. */}
      <Section
        title={t('users_page.people')}
        count={users.data?.users.length}
        addLabel={t('user_form.add_account')}
        addForm={(done) => <UserForm mutation={create} onSaved={done} onCancel={done} />}
      >
        <SeatsLine />
        <QueriesState
          queries={[users, clients]}
          what="accounts"
          render={() => (
            <ul className={surfaces['rows']} aria-label={t('exposure_page.accounts')}>
              {users.data?.users.map((user) => (
                <li key={user.id} className={surfaces['row']}>
                  <div className={styles['who']}>
                    <Avatar user={user} className={styles['glyph']} />
                    <div className={styles['text']}>
                      <p className={styles['name']}>
                        {shownName(user)}
                        {user.displayName === '' ? null : (
                          <span className={styles['you']}> {user.username}</span>
                        )}
                        {user.id === me.id ? (
                          <span className={styles['you']}> {t('users_page.you')}</span>
                        ) : null}
                        {user.title === '' ? null : (
                          <span className={styles['you']}> · {user.title}</span>
                        )}
                      </p>
                      <p className={styles['meta']}>
                        <span className={styles['role']}>{ROLE_LABELS[user.role]}</span>
                        {user.mfaEnabled ? (
                          <span className={styles['badge']}>
                            <Icon name="shield" size="1rem" />
                            {t('users_page.second_factor_on')}
                          </span>
                        ) : null}
                        {user.mustChangePassword ? (
                          <span className={styles['badge']}>
                            <Icon name="lock" size="1rem" />
                            {t('users_page.must_set_password')}
                          </span>
                        ) : null}
                        {user.clientScope === null ? null : (
                          <span className={styles['badge']}>
                            {t('user_form.limited_to')} {clientName(user.clientScope)}
                          </span>
                        )}
                        <span className={styles['email']}>
                          {user.email === '' ? 'No email' : user.email}
                        </span>
                      </p>
                    </div>
                  </div>
                  <RowActions
                    me={me}
                    user={user}
                    onAction={(kind) => {
                      setAction({ kind, user });
                    }}
                  />
                </li>
              ))}
            </ul>
          )}
        />
      </Section>
      <InvitationsSection mail={session.data?.mail === true} />
      {(session.data?.providers.length ?? 0) > 0 ? <SignInSection /> : null}
      {action?.kind === 'edit' ? <EditSheet user={action.user} onClose={close} /> : null}
      {action?.kind === 'password' ? <PasswordSheet user={action.user} onClose={close} /> : null}
      {action?.kind === 'sign-out' ? <SignOutSheet user={action.user} onClose={close} /> : null}
      {action?.kind === 'remove-mfa' ? <RemoveMfaSheet user={action.user} onClose={close} /> : null}
      {action?.kind === 'tokens' ? <UserTokensSheet user={action.user} onClose={close} /> : null}
      {action?.kind === 'remove' ? (
        <ConfirmSheet
          user={action.user}
          title={`Remove ${action.user.username}?`}
          text={
            paysPerSeat(organization) && !isPortalAccount(action.user.role)
              ? `will no longer be able to sign in. What they recorded stays, and ${PAID_SEAT_GIVEN_BACK}.`
              : 'will no longer be able to sign in. What they recorded stays.'
          }
          confirmLabel={remove.isPending ? 'Removing…' : 'Remove'}
          pending={remove.isPending}
          error={remove.isError ? errorsFromApi(remove.error)['_form'] : undefined}
          onConfirm={() => {
            remove.mutate(action.user.id, { onSuccess: close });
          }}
          onClose={close}
        />
      ) : null}
      {action?.kind === 'transfer' ? (
        <ConfirmSheet
          user={action.user}
          title={`Make ${action.user.username} the owner?`}
          text="becomes the owner and you become an admin. Only they can hand it back."
          confirmLabel={transfer.isPending ? 'Transferring…' : 'Transfer ownership'}
          pending={transfer.isPending}
          error={transfer.isError ? errorsFromApi(transfer.error)['_form'] : undefined}
          onConfirm={() => {
            transfer.mutate({ userId: action.user.id }, { onSuccess: close });
          }}
          onClose={close}
        />
      ) : null}
    </>
  );
}
