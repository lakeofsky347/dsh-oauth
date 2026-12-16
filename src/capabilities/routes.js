/**
 * Resolve any route the running harness serves over the pi-ai adapter — a
 * shipped catalog route, a plugin row, or a hand-declared custom endpoint —
 * into the endpoint, protocol, and credential a capability pull needs.
 *
 * Nothing here assumes a DSH version: every service is read through ctx.get()
 * and every absent piece answers "unknown" instead of throwing.
 */
import { credentialKey, credentialRef, isCredentialKeySegment, isCredentialRefName } from '@deepseek-ai/dsh-credentials';
import { getProviderDefinition } from '../catalog.js';
import { connectionRef, connectionKey } from '../connections.js';

/** The settings namespace the pi-ai adapter owns. */
export const PI_AI_NS = 'llm-pi-ai';

/** Namespaces whose routes this plugin may manage. */
const MANAGED_NAMESPACES = new Set([PI_AI_NS]);

/**
 * The pi-ai settings row, if the adapter is mounted.
 * @param {object} settings the settings service
 * @returns {{row?: object, providers: Record<string, object>, revision?: number}}
 */
export function readPiAiSection(settings) {
  let rows;
  try {
    rows = settings?.describe?.({ redactSecrets: false }) ?? [];
  } catch {
    return { providers: {} };
  }
  const row = rows.find((entry) => entry?.ns === PI_AI_NS);
  if (row === undefined) return { providers: {} };
  const providers = row.value && typeof row.value === 'object' && row.value.providers && typeof row.value.providers === 'object'
    ? row.value.providers
    : {};
  // The user layer holds what a person actually wrote; the resolved value also
  // carries schema defaults, which must not be restated as explicit settings.
  const userProviders = row.user && typeof row.user === 'object' && row.user.providers && typeof row.user.providers === 'object'
    ? row.user.providers
    : {};
  return { row, providers, userProviders, revision: row.revision };
}

/** A restated safe https endpoint, or undefined. */
export function safeBaseURL(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048 || /\s/.test(value)) return undefined;
  let url;
  try { url = new URL(value); } catch { return undefined; }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return undefined;
  return url.toString().replace(/\/+$/, '');
}

/**
 * Resolve the credential a route would send, in the order the adapters use:
 * the plugin's own connection, then the profile's reference, then a stored
 * pi-ai sign-in, then the plugin's derived reference.
 * @param {{credentials: object, connections?: object}} deps
 * @param {string} id
 * @param {object} profile resolved profile
 * @returns {Promise<{key?: string, source: string}>}
 */
export async function resolveRouteKey({ credentials, connections }, id, profile = {}) {
  const connection = typeof connections?.read === 'function' ? await connections.read(id).catch(() => undefined) : undefined;
  if (connection?.mode === 'key' && typeof connection.access === 'string' && connection.access.length > 0) {
    return { key: connection.access, source: 'connection' };
  }
  const ref = profile.apiKeyEnv;
  if (typeof ref === 'string' && ref.length > 0 && isCredentialRefName(ref) && typeof credentials?.resolve === 'function') {
    try {
      const hit = await credentials.resolve(credentialRef(ref));
      if (typeof hit?.value === 'string' && hit.value.length > 0) return { key: hit.value, source: 'profile' };
    } catch { /* an unreadable reference is simply not a key */ }
  }
  if (isCredentialKeySegment(id) && typeof credentials?.readRecord === 'function') {
    try {
      const record = await credentials.readRecord(credentialKey(PI_AI_NS, id));
      const payload = record?.kind === 'grant' ? record.payload : record?.kind === 'api-key' ? { access: record.key } : undefined;
      if (typeof payload?.access === 'string' && payload.access.length > 0 && payload.revoked !== true) {
        return { key: payload.access, source: 'sign-in' };
      }
      if (typeof payload?.key === 'string' && payload.key.length > 0) return { key: payload.key, source: 'sign-in' };
    } catch { /* no readable record */ }
  }
  if (typeof credentials?.resolve === 'function') {
    try {
      const hit = await credentials.resolve(credentialRef(connectionRef(id)));
      if (typeof hit?.value === 'string' && hit.value.length > 0) return { key: hit.value, source: 'connection-reference' };
    } catch { /* the derived name need not exist */ }
  }
  return { source: 'none' };
}

