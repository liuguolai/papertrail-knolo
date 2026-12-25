// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto';
import { isDeepStrictEqual as same } from 'node:util';
import { parse } from './ledger.mjs';

function requireEvidence(ok, reason) {
  if (!ok) throw new Error('Rule evidence rejected (' + reason + ')');
}

/**
 * Host acceptance policy for single-card, all-word queries. First run the real
 * CLI verify and cite on these exact bytes and the trusted pinned image. Fetch
 * objectId via MCP at that root and check its source and text against card.
 * Pass the full content to also bind the receipt span to that MCP response.
 * Saved JSON alone cannot authenticate a caller, a rule or a calculated answer.
 */
export function bindRule({ card, pin, objectId, bytes, verify, cite, content }) {
  requireEvidence(Buffer.isBuffer(bytes), 'expected original bundle bytes');
  const digest = 'sha256-' + createHash('sha256').update(bytes).digest('hex');
  const pack = { byteSha256: pin.sha256, stateRoot: pin.stateRoot };
  requireEvidence(cite.version === 'knolo-verified-answer-v1' && cite.bundleSha256 === digest
    && same(cite.pack, pack), 'citation bytes or pin');
  const bundle = parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  const { receipt: r, principal, policy } = bundle;
  requireEvidence(bundle.version === 'knolo-receipt-bundle-v1' && verify.version === bundle.version
    && bundle.type === 'openclaw-knolo-query-v1' && r.version === bundle.type
    && verify.type === bundle.type && same(bundle.pack, pack), 'query bundle or pin');
  requireEvidence(verify.ok === true && verify.integrity === 'record-and-replay'
    && verify.receiptId === r.receiptId && /^qr_[a-f0-9]{24}$/.test(r.receiptId)
    && [verify, r].every(v => v.byteSha256 === pin.sha256 && v.stateRoot === pin.stateRoot),
    'CLI replay or identity');
  requireEvidence(verify.redactedCaller === true && bundle.redacted.caller === true
    && !Object.hasOwn(r, 'caller') && !Object.hasOwn(r, 'recordDigest'), 'caller redaction');

  const { queryResult: result, authorization: auth } = r;
  const { plan } = result;
  requireEvidence(r.query === card.query && r.match === 'all' && r.hitCount === 1
    && plan.kind === 'chunk' && plan.textQuery.mode === 'all'
    && same(plan.textQuery.terms, card.query.toLowerCase().trim().split(/\s+/)
      .map(text => ({ text, phrase: false }))), 'exact query');
  requireEvidence(typeof principal === 'string' && principal.length > 0
    && policy.default === 'deny' && policy.rules.length === 2
    && ['query', 'read'].every(action => policy.rules.some(rule =>
      same(rule, { effect: 'allow', action, principal, kind: 'chunk' }))), 'reader policy');
  requireEvidence(verify.principal === principal && auth.principal === principal
    && verify.decision === 'allow' && auth.decision === 'allow' && auth.action === 'query'
    && result.stateRoot === pin.stateRoot && auth.stateRoot === pin.stateRoot
    && auth.planRoot === result.planRoot && same(auth.deniedHits, []), 'authorization');
  requireEvidence(same(result.hits, [{ objectId, kind: 'chunk' }])
    && same(auth.allowedHits, result.hits) && r.returned.length === 1
    && r.returned[0].objectId === objectId, 'single authorized object');
  const [span] = r.returned;
  requireEvidence(span.start === 0 && Number.isSafeInteger(span.end)
    && span.end >= Buffer.byteLength(card.rule) && card.rule.length > 0, 'excerpt');
  if (content !== undefined) {
    requireEvidence(content.startsWith('source: cards/' + card.id + '/SKILL.md\n')
      && content.endsWith('\n\n' + card.rule) && span.end === Buffer.byteLength(content), 'MCP content');
  }
  return { query: r.query, objectId: span.objectId, receiptId: r.receiptId, bundleSha256: digest };
}
