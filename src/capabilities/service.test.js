import test from 'node:test';
import assert from 'node:assert/strict';
import { createCapabilities } from './service.js';
import { clearThirdPartyCache } from './catalogs.js';

const LISTING = {
  data: [
    { id: 'acme-large', name: 'Acme Large', context_length: 262144, max_output_tokens: 32768, input_modalities: ['text', 'image'] },
    { id: 'acme-small', name: 'Acme Small', context_length: 32768, max_output_tokens: 4096 },
  ],
};

const DIRECTORY = {
  acme: {
    id: 'acme', api: 'https://acme.example/v1',
    models: {
      'acme-think': { limit: { context: 131072, output: 16384 }, reasoning_options: [{ type: 'effort', values: ['low', 'medium', 'high'] }] },
      'deepseek-chat': { limit: { context: 131072, output: 8192 }, reasoning: false },
    },
  },
};

function settingsWith(providers, options = {}) {
  const state = { root: { providers: structuredClone(providers) }, revision: 5, writes: [], failNext: options.failNext ?? 0 };
  return {
    state,
    describe: () => [{ ns: 'llm-pi-ai', value: structuredClone(state.root), user: structuredClone(state.root), revision: state.revision }],
    async mutate(ns, ops, expected) {
      if (state.failNext > 0) {
        state.failNext -= 1;
        state.revision += 1;
        throw new Error('settings namespace "llm-pi-ai" changed since it was read (expected revision ' + String(expected) + ')');
      }
      if (ns !== 'llm-pi-ai') throw new Error('wrong namespace');
      if (expected !== undefined && expected !== state.revision) throw new Error('settings conflict');
      const next = structuredClone(state.root);
      for (const op of ops) {
        let node = next;
        for (const key of op.path.slice(0, -1)) {
          if (node[key] === null || typeof node[key] !== 'object') node[key] = {};
          node = node[key];
        }
        node[op.path.at(-1)] = structuredClone(op.value);
      }
      state.root = next;
      state.revision += 1;
      state.writes.push(ops);
    },
  };
}

function fetchFor(overrides = {}) {
  return async (url) => {
    const href = String(url);
    if (href.startsWith('https://models.dev/')) {
      if (overrides.directory === false) return new Response('nope', { status: 503 });
      return new Response(JSON.stringify(DIRECTORY), { headers: { 'content-type': 'application/json' } });
    }
    if (overrides.listing === false) return new Response('nope', { status: 500 });
    return new Response(JSON.stringify(LISTING), { headers: { 'content-type': 'application/json' } });
  };
}

function service(providers, options = {}) {
  clearThirdPartyCache();
  const settings = settingsWith(providers, options);
  const capabilities = createCapabilities({
    settings,
    credentials: { resolve: async (ref) => ref === 'ACME_KEY' ? { value: 'sk-acme' } : undefined, readRecord: async () => undefined },
    connections: { read: async () => undefined },
    fetchImpl: options.fetchImpl ?? fetchFor(options.fetch),
    logger: { warn() {} },
  });
  return { settings, capabilities };
}

const ACTIVE = {
  acme: {
    displayName: 'Acme', api: 'openai-completions', baseURL: 'https://acme.example/v1', apiKeyEnv: 'ACME_KEY',
    models: [{ id: 'acme-large', name: 'Acme Large', reasoningEfforts: { low: 'low', high: 'high' } }],
  },
};

test('a plan reports the fields it would fill and keeps what the route declares', async () => {
  const { capabilities } = service(ACTIVE);
  const planned = await capabilities.plan('acme', { includeThirdParty: false, includeGuesses: false });
  assert.equal(planned.route.id, 'acme');
  assert.equal(planned.route.keySource, 'profile');
  const fields = planned.changes.map((change) => change.field).sort();
  assert.deepEqual(fields, ['contextWindow', 'input', 'maxTokens']);
  const large = planned.models.find((model) => model.id === 'acme-large');
  assert.deepEqual(large.reasoningEfforts, { low: 'low', high: 'high' }, 'declared levels survive a fill');
  assert.equal(large.contextWindow, 262144);
});

test('applying writes the model array and reports the change count', async () => {
  const { settings, capabilities } = service(ACTIVE);
  const applied = await capabilities.apply('acme', { includeThirdParty: false, includeGuesses: false });
  assert.equal(applied.written, 3);
  assert.equal(settings.state.writes.length, 1);
  const models = settings.state.root.providers.acme.models;
  assert.equal(models.length, 1, 'fill does not add models on its own');
  assert.equal(models[0].contextWindow, 262144);
  assert.deepEqual(applied.before.map((model) => model.id), ['acme-large']);
});

