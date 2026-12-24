// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { APP_NAME } from '../app-name.ts';
import { App } from '../App.tsx';
import { SESSION_ROWS } from '../constants.ts';
import { type FakeHandler, fakeApi } from '../test-utils/fake-api.ts';
import { signedInSession } from '../test-utils/fixtures.ts';
import type { MfaStatus } from '../../shared/schemas/mfa.ts';
import type { SessionEntry } from '../../shared/schemas/user.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const SIGNED_IN_AT = '2026-09-01T09:30:00.000Z';
const EXPIRES_AT = '2026-10-01T09:30:00.000Z';

const laptop: SessionEntry = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  createdAt: SIGNED_IN_AT,
  lastSeenAt: new Date().toISOString(),
  expiresAt: EXPIRES_AT,
  userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/128.0',
  device: 'Chrome on Windows',
  ip: '198.51.100.2',
  current: true,
};

const phone: SessionEntry = {
  ...laptop,
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
  lastSeenAt: '2026-08-20T09:30:00.000Z',
  userAgent: 'Mozilla/5.0 (iPhone) Safari/605.1',
  device: 'Safari on iPhone',
  ip: '203.0.113.7',
  current: false,
};

const tablet: SessionEntry = {
  ...phone,
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
  device: 'Safari on iPad',
};

const RECOVERY_CODES = Array.from({ length: 10 }, (_, index) => `abcd-efg${String(index)}`);
const SETUP = {
  secret: 'JBSWY3DPEHPK3PXP',
  uri: 'otpauth://totp/Project%20Map:randy?secret=JBSWY3DPEHPK3PXP',
};
const WRONG_CODE = {
  status: HTTP_STATUS.BAD_REQUEST,
  body: { error: API_ERROR.INVALID_CODE, message: 'That code is not right' },
};

interface SecurityApiOptions {
  readonly sessions?: SessionEntry[];
  readonly mfa?: MfaStatus;
  readonly credentials?: boolean;
  readonly routes?: Record<string, FakeHandler>;
}

/** The security page's reads, with the mutable state the tests flip. */
function securityApi({
  sessions = [laptop, phone],
  mfa = { enabled: false, recoveryCodesLeft: 0 },
  credentials = true,
  routes = {},
}: SecurityApiOptions = {}) {
  const state = { sessions, mfa };
  const api = fakeApi({
    'GET /api/auth/session': {
      status: HTTP_STATUS.OK,
      body: { ...signedInSession, role: 'user', credentials, mfaEnabled: mfa.enabled },
    },
    'GET /api/users/me/sessions': () => ({
      status: HTTP_STATUS.OK,
      body: { sessions: state.sessions },
    }),
    'GET /api/users/me/mfa': () => ({ status: HTTP_STATUS.OK, body: state.mfa }),
    ...routes,
  });
  return { ...api, state };
}

async function openPage(): Promise<void> {
  render(<App initialPath="/security" />);
  await screen.findByRole('heading', { level: 1, name: 'Security' });
}

async function openSecondFactor(): Promise<HTMLElement> {
  await openPage();
  const section = await screen.findByRole('region', { name: 'Second factor' });
  await within(section).findByText(/^O(?:n|ff) · /u);
  return section;
}

function stubClipboard(): ReturnType<typeof vi.fn> {
  const writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  return writeText;
}

function submitCode(form: HTMLElement, code: string): void {
  fireEvent.change(within(form).getByLabelText('Code from the app'), { target: { value: code } });
  fireEvent.submit(form);
}

/** The recovery codes, shown once, are confirmed away. */
async function expectCodesThenSave(): Promise<void> {
  const group = await screen.findByRole('group', { name: 'Recovery codes' });
  expect(
    within(group)
      .getAllByRole('listitem')
      .map((item) => item.textContent),
  ).toEqual(RECOVERY_CODES);
  fireEvent.click(within(group).getByRole('button', { name: 'I have saved these' }));
  await waitFor(() => {
    expect(screen.queryByRole('group', { name: 'Recovery codes' })).not.toBeInTheDocument();
  });
}

