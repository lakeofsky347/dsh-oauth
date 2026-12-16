/**
 * Vendor conventions a listing endpoint cannot describe. A relay serving a
 * known model family over an OpenAI-shaped protocol never states its thinking
 * levels, so the level set (and the compat format that carries it) comes from
 * the family the model id belongs to. Everything produced here is marked as a
 * guess and never replaces a declared value.
 */

/**
 * @typedef {object} FamilyRule
 * @property {RegExp} match
 * @property {string[]} [apis] Protocols the rule's compat applies to.
 * @property {Record<string, string>} [levels] Thinking level to wire spelling.
 * @property {Record<string, unknown>} [compat]
 */

/** @type {FamilyRule[]} */
const RULES = [
  {
    match: /deepseek/i,
    apis: ['openai-completions'],
    levels: { low: 'low', medium: 'medium', high: 'high', max: 'max' },
    compat: { thinkingFormat: 'deepseek', supportsReasoningEffort: true },
  },
  {
    match: /(^|[^a-z])(glm|zai|chatglm)/i,
    apis: ['openai-completions'],
    levels: { low: 'low', medium: 'medium', high: 'high' },
    compat: { thinkingFormat: 'zai', supportsReasoningEffort: true },
  },
  {
    match: /kimi|moonshot/i,
    apis: ['openai-completions'],
    levels: { low: 'low', medium: 'medium', high: 'high' },
    compat: { thinkingFormat: 'openai', supportsReasoningEffort: true },
  },
  {
    match: /qwen|qwq|qvr/i,
    apis: ['openai-completions'],
    levels: { low: 'low', medium: 'medium', high: 'high' },
    compat: { thinkingFormat: 'qwen-chat-template', supportsReasoningEffort: true },
  },
  {
    match: /minimax/i,
    apis: ['openai-completions', 'anthropic-messages'],
    levels: { low: 'low', medium: 'medium', high: 'high' },
    compat: { thinkingFormat: 'openai', supportsReasoningEffort: true },
  },
  {
    match: /(^|[/_-])(o[1-9]|gpt-5|gpt-6)/i,
    apis: ['openai-responses'],
    levels: { low: 'low', medium: 'medium', high: 'high' },
  },
  {
    match: /gpt-oss|reasoning|think/i,
    apis: ['openai-completions'],
    levels: { low: 'low', medium: 'medium', high: 'high' },
  },
];

/** Protocols whose thinking level travels as a named effort rather than a budget. */
const EFFORT_PROTOCOLS = new Set(['openai-completions', 'openai-responses', 'anthropic-messages']);

/**
 * Capabilities a model id's family implies for a route's protocol.
 * @param {string} modelId
 * @param {string} [api]
 * @returns {{reasoningEfforts?: Record<string, string>, compat?: Record<string, unknown>} | undefined}
 */
export function familyGuess(modelId, api) {
  if (typeof modelId !== 'string' || !EFFORT_PROTOCOLS.has(api)) return undefined;
  const rule = RULES.find((candidate) => candidate.match.test(modelId));
  if (rule === undefined || rule.levels === undefined) return undefined;
  const compat = rule.apis === undefined || rule.apis.includes(api) ? rule.compat : undefined;
  return { reasoningEfforts: { ...rule.levels }, ...(compat ? { compat: { ...compat } } : {}) };
}
