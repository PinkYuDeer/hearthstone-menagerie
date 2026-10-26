# 主站旧 reducer 测量与对拍（历史）

本文记录计划 E 之前的测量方法与冻结基线。计划 E 已删除主站旧采集 reducer 和专属夹具；以下命令只可在对应历史 Git 版本中复现，不是当前操作入口。

The main reference is projection version 6 at `ea1b635c7ddb85f2b452d5816f6ecf373f7f2159`. It is independent of beta version 8 and its formal modules. The reference has exactly two frozen leaf dependencies: `battletag.mjs` and `live-test-rankings.mjs`. No settled leaf is involved.

## Frozen source

`tests/support/freeze-main-reducer.mjs` creates the reference using `git show <baseline>:lib/<file>` and canonicalizes CRLF to LF. It refuses an existing baseline manifest. Only the reducer's two import specifiers are rewritten to the frozen leaf directory. The parity guard reverses precisely those two quoted specifiers, requires one occurrence each, and checks all three canonical LF SHA256 values. The reference never imports a production reducer or production helper.

| Baseline file | Canonical LF SHA256 |
| --- | --- |
| live-test-automation.mjs | bbdbb903c40a66341173eb0f182be69259bd90d08590a63b405cce509df21ce9 |
| battletag.mjs | 6b40663b0b5a53f0e7410187c3f29f23d013849ca554e958f3498104edfc22eb |
| live-test-rankings.mjs | de43e8f784c9cfa7f6f7e111f23d8de8aa804a05fe85dc9120eecc2937d1d754 |

## Main synthetic corpus

The capture allowlist contains main's automation, rankings and loadout suites. The hook loads the test entry source from the same baseline commit, routes its reducer import to the frozen reference, and routes rankings to the frozen leaf. It accepts only the reviewed baseline project wrappers at automation line 16 and loadout line 18; unknown reducer callsites fail before writing. Each captured call records the test source SHA256, which the builder checks against the baseline Git object. It captures every original reducer invocation before evaluation, including complete `previous` and `options`. Rankings-only tests can pass without generating calls. No beta journal, production database or collector sample is input.

Calls are serialized with Node's built-in `v8.serialize` and stored as base64 in JSON. Main tests deliberately use own properties whose value is `undefined`; plain JSON would drop them. This encoding also retains sparse arrays, object key order and shared references. `tests/support/reducer-fixtures.mjs` decodes them. Use system Node 26+; this corpus is not a cross-runtime wire protocol.

The builder retains all calls, including repeated calls, and deduplicates captured `{ previous, options, facts }` contexts for journal partition replay, retaining original options and starting state in every mode. Every journal retains its source/ordinal origins; the manifest records main baseline, counts and SHA256 of committed fixture file bytes. Capture ordinals are local to each test worker. Journal `original` uses the captured array as one batch, so it equals `whole`; historical original boundaries are represented only by exact original-call replay. `single` and seeded `random` are alternate partitions, not recovered historical batches.

Reproduction is opt-in and writes captures only under the external work-root stage1 directory. The guards reject links/junctions, path traversal and entries outside the synthetic allowlist. They do not run implicitly during normal tests. Run only after the Lead releases the shared CPU slot. In bash, with Node 26 on PATH:

```sh
export REDUCER_CAPTURE_SYNTHETIC_ONLY=1
export REDUCER_FIXTURE_CAPTURE='C:/Users/pinky/Documents/ChatGPT/zoo-work/logs/optimization/round-20261026d/stage1/main-calls.jsonl'
# Use a fresh destination: capture appends and never truncates prior evidence.
node --import ./tests/support/capture-reducer-fixtures.mjs --test --test-concurrency=1 tests/live-test-automation.test.mjs tests/live-test-rankings.test.mjs tests/live-test-loadout.test.mjs
unset REDUCER_FIXTURE_CAPTURE REDUCER_CAPTURE_SYNTHETIC_ONLY
node tests/support/build-reducer-fixtures.mjs --synthetic-only --overwrite 'C:/Users/pinky/Documents/ChatGPT/zoo-work/logs/optimization/round-20261026d/stage1/main-calls.jsonl'
node --test tests/unit/main-reducer-parity.test.mjs tests/unit/live-test-reducer-noop.test.mjs tests/unit/battletag-parity.test.mjs
```

## Assertions and measurement limits

Parity compares full results using `node:assert/strict` at every step, with no field ignore list, normalization or sorting. Both previous states and options are frozen and checked for mutation. Four modes replay every main journal independently against the reference, and every captured original call uses its exact previous/options. Additional scenarios cover late identity, pending effect upgrades with original evidence, sequence conflicts, lower semantic sequence and changing options on empty batches.

Existing noop tests retain account ledger mutation, proposal key ordering, output isolation, option/alias invalidation, shared graphs, subclass arrays, custom iterators, deep ignored payloads, malformed facts, sparse arrays and old-version counterexamples. Only their corpus loader changes for the lossless main encoding.

Parity is a semantic gate, not a capacity measurement. Capture wall time and test duration do not establish reducer CPU savings or end-to-end room throughput. Shared CPU benchmarks must run separately with unchanged source inputs and report warm CPU distributions, whole/append/noop cases, and unrun or failed cases explicitly. This addition makes no service, database, runtime version or production deployment change.
