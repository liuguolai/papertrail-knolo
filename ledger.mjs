// SPDX-License-Identifier: Apache-2.0
// Papertrail. Read-only analysis of a closed ledger of whole notebooks.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const terminal = new Set(['customer', 'return', 'stock', 'waste']);
const kinds = new Set(['source', 'transfer', 'dispatch', ...terminal]);

function demand(condition, message) {
  if (!condition) throw new Error(message);
}

function fields(value, names, where) {
  demand(value && typeof value === 'object' && !Array.isArray(value)
    && names.every(k => Object.hasOwn(value, k))
    && Object.keys(value).length === names.length,
    where + ' requires exactly ' + names.join(', '));
}

function list(value, where, allowEmpty = false) {
  demand(Array.isArray(value) && (allowEmpty || value.length), 'Missing or empty ' + where);
}

function add(a, b) {
  demand(Number.isSafeInteger(a + b), 'Unsafe integer total');
  return a + b;
}

function sum(rows, field) {
  return rows.reduce((total, row) => add(total, row[field]), 0);
}

export function validate(data) {
  fields(data, ['nodes', 'moves', 'groups'], 'Ledger');
  list(data.nodes, 'nodes');
  list(data.moves, 'moves');
  list(data.groups, 'groups', true);
  const ids = new Set();
  const byId = new Map();
  function label(value) {
    demand(typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value),
      'Use nonempty ASCII identifiers with letters, digits, dots, underscores or hyphens');
    demand(!ids.has(value), 'Duplicate ID ' + value);
    ids.add(value);
  }
  function quantity(value, id) {
    demand(Number.isSafeInteger(value) && value > 0, 'Expected positive whole units for ' + id);
  }
  for (const node of data.nodes) {
    demand(kinds.has(node?.kind), 'Missing or unknown node kind');
    const source = node.kind === 'source';
    fields(node, source ? ['id', 'kind', 'units', 'flagged'] : ['id', 'kind'], 'Node');
    label(node.id);
    if (source) {
      quantity(node.units, node.id);
      demand(Number.isSafeInteger(node.flagged) && node.flagged >= 0 && node.flagged <= node.units,
        'Invalid flagged count at ' + node.id);
    }
    byId.set(node.id, { ...node, inbound: 0, outbound: 0, pending: 0, next: [] });
  }
  for (const move of data.moves) {
    fields(move, ['id', 'from', 'to', 'units'], 'Move');
    label(move.id);
    quantity(move.units, move.id);
    const a = byId.get(move.from), b = byId.get(move.to);
    demand(a && b, 'Unknown endpoint on ' + move.id);
    demand(!terminal.has(a.kind) && b.kind !== 'source', 'Invalid direction on ' + move.id);
    demand((a.kind === 'dispatch') === (b.kind === 'customer' || b.kind === 'return'),
      'Dispatch must separate customer and return custody on ' + move.id);
    a.outbound = add(a.outbound, move.units);
    b.inbound = add(b.inbound, move.units);
    a.next.push({ id: move.id, to: b, units: move.units });
    b.pending++;
  }

  const nodes = [...byId.values()];
  const sources = nodes.filter(n => n.kind === 'source');
  const ends = nodes.filter(n => terminal.has(n.kind));
  const dispatches = nodes.filter(n => n.kind === 'dispatch');
  demand(sources.length && ends.length, 'Missing origin or final destination');
  for (const n of nodes) {
    if (n.kind !== 'source') {
      demand(n.inbound > 0, 'Missing origin for ' + n.id);
      n.units = n.inbound;
    }
    if (!terminal.has(n.kind)) demand(n.units === n.outbound, 'Unbalanced lot ' + n.id);
    if (n.kind === 'dispatch') {
      const outside = n.next.filter(edge => edge.to.kind === 'customer');
      demand(new Set(outside.map(edge => edge.to.id)).size <= 1,
        'Multiple customers for one parcel ' + n.id);
      n.outside = sum(outside, 'units');
    }
  }

  // Every non-source is supplied. Kahn's walk also catches balanced, disconnected cycles.
  const order = [...sources];
  for (const n of order) {
    for (const edge of n.next) if (--edge.to.pending === 0) order.push(edge.to);
  }
  demand(order.length === nodes.length, 'Cycle in custody. Record returns at new endpoints');
  const totals = { units: sum(sources, 'units'), flagged: sum(sources, 'flagged') };
  demand(totals.units === sum(ends, 'units'), 'Inconsistent terminal total');

  for (const group of data.groups) {
    fields(group, ['id', 'members'], 'Group');
    label(group.id);
    list(group.members, 'members of ' + group.id);
    const seen = new Set();
    for (const id of group.members) {
      demand(terminal.has(byId.get(id)?.kind), 'Expected a terminal member in ' + group.id);
      demand(!seen.has(id), 'Duplicate member in ' + group.id);
      seen.add(id);
    }
  }
  return { nodes, sources, ends, dispatches, totals, byId, order };
}

