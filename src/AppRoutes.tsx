// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { lazy, type ReactNode, Suspense } from 'react';
import { Route, Switch } from 'wouter';
import { SessionGate } from './auth/SessionGate.tsx';
import { StatusMessage } from './components/StatusMessage.tsx';
import { t } from './i18n/first-load.ts';
import { LoginPage } from './pages/LoginPage.tsx';

// The login page is the only thing an anonymous visitor ever loads, so the
// rest of the app lives in its own chunk that is fetched only once the
// session gate has confirmed a signed-in user.
const AuthenticatedApp = lazy(async () => {
  const module = await import('./authenticated/AuthenticatedApp.tsx');
  return { default: module.AuthenticatedApp };
});

// What a visitor opens from a link or once in a while: not with the sign-in.
const ForgotPage = lazy(async () => {
  const module = await import('./pages/ForgotPage.tsx');
  return { default: module.ForgotPage };
});
const InvitePage = lazy(async () => {
  const module = await import('./pages/InvitePage.tsx');
  return { default: module.InvitePage };
});
const ResetPage = lazy(async () => {
  const module = await import('./pages/ResetPage.tsx');
  return { default: module.ResetPage };
});
const SignupPage = lazy(async () => {
  const module = await import('./pages/SignupPage.tsx');
  return { default: module.SignupPage };
});
const VerifyPage = lazy(async () => {
  const module = await import('./pages/VerifyPage.tsx');
  return { default: module.VerifyPage };
});

// The app's pages about itself: the user guide, What's new, the accessibility
// statement, and the privacy notice. They are readable signed out, so they sit
// beside the sign-in rather than behind the session gate, and each is its own
// chunk: the sign-in page links to the privacy notice without carrying the
// guide or the changelog.
const DocsFrame = lazy(async () => {
  const module = await import('./docs/DocsFrame.tsx');
  return { default: module.DocsFrame };
});
const HelpPage = lazy(async () => {
  const module = await import('./docs/HelpPage.tsx');
  return { default: module.HelpPage };
});
const AboutPage = lazy(async () => {
  const module = await import('./docs/AboutPage.tsx');
  return { default: module.AboutPage };
});
const AccessibilityPage = lazy(async () => {
  const module = await import('./docs/TrustPages.tsx');
  return { default: module.AccessibilityPage };
});
const PrivacyPage = lazy(async () => {
  const module = await import('./docs/TrustPages.tsx');
  return { default: module.PrivacyPage };
});

/** What stands in for a part of the app that is still on its way. */
function Loading() {
  return <StatusMessage>{t('app_routes.loading')}</StatusMessage>;
}

/** One of the pages about the app, in its frame, once both have loaded. */
function Docs({ children }: { readonly children: ReactNode }) {
  return (
    <Suspense fallback={<Loading />}>
      <DocsFrame>{children}</DocsFrame>
    </Suspense>
  );
}

export function AppRoutes() {
  return (
    <Suspense fallback={<Loading />}>
      <Switch>
        <Route path="/login" component={LoginPage} />
        <Route path="/forgot" component={ForgotPage} />
        <Route path="/reset" component={ResetPage} />
        <Route path="/signup" component={SignupPage} />
        <Route path="/verify" component={VerifyPage} />
        <Route path="/invite" component={InvitePage} />
        <Route path="/help/:slug?">
          {(params) => (
            <Docs>
              <HelpPage slug={params.slug} />
            </Docs>
          )}
        </Route>
        <Route path="/about">
          <Docs>
            <AboutPage />
          </Docs>
        </Route>
        <Route path="/accessibility">
          <Docs>
            <AccessibilityPage />
          </Docs>
        </Route>
        <Route path="/privacy">
          <Docs>
            <PrivacyPage />
          </Docs>
        </Route>
        <Route>
          <SessionGate>
            <Suspense fallback={<Loading />}>
              <AuthenticatedApp />
            </Suspense>
          </SessionGate>
        </Route>
      </Switch>
    </Suspense>
  );
}
