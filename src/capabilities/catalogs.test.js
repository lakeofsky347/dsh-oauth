import test from 'node:test';
import assert from 'node:assert/strict';
import {
  effortsFromReasoningOptions, pickThirdPartyEntry, thirdPartyCapability,
  installedCapabilities, loadThirdPartyDirectory, clearThirdPartyCache, lookupKeys,
} from './catalogs.js';

test('effort options become thinking levels and a literal "none" becomes off', () => {
  assert.deepEqual(
    effortsFromReasoningOptions([{ type: 'toggle' }, { type: 'effort', values: ['none', 'low', 'high', 'max'] }]),
    { off: 'none', low: 'low', high: 'high', max: 'max' },
  );
});

test('a toggle-only model offers no selectable level', () => {
  assert.equal(effortsFromReasoningOptions([{ type: 'toggle' }]), undefined);
  assert.equal(effortsFromReasoningOptions(undefined), undefined);
});

test('the same model id picks the entry whose endpoint matches the route', () => {
  const candidates = [
    { providerId: 'deepseek', host: 'api.deepseek.com', model: { limit: { context: 131072 } } },
    { providerId: 'some-relay', host: 'relay.example', model: { limit: { context: 65536 } } },
  ];
  assert.equal(pickThirdPartyEntry(candidates, { baseURL: 'https://relay.example/v1' }).providerId, 'some-relay');
  assert.equal(pickThirdPartyEntry(candidates, { provider: 'deepseek' }).providerId, 'deepseek');
});

test('without a host or vendor match the entry with the most facts wins', () => {
  const candidates = [
    { providerId: 'a', host: 'a.example', model: { limit: { context: 1 } } },
    { providerId: 'b', host: 'b.example', model: { limit: { context: 2, output: 3 }, reasoning_options: [{ type: 'effort', values: ['low'] }] } },
  ];
  assert.equal(pickThirdPartyEntry(candidates, {}).providerId, 'b');
});

test('a directory entry fills capacities and modalities without inventing levels', () => {
  const byId = new Map([['acme-large', [{
    providerId: 'acme', host: 'acme.example',
    model: { limit: { context: 200000, output: 32000 }, modalities: { input: ['text', 'image', 'video'] }, reasoning: false },
  }]]]);
  const capability = thirdPartyCapability('acme-large', { provider: 'acme' }, byId);
  assert.equal(capability.contextWindow, 200000);
  assert.equal(capability.maxTokens, 32000);
  assert.deepEqual(capability.input, ['text', 'image']);
  assert.equal(capability.reasoningEfforts, undefined);
});

test('a directory entry with effort options fills the level map', () => {
  const byId = new Map([['acme-think', [{
    providerId: 'acme', host: 'acme.example',
    model: { reasoning: true, reasoning_options: [{ type: 'effort', values: ['low', 'medium', 'high'] }] },
  }]]]);
  assert.deepEqual(thirdPartyCapability('acme-think', {}, byId).reasoningEfforts, { low: 'low', medium: 'medium', high: 'high' });
});

test('the installed catalog answers offline and carries thinking levels', () => {
  const modelsFactory = () => ({
    getProvider: (id) => id === 'acme' ? {
      getModels: () => [{ id: 'acme-large', name: 'Acme Large', contextWindow: 128000, maxTokens: 8192, input: ['text'], thinkingLevelMap: { low: 'low', high: 'high' } }],
    } : undefined,
  });
  const found = installedCapabilities('acme', { modelsFactory });
  assert.equal(found.length, 1);
  assert.equal(found[0].contextWindow, 128000);
  assert.deepEqual(found[0].reasoningEfforts, { low: 'low', high: 'high' });
  assert.deepEqual(installedCapabilities('missing', { modelsFactory }), []);
});

test('the unknown-provider case reads as nothing known instead of throwing', () => {
  const modelsFactory = () => ({ getProvider: () => { throw new Error('boom'); } });
  assert.deepEqual(installedCapabilities('acme', { modelsFactory }), []);
});

test('the public directory caches one snapshot and indexes by model id', async () => {
  clearThirdPartyCache();
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return new Response(JSON.stringify({
      acme: { id: 'acme', api: 'https://acme.example/v1', models: { 'acme-large': { limit: { context: 1 } } } },
    }), { headers: { 'content-type': 'application/json' } });
  };
  const first = await loadThirdPartyDirectory({ fetchImpl });
  const second = await loadThirdPartyDirectory({ fetchImpl });
  assert.equal(calls, 1);
  assert.equal(first, second);
  assert.equal(first.get('acme-large').length, 1);
  clearThirdPartyCache();
});
test('a vendor-prefixed id still finds its directory entry', () => {
  const byId = new Map([['deepseek-chat', [{
    providerId: 'deepseek', host: 'api.deepseek.com',
    model: { reasoning: false, limit: { context: 131072, output: 8192 } },
  }]]]);
  const capability = thirdPartyCapability('deepseek/deepseek-chat', {}, byId);
  assert.equal(capability.contextWindow, 131072);
  assert.equal(capability.reasoning, false, 'the negative reasoning fact reaches the caller');
});

test('lookup keys cover prefixed, dashed, and dotted spellings', () => {
  const keys = lookupKeys('deepseek/deepseek-chat');
  assert.ok(keys.includes('deepseek/deepseek-chat'));
  assert.ok(keys.includes('deepseek-chat'));
  assert.equal(new Set(keys).size, keys.length, 'keys are unique');
  assert.ok(lookupKeys('anthropic/claude-sonnet-4.5').includes('claude-sonnet-4-5'));
  assert.ok(lookupKeys('Meta-Llama_3').includes('meta-llama-3'));
});
