import test from 'node:test';
import assert from 'node:assert/strict';
import { capabilitiesFromListing, listingUrl, listingHeaders, ListingError, fetchListing } from './listing.js';

test('listing URLs follow each protocol and keep deployment path segments', () => {
  assert.equal(listingUrl('https://gw.example/openai/v1/', 'openai-completions'), 'https://gw.example/openai/v1/models');
  assert.equal(listingUrl('https://gw.example/v1', 'anthropic-messages'), 'https://gw.example/v1/models?limit=1000');
  assert.equal(listingUrl('https://gw.example', 'anthropic-messages'), 'https://gw.example/v1/models?limit=1000');
  assert.equal(listingUrl('https://gw.example/v1beta', 'google-generative-ai'), 'https://gw.example/v1beta/models?pageSize=1000');
});

test('headers name the credential by the protocol that carries it', () => {
  assert.equal(listingHeaders({ api: 'openai-completions', key: 'sk-1' }).get('authorization'), 'Bearer sk-1');
  const anthropic = listingHeaders({ api: 'anthropic-messages', key: 'sk-2' });
  assert.equal(anthropic.get('x-api-key'), 'sk-2');
  assert.equal(anthropic.get('anthropic-version'), '2023-06-01');
  assert.equal(listingHeaders({ api: 'google-generative-ai', key: 'g' }).get('x-goog-api-key'), 'g');
  assert.equal(listingHeaders({ api: 'openai-completions' }).get('authorization'), null);
});

test('an OpenAI-shaped listing keeps capacities, modalities, and the enriched map form', () => {
  const models = capabilitiesFromListing({
    models: {
      'acme-large': {
        id: 'acme-large', name: 'Acme Large', context_length: 262144,
        max_output_tokens: 32768, input_modalities: ['text', 'image'],
      },
    },
  }, { api: 'openai-completions' });
  assert.equal(models.length, 1);
  assert.equal(models[0].id, 'acme-large');
  assert.equal(models[0].name, 'Acme Large');
  assert.equal(models[0].contextWindow, 262144);
  assert.equal(models[0].maxTokens, 32768);
  assert.deepEqual(models[0].input, ['text', 'image']);
});

test('Anthropic capabilities.effort becomes thinking levels, scaled from the vendor object', () => {
  const models = capabilitiesFromListing({
    data: [{
      id: 'claude-x', display_name: 'Claude X', max_input_tokens: 200000, max_tokens: 64000,
      capabilities: { effort: { supported: true, low: { supported: true }, high: { supported: true } } },
    }],
  }, { api: 'anthropic-messages' });
  assert.equal(models[0].contextWindow, 200000);
  assert.equal(models[0].maxTokens, 64000);
  assert.deepEqual(models[0].reasoningEfforts, { low: 'low', high: 'high' });
});

test('a Gemini listing maps resource names and token limits', () => {
  const models = capabilitiesFromListing({
    models: [
      { name: 'models/gemini-x', displayName: 'Gemini X', inputTokenLimit: 1048576, outputTokenLimit: 65536, supportedGenerationMethods: ['generateContent'] },
      { name: 'models/text-embedding', supportedGenerationMethods: ['embedContent'] },
    ],
  }, { api: 'google-generative-ai' });
  assert.equal(models.length, 1);
  assert.equal(models[0].id, 'gemini-x');
  assert.equal(models[0].contextWindow, 1048576);
  assert.equal(models[0].maxTokens, 65536);
});

test('a LiteLLM listing reads model_info capacities', () => {
  const models = capabilitiesFromListing({
    data: [{ model_name: 'acme-pro', model_info: { max_input_tokens: 128000, max_output_tokens: 16384, supported_openai_params: ['tools'] } }],
  }, { api: 'openai-completions' });
  assert.equal(models[0].id, 'acme-pro');
  assert.equal(models[0].contextWindow, 128000);
  assert.equal(models[0].maxTokens, 16384);
  assert.equal(models[0].tools, true);
});

test('a protocol with no readable listing refuses by name', async () => {
  await assert.rejects(
    () => fetchListing({ api: 'azure-openai', baseURL: 'https://x.example' }),
    (error) => error instanceof ListingError && /没有可读取的模型目录/.test(error.message),
  );
});

test('the size ceiling rejects an oversized reply instead of parsing it', async () => {
  const fetchImpl = async () => new Response('x'.repeat(10), { headers: { 'content-length': String(8 * 1024 * 1024) } });
  await assert.rejects(() => fetchListing({ api: 'openai-completions', baseURL: 'https://x.example/v1' }, { fetchImpl }), /4 MB/);
});

test('a non-2xx reply reports the endpoint and hints at the key', async () => {
  const fetchImpl = async () => new Response('nope', { status: 401 });
  await assert.rejects(
    () => fetchListing({ api: 'openai-completions', baseURL: 'https://x.example/v1' }, { fetchImpl }),
    (error) => error.status === 401 && /请检查 API Key/.test(error.message),
  );
});
