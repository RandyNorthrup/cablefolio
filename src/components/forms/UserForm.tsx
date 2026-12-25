// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode, useState } from 'react';
import { INVITATION_TTL_DAYS } from '../../../shared/constants.ts';
import { formatDay } from '../../../shared/date-format.ts';
import { formatMoney } from '../../../shared/number-format.ts';
import { randomPassword } from '../../../shared/password.ts';
import { isFieldAccount, isPortalAccount } from '../../../shared/roles.ts';
import { type InvitationInput, invitationInputSchema } from '../../../shared/schemas/invitation.ts';
import {
  type SeatPurchase,
  seatNeededSentence,
  seatsBilledPhrase,
} from '../../../shared/schemas/organization.ts';
import {
  ASSIGNABLE_ROLES,
  ROLE_LABELS,
  type User,
  type UserInput,
  userInputSchema,
  type UserPatch,
  userPatchSchema,
} from '../../../shared/schemas/user.ts';
import { useClients } from '../../api/hooks.ts';
import { seatPurchaseOf } from '../../api/identity.ts';
import { t } from '../../i18n/index.ts';
import buttons from '../../styles/buttons.module.css';
import confirm from '../../styles/confirm.module.css';
import {
  CheckboxField,
  FormActions,
  SelectField,
  type SelectOption,
  TextField,
} from '../form/fields.tsx';
import { type FormMutation, useSubmit } from '../form/use-submit.ts';
import { type FieldErrors } from '../form/validation.ts';
import { lockedOption, usePlanFeature } from '../PlanFeature.tsx';
import editor from './editor.module.css';

// Accounts: adding one (username, email, role, which client it is limited to,
// and a first password that can be generated and passed on, which by default
// the person replaces at their first sign-in), editing one (email, role, and
// the limit), and inviting someone by email with the same role and limit, who
// then chooses their own password. Where every paid seat of the kind is taken,
// each of the three shows what one more costs first, and buys it when sent
// again. A client account is a customer's portal
// sign-in and must be limited to their client; the Worker refuses one that is
// not, and the form says so first. A field account is a technician's
// capture-only seat, billed apart from the staff seats; editing one, a manager
// may let it reveal stored secrets. On a tier without the client portal or
// field seats that role is shown but cannot be chosen, its words naming the
// plan that has it.

const NO_ROLE = '';
/** The select's value for an unscoped account: null on the wire. */
const EVERY_CLIENT = '';
const PORTAL_NEEDS_SCOPE = 'A client account must be limited to a client';
/** What each role may do, said for the role chosen; before one is, that the choice decides it. */
const ROLE_HINTS: Readonly<Record<UserInput['role'], string>> = {
  admin: 'Manages accounts and settings, and may delete clients and properties',
  user: 'Builds and edits everything, but cannot delete a client or a property',
  client: 'A customer’s own sign-in: reads one client, and changes nothing',
  field:
    'Captures photos, runs and their test results, device facts, and checklists; takes a field seat, billed apart',
};
const REVEAL_HINT =
  'Lets this field technician reveal stored logins and access codes, for the device in front of them. Every reveal is in the audit log.';
// worker/http/client-scope.ts: the estate reads answer a limited account with
// its client's rows alone; the account-wide administration refuses it.
const SCOPE_HINT =
  'One client: the account sees nothing of the others, and the accounts page, the audit log, and webhooks are closed to it';

const roleOptions = [
  { value: NO_ROLE, label: 'Choose a role' },
  ...ASSIGNABLE_ROLES.map((role) => ({ value: role, label: ROLE_LABELS[role] })),
];

function isAssignable(value: string): value is UserInput['role'] {
  return (ASSIGNABLE_ROLES as readonly string[]).includes(value);
}

/**
 * The roles offered: every assignable one, with a client's portal sign-in
 * drawn but not choosable where the tier lacks the client portal — except
 * for an account that already is one (`current`), which keeps its role.
 */
