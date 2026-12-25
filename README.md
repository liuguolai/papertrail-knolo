# Papertrail

**How many misprinted notebooks are still with customers?** A packing list shows eight copies outside. Hill could have five misprints and Wharf could have three. Only five misprints ever reached the sorting table. A recall assistant that adds the two estimates would count some notebooks twice.

This small, offline example gives a Knolo host four reusable operating rules and a separate, exact calculator for mixed lots. A reviewer can trace each recommendation to a retrieved rule and check each number independently. All records are fictional.

| Custody question | Defensible range | Evidence to examine |
| --- | ---: | --- |
| Customers combined, now | 1–5 | Five flagged copies left sorting, at most four copies came back |
| Hill, now | 0–5 | One of the original six was returned |
| Wharf, now | 0–3 | Its repack also received two clean copies |
| Pier, now | 0 | Its whole parcel was returned |
| Pier, at dispatch | 0–3 | The returns give no unit identities |
| Retained stock | 1–1 | One misprint went directly to the hold shelf |
| Waste | 0–0 | One clean copy went directly to waste |

## Run the review

Use Node.js 22+ and npm. The calculator and its tests use only the standard library.

```sh
node --test ledger.test.mjs
node ledger.mjs example.json
node ledger.mjs example.json --json
```

The suite covers 53 tests on Node 24.14.0. It includes an independent enumeration of small ledgers, comparing 1,323 extrema pairs across terminals, groups and historical parcels. Try removing move M11 from a copy of the example. The calculator must reject the imbalance rather than quietly counting the sixth Hill copy as still outside.

For the complete evidence path, install the pinned packages once in a clean folder. After installation the demo runs offline without a model, service account, vector database or API key.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run demo
```

The [replay client](replay.mjs) mounts the shipped [image](skills.v5) in a disposable location, using the CLI mount command, a read-only [policy](policy.json) and the official stdio MCP server. It checks the image, runs four real searches and retrieves each exact card at the returned state root. Each full match must return one expected object and the [source text](rules.json). The script exports fresh redacted receipts, verifies and cites them, and also verifies the four original files against the captured [CLI outputs](evidence.json).

The report prints the saved receipt IDs beside the calculated claims. A partial match on “unit” cannot support an insurance answer. A query about premiums returns nothing. The client checks both cases and verifies that a changed disposable image produces no citation. A mismatch or unbalanced input fails before the review briefing. Fresh receipt IDs can differ.

## Inspect one answer

| Question for the host | Exact query | Portable bundle |
| --- | --- | --- |
| Can these counts be reconciled? | balanced notebook ledger | [balance](balance.receipt.json) |
| May I add these two worst cases? | mixed parcel bounds | [bounds](bounds.receipt.json) |
| Did a complete return erase a dispatch? | returned copies custody | [returns](returns.receipt.json) |
| Which inventory needs human review? | parcel review queue | [triage](triage.receipt.json) |

```sh
node node_modules/@knolo/cli/bin/knolo.mjs receipt verify bounds.receipt.json --pack skills.v5
node node_modules/@knolo/cli/bin/knolo.mjs receipt cite bounds.receipt.json --pack skills.v5
```

The [pin](pin.json) is for the distributed bytes. Line endings matter for the citation bundle.

```text
sha256     9bd6d290bb244d29d515494a22225faa21611654f2556bd7737bfc5979b1835a
stateRoot  sha256-2846e0cfa25b72c3c530a3a473d23a7cca7fff0ba27fd02018ebe2df23a69887
```

A receipt verifies retrieval integrity for the rule. It cannot establish the truth of a warehouse record or certify a calculated result. Any change to rules or release evidence calls for a fresh review. In a **separate working copy**, `npm run build` uses Box 0.1.2 to build, export and replace local release artefacts from the four cards. It sets up isolated roots, including empty private scopes. Compare the new pin and receipts before sharing. CLI 6.2.11 and MCP 0.2.4 follow the [pack guide](https://github.com/HiveForensics-AI/knolo-core/blob/main/docs/guides/pack-share-mount.md) and [receipt workflow](https://github.com/HiveForensics-AI/knolo-core/blob/main/docs/guides/receipt-bundle.md).

## Use another ledger

Keep the [example](example.json) as a test fixture. Run the calculator against a separate file. Use one unit of measure throughout, positive integral transfers with unique IDs, and a fresh node for every handling stage. Record a return at a later node even when it reaches the same building. Each source declares its total and flagged count. Transfer nodes account for every incoming copy. A dispatch splits current outside custody from returned copies. Terminal kinds are customer, return, stock and waste. Each group names distinct terminals to bound together. Do not put real customer data in a public pack.

The JSON object must contain exactly three arrays. IDs are unique across arrays and use ASCII letters, digits, dots, underscores or hyphens, starting with a letter or digit. Use plain safe integer counts. For untrusted input use the CLI so duplicate JSON keys and fractional number tokens are checked before analysis.

| Array | Fields | Contract |
| --- | --- | --- |
| nodes | id, kind | A source also needs units and flagged. Internal kinds are transfer and dispatch. |
| moves | id, from, to, units | Only dispatch feeds a customer or return. Each parcel has at most one remaining customer. |
| groups | id, members | Members are terminal IDs. Use an empty groups array if no joint answer is needed. |

**Why the bounds are attainable.** Each observed edge fixes the sum of the clear and flagged flows. Maximise one colour into the target set, using the recorded numbers as edge capacities and the available colour at each source. In this balanced acyclic graph any unused supply can continue downstream over spare capacity to the other destinations. If more could reach a target the flow would not have been maximal. Filling the remaining units with the other colour preserves every edge total. Integral capacities give whole notebooks. The minimum equals the target total less the maximum attainable clear count. Rerun this argument with the whole group as one destination to capture shared bottlenecks.

This assumes freely mixed, intact units. Labelled serials, conversion yields, uncertain counts and unrecorded custody need a different model. Use the output to prioritise manual inspection. No notifications or inventory changes are made.

## Licence and provenance

Original contribution for the [Knolo challenge, Lane 3](https://github.com/HiveForensics-AI/knolo-core/issues/294), released under [Apache-2.0](LICENSE). OpenAI Codex agents wrote and tested the implementation, synthetic ledger, cards and documentation for the human entrant. Upstream tools retain their own licences. No private memory, transcripts, customer records or credentials are included.
