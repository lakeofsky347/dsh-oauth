import test from 'node:test';
import assert from 'node:assert/strict';
import {
  readPiAiSection, resolveRouteKey, resolveRoute, declaredRouteIds, customRouteRows, safeBaseURL,
} from './routes.js';

function settingsWith(providers) {
  return {
    describe: () => [{ ns: 'llm-pi-ai', value: { providers }, user: { providers }, revision: 3 }],
  };
}

test('the pi-ai section is read defensively', () => {
  assert.deepEqual(readPiAiSection(undefined), { providers: {} });
  assert.deepEqual(readPiAiSection({ describe() { throw new Error('no forms'); } }), { providers: {} });
  const { providers, revision } = readPiAiSection(settingsWith({ acme: { api: 'openai-completions' } }));
  assert.deepEqual(Object.keys(providers), ['acme']);
  assert.equal(revision, 3);
});

test('a route resolves its protocol, endpoint, and stored key', async () => {
  const route = await resolveRoute({
    settings: settingsWith({ acme: { api: 'openai-responses', baseURL: 'https://acme.example/v1', apiKeyEnv: 'ACME_KEY' } }),
    credentials: { resolve: async (ref) => ref === 'ACME_KEY' ? { value: 'sk-acme' } : undefined },
    connections: { read: async () => undefined },
  }, 'acme');
  assert.equal(route.api, 'openai-responses');
  assert.equal(route.baseURL, 'https://acme.example/v1');
  assert.equal(route.key, 'sk-acme');
  assert.equal(route.keySource, 'profile');
  assert.equal(route.custom, true);
});

test('a plugin connection outranks the profile reference', async () => {
  const key = await resolveRouteKey({
    credentials: { resolve: async () => ({ value: 'sk-profile' }) },
    connections: { read: async () => ({ mode: 'key', access: 'sk-connection' }) },
  }, 'acme', { apiKeyEnv: 'ACME_KEY' });
  assert.deepEqual(key, { key: 'sk-connection', source: 'connection' });
});

test('a stored sign-in answers when the profile names no reference', async () => {
  const key = await resolveRouteKey({
    credentials: {
      readRecord: async () => ({ kind: 'grant', payload: { type: 'oauth', access: 'oauth-token' } }),
    },
  }, 'acme', {});
  assert.deepEqual(key, { key: 'oauth-token', source: 'sign-in' });
});

test('no stored credential answers "none" instead of throwing', async () => {
  assert.deepEqual(await resolveRouteKey({ credentials: {} }, 'acme', {}), { source: 'none' });
});

test('only https endpoints without embedded credentials are used', () => {
  assert.equal(safeBaseURL('https://acme.example/v1/'), 'https://acme.example/v1');
  assert.equal(safeBaseURL('http://acme.example/v1'), undefined);
  assert.equal(safeBaseURL('https://user:pass@acme.example/v1'), undefined);
  assert.equal(safeBaseURL('https://acme.example/v1?x=1'), undefined);
  assert.equal(safeBaseURL('not a url'), undefined);
});

test('declared routes are limited to addressable ids', () => {
  assert.deepEqual(declaredRouteIds(settingsWith({
    acme: {}, 'Bad Id': {}, 'acme-2': {},
  })).sort(), ['acme', 'acme-2']);
});

test('hand-declared routes become panel rows, catalog routes do not', () => {
  const rows = customRouteRows(settingsWith({
    acme: { displayName: 'Acme Gateway', api: 'openai-completions', baseURL: 'https://acme.example/v1', models: [{ id: 'large' }] },
    anthropic: { models: [{ id: 'claude-x' }] },
  }));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, 'acme');
  assert.equal(rows[0].name, 'Acme Gateway');
  assert.equal(rows[0].flow, 'custom');
  assert.equal(rows[0].pullable, true);
  assert.deepEqual(rows[0].pulledModels, [{ id: 'large' }]);
});
