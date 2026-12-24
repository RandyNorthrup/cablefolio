// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Fragment, type ReactNode, useMemo, useState } from 'react';
import { Link } from 'wouter';
import { API_TOKEN_PREFIX, MCP_ENDPOINT } from '../../shared/constants.ts';
import { plural } from '../../shared/plural.ts';
import {
  DEFAULT_RESPONSE,
  type JsonSchemaNode,
  type OpenApiContent,
  type OpenApiDocument,
  type OpenApiParameter,
} from '../../shared/schemas/openapi.ts';
import { OPENAPI_DOCUMENT_PATH, useOpenApiDocument } from '../api/openapi.ts';
import { Icon } from '../components/Icon.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { PageLayout } from '../components/PageLayout.tsx';
import { Section } from '../components/Section.tsx';
import { CONNECT_AI_CLIENT_ANCHOR } from '../components/tokens/ConnectAiClient.tsx';
import { Toolbar, ToolbarSearch } from '../components/Toolbar.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import {
  allowedValues,
  type Components,
  fieldsOf,
  filterGroups,
  groupOperations,
  nestedObject,
  operationCount,
  type ReferenceOperation,
  resolve,
  typeLabel,
} from './api-reference.ts';
import styles from './ApiReferencePage.module.css';
import { QueryState } from './query-state.tsx';

// The API reference: the Worker's OpenAPI document read out as a page.
// Operations sit folded under their groups, and what the filter box finds is
// shown opened; each opens to its parameters, what it takes, and what it answers, every
// schema said as a list of fields — name, type, whether it is required, what it
// is, the values it allows — with a nested record opening in place. Nothing is
// drawn until it is opened, so three hundred operations cost one list of
// summaries.

const DOWNLOAD_NAME = 'openapi.json';
const API_TOKENS_PATH = '/api-tokens';

export function ApiReferencePage() {
  useDocumentTitle('API reference');
  const reference = useOpenApiDocument();
  return (
    <>
      <PageHeader
        title={t('api_reference_page.api_reference')}
        lead={t('api_reference_page.every_route_a_script_can')}
      />
      <QueryState
        query={reference}
        what="API reference"
        render={(document) => <Reference document={document} />}
      />
    </>
  );
}

