// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { HONEYPOT_FIELD } from '../constants.ts';

// The early-access and contact forms (site/src/pages/forms.tsx). Each is a
// labeled HTML form; this script renders its Turnstile spam check, checks the
// fields before sending (each error beside its field, a summary that takes
// focus, aria-invalid on the field), sends the form as JSON to the site's
// Worker, and announces the result in the form's status line. When the page
// carries no Turnstile site key the form says it cannot be sent and offers the
// support address, rather than letting a person fill it in for nothing.

/** The part of Turnstile's explicit-render API this script uses. */
interface TurnstileApi {
  render: (
    element: HTMLElement,
    options: {
      sitekey: string;
      action: string;
      callback: (token: string) => void;
      'expired-callback': () => void;
      'error-callback': () => void;
    },
  ) => string;
  reset: (widget: string) => void;
}

const TURNSTILE_WAIT_MS = 100;
const TURNSTILE_WAIT_TRIES = 150;

const MESSAGES = {
  success: {
    waitlist: 'You are on the list. We will email you when Cablefolio opens.',
    contact: 'Thank you — your message is with us, and a person will answer by email.',
  },
  network: 'That did not send: check your connection and try again.',
  spamCheck: 'Complete the spam check, then send again.',
  required: (label: string) => `Enter ${label.toLowerCase()}`,
  email: 'Enter an email address like name@company.com',
  tooShort: (min: number) => `Write at least ${String(min)} characters`,
} as const;

type FormName = keyof typeof MESSAGES.success;

function isFormName(value: string | undefined): value is FormName {
  return value === 'waitlist' || value === 'contact';
}

/** Whether a value is Turnstile's global: an object with the two functions this script calls. */
function isTurnstile(value: unknown): value is TurnstileApi {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'render') === 'function' &&
    typeof Reflect.get(value, 'reset') === 'function'
  );
}

function turnstile(): TurnstileApi | undefined {
  const api: unknown = Reflect.get(globalThis, 'turnstile');
  return isTurnstile(api) ? api : undefined;
}

/** Wait for Turnstile's script, which loads asynchronously, to define its global. */
async function waitForTurnstile(): Promise<TurnstileApi | undefined> {
  for (let tries = 0; tries < TURNSTILE_WAIT_TRIES; tries += 1) {
    const api = turnstile();
    if (api !== undefined) {
      return api;
    }
    await new Promise((resolve) => setTimeout(resolve, TURNSTILE_WAIT_MS));
  }
  return undefined;
}

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function controls(form: HTMLFormElement): Control[] {
  return [...form.querySelectorAll<Control>('input, select, textarea')].filter(
    (control) =>
      control.name !== HONEYPOT_FIELD && control.name !== '' && control.type !== 'search',
  );
}

function labelOf(control: Control): string {
  const label = control.labels?.[0]?.firstChild?.textContent ?? control.name;
  return label.trim();
}

/** The problem with one field, or null: required, an email's shape, a minimum length. */
export function fieldProblem(control: Control): string | null {
  const value = control.value.trim();
  if (control.required && value === '') {
    return MESSAGES.required(labelOf(control));
  }
  if (
    control instanceof HTMLInputElement &&
    control.type === 'email' &&
    value !== '' &&
    control.validity.typeMismatch
  ) {
    return MESSAGES.email;
  }
  if (
    control instanceof HTMLTextAreaElement &&
    control.minLength > 0 &&
    value.length < control.minLength
  ) {
    return MESSAGES.tooShort(control.minLength);
  }
  return null;
}

interface Problem {
  readonly field: string;
  readonly message: string;
}

function clearProblems(form: HTMLFormElement): void {
  for (const control of controls(form)) {
    control.removeAttribute('aria-invalid');
  }
  for (const error of form.querySelectorAll<HTMLElement>('[data-error-for]')) {
    error.textContent = '';
    error.hidden = true;
  }
  const summary = form.querySelector<HTMLElement>('[data-error-summary]');
  if (summary !== null) {
    summary.hidden = true;
  }
}

/** Mark each field's problem beside it, list them in the summary, and move focus to the summary. */
function showProblems(form: HTMLFormElement, problems: readonly Problem[]): void {
  const summary = form.querySelector<HTMLElement>('[data-error-summary]');
  const list = summary?.querySelector('ul');
  const items: HTMLLIElement[] = [];
  for (const problem of problems) {
    const control = controls(form).find((each) => each.name === problem.field);
    const error = form.querySelector<HTMLElement>(
      `[data-error-for="${CSS.escape(problem.field)}"]`,
    );
    const item = document.createElement('li');
    if (control !== undefined && error !== null) {
      control.setAttribute('aria-invalid', 'true');
      error.textContent = problem.message;
      error.hidden = false;
      const link = document.createElement('a');
      link.href = `#${control.id}`;
      link.textContent = problem.message;
      item.append(link);
    } else {
      item.textContent = problem.message;
    }
    items.push(item);
  }
  if (summary !== null && list !== undefined && list !== null) {
    list.replaceChildren(...items);
    summary.hidden = false;
    summary.focus();
  }
}

