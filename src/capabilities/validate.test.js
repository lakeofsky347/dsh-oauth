import test from 'node:test';
import assert from 'node:assert/strict';
import { validReasoningEfforts, sanitizeCapability, compatFrom, inputFrom, orderedEfforts, positiveInt } from './validate.js';

test('reasoning levels follow the adapter rules', () => {
  assert.equal(validReasoningEfforts(false), true);
  assert.equal(validReasoningEfforts({ low: 'low', high: 'high' }), true);
  assert.equal(validReasoningEfforts({ off: null, low: 'low' }), true);
  assert.equal(validReasoningEfforts({ off: null }), false, 'off alone offers nothing to select');
  assert.equal(validReasoningEfforts({ low: '' }), false, 'a level needs the spelling to send');
  assert.equal(validReasoningEfforts({ turbo: 'turbo' }), false, 'unknown level');
  assert.equal(validReasoningEfforts({ low: 3 }), false, 'wire value must be a string');
  assert.equal(validReasoningEfforts({}), false);
});

test('sanitizing drops what the adapter would refuse instead of forwarding it', () => {
  const clean = sanitizeCapability({
    id: 'a', name: ' A ', contextWindow: 0, maxTokens: 4096.5,
    input: ['text', 'audio', 'image'], reasoningEfforts: { low: 'low' },
    compat: { thinkingFormat: 'deepseek', supported_unknown: true },
  });
  assert.deepEqual(clean, {
    id: 'a', name: 'A', input: ['text', 'image'], reasoningEfforts: { low: 'low' },
    compat: { thinkingFormat: 'deepseek' },
  });
  assert.equal(positiveInt(4096), 4096);
  assert.equal(positiveInt(-1), undefined);
});

test('compat keeps declared switches only', () => {
  assert.deepEqual(compatFrom({ thinkingFormat: 'not-a-format', supportsStore: true }), { supportsStore: true });
  assert.equal(compatFrom({}), undefined);
  assert.equal(compatFrom(null), undefined);
});

test('input types are filtered to the representable pair', () => {
  assert.deepEqual(inputFrom(['image', 'text']), ['text', 'image']);
  assert.equal(inputFrom(['audio']), undefined);
  assert.equal(inputFrom([]), undefined);
});

test('levels are stored in escalation order regardless of arrival order', () => {
  assert.deepEqual(Object.keys(orderedEfforts({ high: 'high', off: null, low: 'low' })), ['off', 'low', 'high']);
});
