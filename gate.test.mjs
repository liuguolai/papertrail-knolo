// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { bindRule } from './gate.mjs';

// Saved CLI output is only a fixture here. The demo runs the real tools.
const read = file => readFileSync(new URL(file, import.meta.url));
const cards = JSON.parse(read('rules.json'));
const evidence = JSON.parse(read('evidence.json'));
function fixture(card = cards[0]) {
  const { objectId, receipt } = evidence.queries[card.id];
  const bytes = read(card.id + '.receipt.json');
  const content = 'source: cards/' + card.id + '/SKILL.md\nlocator: lines 1-4\n\n# '
    + card.id + '\n\n' + card.rule;
  return { card, bytes, content, objectId, ...structuredClone({ pin: evidence.pin, ...receipt }) };
}

test('bind each shipped query to one complete card and its raw citation', () => {
  const image = read('skills.v5');
  for (const card of cards) {
    const f = fixture(card);
    assert(image.includes(Buffer.from(f.content)));
    const bound = bindRule(f);
    assert.deepEqual(bound, { query: card.query, objectId: f.objectId,
      receiptId: f.verify.receiptId, bundleSha256: f.cite.bundleSha256 });
    assert.deepEqual(bindRule({ ...f, content: undefined }), bound);
  }
});

test('a valid answer for another rule cannot be cited for this question', () => {
  const a = fixture(), b = fixture(cards[1]);
  assert.throws(() => bindRule({ ...b, card: a.card }), /exact query/);
  assert.throws(() => bindRule({ ...a, objectId: b.objectId }), /authorized object/);
  assert.throws(() => bindRule({ ...a, content: b.content }), /MCP content/);
  assert.throws(() => bindRule({ ...a, verify: b.verify }), /CLI replay/);
  assert.throws(() => bindRule({ ...a, cite: b.cite }), /citation/);
});

for (const [name, change] of [
  ['whitespace after citation', f => f.bytes = Buffer.concat([f.bytes, Buffer.from('\n')])],
  ['wrong state root', f => f.pin.stateRoot = f.objectId],
  ['failed verification', f => f.verify.ok = false],
  ['pins without replay', f => f.verify.integrity = 'record-and-pins'],
  ['unredacted CLI answer', f => f.verify.redactedCaller = false],
  ['denied CLI answer', f => f.verify.decision = 'deny'],
  ['truncated MCP content', f => f.content = f.content.slice(0, -1)],
]) {
  test('refuse ' + name, () => {
    const f = fixture();
    change(f);
    assert.throws(() => bindRule(f), /Rule evidence rejected/);
  });
}

// Synthetic inputs isolate host checks beyond matching a citation digest.
// None are presented as outputs accepted by the upstream CLI.
function recite(f, text) {
  f.bytes = Buffer.from(text);
  f.cite.bundleSha256 = 'sha256-' + createHash('sha256').update(f.bytes).digest('hex');
}

test('reject duplicate fields even when parsing would keep the expected value', () => {
  const f = fixture();
  recite(f, f.bytes.toString().replace('"match":', '"match":"partial","mat\\u0063h":'));
  assert.throws(() => bindRule(f), /Duplicate JSON key/);
});

for (const [name, change, reason] of [
  ['partial match', r => r.match = 'partial', /exact query/],
  ['lost search term', r => r.queryResult.plan.textQuery.terms.pop(), /exact query/],
  ['two hits', r => r.hitCount++, /exact query/],
  ['unexpected caller data', r => r.caller = {}, /redaction/],
  ['broader policy', (_, b) => b.policy.default = 'allow', /policy/],
  ['different principal', r => r.authorization.principal = 'other', /authorization/],
  ['denied query', r => r.authorization.decision = 'deny', /authorization/],
  ['other plan', r => r.authorization.planRoot = r.stateRoot, /authorization/],
  ['missing permission', r => r.authorization.allowedHits.pop(), /authorized object/],
  ['missing excerpt', r => r.returned.pop(), /authorized object/],
  ['one byte omitted', r => r.returned[0].end--, /MCP content/],
]) {
  test('host refuses ' + name, () => {
    const f = fixture();
    const bundle = JSON.parse(f.bytes);
    change(bundle.receipt, bundle);
    recite(f, JSON.stringify(bundle));
    assert.throws(() => bindRule(f), reason);
  });
}
