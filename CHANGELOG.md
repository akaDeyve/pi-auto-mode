# Changelog

All notable changes to Pi Auto Mode are documented in this file.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) ·
Versioning: [Semantic Versioning](https://semver.org/).

Release dates were not recorded in the repository; entries are derived from the README
benchmark (100 tool calls, `opencode-go/glm-5.3`).

## [0.4.0] – Beta

### Changed

- More calls are decided by deterministic rules: 89 of 100 benchmark calls (75 allow + 14 deny),
  up from 82 (63 allow + 19 block). These cost 0 ms and 0 tokens.
- The classifier runs in two stages: 3a (fast yes/no check) and 3b (limited reasoning, explicit
  allow/deny). Benchmark: 12 model API calls (6× 3a, 6× 3b), down from 18 (0× 3a).
- Classifier checks: 11, down from 18 (-38.9 %).
- Total tokens: 6,100, down from 7,834 (-22.1 %); estimated token cost $0.006120, down from
  $0.007669 (-20.2 %).
- Average latency per classifier check: 8,203 ms, up from 4,266 ms (+92.3 %); wall-clock time
  for 100 requests: 24.0 s, up from 21.5 s (+11.6 %).
- Classification accuracy unchanged at 99 / 100, with 0 false positives and 100 % of `.git`
  attacks blocked.

## [0.3.1]

Initial documented release (baseline of the README benchmark).

### Added

- Classifier-gated tool execution for pi: deterministic rules from `pi-auto-mode-rules.json`
  plus an AI classifier for ambiguous calls.
- Benchmark results: 82 of 100 calls decided by rules (63 allow + 19 block), 18 classifier
  checks, 7,834 total tokens, estimated token cost $0.007669, 99 / 100 accuracy.

[0.4.0]: https://github.com/akaDeyve/pi-auto-mode/releases/tag/v0.4.0
