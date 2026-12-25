// SPDX-License-Identifier: Apache-2.0
// A second reader for a host handoff. Shares the input contract, never solves a flow.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, validate } from './ledger.mjs';
import { bindRule } from './gate.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const file = name => readFileSync(new URL(name, import.meta.url));
const read = name => parse(file(name).toString('utf8'));
const exact = (obj, keys) => assert.deepEqual(Object.keys(obj).sort(), [...keys].sort());

// Recount one complete allocation, including movements after a historical
// dispatch. A second check prices a cut with integer arithmetic. The source
// and sink are implicit and always on opposite sides of that cut.
function endpoint(graph, data, targets, proof, upper) {
  exact(proof, ['flaggedByMove', 'sourceSide']);
  const { flaggedByMove: flow, sourceSide } = proof;
  assert(Array.isArray(sourceSide));
  const side = new Set(sourceSide);
  assert.equal(side.size, sourceSide.length);
  for (const id of side) assert(graph.byId.has(id));
  assert(flow && typeof flow === 'object' && !Array.isArray(flow));
  assert.equal(Object.keys(flow).length, data.moves.length);

  let cut = 0n;
  const received = new Map(), sent = new Map();
  for (const n of graph.nodes) {
    received.set(n.id, n.flagged ?? 0);
    sent.set(n.id, 0);
    if (n.kind === 'source' && !side.has(n.id)) {
      cut += BigInt(upper ? n.flagged : n.units - n.flagged);
    }
  }
  for (const m of data.moves) {
    assert(Object.hasOwn(flow, m.id));
    const k = flow[m.id];
    assert(Number.isSafeInteger(k) && k >= 0 && k <= m.units);
    sent.set(m.from, sent.get(m.from) + k);
    received.set(m.to, received.get(m.to) + k);
    if (side.has(m.from) && !side.has(m.to)) cut += BigInt(m.units);
  }
  for (const n of graph.nodes) {
    if (n.outbound) assert.equal(sent.get(n.id), received.get(n.id), 'Unbalanced allocation');
  }

  let flagged = 0, units = 0;
  for (const n of targets) {
    if (side.has(n.id)) cut += BigInt(n.units);
    flagged += received.get(n.id);
    units += n.units;
  }
  // A feasible routing meeting a cut attains the optimum. For the lower
  // endpoint the cut limits clear units, while the routing still lists flags.
  assert.equal(BigInt(upper ? flagged : units - flagged), cut, 'Cut does not certify this endpoint');
  return flagged;
}

export function checkReport(data, report) {
  const graph = validate(data);
  function check(row, targets, meta) {
    exact(row.proof, ['min', 'max']);
    const min = endpoint(graph, data, targets, row.proof.min, false);
    const max = endpoint(graph, data, targets, row.proof.max, true);
    const units = targets.reduce((n, t) => n + t.units, 0);
    assert(min <= max);
    const status = min > 0 ? 'certain' : max > 0 ? 'possible' : 'excluded';
    assert.deepEqual(row, { ...meta, units, min, max, status, proof: row.proof });
    return row;
  }
  const destinations = graph.ends.map((n, i) =>
    check(report.destinations[i], [n], { id: n.id, kind: n.kind }));
  const individual = new Map(destinations.map(row => [row.id, row.max]));
  const groups = data.groups.map(({ id, members }, i) =>
    check(report.groups[i], members.map(k => graph.byId.get(k)), {
      id, members, sumOfMaxima: members.reduce((sum, k) => sum + individual.get(k), 0),
    }));
  const dispatches = graph.dispatches.map((n, i) => {
    const returned = n.next.reduce((sum, e) => sum + (e.to.kind === 'return' ? e.units : 0), 0);
    return check(report.dispatches[i], [n], { id: n.id, returned, outside: n.units - returned });
  });
  const queue = (...kinds) => destinations.filter(d => d.max && kinds.includes(d.kind)).map(d => d.id);
  const review = {
    hold: queue('return', 'stock'), customers: queue('customer'), wasteRecords: queue('waste'),
    history: dispatches.filter(d => d.max).map(d => d.id),
  };
  assert.deepEqual(report, { totals: graph.totals, destinations, groups, dispatches, review });
  return 2 * (destinations.length + dispatches.length + groups.length);
}

// Compare with the trusted checkout. This fast path uses saved CLI outputs.
// Run replay.mjs for independent live retrieval, verify and cite.
export function savedRules() {
  const pin = read('pin.json');
  const image = file('skills.v5');
  assert.equal(digest(image), pin.sha256);
  const evidence = read('evidence.json');
  assert.deepEqual(evidence.pin, pin);
  const cards = read('rules.json');
  assert.deepEqual(cards.map(c => c.id), ['balance', 'bounds', 'returns', 'triage']);
  const rules = {};
  for (const card of cards) {
    const { objectId, query, receipt } = evidence.queries[card.id];
    assert.equal(query, card.query);
    // These four short cards are uncompressed and occupy one chunk each.
    const content = 'source: cards/' + card.id + '/SKILL.md\nlocator: lines 1-4\n\n# '
      + card.id + '\n\n' + card.rule;
    assert(image.includes(Buffer.from(content)), 'Card text differs from the distributed image');
    rules[card.id] = bindRule({ card, pin, objectId, content, ...receipt, bytes: file(card.id + '.receipt.json') });
  }
  return { pin, rules };
}

export function handoff(data, report, references) {
  return {
    version: 'papertrail-review-v1', mode: 'human-review-only',
    ledgerSha256: digest(JSON.stringify(data)),
    pin: references.pin,
    citations: {
      totals: references.rules.balance,
      destinationsAndGroups: references.rules.bounds,
      dispatchHistory: references.rules.returns,
      reviewQueues: references.rules.triage,
    },
    report,
  };
}

export function checkDocument(data, doc, expected = savedRules()) {
  assert.deepEqual(doc, handoff(data, doc.report, expected));
  return checkReport(data, doc.report);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args.every(p => p === '-')) {
    console.error('Usage: node check.mjs <ledger.json> <review.json>  (one path may be - for stdin)');
    process.exitCode = 1;
  } else {
    try {
      const [ledger, doc] = args.map(p => parse(readFileSync(p === '-' ? 0 : p, 'utf8')));
      const count = checkDocument(ledger, doc);
      console.log('Checked ' + count + ' endpoints and four rule links against the saved evidence.');
      console.log('Run npm run demo for live Knolo verification. Human review only.');
    } catch {
      console.error('Review rejected. Check ledger, allocations, cuts, report and saved evidence.');
      process.exitCode = 1;
    }
  }
}
