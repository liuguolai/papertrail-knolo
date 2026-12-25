// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { analyse, parse } from './ledger.mjs';
import { bindRule } from './gate.mjs';
import { checkDocument, handoff, savedRules } from './check.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const publish = args.includes('--build');
const machine = args.includes('--json');
const log = (...words) => { if (!machine) console.log(...words); };
const read = p => fs.readFileSync(p, 'utf8');
const json = p => parse(read(p));
const write = (p, x) => fs.writeFileSync(p, typeof x === 'string' ? x : JSON.stringify(x, null, 2) + '\n');
const work = fs.mkdtempSync(path.join(root, 'scratch-'));
const join = (...parts) => path.join(work, ...parts);
const home = join('house');
// Do not inherit external Knolo roots, extra files, preload options or tokens.
const env = { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, GROK_HOME: home,
  APPDATA: home, LOCALAPPDATA: home, TEMP: work, TMP: work, TMPDIR: work };
for (const key of ['SystemRoot', 'WINDIR', 'PATH', 'LANG']) {
  if (process.env[key]) env[key] = process.env[key];
}
const bin = (tool, name) => path.join(root, 'node_modules/@knolo', tool, 'bin', name + '.mjs');
const cli = bin('cli', 'knolo'), box = bin('box', 'knolo-box'), mcp = bin('mcp', 'knolo-mcp');
const options = { env, cwd: work, timeout: 25000, encoding: 'utf8', windowsHide: true };
const exec = (script, ...params) => execFileSync(process.execPath, [script, ...params],
  { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
const conf = join('config.json'), cfg = join('mount.json'), audit = join('audit');
const image = join('export', 'skills.v5'), policy = join('policy.json');
const sha256 = p => createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function compile(cards) {
  for (const d of ['empty', 'cards']) fs.mkdirSync(join(d));
  for (const { id, rule } of cards) {
    fs.mkdirSync(join('cards', id));
    write(join('cards', id, 'SKILL.md'), '# ' + id + '\n\n' + rule + '\n');
  }
  const empty = join('empty');
  exec(box, 'init', '--config', conf, '--skills', join('cards'), '--managed-skills', empty,
    '--memory', empty, '--transcripts', empty, '--files', empty, '--agent', 'publisher');
  const scopes = json(conf).scopes;
  const real = p => fs.realpathSync(p);
  for (const key of ['files', 'memory', 'transcripts']) {
    assert.deepEqual(scopes[key].roots.map(real), [real(empty)]);
  }
  assert.deepEqual(scopes.skills.roots.map(real), [real(join('cards')), real(empty)]);
  exec(box, 'build', '--config', conf);
  exec(box, 'export', '--config', conf, '--out', join('export'), '--scope', 'skills', '--license', 'Apache-2.0');
  fs.copyFileSync(join('house', '.knolo', 'box', 'policy.json'), policy);
}

function connect() {
  const child = spawn(process.execPath, [mcp, '--config', cfg],
    { cwd: work, env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const reader = createInterface({ input: child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
  let sequence = 0;
  function send(message) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  }
  async function rpc(method, params) {
    const id = ++sequence;
    send({ id, method, params });
    const timer = setTimeout(() => child.kill(), 15000);
    try {
      for (;;) {
        const { done, value } = await reader.next();
        if (done) throw Error('MCP stopped');
        const message = JSON.parse(value);
        if (message.id !== id) continue;
        assert(!message.error && !message.result.isError, 'MCP request failed');
        return message.result;
      }
    } finally { clearTimeout(timer); }
  }
  return {
    async start() {
      await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {},
        clientInfo: { name: 'papertrail', version: '1.1.0' } });
      send({ method: 'notifications/initialized', params: {} });
    },
    async tool(name, params = {}) {
      const r = await rpc('tools/call', { name, arguments: params });
      return r.structuredContent ?? JSON.parse(r.content[0].text);
    },
    async close() {
      if (child.exitCode !== null || child.signalCode) return;
      const stopped = new Promise(resolve => child.once('close', resolve));
      child.stdin.end();
      const timer = setTimeout(() => child.kill(), 1500);
      await stopped;
      clearTimeout(timer);
    },
  };
}

function verifyAndCite(name) {
  const run = command => JSON.parse(exec(cli, 'receipt', command, name, '--pack', image));
  return { verify: run('verify'), cite: run('cite') };
}

function rejectDamagedImage() {
  const copy = fs.readFileSync(image);
  copy[Math.floor(copy.length / 2)] ^= 1;
  const damaged = join('damaged.v5'), denied = join('denied.json');
  fs.writeFileSync(damaged, copy);
  const rejected = spawnSync(process.execPath,
    [cli, 'receipt', 'cite', join('bounds.receipt.json'), '--pack', damaged, '--out', denied], options);
  assert.ifError(rejected.error);
  assert(rejected.status > 0 && !rejected.stdout.trim() && !fs.existsSync(denied));
}

async function replay() {
  const cards = json(path.join(root, 'rules.json'));
  assert.deepEqual(cards.map(c => c.id), ['balance', 'bounds', 'returns', 'triage']);
  fs.mkdirSync(home);
  fs.mkdirSync(join('export'));
  if (publish) compile(cards);
  else for (const p of [image, policy]) fs.copyFileSync(path.join(root, path.basename(p)), p);

  const checked = JSON.parse(exec(cli, 'verify', image));
  assert.equal(checked.verified, true);
  const { stateRoot } = checked;
  const pin = { sha256: sha256(image), stateRoot };
  const expected = publish ? null : json(path.join(root, 'evidence.json'));
  if (!publish) {
    assert.deepEqual(pin, json(path.join(root, 'pin.json')));
    assert.deepEqual(expected.pin, pin);
  }
  const verification = { pin, queries: {} };
  const refs = { pin, rules: {} };
  const portable = [image, policy];
  exec(cli, 'mount', 'add', 'sha256:' + pin.sha256, '--config', cfg, '--id', 'papertrail',
    '--agent', 'reviewer', '--path', image, '--audit-dir', audit, '--policy', policy);
  const peer = connect();
  try {
    await peer.start();
    const tools = await peer.tool('knolo_verify');
    assert.equal(tools.results.length, 1);
    const [verified] = tools.results;
    assert(verified.valid && verified.byteSha256 === pin.sha256 && verified.stateRoot === stateRoot);
    for (const card of cards) {
      const { id, query } = card;
      const data = await peer.tool('knolo_search', { query });
      assert.equal(data.hits.length, 1);
      assert.equal(data.receipts.length, 1);
      const [{ imageId, objectId, stateRoot: hitRoot }] = data.hits;
      const [ticket] = data.receipts;
      assert(hitRoot === stateRoot && imageId === 'papertrail' && ticket.match === 'all');
      assert(ticket.stateRoot === stateRoot && ticket.imageId === imageId);
      const { content } = await peer.tool('knolo_get', { imageId, objectId, stateRoot });
      const bundle = join(id + '.receipt.json');
      exec(cli, 'receipt', 'export', ticket.receiptId, '--config', cfg, '--policy', policy,
        '--redact', '--out', bundle);
      portable.push(bundle);
      const receipt = verifyAndCite(bundle);
      const fresh = bindRule({ card, pin, objectId, content, bytes: fs.readFileSync(bundle), ...receipt });
      assert.equal(fresh.receiptId, ticket.receiptId);
      verification.queries[id] = { query, objectId, receipt };
      if (!publish) {
        // Snapshot the shipped bundle before both CLI calls. One exact byte
        // sequence must satisfy the CLI, the stored evidence and the host.
        const saved = join('saved-' + id + '.json');
        fs.copyFileSync(path.join(root, path.basename(bundle)), saved);
        const result = verifyAndCite(saved);
        assert.deepEqual({ query, objectId, receipt: result }, expected.queries[id]);
        refs.rules[id] = bindRule({ card, pin, objectId, content, bytes: fs.readFileSync(saved), ...result });
        if (id === 'bounds') {
          assert.throws(() => bindRule({ card: cards[2], pin, objectId, content,
            bytes: fs.readFileSync(saved), ...result }), /exact query/);
        }
      }
      log(id, 'retrieved, verified and cited');
    }
    const weak = await peer.tool('knolo_search', { query: 'unit serial numbers insurance' });
    assert(weak.hits.length && weak.receipts.length && weak.receipts.every(t => t.match === 'partial'));
    const miss = await peer.tool('knolo_search', { query: 'insurance premiums' });
    assert.equal(miss.hits.length, 0);
  } finally { await peer.close(); }

  rejectDamagedImage();
  if (publish) {
    for (const p of portable) {
      assert(!/scratch-|[a-z]:[\\/]|\\Users\\|[\w.-]+@[\w.-]+\.[a-z]+/i.test(read(p)), 'Unexpected path or email');
    }
    for (const p of portable) fs.copyFileSync(p, path.join(root, path.basename(p)));
    write(path.join(root, 'pin.json'), pin);
    write(path.join(root, 'evidence.json'), verification);
    const example = json(path.join(root, 'example.json'));
    const sample = handoff(example, analyse(example, { proof: true }), savedRules());
    checkDocument(example, sample);
    write(path.join(root, 'review.json'), sample);
    log('Built four public cards and refreshed the sample review. Check the pin before sharing.');
  } else {
    log('Abstained on partial and absent matches. Refused a swapped rule and a damaged image.');
    assert.deepEqual(refs, savedRules());
  }
  return refs;
}

function briefing(doc, count) {
  const { report, citations } = doc;
  const { totals, destinations, groups, dispatches, review } = report;
  const interval = row => row.id + ' ' + row.min + '..' + row.max + ' of ' + row.units;
  log('\nManual review only. Checked ' + count + ' endpoints by allocation and cut.');
  log('Source flags ' + totals.flagged + ' of ' + totals.units, citations.totals.receiptId);
  log('Current and joint bounds', citations.destinationsAndGroups.receiptId);
  for (const d of destinations) log(' ', interval(d), d.kind);
  for (const g of groups) log(' ', interval(g), 'individual maxima sum to', g.sumOfMaxima);
  log('Dispatch history', citations.dispatchHistory.receiptId);
  for (const d of dispatches) log(' ', interval(d), 'outside', d.outside, 'returned', d.returned);
  log('Review queues', citations.reviewQueues.receiptId);
  for (const [name, ids] of Object.entries(review)) log(' ', name, ids.join(', ') || '(none)');
  log('Receipts cover rules. Calculations assume complete records and freely mixed, intact units.');
}

async function main() {
  const paths = args.filter(a => a !== '--json');
  if (publish && args.length === 1) return replay();
  if (paths.length > 1 || args.length !== paths.length + Number(machine)
    || (paths[0]?.startsWith('-') && paths[0] !== '-')) {
    throw Error('Usage: node replay.mjs [ledger.json|-] [--json]  or  node replay.mjs --build');
  }
  const data = json(paths[0] === '-' ? 0 : paths[0] ?? path.join(root, 'example.json'));
  const report = analyse(data, { proof: true });
  // Ledger records never enter the MCP server. It receives only fixed card queries.
  const refs = await replay();
  const doc = handoff(data, report, refs);
  const count = checkDocument(data, doc, refs);
  if (machine) console.log(JSON.stringify(doc, null, 2));
  else briefing(doc, count);
}

try { await main(); }
catch (err) {
  console.error(machine ? '{"review":true,"error":"Review withheld"}' :
    'Review withheld. ' + (err instanceof SyntaxError ? 'Invalid JSON' : err.message));
  process.exitCode = 1;
} finally {
  if (path.dirname(work) === root && path.basename(work).startsWith('scratch-')) {
    fs.rmSync(work, { force: true, recursive: true, maxRetries: 2 });
  }
}
