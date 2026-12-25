// SPDX-License-Identifier: Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyse } from './ledger.mjs';
import { checkReport } from './check.mjs';

const sample = readFileSync(new URL('./example.json', import.meta.url), 'utf8');
const example = () => JSON.parse(sample);
const amount = row => [row.units, row.min, row.max, row.status];
const at = (rows, id) => rows.find(r => r.id === id);
const src = (id, units, flagged) => ({ id, kind: 'source', units, flagged });
const site = (id, kind = 'stock') => ({ id, kind });
const moves = (...rows) => rows.map(([from, to, units], i) => ({ id: 'm' + i, from, to, units }));

test('the sample balances at the declared origins and final locations', () => {
  const report = analyse(example());
  assert.deepEqual(report.totals, { units: 14, flagged: 6 });
  assert.equal(report.destinations.reduce((sum, d) => sum + d.units, 0), 14);
  assert.deepEqual(report.destinations.map(amount), [
    [5, 0, 5, 'possible'], [3, 0, 3, 'possible'], [4, 0, 4, 'possible'],
    [1, 1, 1, 'certain'], [1, 0, 0, 'excluded'],
  ]);
});

test('two possible customers together certainly have at least one misprint', () => {
  const { groups } = analyse(example());
  assert.deepEqual(amount(at(groups, 'customers')), [8, 1, 5, 'certain']);
  assert.equal(at(groups, 'customers').sumOfMaxima, 8);
  assert.deepEqual(amount(at(groups, 'packed')), [12, 5, 5, 'certain']);
});

test('every copy at Pier was returned, but dispatch to Pier still warrants review', () => {
  const { review, dispatches } = analyse(example());
  assert.deepEqual(at(dispatches, 'parcel-pier'), {
    id: 'parcel-pier', min: 0, max: 3, units: 3, status: 'possible', outside: 0, returned: 3,
  });
  assert.deepEqual(review.hold, ['returns', 'hold']);
  assert.deepEqual(review.customers, ['hill', 'wharf']);
  assert.deepEqual(review.wasteRecords, []);
  assert.deepEqual(review.history, ['parcel-hill', 'parcel-wharf', 'parcel-pier']);
});

test('a certain historical exposure can leave only possible copies with a customer', () => {
  const { dispatches, destinations } = analyse(example());
  const hill = at(dispatches, 'parcel-hill');
  assert.deepEqual(amount(hill), [6, 1, 5, 'certain']);
  assert.equal(hill.outside, 5);
  assert.equal(hill.returned, 1);
  assert.equal(at(destinations, 'hill').status, 'possible');
});

test('all clear inputs leave the manual queue empty', () => {
  const data = example();
  data.nodes[0].flagged = 0;
  const r = analyse(data);
  assert.deepEqual(r.review, { hold: [], customers: [], wasteRecords: [], history: [] });
  for (const row of [...r.destinations, ...r.dispatches, ...r.groups]) {
    assert.equal(row.status, 'excluded');
    assert.equal(row.max, 0);
  }
});

test('all misprinted stock includes every return and even recorded waste', () => {
  const data = example();
  for (const n of data.nodes) if (n.kind === 'source') n.flagged = n.units;
  const r = analyse(data);
  for (const row of [...r.destinations, ...r.dispatches, ...r.groups]) {
    assert.deepEqual(amount(row), [row.units, row.units, row.units, 'certain']);
  }
  assert.deepEqual(r.review.wasteRecords, ['waste']);
  assert(!r.review.hold.includes('waste'));
});

test('routing can require an augmenting path that undoes a previous choice', () => {
  // First path A -> L blocks B. Both can reach the targets only by sending A to R.
  const r = analyse({
    nodes: [src('A', 2, 1), src('B', 1, 1), site('L', 'transfer'), site('bypass', 'transfer'),
      site('one'), site('two'), site('R')],
    moves: moves(['A', 'L', 1], ['A', 'bypass', 1], ['B', 'L', 1],
      ['L', 'one', 1], ['L', 'two', 1], ['bypass', 'R', 1]),
    groups: [{ id: 'pair', members: ['one', 'R'] }],
  });
  assert.deepEqual(amount(r.groups[0]), [2, 1, 2, 'certain']);
});

test('a bottleneck limits the flagged flow even with plenty of supply and demand', () => {
  const r = analyse({
    nodes: [src('red', 8, 8), src('blue', 8, 0), site('gate', 'transfer'),
      site('end'), site('other')],
    moves: moves(['red', 'gate', 1], ['red', 'other', 7], ['blue', 'gate', 8],
      ['gate', 'end', 8], ['gate', 'other', 1]),
    groups: [],
  });
  assert.deepEqual(amount(at(r.destinations, 'end')), [8, 0, 1, 'possible']);
});

test('parallel transfers with distinct movement IDs preserve every unit', () => {
  const r = analyse({
    nodes: [src('A', 5, 2), site('B')],
    moves: moves(['A', 'B', 2], ['A', 'B', 3]),
    groups: [{ id: 'single', members: ['B'] }],
  });
  assert.deepEqual(amount(r.groups[0]), [5, 2, 2, 'certain']);
});

