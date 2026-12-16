import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeLayers, planModels, differs, PLAN_FIELDS } from './plan.js';

test('layers merge field by field with the most authoritative source winning', () => {
  const merged = mergeLayers('acme-large', [
    { kind: 'endpoint', capability: { id: 'acme-large', contextWindow: 200000 } },
    { kind: 'catalog', capability: { id: 'acme-large', contextWindow: 128000, maxTokens: 32768, input: ['text', 'image'] } },
    { kind: 'guess', capability: { reasoningEfforts: { low: 'low', high: 'high' } } },
  ]);
  assert.equal(merged.id, 'acme-large');
  assert.equal(merged.fields.contextWindow, 200000);
  assert.equal(merged.fields.maxTokens, 32768);
  assert.deepEqual(merged.fields.input, ['text', 'image']);
  assert.deepEqual(merged.fields.reasoningEfforts, { low: 'low', high: 'high' });
  assert.equal(merged.sources.contextWindow, 'endpoint');
  assert.equal(merged.sources.maxTokens, 'catalog');
  assert.equal(merged.sources.reasoningEfforts, 'guess');
});

test('a guess may not claim a model does not reason', () => {
  const merged = mergeLayers('acme-mini', [{ kind: 'guess', capability: { reasoningEfforts: false, contextWindow: 8192 } }]);
  assert.equal(merged.fields.reasoningEfforts, undefined);
  assert.equal(merged.fields.contextWindow, 8192);
});

test('fill mode keeps declared values and only fills what is absent', () => {
  const current = [{ id: 'a', contextWindow: 100000, reasoningEfforts: { low: 'low' } }, { id: 'b' }];
  const found = [
    { id: 'a', fields: { contextWindow: 200000, maxTokens: 4096, reasoningEfforts: { medium: 'medium' } }, sources: { contextWindow: 'endpoint', maxTokens: 'endpoint', reasoningEfforts: 'endpoint' } },
    { id: 'b', fields: { contextWindow: 32000 }, sources: { contextWindow: 'catalog' } },
  ];
  const plan = planModels({ current, found, mode: 'fill' });
  assert.deepEqual(plan.models[0], { id: 'a', contextWindow: 100000, reasoningEfforts: { low: 'low' }, maxTokens: 4096 });
  assert.deepEqual(plan.models[1], { id: 'b', contextWindow: 32000 });
  assert.deepEqual(plan.changes.map((change) => [change.id, change.field]), [['a', 'maxTokens'], ['b', 'contextWindow']]);
});

test('overwrite mode replaces differing values and leaves equal ones alone', () => {
  const current = [{ id: 'a', contextWindow: 100000, input: ['text'] }];
  const found = [{ id: 'a', fields: { contextWindow: 100000, input: ['text', 'image'] }, sources: {} }];
  const plan = planModels({ current, found, mode: 'overwrite' });
  assert.deepEqual(plan.changes.map((change) => change.field), ['input']);
  assert.deepEqual(plan.models[0].input, ['text', 'image']);
});

test('missing models are only added when asked, and keep their declared order', () => {
  const current = [{ id: 'a', name: 'A' }];
  const found = [
    { id: 'a', fields: {}, sources: {} },
    { id: 'z', fields: { contextWindow: 8192, reasoningEfforts: { low: 'low' } }, sources: { contextWindow: 'endpoint' } },
  ];
  assert.deepEqual(planModels({ current, found }).models.map((model) => model.id), ['a']);
  const withAdded = planModels({ current, found, addMissing: true });
  assert.deepEqual(withAdded.models.map((model) => model.id), ['a', 'z']);
  assert.deepEqual(withAdded.added, ['z']);
});

test('an entry with no capability at all is not materialized as a model', () => {
  const plan = planModels({ current: [], found: [{ id: 'empty', fields: {}, sources: {} }], addMissing: true });
  assert.deepEqual(plan.models, []);
});

test('untouched entries are reported so a caller can explain what it left alone', () => {
  const plan = planModels({ current: [{ id: 'kept' }, { id: 'other' }], found: [{ id: 'other', fields: { contextWindow: 1 }, sources: {} }] });
  assert.deepEqual(plan.untouched, ['kept']);
  assert.equal(plan.changes.length, 1);
});

test('diff comparison is order sensitive for arrays and value sensitive for scalars', () => {
  assert.equal(differs(['text', 'image'], ['image', 'text']), true);
  assert.equal(differs(1, 1), false);
  assert.equal(differs(undefined, undefined), false);
});

test('the plan field list stays the set of writable entry fields', () => {
  assert.deepEqual([...PLAN_FIELDS], ['name', 'contextWindow', 'maxTokens', 'input', 'reasoningEfforts', 'compat']);
});