describe('SecurityPage: signed-in devices', () => {
  it('lists each device with where and when, marks this one, and offers to end the others', async () => {
    securityApi();
    await openPage();
    await waitFor(() => {
      expect(document.title).toBe(`Security · ${APP_NAME}`);
    });
    const list = await screen.findByRole('list', { name: 'Signed-in devices' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Chrome on Windows');
    expect(rows[0]).toHaveTextContent('This device');
    expect(rows[0]).toHaveTextContent('198.51.100.2');
    expect(rows[0]).toHaveTextContent(/Signed in .*2026/u);
    expect(rows[0]).toHaveTextContent('Last active just now');
    expect(within(rows[0]!).queryByRole('button')).not.toBeInTheDocument();
    expect(rows[1]).toHaveTextContent('Safari on iPhone');
    expect(rows[1]).not.toHaveTextContent('This device');
    expect(rows[1]).toHaveTextContent(/Last active .*2026/u);
    expect(
      within(rows[1]!).getByRole('button', { name: 'End session on Safari on iPhone' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out everywhere else' })).toBeEnabled();
  });

  it('draws this device and the first few others, and the rest on request', async () => {
    const others = Array.from({ length: SESSION_ROWS + 1 }, (_, index) => ({
      ...phone,
      id: `0190a0c0-0000-7000-8000-00000000${String(index).padStart(4, '0')}`,
    }));
    securityApi({ sessions: [...others, laptop] });
    await openPage();
    const list = await screen.findByRole('list', { name: 'Signed-in devices' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(SESSION_ROWS);
    expect(rows[0]).toHaveTextContent('This device');
    fireEvent.click(screen.getByRole('button', { name: 'Show 2 more' }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(others.length + 1);
    expect(screen.queryByRole('button', { name: /^Show/u })).not.toBeInTheDocument();
  });

  it('ends one device after a confirm and says so', async () => {
    const api = securityApi({
      routes: { [`DELETE /api/users/me/sessions/${phone.id}`]: { status: HTTP_STATUS.NO_CONTENT } },
    });
    await openPage();
    fireEvent.click(await screen.findByRole('button', { name: 'End session on Safari on iPhone' }));
    const dialog = screen.getByRole('dialog', { name: 'End this session?' });
    expect(dialog).toHaveTextContent('203.0.113.7');
    api.state.sessions = [laptop];
    fireEvent.click(within(dialog).getByRole('button', { name: 'End session' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    expect(await screen.findByText('Session ended')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText('Safari on iPhone')).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Sign out everywhere else' })).toBeDisabled();
    expect(screen.getByText('You are signed in on this device only.')).toBeInTheDocument();
  });

  it('signs out everywhere else after a confirm and counts the devices', async () => {
    const api = securityApi({
      sessions: [laptop, phone, tablet],
      routes: {
        'DELETE /api/users/me/sessions': { status: HTTP_STATUS.OK, body: { revoked: 2 } },
      },
    });
    await openPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Sign out everywhere else' }));
    const dialog = screen.getByRole('dialog', { name: 'Sign out everywhere else?' });
    expect(dialog).toHaveTextContent('(2)');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign out everywhere else' }));
    expect(await screen.findByText('Signed out of 2 other devices')).toBeInTheDocument();
    expect(api.calls.filter((call) => call.method === 'DELETE')).toHaveLength(1);
  });

  it('keeps a failed sign-out-everywhere in the confirm, then counts a single device', async () => {
    let attempts = 0;
    securityApi({
      routes: {
        'DELETE /api/users/me/sessions': () => {
          attempts += 1;
          return attempts === 1
            ? {
                status: HTTP_STATUS.INTERNAL_SERVER_ERROR,
                body: { error: API_ERROR.INTERNAL, message: 'Something went wrong' },
              }
            : { status: HTTP_STATUS.OK, body: { revoked: 1 } };
        },
      },
    });
    await openPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Sign out everywhere else' }));
    const dialog = screen.getByRole('dialog', { name: 'Sign out everywhere else?' });
    const confirm = within(dialog).getByRole('button', { name: 'Sign out everywhere else' });
    fireEvent.click(confirm);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Something went wrong');
    fireEvent.click(confirm);
    expect(await screen.findByText('Signed out of 1 other device')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('keeps a failed end in the confirm with the server’s words', async () => {
    securityApi({
      routes: {
        [`DELETE /api/users/me/sessions/${phone.id}`]: {
          status: HTTP_STATUS.NOT_FOUND,
          body: { error: API_ERROR.NOT_FOUND, message: 'Session not found' },
        },
      },
    });
    await openPage();
    fireEvent.click(await screen.findByRole('button', { name: 'End session on Safari on iPhone' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'End session' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Session not found');
  });
});

describe('SecurityPage: second factor', () => {
  it('says the credential key is needed instead of offering to enroll', async () => {
    securityApi({ credentials: false });
    const section = await openSecondFactor();
    expect(section).toHaveTextContent('Off');
    expect(section).toHaveTextContent(
      'The second factor needs the credential key set on the Worker',
    );
    expect(
      within(section).queryByRole('button', { name: 'Add an authenticator app' }),
    ).not.toBeInTheDocument();
  });

  it('enrolls an app from the secret and a first code, then shows the recovery codes once', async () => {
    const writeText = stubClipboard();
    const api = securityApi({
      routes: {
        'POST /api/users/me/mfa/setup': { status: HTTP_STATUS.OK, body: SETUP },
        'POST /api/users/me/mfa/enable': (body) => {
          if ((body as { code: string }).code !== '123456') {
            return WRONG_CODE;
          }
          api.state.mfa = { enabled: true, recoveryCodesLeft: 10 };
          return { status: HTTP_STATUS.OK, body: { recoveryCodes: RECOVERY_CODES } };
        },
      },
    });
    const section = await openSecondFactor();
    expect(section).toHaveTextContent('Off · the password alone signs you in');
    fireEvent.click(within(section).getByRole('button', { name: 'Add an authenticator app' }));
    const form = await within(section).findByRole('form', { name: 'Turn on' });
    expect(
      within(form).getByRole('img', { name: 'Scan with your authenticator app' }),
    ).toBeInTheDocument();
    expect(within(form).getByLabelText('Secret')).toHaveTextContent(SETUP.secret);
    fireEvent.click(within(form).getByRole('button', { name: 'Copy secret' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(SETUP.secret);
    });
    const field = within(form).getByLabelText('Code from the app');
    expect(field).toHaveAttribute('inputmode', 'numeric');
    expect(field).toHaveAttribute('autocomplete', 'one-time-code');

    submitCode(form, '000000');
    expect(await within(form).findByRole('alert')).toHaveTextContent('That code is not right');
    submitCode(form, ' 123456 ');
    const group = await screen.findByRole('group', { name: 'Recovery codes' });
    fireEvent.click(within(group).getByRole('button', { name: 'Copy all recovery codes' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(RECOVERY_CODES.join('\n'));
    });
    expect(
      api.calls.filter((call) => call.path.endsWith('/enable')).map((call) => call.body),
    ).toEqual([{ code: '000000' }, { code: '123456' }]);
    await expectCodesThenSave();
    expect(await within(section).findByText('On · 10 recovery codes left')).toBeInTheDocument();
    expect(screen.getByText('Second factor on')).toBeInTheDocument();
  });

  it('issues new recovery codes for a code and turns the factor off for the password and a code', async () => {
    const api = securityApi({
      mfa: { enabled: true, recoveryCodesLeft: 1 },
      routes: {
        'POST /api/users/me/mfa/recovery-codes': () => {
          api.state.mfa = { enabled: true, recoveryCodesLeft: 10 };
          return { status: HTTP_STATUS.OK, body: { recoveryCodes: RECOVERY_CODES } };
        },
        'POST /api/users/me/mfa/disable': () => {
          api.state.mfa = { enabled: false, recoveryCodesLeft: 0 };
          return { status: HTTP_STATUS.NO_CONTENT };
        },
      },
    });
    const section = await openSecondFactor();
    expect(section).toHaveTextContent('On · 1 recovery code left');
    fireEvent.click(within(section).getByRole('button', { name: 'New recovery codes' }));
    const form = screen.getByRole('form', { name: 'Get new codes' });
    expect(within(form).getByLabelText('Code from the app')).toHaveFocus();
    submitCode(form, '654321');
    await expectCodesThenSave();
    expect(await within(section).findByText('On · 10 recovery codes left')).toBeInTheDocument();

    fireEvent.click(within(section).getByRole('button', { name: 'Turn off' }));
    const dialog = screen.getByRole('dialog', { name: 'Turn off the second factor?' });
    fireEvent.change(within(dialog).getByLabelText('Password'), { target: { value: 'pw-1' } });
    fireEvent.change(within(dialog).getByLabelText('Code'), { target: { value: 'abcd-efg1' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(api.calls.find((call) => call.path.endsWith('/disable'))?.body).toEqual({
      password: 'pw-1',
      code: 'abcd-efg1',
    });
    expect(await within(section).findByText(/^Off · /u)).toBeInTheDocument();
    expect(api.calls.find((call) => call.path.endsWith('/recovery-codes'))?.body).toEqual({
      code: '654321',
    });
  });

  it('keeps a lockout at turn-off in the confirm, in the server’s words', async () => {
    securityApi({
      mfa: { enabled: true, recoveryCodesLeft: 3 },
      routes: {
        'POST /api/users/me/mfa/disable': {
          status: HTTP_STATUS.TOO_MANY_REQUESTS,
          body: { error: API_ERROR.RATE_LIMITED, message: 'Too many attempts; try again later' },
        },
      },
    });
    const section = await openSecondFactor();
    fireEvent.click(within(section).getByRole('button', { name: 'Turn off' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Too many attempts');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(section).toHaveTextContent('On · 3 recovery codes left');
  });

  it('passes a refusal to start enrollment on instead of opening the form', async () => {
    securityApi({
      routes: {
        'POST /api/users/me/mfa/setup': {
          status: HTTP_STATUS.SERVICE_UNAVAILABLE,
          body: {
            error: API_ERROR.CREDENTIALS_UNAVAILABLE,
            message: 'The second factor needs CREDENTIAL_KEY',
          },
        },
      },
    });
    const section = await openSecondFactor();
    fireEvent.click(within(section).getByRole('button', { name: 'Add an authenticator app' }));
    expect(await within(section).findByRole('alert')).toHaveTextContent('needs CREDENTIAL_KEY');
    expect(within(section).queryByRole('form')).not.toBeInTheDocument();
  });

  it('lets enrollment be abandoned before it is on', async () => {
    securityApi({
      routes: { 'POST /api/users/me/mfa/setup': { status: HTTP_STATUS.OK, body: SETUP } },
    });
    const section = await openSecondFactor();
    fireEvent.click(within(section).getByRole('button', { name: 'Add an authenticator app' }));
    const form = await within(section).findByRole('form', { name: 'Turn on' });
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(await within(section).findByText(/^Off · /u)).toBeInTheDocument();
    expect(within(section).queryByRole('form')).not.toBeInTheDocument();
  });
});
