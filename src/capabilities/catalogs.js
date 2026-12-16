/**
 * Capability sources that are not the route's own endpoint: the catalog the
 * running harness already installed, and an optional public model directory.
 * Both are read-only, both degrade to "nothing known", and neither overrides a
 * value the route already declares.
 */
import { builtinModels } from '@earendil-works/pi-ai/providers/all';
import { parseModelList, modelCompatFrom } from '../models.js';
import { sanitizeCapability, THINKING_LEVELS } from './validate.js';

const THIRD_PARTY_URL = 'https://models.dev/api.json';
const THIRD_PARTY_TTL = 6 * 60 * 60 * 1000;

/**
 * Capabilities of one provider's installed pi-ai catalog.
 * @param {string} provider
 * @param {{modelsFactory?: typeof builtinModels}} [options]
 * @returns {Record<string, object>[]}
 */
export function installedCapabilities(provider, options = {}) {
  if (typeof provider !== 'string' || provider.length === 0) return [];
  const factory = options.modelsFactory ?? builtinModels;
  let installed;
  try {
    const registry = factory({ authContext: { env: async () => undefined, fileExists: async () => false } });
    installed = registry.getProvider?.(provider)?.getModels?.();
  } catch {
    return [];
  }
  if (!Array.isArray(installed)) return [];
  const source = new Map(installed.map((model) => [model.id, model]));
  return parseModelList(installed, provider)
    .filter((model) => model.role === 'chat')
    .map((model) => {
      const compat = modelCompatFrom(source.get(model.id)?.compat);
      return sanitizeCapability({
        id: model.id,
        name: model.name,
        contextWindow: model.contextWindow,
        maxTokens: model.maxTokens,
        input: model.input,
        reasoningEfforts: model.reasoningEfforts,
        ...(compat ? { compat } : {}),
      });
    });
}

/** Provider ids whose entry is the most likely reference for a shared model id. */
const CANONICAL_ORDER = [
  'openai', 'anthropic', 'google', 'deepseek', 'alibaba', 'qwen', 'moonshotai', 'zai',
  'minimax', 'xai', 'mistral', 'meta', 'openrouter', 'azure', 'amazon-bedrock', 'google-vertex',
];