test('a guess fills thinking levels when nothing better names them', async () => {
  const providers = { 'acme-ds': { api: 'openai-completions', baseURL: 'https://acme.example/v1', apiKeyEnv: 'ACME_KEY', models: [{ id: 'deepseek-chat' }] } };
  const { capabilities } = service(providers);
  const planned = await capabilities.plan('acme-ds', { includeThirdParty: false, includeGuesses: true });
  const change = planned.changes.find((entry) => entry.field === 'reasoningEfforts');
  assert.equal(change.source, 'guess');
  assert.deepEqual(change.after, { low: 'low', medium: 'medium', high: 'high', max: 'max' });
  assert.equal(planned.models[0].compat.thinkingFormat, 'deepseek');
});

test('third-party facts close the gap a bare listing leaves', async () => {
  const providers = { acme: { api: 'openai-completions', baseURL: 'https://acme.example/v1', models: [{ id: 'acme-think' }] } };
  const { capabilities } = service(providers);
  const planned = await capabilities.plan('acme', { includeThirdParty: true, includeGuesses: false });
  const fields = Object.fromEntries(planned.changes.map((change) => [change.field, change.source]));
  assert.equal(fields.contextWindow, 'models.dev');
  assert.equal(fields.reasoningEfforts, 'models.dev');
});

test('a failing endpoint still plans from the other sources and says why', async () => {
  const { capabilities } = service(ACTIVE, { fetch: { listing: false } });
  const planned = await capabilities.plan('acme', { includeThirdParty: false, includeGuesses: false });
  assert.equal(planned.warnings.length, 1);
  assert.match(planned.warnings[0], /500/);
  assert.equal(planned.changes.length, 0, 'nothing is proposed from a failed read');
});

test('only the chosen models are written when the caller names them', async () => {
  const providers = { acme: { api: 'openai-completions', baseURL: 'https://acme.example/v1', models: [{ id: 'acme-large' }, { id: 'acme-small' }] } };
  const { settings, capabilities } = service(providers);
  await capabilities.apply('acme', { includeThirdParty: false, includeGuesses: false, only: ['acme-small'] });
  const models = settings.state.root.providers.acme.models;
  assert.equal(models.find((model) => model.id === 'acme-large').contextWindow, undefined);
  assert.equal(models.find((model) => model.id === 'acme-small').contextWindow, 32768);
});

test('adding models is opt-in and keeps declared order', async () => {
  const { settings, capabilities } = service(ACTIVE);
  await capabilities.apply('acme', { includeThirdParty: false, includeGuesses: false, addMissing: true });
  assert.deepEqual(settings.state.root.providers.acme.models.map((model) => model.id), ['acme-large', 'acme-small']);
});

test('a conflicting revision is retried once against the fresh one', async () => {
  const { settings, capabilities } = service(ACTIVE, { failNext: 1 });
  const applied = await capabilities.apply('acme', { includeThirdParty: false, includeGuesses: false });
  assert.ok(applied.written > 0);
  assert.equal(settings.state.writes.length, 1);
});

test('rollback restores a captured array', async () => {
  const { settings, capabilities } = service(ACTIVE);
  const before = structuredClone(settings.state.root.providers.acme.models);
  await capabilities.apply('acme', { includeThirdParty: false, includeGuesses: false });
  await capabilities.rollback('acme', before);
  assert.deepEqual(settings.state.root.providers.acme.models, before);
});

test('skipping every source yields an empty plan instead of a write', async () => {
  const { settings, capabilities } = service(ACTIVE, { fetch: { listing: false, directory: false } });
  const applied = await capabilities.apply('acme', { includeThirdParty: true, includeGuesses: false });
  assert.equal(applied.written, 0);
  assert.equal(settings.state.writes.length, 0);
});

test('the bulk fill skips guesses and reports every route', async () => {
  const providers = {
    acme: ACTIVE.acme,
    'acme-ds': { api: 'openai-completions', baseURL: 'https://acme.example/v1', models: [{ id: 'deepseek-chat' }] },
  };
  const { settings, capabilities } = service(providers);
  const result = await capabilities.fillAll({ includeThirdParty: false });
  assert.equal(result.routes.length, 2);
  assert.ok(result.routes.every((route) => route.error === undefined));
  assert.equal(settings.state.root.providers['acme-ds'].models[0].reasoningEfforts, undefined, 'a guess is not part of a bulk fill');
});