function useRoleOptions(options: readonly SelectOption[], current: string): SelectOption[] {
  const portal = usePlanFeature('client_portal');
  const field = usePlanFeature('field_seats');
  return options.map((option) => {
    if (!isAssignable(option.value) || option.value === current) {
      return option;
    }
    if (isPortalAccount(option.value) && !portal.included) {
      return lockedOption(option, portal);
    }
    return isFieldAccount(option.value) && !field.included ? lockedOption(option, field) : option;
  });
}

/** Whether the role chosen needs a client and none is chosen. */
function scopeMissingFor(role: string, scope: string): boolean {
  return isAssignable(role) && isPortalAccount(role) && scope === EVERY_CLIENT;
}

interface ScopeFieldProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly error: string | undefined;
}

/** Which client the account is limited to: every client, or one. */
function ScopeField({ value, onChange, error }: ScopeFieldProps) {
  const clients = useClients();
  return (
    <SelectField
      label={t('user_form.limited_to')}
      value={value}
      onChange={onChange}
      options={[
        { value: EVERY_CLIENT, label: 'Every client' },
        ...(clients.data?.clients ?? []).map((client) => ({
          value: client.id,
          label: client.name,
        })),
      ]}
      error={error}
      hint={SCOPE_HINT}
    />
  );
}

/** What a new account or an invitation is given: one of the assignable roles, and a limit or none. */
interface RoleAndScope {
  readonly role: UserInput['role'];
  readonly clientScope: string | null;
}

/**
 * The role and the client limit of a new account or an invitation: the two
 * fields, and the check before either form sends — a role chosen, and a
 * client chosen for a client's portal sign-in — which flags what is missing.
 */
function useRoleAndScope(
  errors: FieldErrors,
  onRole: () => void,
): {
  readonly fields: ReactNode;
  readonly chosen: () => RoleAndScope | null;
} {
  const [role, setRole] = useState(NO_ROLE);
  const [roleMissing, setRoleMissing] = useState(false);
  const [scope, setScope] = useState(EVERY_CLIENT);
  const [scopeMissing, setScopeMissing] = useState(false);
  const options = useRoleOptions(roleOptions, NO_ROLE);
  const fields = (
    <>
      <SelectField
        label={t('sign_off.role')}
        value={role}
        onChange={(value) => {
          setRole(value);
          setRoleMissing(false);
          onRole();
        }}
        options={options}
        error={roleMissing ? 'Choose a role' : errors['role']}
        hint={isAssignable(role) ? ROLE_HINTS[role] : undefined}
      />
      <ScopeField
        value={scope}
        onChange={(value) => {
          setScope(value);
          setScopeMissing(false);
        }}
        error={scopeMissing ? PORTAL_NEEDS_SCOPE : errors['clientScope']}
      />
    </>
  );
  const chosen = (): RoleAndScope | null => {
    if (!isAssignable(role)) {
      setRoleMissing(true);
      return null;
    }
    if (scopeMissingFor(role, scope)) {
      setScopeMissing(true);
      return null;
    }
    return { role, clientScope: scope === EVERY_CLIENT ? null : scope };
  };
  return { fields, chosen };
}

/** What one more seat costs, shown before it is bought: a staff seat, or a field seat. */
function SeatPrice({ purchase }: { readonly purchase: SeatPurchase }) {
  const renewal = purchase.periodEnd === null ? 'the next renewal' : formatDay(purchase.periodEnd);
  const every =
    purchase.interval === null
      ? t('user_form.at_each_renewal')
      : t('user_form.each_interval', { interval: purchase.interval });
  return (
    <p className={confirm['text']} role="status">
      {seatNeededSentence(purchase)} {t('user_form.one_more_costs')}{' '}
      <strong>{formatMoney(purchase.amountDue, purchase.currency)}</strong>{' '}
      {t('user_form.now_for_the_rest_of')} {renewal}
      {t('user_form.then')} {seatsBilledPhrase(purchase)} {every}.
    </p>
  );
}

