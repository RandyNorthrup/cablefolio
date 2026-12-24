// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useRef, useState } from 'react';
import { MCP_ENDPOINT, MCP_TOOL_CALLS_PER_HOUR } from '../../../shared/constants.ts';
import { APP_NAME } from '../../app-name.ts';
import { NARROW_WIDTH_QUERY } from '../../constants.ts';
import { useMediaQuery } from '../../hooks/use-media-query.ts';
import { t } from '../../i18n/index.ts';
import { CopyButton } from '../CopyButton.tsx';
import { PlanNote, usePlanFeature } from '../PlanFeature.tsx';
import { Section } from '../Section.tsx';
import { type SegmentOption, SegmentedControl } from '../SegmentedControl.tsx';
import { aiClientSnippets, TOKEN_PLACEHOLDER, tokenVariable } from './ai-client-snippets.ts';
import styles from './ConnectAiClient.module.css';

// "Connect an AI client": where a customer points their own AI assistant at the
// MCP server. The server's address to copy, then one short recipe per kind of
// client — each the exact form that client documents — with the token's place
// marked: a token is shown once, when it is made, and never filled in here.
// What the server may read, and what it never returns, is said first, because
// that is what someone deciding whether to connect an AI to their client
// records needs to know.

type AiClient = 'claude' | 'claude-code' | 'desktop-config' | 'other';

const CLIENT_OPTIONS: readonly SegmentOption<AiClient>[] = [
  { value: 'claude', label: 'Claude', hint: 'claude.ai, Claude Desktop, and the mobile apps' },
  { value: 'claude-code', label: 'Claude Code' },
  { value: 'desktop-config', label: 'Desktop config', hint: 'Claude Desktop’s own config file' },
  {
    value: 'other',
    label: 'Other clients',
    hint: 'Cursor, VS Code, and any Streamable HTTP client',
  },
];

/** The id the panel's block carries, so another page can link straight to it. */
export const CONNECT_AI_CLIENT_ANCHOR = 'connect-ai-client';

/** How far a wrapped line of a snippet hangs in from where its line starts, in characters. */
const HANGING_INDENT_CH = 2;

interface SnippetLine {
  /** Where the line starts in the snippet: unique, so it keys the line. */
  readonly offset: number;
  /** Its leading spaces, kept as a measure rather than as text. */
  readonly indent: number;
  readonly text: string;
}

/** A snippet's lines, each with its indentation measured. */
function snippetLines(value: string): SnippetLine[] {
  const lines: SnippetLine[] = [];
  let offset = 0;
  for (const line of value.split('\n')) {
    const text = line.trimStart();
    lines.push({ offset, indent: line.length - text.length, text });
    offset += line.length + 1;
  }
  return lines;
}

/**
 * A block of text to paste, with its name and a copy button. On a phone a
 * long line wraps under its own indentation, a little further in, so the
 * JSON keeps its shape instead of running back to the left edge.
 */
function Snippet({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <figure className={styles['snippet']}>
      <figcaption className={styles['caption']}>
        <span>{label}</span>
        <CopyButton label={label} value={value} />
      </figcaption>
      <pre className={styles['code']}>
        <code>
          {snippetLines(value).map((line) => (
            <span
              key={line.offset}
              className={styles['line']}
              style={{
                paddingInlineStart: `${String(line.indent + HANGING_INDENT_CH)}ch`,
                textIndent: `-${String(HANGING_INDENT_CH)}ch`,
              }}
            >
              {line.text}
            </span>
          ))}
        </code>
      </pre>
    </figure>
  );
}

interface ConnectAiClientProps {
  /** Whether what sits above the panel has loaded, so a link to it lands where it ends up. */
  readonly settled: boolean;
}