test('one broken route does not stop the bulk fill', async () => {
  const providers = { broken: { api: 'openai-completions', baseURL: 'ftp://example', models: [] }, acme: ACTIVE.acme };
  const { capabilities } = service(providers);
  const result = await capabilities.fillAll({ includeThirdParty: false });
  assert.equal(result.routes.length, 2);
  assert.ok(result.written > 0);
});
test('a write keeps model fields this build does not know', async () => {
  const providers = { acme: { api: 'openai-completions', baseURL: 'https://acme.example/v1', models: [
    { id: 'acme-large', futureField: { nested: true }, reasoningEfforts: { low: 'low' } },
  ] } };
  const { settings, capabilities } = service(providers);
  await capabilities.apply('acme', { includeThirdParty: false, includeGuesses: false });
  const model = settings.state.root.providers.acme.models[0];
  assert.deepEqual(model.futureField, { nested: true });
  assert.deepEqual(model.reasoningEfforts, { low: 'low' });
});

test('entries without an id never reach the written array', async () => {
  const providers = { acme: { api: 'openai-completions', baseURL: 'https://acme.example/v1', models: [
    { id: 'acme-large' }, { name: 'no id' },
  ] } };
  const { settings, capabilities } = service(providers);
  await capabilities.apply('acme', { includeThirdParty: false, includeGuesses: false });
  assert.deepEqual(settings.state.root.providers.acme.models.map((model) => model.id), ['acme-large']);
});
test('a model the directory says does not reason gets no inferred levels', async () => {
  const providers = { acme: { api: 'openai-completions', baseURL: 'https://acme.example/v1', models: [{ id: 'deepseek/deepseek-chat' }] } };
  const { capabilities } = service(providers);
  const planned = await capabilities.plan('acme', { includeThirdParty: true, includeGuesses: true });
  assert.equal(planned.changes.some((change) => change.field === 'reasoningEfforts'), false, 'no guess lands on a non-reasoning model');
});

test('the plan starts from the user layer, never from resolved schema defaults', async () => {
  const user = { acme: { api: 'openai-completions', baseURL: 'https://acme.example/v1', models: [{ id: 'acme-large' }] } };
  const resolved = { acme: { ...user.acme, models: [{
    id: 'acme-large',
    compat: { chatTemplateKwargs: {}, chatTemplateArgs: {} },
    reasoningEfforts: false,
  }] } };
  clearThirdPartyCache();
  const state = { root: { providers: structuredClone(resolved) }, user: { providers: structuredClone(user) }, revision: 2, writes: [] };
  const settings = {
    describe: () => [{ ns: 'llm-pi-ai', value: structuredClone(state.root), user: structuredClone(state.user), revision: state.revision }],
    async mutate(ns, ops, expected) {
      if (expected !== undefined && expected !== state.revision) throw new Error('settings conflict');
      for (const op of ops) {
        let node = state.user;
        for (const key of op.path.slice(0, -1)) node = node[key] ??= {};
        node[op.path.at(-1)] = structuredClone(op.value);
      }
      state.revision += 1;
      state.writes.push(ops);
    },
  };
  const capabilities = createCapabilities({
    settings,
    credentials: { resolve: async () => undefined, readRecord: async () => undefined },
    connections: { read: async () => undefined },
    fetchImpl: fetchFor(),
    logger: { warn() {} },
  });
  await capabilities.apply('acme', { includeThirdParty: false, includeGuesses: true });
  const written = state.user.providers.acme.models[0];
  assert.equal('compat' in written, false, 'a schema default is not restated as a real setting');
  assert.equal('reasoningEfforts' in written, false, 'an explicit non-reasoning declaration survives');
  assert.equal(written.contextWindow, 262144);
});
test('a pull never creates a route that was not saved yet', async () => {
  const { settings, capabilities } = service({});
  await assert.rejects(
    () => capabilities.apply('ghost', { includeThirdParty: false, includeGuesses: false }),
    /保存这个提供商/,
  );
  assert.equal(settings.state.writes.length, 0);
  assert.equal(settings.state.root.providers.ghost, undefined);
});
