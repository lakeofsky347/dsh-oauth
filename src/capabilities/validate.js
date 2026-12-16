/**
 * Model-entry rules lifted from llm-pi-ai's own profile schema. A write that
 * breaks them makes the route unserviceable, so the plan refuses it here
 * instead of letting the settings writer store something the adapter rejects.
 */

/** Selectable thinking levels, in the adapter's escalation order. */
export const THINKING_LEVELS = Object.freeze(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

/** Accepted request modalities. */
export const MODALITIES = Object.freeze(['text', 'image']);

const COMPAT_BOOLEANS = new Set([
  'supportsStore', 'supportsDeveloperRole', 'supportsReasoningEffort', 'supportsUsageInStreaming',
  'supportsFinishReason', 'requiresToolResultName', 'requiresAssistantAfterToolResult', 'requiresThinkingAsText',
  'requiresReasoningContentOnAssistantMessages', 'supportsThinkingTokenBudget', 'supportsMaxOutputTokens',
  'supportsStrictMode', 'supportsLongCacheRetention', 'supportsEagerToolInputStreaming',
  'supportsCacheControlOnTools', 'supportsTemperature', 'forceAdaptiveThinking', 'allowEmptySignature', 'supportsStrictTools',
]);
const COMPAT_ENUMS = {
  maxTokensField: ['max_completion_tokens', 'max_tokens'],
  thinkingFormat: ['openai', 'deepseek', 'openrouter', 'together', 'baseten', 'zai', 'qwen', 'chat-template', 'qwen-chat-template', 'string-thinking', 'ant-ling'],
  thinkingTokenBudgetField: ['thinking_token_budget', 'thinking_budget', 'thinking_budget_tokens'],
  cacheControlFormat: ['anthropic'],
};

/** A positive integer capacity, or undefined when the value cannot be one. */
export function positiveInt(value) {
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

/**
 * Whether a reasoningEfforts value is one the adapter accepts: a non-empty dict
 * whose keys are thinking levels, whose values are non-empty wire spellings
 * (empty only for the off level), and which offers at least one level beyond off.
 * @param {unknown} value
 * @returns {boolean}
 */
export function validReasoningEfforts(value) {
  if (value === false) return true;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  if (entries.length === 0) return false;
  for (const [level, wire] of entries) {
    if (!THINKING_LEVELS.includes(level)) return false;
    if (wire === null) { if (level !== 'off') return false; continue; }
    if (typeof wire !== 'string') return false;
    if (wire.length === 0 && level !== 'off') return false;
  }
  return entries.some(([level]) => level !== 'off');
}

/** Keep only compat switches this adapter build declares. */
export function compatFrom(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (COMPAT_BOOLEANS.has(key) && typeof item === 'boolean') out[key] = item;
    else if (Object.hasOwn(COMPAT_ENUMS, key) && COMPAT_ENUMS[key].includes(item)) out[key] = item;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Keep only representable input modalities. */
export function inputFrom(value) {
  if (!Array.isArray(value)) return undefined;
  const seen = MODALITIES.filter((modality) => value.includes(modality));
  return seen.length ? seen : undefined;
}

/** Sort levels into the adapter's escalation order. */
export function orderedEfforts(efforts) {
  if (!efforts || typeof efforts !== 'object') return efforts;
  const out = {};
  for (const level of THINKING_LEVELS) {
    if (Object.hasOwn(efforts, level)) out[level] = efforts[level];
  }
  for (const [level, wire] of Object.entries(efforts)) if (!Object.hasOwn(out, level)) out[level] = wire;
  return out;
}

/**
 * Drop what the adapter would refuse. Used on every discovered entry before it
 * can reach a plan, so a malformed upstream field degrades to "not proposed".
 * @param {Record<string, unknown>} entry
 * @returns {Record<string, unknown>} the same entry, filtered
 */
export function sanitizeCapability(entry) {
  const out = { id: String(entry.id) };
  if (typeof entry.name === 'string' && entry.name.trim().length) out.name = entry.name.trim();
  const contextWindow = positiveInt(entry.contextWindow);
  if (contextWindow !== undefined) out.contextWindow = contextWindow;
  const maxTokens = positiveInt(entry.maxTokens);
  if (maxTokens !== undefined) out.maxTokens = maxTokens;
  const input = inputFrom(entry.input);
  if (input !== undefined) out.input = input;
  if (validReasoningEfforts(entry.reasoningEfforts)) out.reasoningEfforts = orderedEfforts(entry.reasoningEfforts);
  const compat = compatFrom(entry.compat);
  if (compat !== undefined) out.compat = compat;
  return out;
}