/** What a form that may need one more seat sends beside its own fields. */
interface SeatConfirmation {
  readonly addSeat?: { readonly prorationDate: number };
}

/**
 * The price of one more seat, for a form that may need one: once the Worker has
 * said the paid ones are all taken, the form shows what one more costs, and
 * sending again with that price confirmed buys the seat, then does what was
 * asked. A role chosen after that is another request, so `forget` drops the
 * price.
 */
function useSeatPurchase<TInput>(mutation: FormMutation<TInput>): {
  readonly priced: FormMutation<TInput>;
  readonly confirmation: SeatConfirmation;
  readonly price: ReactNode;
  readonly offered: boolean;
  readonly forget: () => void;
} {
  const [purchase, setPurchase] = useState<SeatPurchase | null>(null);
  return {
    priced: {
      isPending: mutation.isPending,
      mutate: (variables, options) => {
        mutation.mutate(variables, {
          ...(options?.onSuccess === undefined ? {} : { onSuccess: options.onSuccess }),
          onError: (error) => {
            const offered = seatPurchaseOf(error);
            setPurchase(offered);
            if (offered === null) {
              options?.onError?.(error);
            }
          },
        });
      },
    },
    confirmation: purchase === null ? {} : { addSeat: { prorationDate: purchase.prorationDate } },
    price: purchase === null ? null : <SeatPrice purchase={purchase} />,
    offered: purchase !== null,
    forget: () => {
      setPurchase(null);
    },
  };
}

interface UserFormProps {
  readonly mutation: FormMutation<UserInput>;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

export function UserForm({ mutation, onSaved, onCancel }: UserFormProps) {
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mustChangePassword, setMustChangePassword] = useState(true);
  const seat = useSeatPurchase(mutation);
  const { errors, pending, submit } = useSubmit(userInputSchema, seat.priced);
  const roleAndScope = useRoleAndScope(errors, seat.forget);

  return (
    <form
      aria-label={t('user_form.add_account')}
      onSubmit={(event) => {
        event.preventDefault();
        const chosen = roleAndScope.chosen();
        if (chosen !== null) {
          submit(
            { username, email, ...chosen, password, mustChangePassword, ...seat.confirmation },
            onSaved,
          );
        }
      }}
    >
      <TextField
        label={t('credential_request_form.username')}
        value={username}
        onChange={setUsername}
        error={errors['username']}
        required
        autoComplete="off"
        hint={t('user_form.letters_digits_dots_dashes_and')}
      />
      <TextField
        label={t('user_form.email')}
        value={email}
        onChange={setEmail}
        error={errors['email']}
        inputMode="email"
        hint={t('user_form.where_a_password_reset_link')}
      />
      {roleAndScope.fields}

      <div className={editor['header']}>
        <button
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          onClick={() => {
            setPassword(randomPassword());
          }}
        >
          {t('password_form.generate_a_password')}
        </button>
        <p className={editor['empty']}>{t('user_form.they_can_change_it_in')}</p>
      </div>
      <TextField
        label={t('user_form.first_password')}
        value={password}
        onChange={setPassword}
        error={errors['password']}
        autoComplete="off"
      />
      <CheckboxField
        label={t('user_form.must_set_their_own_password')}
        checked={mustChangePassword}
        onChange={setMustChangePassword}
      />
      {seat.price}
      <FormActions
        submitLabel={
          seat.offered ? t('user_form.buy_the_seat_and_add') : t('user_form.add_account')
        }
        pending={pending}
        onCancel={onCancel}
        error={errors['_form']}
      />
    </form>
  );
}