/** One provider entry of the public directory. */
function providerHost(provider) {
  const api = provider?.api;
  if (typeof api !== 'string') return undefined;
  try {
    return new URL(api).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

/**
 * Convert the directory's reasoning options into pi-ai thinking levels.
 * @param {unknown} options
 * @returns {Record<string, string|undefined>|undefined}
 */
export function effortsFromReasoningOptions(options) {
  if (!Array.isArray(options)) return undefined;
  const levels = {};
  for (const option of options) {
    if (option?.type !== 'effort' || !Array.isArray(option.values)) continue;
    for (const raw of option.values) {
      const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
      const level = value === 'none' ? 'off' : value;
      if (!THINKING_LEVELS.includes(level)) continue;
      if (Object.hasOwn(levels, level)) continue;
      levels[level] = level === 'off' ? 'none' : value;
    }
  }
  if (!Object.keys(levels).some((level) => level !== 'off')) return undefined;
  return levels;
}

/**
 * Read the public directory once per process and index it by model id.
 * @param {{fetchImpl?: typeof fetch, url?: string, now?: () => number}} [options]
 * @returns {Promise<Map<string, object[]>>} id to candidate entries
 */
let cache;
export async function loadThirdPartyDirectory(options = {}) {
  const now = options.now ?? Date.now;
  if (cache !== undefined && now() - cache.at < THIRD_PARTY_TTL) return cache.byId;
  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(options.url ?? THIRD_PARTY_URL, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(20000),
    redirect: 'error',
  });
  if (!response.ok) throw new Error('模型目录返回 ' + response.status);
  const body = await response.json();
  const byId = new Map();
  const providerHosts = new Map();
  for (const [providerId, provider] of Object.entries(body)) {
    const host = providerHost(provider);
    if (host !== undefined) providerHosts.set(host, providerId);
    for (const [modelId, model] of Object.entries(provider?.models ?? {})) {
      if (!model || typeof model !== 'object') continue;
      const list = byId.get(modelId) ?? [];
      list.push({ providerId, host, model });
      byId.set(modelId, list);
    }
  }
  cache = { at: now(), byId, providerHosts };
  return byId;
}

/** Drop the process cache; tests use it, production keeps one snapshot per TTL. */
export function clearThirdPartyCache() {
  cache = undefined;
}

/**
 * Pick the most trustworthy entry for a route: same endpoint host first, then
 * the canonical vendor of the model family, then the entry with the most facts.
 * @param {object[]} candidates
 * @param {{provider?: string, baseURL?: string}} route
 * @returns {object|undefined}
 */
export function pickThirdPartyEntry(candidates, route = {}) {
  if (!Array.isArray(candidates) || candidates.length === 0) return undefined;
  let host;
  try {
    host = route.baseURL === undefined ? undefined : new URL(route.baseURL).hostname.toLowerCase();
  } catch {
    host = undefined;
  }
  if (host !== undefined) {
    const exact = candidates.find((candidate) => candidate.host === host);
    if (exact !== undefined) return exact;
  }
  for (const vendor of [route.provider, ...CANONICAL_ORDER]) {
    if (typeof vendor !== 'string') continue;
    const hit = candidates.find((candidate) => candidate.providerId === vendor);
    if (hit !== undefined) return hit;
  }
  const score = (candidate) => Object.keys(candidate.model?.limit ?? {}).length * 2
    + (Array.isArray(candidate.model?.reasoning_options) ? 2 : 0)
    + (candidate.model?.reasoning === true ? 1 : 0);
  return [...candidates].sort((left, right) => score(right) - score(left))[0];
}

/**
 * Candidate lookup keys for one model id. Gateways prefix the vendor
 * (\`deepseek/deepseek-chat\`) while the directory keys on the bare id and on
 * either dash or dot spelling, so every spelling is tried.
 * @param {string} modelId
 * @returns {string[]}
 */
export function lookupKeys(modelId) {
  const raw = String(modelId).toLowerCase();
  const bare = raw.includes('/') ? raw.slice(raw.lastIndexOf('/') + 1) : raw;
  return [...new Set([raw, bare, bare.replaceAll('.', '-'), bare.replaceAll('_', '-'), raw.replaceAll('/', '-')])];
}

/**
 * One model entry of the directory, if any spelling resolves.
 * @param {string} modelId
 * @param {Map<string, object[]>} byId
 * @returns {object[]|undefined}
 */
function candidatesFor(modelId, byId) {
  for (const key of lookupKeys(modelId)) {
    const hit = byId.get(key);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

/**
 * Capabilities the public directory describes for one model id.
 * @param {string} modelId
 * @param {{provider?: string, baseURL?: string}} route
 * @param {Map<string, object[]>} byId
 * @returns {object|undefined}
 */
export function thirdPartyCapability(modelId, route, byId) {
  const entry = pickThirdPartyEntry(candidatesFor(modelId, byId), route);
  if (entry === undefined) return undefined;
  const model = entry.model ?? {};
  const input = Array.isArray(model.modalities?.input)
    ? model.modalities.input.filter((value) => value === 'text' || value === 'image')
    : undefined;
  const capability = sanitizeCapability({
    id: modelId,
    name: typeof model.name === 'string' ? model.name : undefined,
    contextWindow: model.limit?.context ?? model.limit?.input,
    maxTokens: model.limit?.output,
    input,
    reasoningEfforts: effortsFromReasoningOptions(model.reasoning_options),
  });
  // A directory entry that positively states the model does not reason must
  // suppress vendor heuristics; the flag itself is not a model-entry field.
  if (typeof model.reasoning === 'boolean') capability.reasoning = model.reasoning;
  return capability;
}