/** Whether a route id belongs to the plugin's own connection store. */
export async function connectionOf(connections, id) {
  if (typeof connections?.read !== 'function') return undefined;
  return connections.read(id).catch(() => undefined);
}

/**
 * One route, resolved for a capability pull.
 * @param {{settings: object, credentials: object, connections?: object}} deps
 * @param {string} id
 * @param {{profile?: object}} [options]
 * @returns {Promise<object>}
 */
export async function resolveRoute(deps, id, options = {}) {
  const { providers, userProviders } = readPiAiSection(deps.settings);
  const profile = options.profile ?? providers[id] ?? {};
  const declaredModels = Array.isArray(userProviders[id]?.models)
    ? userProviders[id].models
    : Array.isArray(profile.models) ? profile.models : undefined;
  const definition = getProviderDefinition(id, profile);
  const api = typeof profile.api === 'string' && profile.api.length > 0
    ? profile.api
    : definition?.api ?? 'openai-completions';
  const baseURL = safeBaseURL(profile.baseURL) ?? (typeof definition?.baseURL === 'string' ? definition.baseURL : undefined);
  const key = await resolveRouteKey(deps, id, profile);
  const headers = profile.headers && typeof profile.headers === 'object' && !Array.isArray(profile.headers)
    ? { ...definition?.modelHeaders, ...profile.headers }
    : { ...(definition?.modelHeaders ?? {}) };
  return {
    id,
    name: typeof profile.displayName === 'string' ? profile.displayName : definition?.name ?? id,
    profile,
    api,
    baseURL,
    key: key.key,
    keySource: key.source,
    headers,
    custom: definition === undefined,
    declared: definition !== undefined && profile.api !== undefined,
    models: declaredModels,
    hasProfile: providers[id] !== undefined,
  };
}

/**
 * Every route the settings document declares under the pi-ai namespace.
 * @param {object} settings
 * @returns {string[]}
 */
export function declaredRouteIds(settings) {
  const { providers } = readPiAiSection(settings);
  return Object.keys(providers).filter((id) => /^[a-z][a-z0-9-]*$/.test(id));
}

/**
 * Routes that only exist because a person declared them (no shipped catalog).
 * These are the ones this plugin can manage but DSH's own page cannot name.
 * @param {object} settings
 * @returns {object[]} panel-shaped rows
 */
export function customRouteRows(settings) {
  const { providers } = readPiAiSection(settings);
  const rows = [];
  for (const [id, profile] of Object.entries(providers)) {
    if (!/^[a-z][a-z0-9-]*$/.test(id)) continue;
    const definition = getProviderDefinition(id, profile);
    if (definition !== undefined || profile === null || typeof profile !== 'object') continue;
    rows.push({
      id,
      name: typeof profile.displayName === 'string' && profile.displayName.length > 0 ? profile.displayName : id,
      group: '自定义路由',
      flow: 'custom',
      cli: '',
      docs: '#',
      custom: true,
      api: typeof profile.api === 'string' ? profile.api : 'openai-completions',
      baseURL: typeof profile.baseURL === 'string' ? profile.baseURL : '',
      pullable: true,
      loggedIn: Array.isArray(profile.models) && profile.models.length > 0,
      pending: false,
      pulledModels: Array.isArray(profile.models) ? profile.models : [],
      pullExpiresAt: null,
      pullPermanent: true,
      sourceLabel: '本机设置',
    });
  }
  return rows;
}

/** Whether a namespace belongs to a family this plugin manages. */
export function managedNamespace(ns) {
  return MANAGED_NAMESPACES.has(ns);
}

export { connectionKey };
