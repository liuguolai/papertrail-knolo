# Host and input guide

## Use your own ledger

Keep the two examples unchanged. The [first](example.json) includes returns and waste. The [second](bridge.json) isolates a bottleneck. Use a fresh node for every handling stage and one unit of measure. A return goes to a later endpoint even if it reaches the same building.

| Array | Fields | Contract |
| --- | --- | --- |
| `nodes` | `id`, `kind` | A `source` also needs positive `units` and a `flagged` count between zero and units. Internal kinds are `transfer` and `dispatch`. Terminal kinds are `stock`, `waste`, `return` and `customer`. |
| `moves` | `id`, `from`, `to`, `units` | Positive counts. Only a dispatch feeds customers or returns, and it feeds only those kinds. A dispatch has at most one remaining customer. |
| `groups` | `id`, `members` | Each group names one or more distinct terminal IDs. Use an empty groups array if no joint question is needed. |

The JSON object has exactly these three arrays. IDs must be unique across all three and match `^[A-Za-z0-9][A-Za-z0-9._-]*$`. Use plain decimal integers in the JavaScript safe range. The graph must be acyclic. Sources account for all declared units, transfers and dispatches balance, and each non-source has an origin. The reader rejects duplicate JSON keys, fractional tokens, unsafe sums and unaccounted losses. An invalid ledger produces no partial numeric answer.

```sh
node ledger.mjs example.json
node ledger.mjs example.json --json
node replay.mjs example.json --json | node check.mjs example.json -
```

The first two commands calculate locally without Knolo. The last one needs the dependencies installed and sends one JSON document to the checker. Use `-` in place of the ledger path in `replay.mjs` to read stdin. A host should check **both** process exit codes. In JSON mode a rejected replay exits nonzero, leaves stdout empty and gives a generic review error on stderr. Run the human-readable command locally for diagnosis.

### What to keep

The `papertrail-review-v1` document contains a SHA-256 digest of the parsed ledger serialized by `JSON.stringify`. Whitespace can change. Keep the array and field order. Keep an independently trusted copy of the input and the project revision. A digest only binds the files you compare. It cannot authenticate the sender.

The report separates on-site stock and returns (`hold`), customer records, waste records and historical dispatches. A positive minimum is certain under the assumptions, a positive maximum alone is possible, and zero maximum is excluded. Records with a positive maximum enter manual review. Serial tracking, transformations, incomplete counts and movement-specific test results require a different model.

## Check two different claims

**Which rule did the host retrieve?** The [single-card policy](gate.mjs) accepts one full match from a read-only mount. A host can reuse `bindRule` for another pack with the same four-line card layout and simple all-word queries. Supply the exact bytes used by both CLI calls and the actual response from `knolo_get` at the trusted root.

```js
import { bindRule } from './gate.mjs';

const reference = bindRule({
  card, pin, objectId, content, bytes, verify, cite
});
```

Here `card` is one entry in [rules.json](rules.json), `objectId` comes from the search hit, `content` is its full retrieved text and `bytes` is the original bundle Buffer. `verify` and `cite` are parsed CLI results. The binding checks the requested query, selected object, excerpt, allowed hit, reader policy, redaction, pack and bundle digest. Always run the official tools first. Saved outputs are fixtures for a quick comparison. Inspect the [live call site](replay.mjs) or try one bundle directly.

```sh
node node_modules/@knolo/cli/bin/knolo.mjs receipt verify bounds.receipt.json --pack skills.v5
node node_modules/@knolo/cli/bin/knolo.mjs receipt cite bounds.receipt.json --pack skills.v5
```

**Is the number exact?** Every row has `proof.min` and `proof.max`. Each supplies a count of flagged copies on every move (`flaggedByMove`) and a list of nodes on one side of a cut (`sourceSide`). The [checker](check.mjs) shares the ledger parser and validation contract with the solver. It never searches for a flow.

1. Check the allocation against each capacity and each node's conservation equation. Count the flagged copies entering the target. For a dispatch count them before the subsequent split. This shows the reported number is attainable.
2. For the maximum, sum the flagged supply of sources outside the listed set, the capacity of moves leaving the set and the units of any target inside it. Every flagged copy reaching a target crosses that boundary at least once. The sum limits what any allocation could deliver.
3. For the minimum, price the same boundary using **clear** supply. The maximum possible clear count limits how few flags can remain. Accept each endpoint only when its allocation meets its corresponding limit.

In the first example the maximum cut leaves `misprint` and `hold` together. Only move `M02` crosses with five units. For the minimum, `clean` and `waste` are together. Move `M04` can bring five clear copies, and `fresh` supplies two more. Eight outside minus seven clear leaves at least one. The two allocations can differ. Adding independently feasible maxima gives no joint guarantee.

The solver reserves a maximum flow of one colour, then fills unused capacity in topological order. At any transfer, unused incoming and outgoing quantities still balance. At a historical target the reserved copies also continue downstream. Integral capacities keep every allocation whole. The checker makes a linear pass over the ledger per endpoint. Saving two full allocations for every reported row costs space proportional to movements times rows. Use this format for bounded review batches.

## Reproduce and rebuild

`npm test` needs only Node.js. The [ledger tests](ledger.test.mjs) enumerate 63 small ledgers with 21 intervals each. The [binding tests](gate.test.mjs) swap rule evidence and alter authorization and coverage fields. The [review tests](review.test.mjs) include a false maximum alongside real citations, a feasible but suboptimal allocation, a missing return and all 26 routes from the explorer.

In a **separate copy** after installation, `npm run build` uses Box 0.1.2 to regenerate the image, policy, pin, bundles, CLI outputs and example review. It uses isolated roots and exports only skills. Run `npm test` and `npm run demo` again. Fresh IDs and timestamps vary. Compare the pin with the release before sharing. The host uses MCP 0.2.4 and CLI 6.2.11. See the upstream [mount guide](https://github.com/HiveForensics-AI/knolo-core/blob/main/docs/guides/pack-share-mount.md) and [receipt guide](https://github.com/HiveForensics-AI/knolo-core/blob/main/docs/guides/receipt-bundle.md).
