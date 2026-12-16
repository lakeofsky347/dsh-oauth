/**
 * Ask an OpenAI-, Anthropic-, or Gemini-shaped endpoint what it serves, and
 * normalize the reply into the capability parts a pi-ai model entry can hold.
 * The vendor-shape knowledge already lives in models.js; this module owns the
 * transport plus the two listing shapes that module does not read natively.
 */
import { parseModelList } from '../models.js';
import { sanitizeCapability } from './validate.js';

/** Protocols with a model listing this build can read. */
export const LISTABLE_PROTOCOLS = new Set([
  'anthropic-messages',
  'google-generative-ai',
  'openai-completions',
  'openai-responses',
]);

const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const ANTHROPIC_LIMIT = 1000;
const GEMINI_LIMIT = 1000;

/** A listing refusal that names the endpoint instead of blaming the network. */
export class ListingError extends Error {
  /**
   * @param {string} message
   * @param {{status?: number, url?: string}} [details]
   */
  constructor(message, details = {}) {
    super(message);
    this.name = 'ListingError';
    this.status = details.status;
    this.url = details.url;
  }
}

/**
 * Join the endpoint with the protocol's listing path. The base is treated as a
 * prefix, so a deployment path keeps its segments; Anthropic lists at
 * "{root}/v1/models" where the root drops one trailing "/v1".
 * @param {string} baseURL
 * @param {string} api
 * @returns {string}
 */
export function listingUrl(baseURL, api) {
  const base = String(baseURL).replace(/\/+$/, '');
  if (api === 'google-generative-ai') return base + '/models?pageSize=' + String(GEMINI_LIMIT);
  if (api !== 'anthropic-messages') return base + '/models';
  const root = base.endsWith('/v1') ? base.slice(0, -3) : base;
  return root + '/v1/models?limit=' + String(ANTHROPIC_LIMIT);
}

/**
 * Headers one interrogation may carry. A missing key still asks, unauthenticated.
 * @param {{api?: string, key?: string, headers?: Record<string,string>}} route
 * @returns {Headers}
 */
export function listingHeaders(route) {
  const headers = new Headers(route.headers ?? {});
  headers.set('accept', 'application/json');
  const key = typeof route.key === 'string' && route.key.length > 0 ? route.key : undefined;
  if (route.api === 'anthropic-messages') {
    headers.set('anthropic-version', '2023-06-01');
    if (key !== undefined) headers.set('x-api-key', key);
  } else if (route.api === 'google-generative-ai') {
    if (key !== undefined) headers.set('x-goog-api-key', key);
  } else if (key !== undefined) {
    headers.set('authorization', 'Bearer ' + key);
  }
  return headers;
}

/**
 * Read a response body within the size ceiling.
 * @param {Response} response
 * @param {string} url
 * @returns {Promise<string>}
 */
async function readBounded(response, url) {
  const oversized = () => new ListingError(url + ' 返回的内容超过 4 MB', { url });
  const declared = Number(response.headers.get('content-length') ?? Number.NaN);
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw oversized();
  }
  if (response.body === null) return '';
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) throw oversized();
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(body);
}

/**
 * Fetch one listing reply.
 * @param {{api?: string, baseURL: string, key?: string, headers?: Record<string,string>}} route
 * @param {{fetchImpl?: typeof fetch, timeoutMs?: number, signal?: AbortSignal}} [options]
 * @returns {Promise<unknown>} parsed JSON
 */
export async function fetchListing(route, options = {}) {
  const api = route.api ?? 'openai-completions';
  if (!LISTABLE_PROTOCOLS.has(api)) {
    throw new ListingError('协议 ' + api + ' 没有可读取的模型目录，请在模型页手工填写');
  }
  if (typeof route.baseURL !== 'string' || route.baseURL.length === 0) {
    throw new ListingError('这个路由没有可访问的 API 地址');
  }
  const url = listingUrl(route.baseURL, api);
  const fetchImpl = options.fetchImpl ?? fetch;
  const signal = options.signal ?? AbortSignal.timeout(options.timeoutMs ?? 20000);
  let response;
  try {
    response = await fetchImpl(url, { headers: listingHeaders({ ...route, api }), signal, redirect: 'error' });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new ListingError('无法访问 ' + url, { url });
  }
  if (!response.ok) {
    const hint = response.status === 401 || response.status === 403 ? '；请检查 API Key' : '';
    throw new ListingError(url + ' 返回 ' + response.status + hint, { status: response.status, url });
  }
  const text = await readBounded(response, url);
  try {
    return JSON.parse(text);
  } catch {
    throw new ListingError(url + ' 返回的不是 JSON', { url });
  }
}