function Reference({ document }: { readonly document: OpenApiDocument }) {
  const [filter, setFilter] = useState('');
  const groups = useMemo(() => groupOperations(document), [document]);
  const shown = filterGroups(groups, filter);
  const filtering = filter.trim() !== '';
  const total = operationCount(groups);
  const matching = operationCount(shown);
  const components = document.components.schemas;
  return (
    <PageLayout asideFirst aside={<Aside document={document} />}>
      <Section title={t('api_reference_page.operations')} count={total}>
        <Toolbar
          label={t('api_reference_page.operations')}
          end={
            <span className={styles['tally']} aria-live="polite">
              {matching === total
                ? plural(total, 'operation', 'operations')
                : `${String(matching)} of ${plural(total, 'operation', 'operations')}`}
            </span>
          }
        >
          <ToolbarSearch
            label={t('api_reference_page.filter_operations')}
            placeholder={t('api_reference_page.filter_by_path_method_or')}
            value={filter}
            onChange={setFilter}
          />
        </Toolbar>
        {shown.length === 0 ? (
          <p className={surfaces['empty']}>
            {t('api_reference_page.no_operations_match')}
            {filter}
            {t('api_reference_page.try_part_of_a_path')}
          </p>
        ) : (
          <ul className={surfaces['rows']} aria-label={t('api_reference_page.groups')}>
            {shown.map((group) => (
              // What a filter finds is shown opened; without one, a group opens
              // when it is asked for.
              <li key={`${group.name} ${filtering ? 'filtered' : ''}`} className={styles['group']}>
                <Disclosure
                  startOpen={filtering}
                  summary={
                    <>
                      <span className={styles['group-name']}>{group.name}</span>
                      <span className={styles['group-lead']}>{group.description}</span>
                      <span className={styles['group-count']}>{group.operations.length}</span>
                    </>
                  }
                >
                  {() => (
                    <ul className={styles['operations']} aria-label={`${group.name} operations`}>
                      {group.operations.map((entry) => (
                        <li key={`${entry.method} ${entry.path}`}>
                          <Operation entry={entry} document={document} components={components} />
                        </li>
                      ))}
                    </ul>
                  )}
                </Disclosure>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </PageLayout>
  );
}

/**
 * A path with a place to break after each slash, so a long one wraps between
 * its segments on a phone rather than inside a name ("…/{node" / "Id}").
 */
function BreakablePath({ path }: { readonly path: string }) {
  return path.split('/').map((segment, at) => (
    <Fragment key={`${String(at)}:${segment}`}>
      {at === 0 ? null : (
        <>
          /<wbr />
        </>
      )}
      {segment}
    </Fragment>
  ));
}

function Aside({ document }: { readonly document: OpenApiDocument }) {
  return (
    <>
      <Section title={t('api_reference_page.authenticating')}>
        <div className={styles['aside-body']}>
          <p>
            {t('api_reference_page.send_a_personal_api_token')}{' '}
            <code className={surfaces['code']}>
              {t('api_reference_page.authorization_bearer')} {API_TOKEN_PREFIX}…
            </code>
            {t('api_reference_page.make_one_on_the')}{' '}
            <Link href={API_TOKENS_PATH}>{t('api_reference_page.api_tokens_page')}</Link>
            {t('api_reference_page.a_read_token_may_only')}
          </p>
          <p className={styles['muted']}>
            {document.info.title} {document.info.version} {t('api_reference_page.openapi')}{' '}
            {document.openapi}
          </p>
          <a
            className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
            href={OPENAPI_DOCUMENT_PATH}
            download={DOWNLOAD_NAME}
          >
            <Icon name="download" size="1rem" />
            {t('api_reference_page.download_openapi_json')}
          </a>
        </div>
      </Section>
      <Section title={t('api_reference_page.ai_clients_mcp')}>
        <div className={styles['aside-body']}>
          <p>
            {t('api_reference_page.an_ai_assistant_connects_at')}{' '}
            <code className={surfaces['code']}>{MCP_ENDPOINT.path}</code>{' '}
            {t('api_reference_page.with_a_read_token_a')}{' '}
            <Link href={`${API_TOKENS_PATH}#${CONNECT_AI_CLIENT_ANCHOR}`}>
              {t('connect_ai_client.connect_an_ai_client')}
            </Link>{' '}
            {t('api_reference_page.for_each_client_s_setup')}
          </p>
        </div>
      </Section>
    </>
  );
}

/** A disclosure whose content is drawn only once it is open. */
function Disclosure({
  summary,
  className,
  startOpen = false,
  children,
}: {
  readonly summary: ReactNode;
  readonly className?: string | undefined;
  readonly startOpen?: boolean | undefined;
  readonly children: () => ReactNode;
}) {
  const [open, setOpen] = useState(startOpen);
  return (
    <details
      className={className}
      open={open}
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary className={surfaces['fold']}>{summary}</summary>
      {open ? children() : null}
    </details>
  );
}

function Operation({
  entry,
  document,
  components,
}: {
  readonly entry: ReferenceOperation;
  readonly document: OpenApiDocument;
  readonly components: Components;
}) {
  const { method, path, operation } = entry;
  return (
    <Disclosure
      className={styles['operation']}
      summary={
        <>
          <span className={styles['method']} data-method={method}>
            {method.toUpperCase()}
          </span>{' '}
          <code className={styles['path']}>
            <BreakablePath path={path} />
          </code>{' '}
          <span className={styles['operation-summary']}>{operation.summary}</span>
        </>
      }
    >
      {() => (
        <div className={styles['operation-body']}>
          {operation.description === undefined ? null : <p>{operation.description}</p>}
          {operation.parameters === undefined ? null : (
            <>
              <h3 className={styles['part']}>{t('api_reference_page.parameters')}</h3>
              <Parameters parameters={operation.parameters} components={components} />
            </>
          )}
          {operation.requestBody === undefined ? null : (
            <>
              <h3 className={styles['part']}>{t('api_reference_page.request_body')}</h3>
              <Content content={operation.requestBody.content} components={components} />
            </>
          )}
          <h3 className={styles['part']}>{t('api_reference_page.responses')}</h3>
          <ul className={styles['responses']}>
            {Object.entries(operation.responses).map(([status, reply]) => {
              const response = '$ref' in reply ? errorResponse(document, reply.$ref) : reply;
              return (
                <li key={status}>
                  <p className={styles['response-line']}>
                    <span className={styles['status']}>
                      {/* The reply every refusal shares is listed under a word, not its key. */}
                      {status === DEFAULT_RESPONSE ? 'Otherwise' : status}
                    </span>{' '}
                    {response.description}
                  </p>
                  {response.content === undefined ? null : (
                    <Content content={response.content} components={components} />
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Disclosure>
  );
}

/** The shared reply a `$ref` names (the error every refusal answers with). */
function errorResponse(
  document: OpenApiDocument,
  ref: string,
): { readonly description: string; readonly content?: OpenApiContent | undefined } {
  const name = ref.split('/').at(-1) ?? '';
  return document.components.responses[name] ?? { description: ref };
}

function Parameters({
  parameters,
  components,
}: {
  readonly parameters: readonly OpenApiParameter[];
  readonly components: Components;
}) {
  return (
    <ul className={styles['fields']}>
      {parameters.map((parameter) => (
        <FieldRow
          key={`${parameter.in} ${parameter.name}`}
          name={parameter.name}
          where={parameter.in}
          schema={{ ...parameter.schema, description: parameter.description }}
          required={parameter.required === true}
          components={components}
        />
      ))}
    </ul>
  );
}

/** A body's media types, and the fields of each that has a schema. */
function Content({
  content,
  components,
}: {
  readonly content: OpenApiContent;
  readonly components: Components;
}) {
  return (
    <div className={styles['content']}>
      {Object.entries(content).map(([type, entry]) => (
        <div key={type} className={styles['media']}>
          <p className={styles['media-line']}>
            <code className={surfaces['code']}>{type}</code>
            {entry.schema === undefined ? null : (
              <span className={styles['type']}>{typeLabel(entry.schema, components)}</span>
            )}
          </p>
          {entry.schema === undefined ? null : (
            <SchemaFields schema={entry.schema} components={components} />
          )}
        </div>
      ))}
    </div>
  );
}

/** The fields of the object a schema is (or holds), or each branch of a union. */
function SchemaFields({
  schema,
  components,
}: {
  readonly schema: JsonSchemaNode;
  readonly components: Components;
}) {
  const nested = nestedObject(schema, components);
  if (nested !== null) {
    const fields = fieldsOf(nested.node);
    return fields.length === 0 ? null : (
      <ul className={styles['fields']}>
        {fields.map((field) => (
          <FieldRow
            key={field.name}
            name={field.name}
            schema={field.schema}
            required={field.required}
            components={components}
          />
        ))}
      </ul>
    );
  }
  const { node } = resolve(schema, components);
  const branches = node.oneOf ?? node.anyOf;
  if (branches === undefined) {
    return null;
  }
  return (
    <ul className={styles['branches']} aria-label={t('api_reference_page.one_of')}>
      {branches.map((branch) => (
        <li key={JSON.stringify(branch)}>
          <p className={styles['type']}>{typeLabel(branch, components)}</p>
          <SchemaFields schema={branch} components={components} />
        </li>
      ))}
    </ul>
  );
}

function FieldRow({
  name,
  where,
  schema,
  required,
  components,
}: {
  readonly name: string;
  readonly where?: string | undefined;
  readonly schema: JsonSchemaNode;
  readonly required: boolean;
  readonly components: Components;
}) {
  const values = [...new Set(allowedValues(schema, components))];
  const nested = nestedObject(schema, components);
  const description = schema.description ?? resolve(schema, components).node.description;
  return (
    <li className={styles['field']}>
      <p className={styles['field-line']}>
        <code className={styles['field-name']}>{name}</code>
        <span className={styles['type']}>{typeLabel(schema, components)}</span>
        {where === undefined ? null : <span className={surfaces['tag']}>{where}</span>}
        {required ? (
          <span className={styles['required']}>{t('api_reference_page.required')}</span>
        ) : null}
      </p>
      {description === undefined ? null : <p className={styles['field-text']}>{description}</p>}
      {values.length === 0 ? null : (
        <p className={styles['field-text']}>
          {t('api_reference_page.one_of_2')}{' '}
          {values.map((value, index) => (
            <span key={value}>
              {index === 0 ? null : ', '}
              <code className={surfaces['code']}>{value}</code>
            </span>
          ))}
        </p>
      )}
      {nested === null || fieldsOf(nested.node).length === 0 ? null : (
        <Disclosure className={styles['nested']} summary={`Fields of ${nested.name ?? name}`}>
          {() => <SchemaFields schema={schema} components={components} />}
        </Disclosure>
      )}
    </li>
  );
}