function setStatus(form: HTMLFormElement, message: string, tone: 'success' | 'error' | ''): void {
  const status = form.querySelector<HTMLElement>('[data-form-status]');
  if (status !== null) {
    status.textContent = message;
    status.dataset['tone'] = tone;
  }
}

function isIssueList(value: unknown): value is Problem[] {
  return (
    Array.isArray(value) &&
    value.every(
      (issue: unknown) =>
        typeof issue === 'object' &&
        issue !== null &&
        typeof Reflect.get(issue, 'field') === 'string' &&
        typeof Reflect.get(issue, 'message') === 'string',
    )
  );
}

interface FormState {
  token: string;
  widget: string | null;
}

async function submit(
  form: HTMLFormElement,
  name: FormName,
  state: FormState,
  api: TurnstileApi | undefined,
): Promise<void> {
  clearProblems(form);
  setStatus(form, '', '');
  const problems = controls(form).flatMap((control) => {
    const message = fieldProblem(control);
    return message === null ? [] : [{ field: control.name, message }];
  });
  if (state.token === '') {
    problems.push({ field: 'turnstileToken', message: MESSAGES.spamCheck });
  }
  if (problems.length > 0) {
    showProblems(form, problems);
    return;
  }
  const body: Record<string, string> = { turnstileToken: state.token };
  for (const control of form.querySelectorAll<Control>('input, select, textarea')) {
    if (control.name !== '') {
      body[control.name] = control.value;
    }
  }
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (button !== null) {
    button.disabled = true;
  }
  try {
    const response = await fetch(form.action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const reply: unknown = await response.json().catch(() => null);
    if (response.ok) {
      form.reset();
      setStatus(form, MESSAGES.success[name], 'success');
    } else {
      const issues: unknown =
        typeof reply === 'object' && reply !== null ? Reflect.get(reply, 'issues') : undefined;
      const message: unknown =
        typeof reply === 'object' && reply !== null ? Reflect.get(reply, 'message') : undefined;
      if (isIssueList(issues) && issues.length > 0) {
        showProblems(form, issues);
      }
      setStatus(form, typeof message === 'string' ? message : MESSAGES.network, 'error');
    }
  } catch {
    setStatus(form, MESSAGES.network, 'error');
  } finally {
    if (button !== null) {
      button.disabled = false;
    }
    // A token is spent by one submission; the widget issues a fresh one.
    state.token = '';
    if (api !== undefined && state.widget !== null) {
      api.reset(state.widget);
    }
  }
}

async function startForm(form: HTMLFormElement, siteKey: string): Promise<void> {
  const name = form.dataset['form'];
  if (!isFormName(name)) {
    return;
  }
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  const unavailable = form.querySelector<HTMLElement>('[data-forms-unavailable]');
  const slot = form.querySelector<HTMLElement>('[data-turnstile]');
  const state: FormState = { token: '', widget: null };
  // The form is taken over at once, before the spam check has loaded: a
  // submission that early is checked here and told what is missing, never
  // posted natively to an endpoint that reads only JSON.
  const spamCheck: { api?: TurnstileApi } = {};
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void submit(form, name, state, spamCheck.api);
  });
  const api = siteKey === '' ? undefined : await waitForTurnstile();
  if (api === undefined || slot === null) {
    if (unavailable !== null) {
      unavailable.hidden = false;
    }
    if (button !== null) {
      button.disabled = true;
    }
    return;
  }
  spamCheck.api = api;
  state.widget = api.render(slot, {
    sitekey: siteKey,
    action: slot.dataset['action'] ?? name,
    callback: (token) => {
      state.token = token;
    },
    'expired-callback': () => {
      state.token = '';
    },
    'error-callback': () => {
      state.token = '';
    },
  });
}

/** A topic named in the address (`/support/?topic=security`) is chosen in the contact form. */
function chooseTopic(root: Document): void {
  const topic = new URLSearchParams(root.location.search).get('topic');
  const select = root.querySelector<HTMLSelectElement>('select[name="topic"]');
  if (
    topic !== null &&
    select !== null &&
    [...select.options].some((option) => option.value === topic)
  ) {
    select.value = topic;
  }
}

export function startForms(root: Document = document): void {
  const forms = [...root.querySelectorAll<HTMLFormElement>('form[data-form]')];
  if (forms.length === 0) {
    return;
  }
  chooseTopic(root);
  const siteKey =
    root.querySelector<HTMLMetaElement>('meta[name="turnstile-site-key"]')?.content ?? '';
  for (const form of forms) {
    void startForm(form, siteKey);
  }
}