/** Gemini lists models under "models" with resource names, not request ids. */
function geminiBody(body) {
  const listed = body?.models;
  if (!Array.isArray(listed)) return body;
  const rows = [];
  for (const entry of listed) {
    const methods = entry?.supportedGenerationMethods;
    if (Array.isArray(methods) && !methods.includes('generateContent')) continue;
    const name = typeof entry?.name === 'string' ? entry.name.replace(/^models\//, '') : undefined;
    if (name === undefined || name.length === 0) continue;
    rows.push({
      id: name,
      name: typeof entry.displayName === 'string' ? entry.displayName : name,
      context_window: entry.inputTokenLimit,
      max_output_tokens: entry.outputTokenLimit,
    });
  }
  return { data: rows };
}

/** Some compatible gateways answer with a map keyed by request id. */
function enrichedMapBody(body) {
  const models = body?.models;
  if (models === null || typeof models !== 'object' || Array.isArray(models)) return body;
  const rows = [];
  for (const [id, entry] of Object.entries(models)) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
    rows.push({ ...entry, id: typeof entry.id === 'string' && entry.id.length > 0 ? entry.id : id });
  }
  return rows.length > 0 ? { data: rows } : body;
}

/** Anthropic states the output cap as "max_tokens"; only that protocol may rename it. */
function anthropicCaps(body) {
  const rows = Array.isArray(body?.data) ? body.data : undefined;
  if (rows === undefined) return body;
  return {
    ...body,
    data: rows.map((row) => row && typeof row === 'object' && row.max_output_tokens === undefined && typeof row.max_tokens === 'number'
      ? { ...row, max_output_tokens: row.max_tokens }
      : row),
  };
}

/** LiteLLM publishes capacities under "model_info" beside the request id. */
function litellmBody(body) {
  const listed = body?.data;
  if (!Array.isArray(listed) || !listed.some((row) => row?.model_info)) return body;
  const rows = [];
  for (const entry of listed) {
    const id = typeof entry?.model_name === 'string' ? entry.model_name : entry?.id;
    if (typeof id !== 'string') continue;
    const info = entry.model_info ?? {};
    rows.push({
      id,
      name: typeof info.model_name === 'string' ? info.model_name : id,
      context_window: info.max_input_tokens ?? info.max_tokens,
      max_output_tokens: info.max_output_tokens,
      supported_parameters: info.supported_openai_params,
    });
  }
  return { data: rows };
}

/**
 * Turn a listing reply into capability records for conversation models.
 * @param {unknown} body
 * @param {{api?: string, provider?: string}} [context]
 * @returns {{id: string, name?: string, contextWindow?: number, maxTokens?: number, input?: string[], reasoningEfforts?: object|false, compat?: object, output?: string[], tools?: boolean, reasoning?: boolean}[]}
 */
export function capabilitiesFromListing(body, context = {}) {
  const api = context.api ?? 'openai-completions';
  const shaped = api === 'google-generative-ai'
    ? geminiBody(body)
    : anthropicCaps(litellmBody(enrichedMapBody(body)));
  const models = parseModelList(shaped, context.provider);
  const out = [];
  for (const model of models) {
    if (model.role !== 'chat') continue;
    const capability = sanitizeCapability({
      id: model.id,
      name: model.name,
      contextWindow: model.contextWindow,
      maxTokens: model.maxTokens,
      input: model.input,
      reasoningEfforts: model.reasoningEfforts,
      compat: model.compat,
    });
    out.push({
      ...capability,
      ...(model.output === undefined ? {} : { output: model.output }),
      ...(model.tools === undefined ? {} : { tools: model.tools }),
      ...(model.reasoning === undefined ? {} : { reasoning: model.reasoning }),
    });
  }
  return out;
}

/**
 * Read a route's model listing into capability records.
 * @param {{api?: string, baseURL: string, key?: string, headers?: Record<string,string>, provider?: string}} route
 * @param {{fetchImpl?: typeof fetch, signal?: AbortSignal, timeoutMs?: number}} [options]
 * @returns {Promise<ReturnType<typeof capabilitiesFromListing>>}
 */
export async function discoverCapabilities(route, options = {}) {
  const body = await fetchListing(route, options);
  return capabilitiesFromListing(body, { api: route.api, provider: route.provider });
}