test('unrelated origins and their destinations cannot exchange flagged stock', () => {
  const r = analyse({
    nodes: [src('S', 2, 0), src('T', 2, 2), site('P'), site('Q')],
    moves: moves(['S', 'P', 2], ['T', 'Q', 2]), groups: [],
  });
  assert.deepEqual(r.review.hold, ['Q']);
  assert.deepEqual(amount(r.destinations[1]), [2, 2, 2, 'certain']);
});

test('safe maximum is legal even if summing movements over time would overflow', () => {
  const n = Number.MAX_SAFE_INTEGER;
  const r = analyse({
    nodes: [src('S', n, n - 1), site('D', 'dispatch'), site('R', 'return')],
    moves: moves(['S', 'D', n], ['D', 'R', n]), groups: [],
  });
  assert.deepEqual(amount(r.destinations[0]), [n, n - 1, n - 1, 'certain']);
  assert.equal(r.dispatches[0].returned, n);
});

test('analysis is repeatable, independent of input order, and never edits the ledger', () => {
  const x = example();
  const copy = structuredClone(x);
  const first = analyse(x);
  first.groups[0].members.pop();
  assert.deepEqual(x, copy);
  x.nodes.reverse();
  x.moves.reverse();
  const second = analyse(x);
  const third = analyse(copy);
  assert.deepEqual(second.destinations.reverse(), third.destinations);
  assert.deepEqual(second.dispatches.reverse(), third.dispatches);
  assert.deepEqual(second.groups, third.groups);
});

test('valid object-like IDs are labels, never object properties', () => {
  const r = analyse({
    nodes: [src('constructor', 2, 1), site('toString')],
    moves: moves(['constructor', 'toString', 2]), groups: [],
  });
  assert.deepEqual(r.review.hold, ['toString']);
});

// Independent oracle. Enumerate each integer edge quantity in a topologically
// ordered toy ledger and reject any split that leaves a transfer unbalanced.
// This never calls a graph algorithm or infers a minimum by complementation.
function enumerate(data) {
  const results = [];
  const incoming = new Map(data.nodes.map(n => [n.id, n.flagged ?? 0]));
  const outgoing = new Map(data.nodes.map(n => [n.id, 0]));
  const senders = new Set(data.moves.map(m => m.from));
  function walk(i) {
    if (i === data.moves.length) {
      for (const id of senders) if (incoming.get(id) !== outgoing.get(id)) return;
      results.push(new Map(incoming));
      return;
    }
    const { from, to, units } = data.moves[i];
    const sent = outgoing.get(from), received = incoming.get(to);
    for (let k = 0; k <= Math.min(units, incoming.get(from) - sent); k++) {
      outgoing.set(from, sent + k);
      incoming.set(to, received + k);
      walk(i + 1);
    }
    outgoing.set(from, sent);
    incoming.set(to, received);
  }
  walk(0);
  return results;
}

test('exhaustive small ledgers agree on every nonempty terminal group and both dispatches', () => {
  let ledgers = 0;
  for (const a of [2, 3]) for (const b of [3, 4]) {
    for (let f = 0; f <= a; f++) for (let g = 0; g <= b; g++) {
      const terminals = ['X', 'Y', 'returns', 'waste'];
      const data = {
        nodes: [src('A', a, f), src('B', b, g), site('mix', 'transfer'), site('rest', 'transfer'),
          site('D1', 'dispatch'), site('D2', 'dispatch'), site('X', 'customer'),
          site('Y', 'customer'), site('returns', 'return'), site('waste', 'waste')],
        moves: moves(['A', 'mix', a - 1], ['A', 'rest', 1], ['B', 'mix', b - 1],
          ['B', 'waste', 1], ['mix', 'rest', 1], ['mix', 'D1', a + b - 3],
          ['rest', 'D2', 2], ['D1', 'X', a + b - 4], ['D1', 'returns', 1],
          ['D2', 'Y', 1], ['D2', 'returns', 1]),
        groups: Array.from({ length: 15 }, (_, k) => ({
          id: 'G' + k, members: terminals.filter((_, i) => (k + 1) & (1 << i)),
        })),
      };
      const brute = enumerate(data);
      assert(brute.length);
      const r = analyse(data, { proof: true });
      assert.equal(checkReport(data, r), 42);
      for (const row of [...r.dispatches, ...r.destinations, ...r.groups]) {
        const ids = row.members ?? [row.id];
        const counts = brute.map(state => ids.reduce((n, id) => n + state.get(id), 0));
        assert.deepEqual([row.min, row.max], [Math.min(...counts), Math.max(...counts)],
          JSON.stringify({ a, b, f, g, ids }));
      }
      ledgers++;
    }
  }
  assert.equal(ledgers, 63);
});

