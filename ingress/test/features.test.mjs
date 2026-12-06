import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyInput,
  deriveEventType,
  sanitizeFeatures,
  buildInternalContract,
} from '../src/features.mjs';

test('known commands, callbacks and text categories match WF-04 outcomes', () => {
  assert.equal(classifyInput({ text: '/help@my_bot details' }).command, 'help');
  assert.equal(classifyInput({ text: '/unrecognized' }).unknown_command, true);
  assert.equal(classifyInput({ callback_data: 'pay:42' }).callback_category, 'pay');
  assert.equal(classifyInput({ callback_data: 'weird:1' }).unknown_callback, true);
  assert.equal(classifyInput({ text: 'нужна помощь' }).text_category, 'support');
  assert.equal(classifyInput({ text: 'arbitrary free text' }).free_text, true);
  assert.equal(classifyInput({ text: '/help', callback_data: 'pay:1' }).command, 'help');
  assert.equal(classifyInput({ text: '/help', callback_data: 'pay:1' }).callback_category, null);
});

test('sanitizeFeatures drops unknown values and raw-looking fields', () => {
  const cleaned = sanitizeFeatures({
    command: 'drop-table',
    callback_category: 'pay',
    text_category: 'support',
    free_text: true,
    secret: 'nope',
  });
  assert.deepEqual(cleaned, {
    command: null,
    unknown_command: false,
    callback_category: 'pay',
    unknown_callback: false,
    text_category: null,
    free_text: false,
  });
});

test('internal contract is an explicit allowlist and excludes raw text', () => {
  const features = classifyInput({ text: 'SECRET free text' });
  const contract = buildInternalContract({
    event_id: 'api|p|b|1',
    external_event_id: '1',
    channel: 'api',
    project_id: 'p',
    bot_id: 'b',
    source_id: 's',
    user_id: '9',
    dialogue_id: '9',
    event_type: deriveEventType(features),
    features,
  });
  assert.deepEqual(Object.keys(contract).sort(), [
    'bot_id',
    'channel',
    'dialogue_id',
    'event_id',
    'event_type',
    'external_event_id',
    'features',
    'ingress',
    'project_id',
    'source_id',
    'user_id',
  ]);
  assert.equal(contract.event_type, 'message');
  assert.equal(contract.features.free_text, true);
  assert(!JSON.stringify(contract).includes('SECRET'));
});
