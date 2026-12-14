# LPK validation comparison — 2026-12-14

## Online baseline, captured before committing changes

Run: https://github.com/LCMD-MicroServer/lpk/actions/runs/49218373901

Source: `2250e2ec7656f4311a24843661134a7a194f364d`, success.

| Metric | Recorded baseline |
| --- | ---: |
| Refresh public LPK v1/v2 index | 173 s |
| Install LPK validator | 10 s |
| Native validator build/tests | 6 s |
| Deploy job, including other steps | 216 s |
| Indexed entries | 893 |

The refresh time includes repository searches, GitHub API/network traffic, tree retrieval, and validation. Detailed Actions logs returned HTTP 403, so the original run's candidate/rejection/fallback counts are unknown. Counts from local replay below must not be presented as measured online counts.

Raw baseline steps, timestamps, source SHA, catalog SHA-256, and limitations are in `2026-12-14-online-baseline.json`.

## Same-machine replay

All 893 catalog entries were fetched at their recorded repository revisions; no fetch failed. Sources were cached before timing. Both native binaries used the same Rust toolchain/profile on an Intel Core i5-13500H, Linux x64, Node 26.13.1. Three native timing samples are retained, including variation.

| Metric | Previous implementation | New Rust implementation |
| --- | ---: | ---: |
| Native median | 827.16 ms | 102.76 ms |
| Native processes per replay | 893 | 30 |
| Native accepted | 860 | 893 |
| Native deferred to lzc-cli | 33 | 0 |
| Native rejected | 0 | 0 |
| Complete old pipeline replay | 12,614.77 ms, one run | — |
| Final accepted after old CLI fallback | 893 | 893 |

The old complete replay includes actual lzc-cli **2.0.8** CLI invocations, temporary project writes, and cleanup. It is a single timing sample, not a median. The native median speedup is 8.05×. There are **no lzc-cli invocations in the new production validator**; the old tool exists only in a temporary benchmark reference installation.

The initial draft rejected 14 inline-template cases. That draft was not committed. Its report is preserved as `2026-12-14-native-initial-comparison.json`; the current comparison demonstrates those exclusions are resolved.

## Behavior compared with the official implementation

The oracle is the actual `LpkBuild.lint({silent:true})` from lzc-cli 2.0.8, using the same default-root build config as the old fallback. Warning text is not compared; warnings remain nonfatal.

| Set | Cases | Official accepted | Rust accepted | Pass/fail agreement |
| --- | ---: | ---: | ---: | ---: |
| Pinned online entries | 893 | 893 | 893 | 893 / 893 |
| YAML/metadata/template edge cases | 117 | 69 | 69 | 117 / 117 |

All 48 officially rejected edge cases are also rejected by Rust; all 69 accepted cases remain accepted. There are no disagreement cases in these sets. The accepted edge cases include permissive behavior such as missing versions and certain malformed manifests, rather than imposing stricter rules than lzc-cli.

This is **100% observed agreement with the pinned reference on these 1,010 cases**, not a claim of universal correctness, runtime installability, or recall across undiscovered projects. The online catalog contains admitted entries only. Missing original candidate/rejection logs prevent estimating online false positives/false negatives or total discovery accuracy.

## Reproduction

Build the old native binary from commit `2250e2e` in a separate checkout and build the current native binary normally. Install the pinned reference package in an isolated temporary directory only for benchmarking:

```sh
npm install --prefix /tmp/lpk-validator-reference --ignore-scripts --no-audit --no-fund @lazycatcloud/lzc-cli@2.0.8
node tools/benchmark-lint.mjs baseline-catalog.json /tmp/lpk-validator-baseline/target/release/catalog-lint /tmp/lpk-validation-corpus docs/benchmarks/2026-12-14-native-comparison.json /tmp/lpk-validator-reference/node_modules/@lazycatcloud/lzc-cli
node tools/compare-lzc-reference.mjs /tmp/lpk-validator-reference/node_modules/@lazycatcloud/lzc-cli /tmp/lpk-validation-corpus/corpus.json docs/benchmarks/2026-12-14-lzc-compatibility.json
```

The baseline catalog must match SHA-256 `4dc8cd2c177b0fc5e87c4a381efbc8dd4ba18c07acd012b867ffc372c9f35e40`. Raw JSON reports contain source fingerprints and binary SHA-256 hashes.

## Post-push online comparison

Pending the new commit and completed workflow. Only compare refresh duration with the network/candidate/cache caveats above; the local pure-validation result is recorded separately.