const badInputs = [
  ['a missing category', d => delete d.groups, /requires exactly/],
  ['an unrecognised ledger field', d => d.loss = 1, /requires exactly/],
  ['a source with unknown flagged count', d => delete d.nodes[0].flagged, /requires exactly/],
  ['more misprints than copies', d => d.nodes[0].flagged++, /flagged/],
  ['negative flagged amount', d => d.nodes[0].flagged = -1, /flagged/],
  ['a fractional source', d => d.nodes[0].units = 7.1, /positive whole/],
  ['a zero movement', d => d.moves[0].units = 0, /positive whole/],
  ['a negative movement', d => d.moves[0].units = -1, /positive whole/],
  ['a fractional movement', d => d.moves[0].units = 1.5, /positive whole/],
  ['a string count', d => d.moves[0].units = '1', /positive whole/],
  ['an unsafe count', d => d.moves[0].units = 2 ** 53, /positive whole/],
  ['a nonfinite quantity', d => d.moves[0].units = Infinity, /positive whole/],
  ['a blank label', d => d.nodes[0].id = '  ', /ASCII/],
  ['an unknown kind', d => d.nodes[0].kind = 'origin', /unknown node/],
  ['a repeated node', d => d.nodes.push(d.nodes[0]), /Duplicate ID/],
  ['a repeated movement', d => d.moves.push(d.moves[0]), /Duplicate ID/],
  ['a reused ID across categories', d => d.groups[0].id = d.moves[0].id, /Duplicate ID/],
  ['a nonexistent endpoint', d => d.moves[3].to = 'typo', /Unknown endpoint/],
  ['a transfer back to its source', d => d.moves[3].to = 'clean', /Invalid direction/],
  ['an outgoing move from waste', d => d.moves[3].from = 'waste', /Invalid direction/],
  ['a missing origin', d => d.nodes.push(site('orphan')), /Missing origin/],
  ['a lost notebook at the merge', d => d.moves[5].units--, /Unbalanced/],
  ['a hidden loss of waste', d => d.moves.splice(2, 1), /Unbalanced/],
  ['a dispatch into stock with no return record', d => d.nodes[8].kind = 'stock', /Dispatch/],
  ['a direct return with no dispatch', d => d.nodes[11].kind = 'return', /Dispatch/],
  ['a parcel credited to two customers', d => d.moves[10].to = 'wharf', /Multiple customers/],
  ['a dispatch in a current group', d => d.groups[0].members.push('parcel-hill'), /terminal member/],
  ['a group with a missing member', d => d.groups[0].members.push('Z'), /terminal member/],
  ['a repeated destination in one group', d => d.groups[0].members.push('hill'), /Duplicate member/],
  ['an empty joint query', d => d.groups[0].members = [], /empty members/],
  ['a self-loop on an otherwise balanced node', d => {
    d.moves.push({ id: 'X', from: 'sort', to: 'sort', units: 1 });
  }, /Cycle/],
  ['a balanced disconnected cycle', d => {
    d.nodes.push(site('X', 'transfer'), site('Y', 'transfer'));
    d.moves.push(...moves(['X', 'Y', 2], ['Y', 'X', 2]));
  }, /Cycle/],
  ['overflow across independent lots', d => {
    d.nodes.push(src('S', Number.MAX_SAFE_INTEGER, 0), site('T'));
    d.moves.push(...moves(['S', 'T', Number.MAX_SAFE_INTEGER]));
  }, /Unsafe integer/],
];

for (const [caseName, mutate, match] of badInputs) {
  test('reject ' + caseName, () => {
    const input = example();
    mutate(input);
    assert.throws(() => analyse(input), match);
  });
}

const cli = (...args) => spawnSync(process.execPath,
  [fileURLToPath(new URL('./ledger.mjs', import.meta.url)), ...args.slice(1)],
  { input: args[0], encoding: 'utf8', windowsHide: true });

test('JSON on stdin and library return identical reports', () => {
  const p = cli(sample, '-', '--json');
  assert.equal(p.status, 0, p.stderr);
  assert.deepEqual(JSON.parse(p.stdout), analyse(example()));
});

test('text output makes custody, history and the review boundary explicit', () => {
  const p = cli('', fileURLToPath(new URL('./example.json', import.meta.url)));
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /customers\s+1\.\.5.*sum=8/);
  assert.match(p.stdout, /parcel-pier.*outside=0.*returned=3/);
  assert.match(p.stdout, /Manual review/);
  assert.match(p.stdout, /No notices sent/);
});

for (const [name, text] of [
  ['truncated JSON', sample.slice(0, -4)],
  ['duplicate escaped JSON field', sample.replace('"units": 6', '"units": 3, "un\\u0069ts": 6')],
  ['integer rounding from fractional JSON', sample.replace('"units": 6', '"units": 6.00000000000000001')],
  ['missing movements', JSON.stringify({ ...example(), moves: [] })],
]) {
  test('CLI gives no partial report for ' + name, () => {
    const p = cli(text, '--json', '-');
    assert.equal(p.status, 1);
    assert.equal(p.stdout, '');
    assert.equal(JSON.parse(p.stderr).review, true);
    assert.deepEqual(Object.keys(JSON.parse(p.stderr)).sort(), ['error', 'review']);
  });
}