// A maximum flow reserves just the chosen colour on paths to the target.
// Fill the remaining capacity in topological order. A dispatch that served
// as a target must also pass its reserved units on to its actual endpoints.
function witness(graph, flagged, links, reachable) {
  const received = new Map(graph.nodes.map(n => [n, 0]));
  const allocation = {};
  for (const n of graph.order) {
    if (!n.next.length) continue;
    let left = n.kind === 'source' ? (flagged ? n.flagged : n.units - n.flagged) : received.get(n);
    for (const e of n.next) left -= links.get(e).capacity;
    demand(left >= 0, 'Insufficient supply for reserved route');
    for (const e of n.next) {
      const reserved = links.get(e).capacity;
      const extra = Math.min(left, e.units - reserved);
      left -= extra;
      const sent = reserved + extra;
      received.set(e.to, add(received.get(e.to), sent));
      allocation[e.id] = flagged ? sent : e.units - sent;
    }
    demand(left === 0, 'Unrouted units');
  }
  return {
    flaggedByMove: allocation,
    sourceSide: graph.nodes.filter(n => reachable.has(n)).map(n => n.id),
  };
}

// Edmonds-Karp. A path augments by its bottleneck, even on very large lots.
// Each query gets its own residual capacities. Reverse edges allow an earlier
// routing to be revised when the next destination needs the same stock.
function most(graph, targets, flagged, proof) {
  const start = Symbol('start'), finish = Symbol('finish');
  const edges = new Map([[start, []], [finish, []]]);
  for (const n of graph.nodes) edges.set(n, []);

  function link(a, b, capacity) {
    const forward = { to: b, capacity };
    const reverse = { to: a, capacity: 0, twin: forward };
    forward.twin = reverse;
    edges.get(a).push(forward);
    edges.get(b).push(reverse);
    return reverse;
  }
  for (const n of graph.sources) link(start, n, flagged ? n.flagged : n.units - n.flagged);
  const links = new Map();
  for (const n of graph.nodes) for (const edge of n.next) {
    links.set(edge, link(n, edge.to, edge.units));
  }
  for (const n of targets) link(n, finish, n.units);

  let result = 0;
  for (;;) {
    const path = new Map([[start, null]]);
    const queue = [start];
    for (const u of queue) {
      for (const e of edges.get(u)) {
        if (!e.capacity || path.has(e.to)) continue;
        path.set(e.to, e);
        queue.push(e.to);
      }
      if (path.has(finish)) break;
    }
    if (!path.has(finish)) {
      return { result, proof: proof && witness(graph, flagged, links, path) };
    }
    let step = Number.MAX_SAFE_INTEGER;
    for (let e = path.get(finish); e; e = path.get(e.twin.to)) step = Math.min(step, e.capacity);
    for (let e = path.get(finish); e; e = path.get(e.twin.to)) {
      e.capacity -= step;
      e.twin.capacity = add(e.twin.capacity, step);
    }
    result = add(result, step);
  }
}

/**
 * Return exact intervals under unrestricted mixing within a labelled lot.
 *
 * A complete allocation induces a flow to the chosen terminals. Conversely,
 * reserve any feasible flow to those terminals, then fill the unused moves
 * in topological order with the remaining stock. The unused incoming and
 * outgoing totals at each transfer still match. A history query cuts one
 * parcel at dispatch, so any downstream returns are filled afterwards.
 * Integral capacities make both extrema attainable in whole notebooks.
 * Two extrema can require different allocations.
 *
 * Throws before reporting quantities on invalid input. No side effects.
 */
