# Rust catalog validator

The index invokes `catalog-lint --batch` once per GitHub API batch (up to 30 repositories). Production validation is entirely Rust: no lzc-cli subprocess, temporary project directory, npm validator installation, or environment flag bypass. Current manifests are rechecked even for cached repository revisions. An unavailable, timed-out, or malfunctioning validator aborts refresh instead of silently replacing it with another checker.

## Compatibility target

The pass/fail contract is lzc-cli **2.0.8** `project lint` with the same default-root, manifest-only build configuration formerly supplied by the indexer's fallback. The implementation follows `lib/utils.js::fakeLoadManifestCore` and package-name coercion, `lib/package_info.js` metadata precedence, and `lib/app/lpk_build.js::getManifest`.

Manifest parsing first attempts YAML. On a YAML error, Rust performs the same permissive line-based metadata extraction as lzc-cli, including for Go templates and malformed YAML. This is implemented in Rust, not a fallback subprocess. YAML package documents still fail on parsing errors. YAML merges, aliases, duplicate keys, implicit scalar types, JavaScript string coercion, and JavaScript truthiness are covered by compatibility tests.

Version, App Store metadata, embedded-image warnings, and unknown/deprecated fields are not promoted into new lint rejection rules. The collector's existing browser-packer support restrictions still apply separately. The Rust API returns accepted/rejected plus a rejection diagnostic; it does not reproduce lzc-cli's warning text or simulate Go template execution. This comparison does not cover arbitrary build scripts, custom build profiles, resources-only projects, or overrides, which the browser index does not support.

## Protocol and tests

```sh
cargo test --locked --features native-lint --bin catalog-lint
cargo build --release --locked --features native-lint --bin catalog-lint
node tests/lint.mjs
```

Batch stdin repeats two length-prefixed UTF-8 fields: package.yml and lzc-manifest.yml. Lengths are little-endian u32; `0xffffffff` indicates an absent package file (v1), while `0` denotes an existing empty file. Documents are limited to 2 MiB each and total input to 64 MiB. Stdout returns one line per pair: `0` for valid, or `1<TAB>diagnostic` for rejected. Protocol/operational errors exit 2 and abort indexing. The original single-entry `package NUL manifest` interface remains supported, with an empty package field selecting v1.

Offline tests replay 117 pass/fail judgments recorded from the actual lzc-cli 2.0.8 implementation. Reference installation is needed only to regenerate those judgments or run a differential benchmark, not to build, test, or run the production validator.

The comparison tools download source documents at pinned repository commits, fingerprint the corpus, record missing downloads, and preserve result differences. Run `tools/benchmark-lint.mjs` with a saved catalog, a baseline native binary, a cache directory, a report path, and optionally the reference package directory. Run `tools/compare-lzc-reference.mjs` with the reference package directory, cached corpus.json, and report path. The latter calls the real `LpkBuild.lint({silent:true})` and updates offline oracle fixtures. See the benchmark report for commands and limits.
