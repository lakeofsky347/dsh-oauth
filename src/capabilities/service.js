/**
 * Orchestrate one capability pull: resolve the route, read every source it is
 * allowed to read, plan the field edits, and — only when the caller asks to
 * write — store them through the settings seam that owns the profile.
 */
import { discoverCapabilities } from './listing.js';
import { installedCapabilities, loadThirdPartyDirectory, thirdPartyCapability } from './catalogs.js';
import { familyGuess } from './families.js';
import { mergeLayers, planModels, PLAN_FIELDS } from './plan.js';
import { readPiAiSection, resolveRoute, declaredRouteIds } from './routes.js';
import { sanitizeCapability } from './validate.js';

const MAX_PARALLEL = 3;

/** Run a list of tasks with bounded concurrency, preserving order. */
async function mapLimit(items, limit, run) {
  const out = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = cursor++;
      if (index >= items.length) return;
      out[index] = await run(items[index], index);
    }
  });
  await Promise.all(workers);
  return out;
}

/**
 * The capability service. Every method answers in plain data; the HTTP layer
 * and the panel both read the same shapes.
 * @param {{
 *   settings: object,
 *   credentials: object,
 *   connections?: object,
 *   fetchImpl?: typeof fetch,
 *   logger?: {warn: (error: unknown) => void},
 *   modelsFactory?: Function,
 *   directoryUrl?: string,
 * }} deps
 */