export function analyse(data, { proof = false } = {}) {
  const graph = validate(data);

  function bounds(targets) {
    const units = sum(targets, 'units');
    const high = most(graph, targets, true, proof);
    const low = most(graph, targets, false, proof);
    const max = high.result;
    const min = units - low.result;
    demand(0 <= min && min <= max && max <= units, 'Inconsistent flow result');
    const status = min > 0 ? 'certain' : max > 0 ? 'possible' : 'excluded';
    const row = { units, min, max, status };
    if (proof) row.proof = { min: low.proof, max: high.proof };
    return row;
  }

  const destinations = graph.ends.map(n => ({ id: n.id, kind: n.kind, ...bounds([n]) }));
  const individual = new Map(destinations.map(row => [row.id, row]));
  const groups = data.groups.map(({ id, members }) => ({
    id, members: [...members], ...bounds(members.map(k => graph.byId.get(k))),
    sumOfMaxima: sum(members.map(k => individual.get(k)), 'max'),
  }));
  const dispatches = graph.dispatches.map(n => ({
    id: n.id, ...bounds([n]), outside: n.outside, returned: n.units - n.outside,
  }));
  const affected = rows => rows.filter(row => row.max > 0).map(row => row.id);
  const review = {
    hold: affected(destinations.filter(d => d.kind === 'stock' || d.kind === 'return')),
    customers: affected(destinations.filter(d => d.kind === 'customer')),
    wasteRecords: affected(destinations.filter(d => d.kind === 'waste')),
    history: affected(dispatches),
  };
  return { totals: graph.totals, destinations, groups, dispatches, review };
}

function readable(report) {
  const { units, flagged } = report.totals;
  const row = r => '  ' + r.id + '  ' + r.min + '..' + r.max + ' of ' + r.units + '  ' + r.status;
  const names = ids => ids.join(', ') || '(none)';
  return [
    'PAPERTRAIL  |  ' + units + ' notebooks, ' + flagged + ' misprinted',
    'Current custody  |  feasible flagged counts',
    ...report.destinations.map(r => row(r) + '  [' + r.kind + ']'),
    'Joint bounds  |  sum of individual maxima shown for comparison only',
    ...report.groups.map(r => row(r) + '  (' + names(r.members) + ')  sum=' + r.sumOfMaxima),
    'Dispatch history  |  separate from current custody',
    ...report.dispatches.map(r => row(r) + '  outside=' + r.outside + '  returned=' + r.returned),
    'Manual review  |  inspect stock and returns ' + names(report.review.hold),
    'Customer records  |  ' + names(report.review.customers),
    'Waste records  |  ' + names(report.review.wasteRecords),
    'Review parcel history  |  ' + names(report.review.history),
    'No unit identities inferred. No notices sent or inventory released.',
  ].join('\n');
}

// JSON.parse accepts repeated keys and may round a fractional number to an
// integer. Validate those lexical details before trusting the parsed counts.
export function parse(text) {
  const value = JSON.parse(text);
  const objects = [];
  for (const token of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}]|-?\d[\d.eE+-]*/g)) {
    const t = token[0];
    if (t === '{') objects.push(new Set());
    else if (t === '}') objects.pop();
    else if (t[0] !== '"') demand(/^-?\d+$/.test(t) && t !== '-0', 'Use plain decimal integer counts');
    else if (/^\s*:/.test(text.slice(token.index + t.length))) {
      const key = JSON.parse(t);
      demand(!objects.at(-1).has(key), 'Duplicate JSON key');
      objects.at(-1).add(key);
    }
  }
  return value;
}

function main(args) {
  const json = args.includes('--json');
  const paths = args.filter(v => v !== '--json');
  const usage = 'Usage: node ledger.mjs <ledger.json|-> [--json]';
  if (args.length === 1 && args[0] === '--help') return console.log(usage);
  try {
    demand(paths.length === 1 && args.length === 1 + Number(json)
      && (!paths[0].startsWith('-') || paths[0] === '-'), usage);
    const data = parse(readFileSync(paths[0] === '-' ? 0 : paths[0], 'utf8'));
    const report = analyse(data);
    console.log(json ? JSON.stringify(report, null, 2) : readable(report));
  } catch (err) {
    const error = err instanceof SyntaxError ? 'Invalid JSON' : err.message;
    console.error(json ? JSON.stringify({ review: true, error }) : 'Review required. ' + error);
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
