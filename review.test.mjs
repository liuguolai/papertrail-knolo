// SPDX-License-Identifier: Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { analyse, parse } from './ledger.mjs';
import { checkDocument, checkReport, handoff, savedRules } from './check.mjs';

const text = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const sample = text('example.json');
const data = parse(sample);
const example = parse(text('review.json'));
const refs = savedRules();

test('the shipped handoff matches the current solver and passes the independent checker', () => {
  assert.equal(checkDocument(data, example), 20);
  assert.deepEqual(example, handoff(data, analyse(data, { proof: true }), refs));
});

test('all 26 routes in the offline explorer obey the ledger, including both displayed endpoints', () => {
  const html = text('explore.html');
  const script = html.split('<script>')[1].split('  const moves = [')[0];
  const routes = JSON.parse(JSON.stringify(runInNewContext(script + ';enumerate()', {}, { timeout: 1000 })));
  assert.equal(routes.length, 26);
  assert.equal(new Set(routes.map(r => r.flagged.join(','))).size, 26);
  assert.equal(new Set(routes.map(r => r.hill + ',' + r.wharf)).size, 17);
  const group = example.report.groups[0];
  for (const r of routes) {
    const inStock = new Map(data.nodes.map(n => [n.id, n.flagged ?? 0]));
    assert.equal(r.flagged.length, data.moves.length);
    const trace = {};
    data.moves.forEach(({ from, to, units, id }, i) => {
      const k = r.flagged[i];
      assert(Number.isSafeInteger(k) && k >= 0 && k <= units);
      inStock.set(from, inStock.get(from) - k);
      inStock.set(to, inStock.get(to) + k);
      trace[id] = k;
    });
    for (const { from } of data.moves) assert.equal(inStock.get(from), 0);
    assert.equal(inStock.get('hill'), r.hill);
    assert.equal(inStock.get('wharf'), r.wharf);
    assert.equal(inStock.get('returns'), r.back + r.pier);
    assert(r.hill + r.wharf >= group.min && r.hill + r.wharf <= group.max);
    if (r.hill === 0 && r.wharf === 1) assert.deepEqual(trace, group.proof.min.flaggedByMove);
    if (r.hill === 5 && r.wharf === 0) assert.deepEqual(trace, group.proof.max.flaggedByMove);
  }
});

for (const [label, change] of [
  ['false combined maximum with all four correct citations', d => d.report.groups[0].max = 8],
  ['false sum of independent maxima', d => d.report.groups[0].sumOfMaxima = 5],
  ['feasible but suboptimal allocation under the original cut', (d, g) => {
    g.proof.max.flaggedByMove = g.proof.min.flaggedByMove;
    g.max = g.min;
  }],
  ['missing movement', (d, g) => delete g.proof.min.flaggedByMove.M01],
  ['substituted movement', (d, g) => {
    delete g.proof.max.flaggedByMove.M03;
    g.proof.max.flaggedByMove.M99 = 0;
  }],
  ['allocation above capacity', (d, g) => g.proof.min.flaggedByMove.M01 = 2],
  ['fractional allocation', (d, g) => g.proof.max.flaggedByMove.M05 = 4.5],
  ['unbalanced intermediate split', (d, g) => g.proof.min.flaggedByMove.M05 = 2],
  ['wrong lower cut', (d, g) => g.proof.min.sourceSide = []],
  ['unknown cut node', (d, g) => g.proof.max.sourceSide.push('phantom')],
  ['duplicate cut node', (d, g) => g.proof.max.sourceSide.push('misprint')],
  ['missing history', d => d.report.dispatches.pop()],
  ['customer reassigned to on-site stock', d => d.report.review.hold.push('hill')],
  ['historical return removed from review', d => d.report.review.history.pop()],
  ['false exclusion', d => d.report.destinations[0].status = 'excluded'],
  ['wrong receipt for a valid rule', d => d.citations.totals = d.citations.dispatchHistory],
  ['changed ledger digest', d => d.ledgerSha256 = '0'.repeat(64)],
  ['changed image reference', d => d.pin.sha256 = '0'.repeat(64)],
  ['unsolicited instruction', d => d.action = 'release'],
]) {
  test('reject ' + label, () => {
    const doc = structuredClone(example);
    change(doc, doc.report.groups[0]);
    assert.throws(() => checkDocument(data, doc, refs));
  });
}

test('a different valid ledger cannot reuse the original handoff', () => {
  const changed = structuredClone(data);
  changed.nodes[0].flagged = 4;
  assert.throws(() => checkDocument(changed, example, refs));
  const doc = handoff(changed, analyse(changed, { proof: true }), refs);
  assert.equal(checkDocument(changed, doc, refs), 20);
  assert.equal(doc.report.groups[0].max, 4);
});

test('an internal bottleneck beats both the global supply and the sum of local maxima', () => {
  const bridge = parse(text('bridge.json'));
  const report = analyse(bridge, { proof: true });
  assert.equal(checkReport(bridge, report), 12);
  const [g] = report.groups;
  assert.deepEqual([g.min, g.max, g.sumOfMaxima, report.totals.flagged], [0, 1, 2, 4]);
  const side = new Set(g.proof.max.sourceSide);
  assert.deepEqual(bridge.moves.filter(m => side.has(m.from) && !side.has(m.to)).map(m => m.id), ['bridge']);
  assert.deepEqual(report.review.hold, ['reserve']);
  assert.deepEqual(report.review.customers, ['north', 'south']);
});

test('parallel moves, a large count and object-like labels survive JSON roundtrip', () => {
  const n = Number.MAX_SAFE_INTEGER;
  const ledger = {
    nodes: [{ id: 'A', kind: 'source', units: n, flagged: n - 3 }, { id: 'B', kind: 'stock' }],
    moves: [{ id: 'constructor', from: 'A', to: 'B', units: n - 1 },
      { id: 'toString', from: 'A', to: 'B', units: 1 }],
    groups: [],
  };
  const report = parse(JSON.stringify(analyse(ledger, { proof: true })));
  assert.equal(checkReport(ledger, report), 2);
  assert.equal(report.destinations[0].min, n - 3);
});

const run = (file, args, input) => spawnSync(process.execPath,
  [fileURLToPath(new URL(file, import.meta.url)), ...args], { input, encoding: 'utf8', windowsHide: true });

for (const [label, input] of [
  ['duplicate key', sample.replace('"units": 6', '"units": 999, "un\\u0069ts": 6')],
  ['rounded fraction', sample.replace('"units": 6', '"units": 6.00000000000000001')],
  ['negative zero', sample.replace('"flagged": 0', '"flagged": -0')],
  ['unbalanced ledger', sample.replace('"units": 6', '"units": 7')],
  ['truncated input', sample.slice(0, -4)],
]) {
  test('live command withholds stdout on ' + label, () => {
    const p = run('replay.mjs', ['-', '--json'], input);
    assert.equal(p.status, 1);
    assert.equal(p.stdout, '');
    assert.deepEqual(JSON.parse(p.stderr), { review: true, error: 'Review withheld' });
  });
}

test('a second process accepts a saved handoff but rejects a duplicate field without leaking it', () => {
  const args = [fileURLToPath(new URL('example.json', import.meta.url)), '-'];
  const input = text('review.json');
  assert.equal(run('check.mjs', args, input).status, 0);
  const bad = run('check.mjs', args, input.replace('"min":', '"min": "private-marker", "min":'));
  assert.equal(bad.status, 1);
  assert.equal(bad.stdout, '');
  assert(!bad.stderr.includes('private-marker'));
});