export function ConnectAiClient({ settled }: ConnectAiClientProps) {
  const [client, setClient] = useState<AiClient>('claude');
  const block = useRef<HTMLDivElement>(null);
  const narrow = useMediaQuery(NARROW_WIDTH_QUERY);
  // Opened from the API reference's link: brought into view once the page above it is drawn.
  useEffect(() => {
    if (settled && window.location.hash === `#${CONNECT_AI_CLIENT_ANCHOR}`) {
      block.current?.scrollIntoView({ block: 'start' });
    }
  }, [settled]);
  const snippets = aiClientSnippets(window.location.origin, APP_NAME);
  // The MCP server is Pro and above: on a plan without it the section says so
  // instead of showing how to connect, and the Worker refuses the endpoint
  // whatever this draws (worker/http/plan.ts).
  const plan = usePlanFeature(MCP_ENDPOINT.planFeature);
  if (!plan.included) {
    return (
      <div id={CONNECT_AI_CLIENT_ANCHOR} ref={block}>
        <Section title={t('connect_ai_client.connect_an_ai_client')}>
          <PlanNote feature={MCP_ENDPOINT.planFeature} />
        </Section>
      </div>
    );
  }
  return (
    <div id={CONNECT_AI_CLIENT_ANCHOR} ref={block}>
      <Section title={t('connect_ai_client.connect_an_ai_client')}>
        <div className={styles['panel']}>
          <p className={styles['lead']}>
            {t('connect_ai_client.let_your_own_ai_assistant')} {APP_NAME}
            {t('connect_ai_client.what_is_in_a_rack')}{' '}
            <strong>{t('connect_ai_client.read')}</strong>{' '}
            {t('connect_ai_client.token_above_and_put_it')}{' '}
            <code className={styles['inline']}>{TOKEN_PLACEHOLDER}</code>{' '}
            {t('connect_ai_client.stands')}
          </p>
          <div className={styles['url']}>
            <span className={styles['label']}>{t('connect_ai_client.server_url')}</span>
            <span className={styles['url-row']}>
              {/* A narrow screen breaks the address between the site and the path, not mid-word. */}
              <code className={styles['url-value']}>
                {window.location.origin}
                <wbr />
                {MCP_ENDPOINT.path}
              </code>
              <CopyButton label={t('connect_ai_client.server_url_2')} value={snippets.url} />
            </span>
          </div>
          <div className={styles['choice']}>
            <SegmentedControl
              label={t('connect_ai_client.ai_client')}
              value={client}
              onChange={setClient}
              options={CLIENT_OPTIONS}
              columns={narrow ? 2 : undefined}
            />
          </div>
          <div className={styles['recipe']}>
            {client === 'claude' ? (
              <>
                <ol className={styles['steps']}>
                  <li>
                    {t('connect_ai_client.in_claude_open')}{' '}
                    <strong>{t('connect_ai_client.customize_connectors')}</strong>{' '}
                    {t('connect_ai_client.and_choose')}{' '}
                    <strong>{t('connect_ai_client.add_custom_connector')}</strong>{' '}
                    {t('connect_ai_client.on_a_team_or_enterprise')}{' '}
                    <strong>{t('connect_ai_client.organization_settings_connectors')}</strong>).
                  </li>
                  <li>
                    {t('connect_ai_client.name_it')} {APP_NAME}{' '}
                    {t('connect_ai_client.and_paste_the_server_url')}
                  </li>
                  <li>
                    {t('connect_ai_client.under')}{' '}
                    <strong>{t('connect_ai_client.authentication')}</strong>{' '}
                    {t('connect_ai_client.choose')}{' '}
                    <strong>{t('connect_ai_client.no_sign_in')}</strong>
                    {t('connect_ai_client.and_under')}{' '}
                    <strong>{t('connect_ai_client.request_headers')}</strong>{' '}
                    {t('connect_ai_client.add')}
                  </li>
                </ol>
                <Snippet label={t('connect_ai_client.request_header')} value={snippets.header} />
                <p className={styles['note']}>
                  {t('connect_ai_client.the_connector_then_works_in')}
                </p>
              </>
            ) : null}
            {client === 'claude-code' ? (
              <>
                <p className={styles['text']}>{t('connect_ai_client.run_this_in_a_terminal')}</p>
                <Snippet
                  label={t('connect_ai_client.claude_code_command')}
                  value={snippets.claudeCode}
                />
                <p className={styles['text']}>
                  {t('connect_ai_client.to_share_it_with_a')}{' '}
                  <code className={styles['inline']}>{t('connect_ai_client.mcp_json')}</code>{' '}
                  {t('connect_ai_client.and_have_each_person_set')}{' '}
                  <code className={styles['inline']}>{tokenVariable(APP_NAME)}</code>{' '}
                  {t('connect_ai_client.to_their_own_read_token')}
                </p>
                <Snippet
                  label={t('connect_ai_client.mcp_json')}
                  value={snippets.claudeCodeProject}
                />
              </>
            ) : null}
            {client === 'desktop-config' ? (
              <>
                <p className={styles['text']}>
                  {t('connect_ai_client.claude_desktop_s_config_file')}{' '}
                  <code className={styles['inline']}>{t('connect_ai_client.mcp_remote')}</code>{' '}
                  {t('connect_ai_client.bridge_which_needs_node_js')}{' '}
                  <strong>{t('connect_ai_client.settings_developer_edit_config')}</strong>
                  {t('connect_ai_client.add_this_to')}{' '}
                  <code className={styles['inline']}>
                    {t('connect_ai_client.claude_desktop_config_json')}
                  </code>
                  {t('connect_ai_client.and_restart_claude_desktop')}
                </p>
                <Snippet
                  label={t('connect_ai_client.claude_desktop_config_json')}
                  value={snippets.claudeDesktopConfig}
                />
              </>
            ) : null}
            {client === 'other' ? (
              <>
                <p className={styles['text']}>
                  {t('connect_ai_client.any_client_that_speaks_streamable')}
                </p>
                <Snippet
                  label={t('connect_ai_client.client_configuration')}
                  value={snippets.generic}
                />
                <p className={styles['note']}>
                  {t('connect_ai_client.chatgpt_s_connectors_sign_in')}
                </p>
              </>
            ) : null}
          </div>
          <p className={styles['note']}>
            {t('connect_ai_client.every_tool_call_goes_in')} {MCP_TOOL_CALLS_PER_HOUR}{' '}
            {t('connect_ai_client.calls_an_hour_revoking_the')}
          </p>
        </div>
      </Section>
    </div>
  );
}
