/**
 * Turn layered capability sources into the smallest set of field edits that
 * fills a route's model entries. Nothing here writes: the caller owns the
 * settings write, and a plan is also the preview a person reads first.
 */
import { sanitizeCapability } from './validate.js';

/** Model-entry fields this planner can propose, in display order. */
export const PLAN_FIELDS = Object.freeze(['name', 'contextWindow', 'maxTokens', 'input', 'reasoningEfforts', 'compat']);

const empty = (value) => value === undefined || value === null
  || (Array.isArray(value) && value.length === 0)
  || (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0);

/**
 * Whether a proposed value differs from what the entry holds.
 * @param {unknown} current
 * @param {unknown} proposed
 * @returns {boolean}
 */
export function differs(current, proposed) {
  return JSON.stringify(current) !== JSON.stringify(proposed);
}

/**
 * Merge layered capabilities for one model id. Earlier layers win per field,
 * so an endpoint's own statement beats a catalog and a catalog beats a guess.
 * @param {string} id the model id every layer describes
 * @param {object[]} layers ordered most to least authoritative
 * @returns {{id: string, fields: Record<string, unknown>, sources: Record<string, string>}}
 */
export function mergeLayers(id, layers) {
  const model = { id, fields: {}, sources: {} };
  for (const layer of layers) {
    if (layer === undefined || layer === null) continue;
    const capability = sanitizeCapability(layer.capability ?? layer);
    for (const field of PLAN_FIELDS) {
      if (model.fields[field] !== undefined) continue;
      const value = field === 'reasoningEfforts' ? capability.reasoningEfforts : capability[field];
      if (value === undefined) continue;
      if (field === 'reasoningEfforts' && value === false && layer.kind !== 'endpoint') {
        // Only a source that positively states "non-reasoning" may say so.
        continue;
      }
      model.fields[field] = value;
      model.sources[field] = layer.kind ?? 'unknown';
    }
  }
  return model;
}

/**
 * Build the field edits that fill (or overwrite) one route's model entries.
 * @param {{
 *   current?: Record<string, unknown>[],
 *   found: {id: string, fields: Record<string, unknown>, sources: Record<string, string>, guess?: Record<string, unknown>, guessSources?: Record<string,string>}[],
 *   mode?: 'fill'|'overwrite',
 *   addMissing?: boolean,
 * }} input
 * @returns {{
 *   models: Record<string, unknown>[],
 *   changes: {id: string, field: string, before?: unknown, after: unknown, source: string}[],
 *   added: string[],
 *   untouched: string[],
 * }}
 */
export function planModels({ current = [], found = [], mode = 'fill', addMissing = false }) {
  const existing = new Map();
  for (const entry of current) {
    if (entry && typeof entry === 'object' && typeof entry.id === 'string') existing.set(entry.id, entry);
  }
  const byId = new Map(found.map((entry) => [entry.id, entry]));
  const models = [];
  const changes = [];
  const added = [];
  const untouched = [];
  for (const entry of current) {
    if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string') { models.push(entry); continue; }
    const proposal = byId.get(entry.id);
    if (proposal === undefined) { models.push(entry); untouched.push(entry.id); continue; }
    const next = { ...entry };
    for (const field of PLAN_FIELDS) {
      const proposed = proposal.fields?.[field];
      if (proposed === undefined) continue;
      const before = next[field];
      if (mode === 'fill' && !empty(before)) continue;
      if (mode === 'overwrite' && !differs(before, proposed)) continue;
      next[field] = proposed;
      changes.push({ id: entry.id, field, ...(before === undefined ? {} : { before }), after: proposed, source: proposal.sources?.[field] ?? 'unknown' });
    }
    models.push(next);
  }
  if (addMissing === true) {
    for (const entry of found) {
      if (existing.has(entry.id)) continue;
      const proposal = sanitizeCapability({ id: entry.id, ...entry.fields });
      if (Object.keys(proposal).length <= 1) continue;
      models.push(proposal);
      added.push(entry.id);
      for (const field of PLAN_FIELDS) {
        if (proposal[field] !== undefined) changes.push({ id: entry.id, field, after: proposal[field], source: entry.sources?.[field] ?? 'unknown' });
      }
    }
  }
  return { models, changes, added, untouched };
}

/**
 * Whether a plan would write nothing.
 * @param {{changes: unknown[]}} plan
 * @returns {boolean}
 */
export function isEmptyPlan(plan) {
  return (plan.changes?.length ?? 0) === 0;
}
