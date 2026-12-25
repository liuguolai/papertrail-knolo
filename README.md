# Papertrail

**Hill could have five misprinted notebooks. Wharf could have three. Could they have eight together?**

No. Only five misprints entered sorting. At most four came back. The customers still hold **1 to 5** between them, even though each could individually hold zero. A third parcel came back in full. Its dispatch still needs review.

Papertrail gives a Knolo host a way to defend both parts of a recall answer. A receipt identifies the operating rule the host retrieved. A separate, checkable allocation and capacity limit show why each reported endpoint is exact under the records supplied.

## Try to break the answer

[Download the repository](https://github.com/liuguolai/papertrail-knolo/archive/refs/heads/main.zip), extract it and open [explore.html](explore.html) locally. Choose **Try 5 + 3**, then **Minimum**. Trace all 13 moves. The offline page enumerates 26 allocations across 17 feasible customer pairs for this fictional ledger.

| Where the five sorted misprints could be | Hill | Wharf | Hill return | Pier return |
| --- | ---: | ---: | ---: | ---: |
| Minimum still outside | 0 | 1 | 1 | 3 |
| Maximum still outside | 5 | 0 | 0 | 0 |

With Node.js 22+ you can check the [saved report](review.json) without installing packages. Change the maximum of `customers` to 8 in a copy. Even with all four original citations, the checker rejects it. It checks the arithmetic without running the optimizer and compares the rule links with the saved evidence.

```sh
node check.mjs example.json review.json
npm test
```

## Replay with Knolo

```sh
npm ci --include=dev --ignore-scripts --no-audit --no-fund
npm run demo
```

The [host](replay.mjs) runs offline after installation. It mounts [skills.v5](skills.v5), checks the pin, searches and retrieves all four rule cards over MCP, exports fresh redacted receipts and runs the official CLI verify and cite commands on fresh and shipped bundles. It rejects a valid receipt used for the wrong question, abstains on partial and empty results, and checks that a damaged image cannot produce a citation.

| Answer section | Query | Saved receipt |
| --- | --- | --- |
| Source totals | balanced notebook ledger | [balance](balance.receipt.json) |
| Individual and joint limits | mixed parcel bounds | [bounds](bounds.receipt.json) |
| Dispatch history | returned copies custody | [returns](returns.receipt.json) |
| Human review queues | parcel review queue | [triage](triage.receipt.json) |

[Raw verify and cite outputs](evidence.json) · [Readable cards](rules.json) · [Pin](pin.json)

```text
sha256     9bd6d290bb244d29d515494a22225faa21611654f2556bd7737bfc5979b1835a
stateRoot  sha256-2846e0cfa25b72c3c530a3a473d23a7cca7fff0ba27fd02018ebe2df23a69887
```

## Give a second agent a review

In [bridge.json](bridge.json), four misprints exist and two customers could each have one. Only **one** notebook crossed from the mixed lot to packing. Try the same host on that ledger and send its output to a separate checker.

```sh
node replay.mjs bridge.json --json > bridge-review.json
node check.mjs bridge.json bridge-review.json
```

Expect 12 checked endpoints for the bridge and 20 for the first example. The report carries the ledger digest, four citations, both complete routings for every interval and human review queues. The checker requires the corresponding ledger and a trusted checkout. Only fixed rule queries go to MCP. Keep reports with private movement IDs local.

See the [host and input guide](REVIEW.md) for the reusable [receipt check](gate.mjs), proof format, assumptions, rebuild and negative tests. Reproduced on Windows with Node 24.14.0. All 104 tests passed, including comparison of 1,323 intervals to exhaustive enumeration.

## Scope and licence

The model assumes intact units, complete counts and free mixing. A receipt establishes retrieval integrity. The physical records remain unverified. Papertrail sends no notices and releases no inventory.

Original [Knolo Lane 3 submission](https://github.com/HiveForensics-AI/knolo-core/issues/294#issuecomment-8058540568), [Apache-2.0](LICENSE). OpenAI Codex agents designed, wrote and tested the code, rule cards, synthetic examples and documentation for the human entrant. No private records or transcripts are included. Upstream tools retain their own licences.