export function createCapabilities(deps) {
  const depsForRoutes = { settings: deps.settings, credentials: deps.credentials, connections: deps.connections };

  /**
   * Read every source for one route and merge them per model.
   * @param {string} id
   * @param {{includeThirdParty?: boolean, includeGuesses?: boolean}} [options]
   * @returns {Promise<{route: object, found: object[], warnings: string[], current: object[]}>}
   */
  async function discover(id, options = {}) {
    const route = await resolveRoute(depsForRoutes, id);
    const warnings = [];
    const current = route.models ?? installedCapabilities(id, { modelsFactory: deps.modelsFactory });

    let endpoint = [];
    if (typeof route.baseURL === 'string' && route.baseURL.length > 0) {
      try {
        endpoint = await discoverCapabilities(
          { api: route.api, baseURL: route.baseURL, key: route.key, headers: route.headers, provider: id },
          { fetchImpl: deps.fetchImpl },
        );
      } catch (error) {
        warnings.push(error instanceof Error ? error.message : String(error));
      }
    } else {
      warnings.push('这个路由没有可访问的 API 地址，只读取已安装目录');
    }

    const catalog = new Map(installedCapabilities(id, { modelsFactory: deps.modelsFactory }).map((model) => [model.id, model]));
    const endpointById = new Map(endpoint.map((model) => [model.id, model]));

    const ids = [...new Set([...current.map((model) => model?.id), ...endpointById.keys()])]
      .filter((value) => typeof value === 'string' && value.length > 0);

    let directory;
    if (options.includeThirdParty !== false) {
      const needsDirectory = ids.some((modelId) => {
        const merged = [endpointById.get(modelId), catalog.get(modelId)];
        return merged.every((capability) => capability === undefined
          || capability.contextWindow === undefined || capability.maxTokens === undefined
          || capability.reasoningEfforts === undefined);
      });
      if (needsDirectory) {
        try {
          directory = await loadThirdPartyDirectory({ fetchImpl: deps.fetchImpl, url: deps.directoryUrl });
        } catch (error) {
          warnings.push('第三方模型目录不可用：' + (error instanceof Error ? error.message : String(error)));
        }
      }
    }

    const found = [];
    for (const modelId of ids) {
      const endpointEntry = endpointById.get(modelId);
      const layers = [{ kind: 'endpoint', capability: endpointEntry }];
      const fromCatalog = catalog.get(modelId);
      if (fromCatalog !== undefined) layers.push({ kind: 'catalog', capability: fromCatalog });
      let thirdParty;
      if (directory !== undefined) {
        thirdParty = thirdPartyCapability(modelId, { provider: id, baseURL: route.baseURL }, directory);
        if (thirdParty !== undefined) layers.push({ kind: 'models.dev', capability: thirdParty });
      }
      // A source that positively states the model does not reason outranks a
      // vendor-family guess: inferring levels there would make the route send
      // a reasoning parameter the model rejects.
      const noReasoning = endpointEntry?.reasoning === false
        || (thirdParty !== undefined && thirdParty.reasoning === false);
      if (options.includeGuesses !== false && !noReasoning) {
        const guess = familyGuess(modelId, route.api);
        if (guess !== undefined) layers.push({ kind: 'guess', capability: guess });
      }
      found.push(mergeLayers(modelId, layers));
    }
    return { route, found, warnings, current };
  }

  /**
   * Read and diff without writing.
   * @param {string} id
   * @param {{mode?: 'fill'|'overwrite', addMissing?: boolean, includeThirdParty?: boolean, includeGuesses?: boolean}} [options]
   * @returns {Promise<object>}
   */
  async function plan(id, options = {}) {
    const { route, found, warnings, current } = await discover(id, options);
    const plan = planModels({
      current,
      found,
      mode: options.mode === 'overwrite' ? 'overwrite' : 'fill',
      addMissing: options.addMissing === true,
    });
    const bySource = {};
    for (const change of plan.changes) bySource[change.source] = (bySource[change.source] ?? 0) + 1;
    return {
      provider: id,
      route: {
        id: route.id,
        name: route.name,
        api: route.api,
        baseURL: route.baseURL,
        keySource: route.keySource,
        custom: route.custom,
        writable: route.hasProfile,
      },
      mode: options.mode === 'overwrite' ? 'overwrite' : 'fill',
      models: plan.models,
      changes: plan.changes,
      added: plan.added,
      untouched: plan.untouched,
      discovered: found.length,
      bySource,
      warnings,
    };
  }

  /**
   * Plan, then write the merged model array into the route's profile.
   * @param {string} id
   * @param {{mode?: 'fill'|'overwrite', addMissing?: boolean, includeThirdParty?: boolean, includeGuesses?: boolean, fields?: string[]}} [options]
   * @returns {Promise<object>}
   */
  async function apply(id, options = {}) {
    const { route, found, warnings, current } = await discover(id, options);
    // A capability pull refines a route that exists; it must never be the thing
    // that creates one, or a draft card could leave a partial profile behind.
    if (route.hasProfile !== true) {
      throw new Error('先在「设置 → 模型」保存这个提供商，再补全模型参数');
    }
    const planned = planModels({
      current,
      found,
      mode: options.mode === 'overwrite' ? 'overwrite' : 'fill',
      addMissing: options.addMissing === true,
    });
    const bySource = {};
    for (const change of planned.changes) bySource[change.source] = (bySource[change.source] ?? 0) + 1;
    const base = {
      provider: id,
      route: {
        id: route.id, name: route.name, api: route.api, baseURL: route.baseURL,
        keySource: route.keySource, custom: route.custom, writable: route.hasProfile,
      },
      mode: options.mode === 'overwrite' ? 'overwrite' : 'fill',
      discovered: found.length,
      warnings,
    };
    const allowedFields = Array.isArray(options.fields) && options.fields.length > 0 ? new Set(options.fields) : undefined;
    const only = Array.isArray(options.only) && options.only.length > 0 ? new Set(options.only) : undefined;
    const changes = planned.changes
      .filter((change) => only === undefined || only.has(change.id))
      .filter((change) => allowedFields === undefined || allowedFields.has(change.field));
    if (changes.length === 0) {
      return { ...base, models: planned.models, changes: [], added: [], untouched: planned.untouched, bySource, written: 0, revision: readPiAiSection(deps.settings).revision };
    }
    let models = withoutDropped(planned.models, planned.changes, changes);
    if (only !== undefined) {
      const existing = new Set(current.map((model) => model?.id).filter((value) => typeof value === 'string'));
      models = models.filter((model) => existing.has(model.id) || only.has(model.id));
    }
    await write(id, models);
    return { ...base, models, changes, added: planned.added.filter((id) => only === undefined || only.has(id)), untouched: planned.untouched, bySource, written: changes.length, before: current };
  }

  /**
   * Keep a field the caller did not authorize out of the written array.
   * @param {object[]} models
   * @param {object[]} all every change the plan produced
   * @param {object[]} kept the changes being written
   * @returns {object[]}
   */
  function withoutDropped(models, all, kept) {
    const dropped = all.filter((change) => !kept.includes(change));
    if (dropped.length === 0) return models;
    return models.map((model) => {
      const next = { ...model };
      for (const change of dropped) {
        if (change.id !== next.id) continue;
        if (change.before === undefined) delete next[change.field];
        else next[change.field] = change.before;
      }
      return next;
    });
  }

  /**
   * Store one route's model array, retrying once when another writer moved the
   * revision between the read and the write.
   * @param {string} id
   * @param {object[]} models
   * @returns {Promise<number|undefined>} the revision written against
   */
  async function write(id, models) {
    // Keep every field the route already carries: a future adapter field this
    // build does not know must survive a capability pull. Only entries without
    // an id are dropped, and undefined members are omitted because the profile
    // is stored as JSON.
    const clean = models
      .filter((model) => model !== null && typeof model === 'object' && typeof model.id === 'string' && model.id.length > 0)
      .map((model) => Object.fromEntries(Object.entries(model).filter(([, value]) => value !== undefined)));
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { row } = readPiAiSection(deps.settings);
      if (row === undefined) throw new Error('llm-pi-ai 设置尚未挂载，无法写入模型参数');
      try {
        await deps.settings.mutate('llm-pi-ai', [{ op: 'set', path: ['providers', id, 'models'], value: clean }], row.revision);
        return row.revision;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (attempt === 1 || !/revision|conflict/i.test(message)) throw error;
      }
    }
    return undefined;
  }

  /**
   * Restore a route's model array captured before an earlier write.
   * @param {string} id
   * @param {object[]} before
   * @returns {Promise<void>}
   */
  async function rollback(id, before) {
    if (!Array.isArray(before)) throw new Error('没有可回滚的模型快照');
    await write(id, before);
  }

  /**
   * Plan every declared route without writing.
   * @param {{includeThirdParty?: boolean, includeGuesses?: boolean, mode?: 'fill'|'overwrite'}} [options]
   * @returns {Promise<object[]>}
   */
  async function planAll(options = {}) {
    const ids = declaredRouteIds(deps.settings);
    return mapLimit(ids, MAX_PARALLEL, async (id) => {
      try {
        const planned = await plan(id, { ...options, addMissing: false });
        return {
          provider: id,
          name: planned.route.name,
          changes: planned.changes.length,
          bySource: planned.bySource,
          warnings: planned.warnings,
          fields: [...new Set(planned.changes.map((change) => change.field))],
        };
      } catch (error) {
        return { provider: id, error: error instanceof Error ? error.message : String(error) };
      }
    });
  }

  /**
   * Apply the fill-only plan to every route that has one, skipping guesses.
   * @param {{includeThirdParty?: boolean}} [options]
   * @returns {Promise<{routes: object[], written: number}>}
   */
  async function fillAll(options = {}) {
    const ids = declaredRouteIds(deps.settings);
    let written = 0;
    const routes = await mapLimit(ids, MAX_PARALLEL, async (id) => {
      try {
        const result = await apply(id, {
          includeThirdParty: options.includeThirdParty !== false,
          includeGuesses: false,
          mode: 'fill',
          addMissing: false,
        });
        written += result.written ?? 0;
        return { provider: id, written: result.written ?? 0, warnings: result.warnings };
      } catch (error) {
        return { provider: id, error: error instanceof Error ? error.message : String(error) };
      }
    });
    return { routes, written };
  }

  return { discover, plan, apply, planAll, fillAll, rollback, write, fields: PLAN_FIELDS };
}