interface UserEditFormProps {
  readonly user: User;
  readonly mutation: FormMutation<UserPatch>;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

export function UserEditForm({ user, mutation, onSaved, onCancel }: UserEditFormProps) {
  const [email, setEmail] = useState(user.email);
  const [role, setRole] = useState<string>(user.role);
  const [revealGranted, setRevealGranted] = useState(user.revealGranted);
  const [scope, setScope] = useState(user.clientScope ?? EVERY_CLIENT);
  const [scopeMissing, setScopeMissing] = useState(false);
  const seat = useSeatPurchase(mutation);
  const { errors, pending, submit } = useSubmit(userPatchSchema, seat.priced);
  const clientScope = scope === EVERY_CLIENT ? null : scope;
  const options = useRoleOptions(
    roleOptions.filter((option) => option.value !== NO_ROLE),
    user.role,
  );

  return (
    <form
      aria-label={t('user_form.save_account')}
      onSubmit={(event) => {
        event.preventDefault();
        if (scopeMissingFor(role, scope)) {
          setScopeMissing(true);
          return;
        }
        const grant = isAssignable(role) && isFieldAccount(role) ? { revealGranted } : {};
        submit(
          isAssignable(role)
            ? { email, role, clientScope, ...grant, ...seat.confirmation }
            : { email, clientScope },
          onSaved,
        );
      }}
    >
      <TextField
        label={t('user_form.email')}
        value={email}
        onChange={setEmail}
        error={errors['email']}
        inputMode="email"
      />
      <SelectField
        label={t('sign_off.role')}
        value={role}
        onChange={(value) => {
          setRole(value);
          seat.forget();
        }}
        options={options}
        error={errors['role']}
        hint={isAssignable(role) ? ROLE_HINTS[role] : undefined}
      />
      {/* A per-client scope: the account reaches this one
          client's nodes and records and nothing else, whatever its role. */}
      <ScopeField
        value={scope}
        onChange={(value) => {
          setScope(value);
          setScopeMissing(false);
        }}
        error={scopeMissing ? PORTAL_NEEDS_SCOPE : errors['clientScope']}
      />
      {isAssignable(role) && isFieldAccount(role) ? (
        <CheckboxField
          label={t('user_form.may_reveal_stored_secrets')}
          checked={revealGranted}
          onChange={setRevealGranted}
          hint={REVEAL_HINT}
        />
      ) : null}
      {seat.price}
      <FormActions
        submitLabel={
          seat.offered ? t('user_form.buy_the_seat_and_save') : t('user_form.save_account')
        }
        pending={pending}
        onCancel={onCancel}
        error={errors['_form']}
      />
    </form>
  );
}

interface InvitationFormProps {
  readonly mutation: FormMutation<InvitationInput>;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

/** Invite an address: the role and the limit an account would have, and no password. */
export function InvitationForm({ mutation, onSaved, onCancel }: InvitationFormProps) {
  const [email, setEmail] = useState('');
  const seat = useSeatPurchase(mutation);
  const { errors, pending, submit } = useSubmit(invitationInputSchema, seat.priced);
  const roleAndScope = useRoleAndScope(errors, seat.forget);

  return (
    <form
      aria-label={t('user_form.invite_by_email')}
      onSubmit={(event) => {
        event.preventDefault();
        const chosen = roleAndScope.chosen();
        if (chosen !== null) {
          submit({ email, ...chosen, ...seat.confirmation }, onSaved);
        }
      }}
    >
      <TextField
        label={t('user_form.email')}
        value={email}
        onChange={setEmail}
        error={errors['email']}
        inputMode="email"
        required
        hint={`The link goes here and works for ${String(INVITATION_TTL_DAYS)} days; opening it joins the organization`}
      />
      {roleAndScope.fields}
      {seat.price}
      <FormActions
        submitLabel={seat.offered ? t('user_form.buy_the_seat_and_send') : 'Send invitation'}
        pending={pending}
        onCancel={onCancel}
        error={errors['_form']}
      />
    </form>
  );
}
