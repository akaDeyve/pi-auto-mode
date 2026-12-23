<p align="center">
  <img src="./logo.svg" width="120" alt="Pi Auto Mode logo">
</p>

<h1 align="center">Pi Auto Mode</h1>

## Tech stack

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
[![Pi extension](https://img.shields.io/badge/Pi-extension-8A2BE2)](https://github.com/badlogic/pi)

## Version

**0.4.0** (beta)

## Description

Classifier-gated tool execution for pi. Every tool call is checked against
`pi-auto-mode-rules.json` before it runs: clear cases are allowed or denied by rules, ambiguous
ones go to a small AI classifier or to you.

> [!WARNING]
> No guarantee of safety: rules and classifier can be wrong or bypassed, for example through
> prompt injection. Run it in a sandbox whenever possible.

## Screenshots

_No screenshot yet._

## Quick start

```bash
pi install git:github.com/akaDeyve/pi-auto-mode
```

Restart or reload Pi, then turn auto mode on with `/auto` or `Ctrl+Alt+A`.

## Options

| Command / flag | Purpose |
| --- | --- |
| `/auto` or `Ctrl+Alt+A` | Toggle auto mode |
| `/classifier` | Choose the classifier model |
| `--auto` | Enable auto mode for one run |
| `--auto-model provider/id` | Override the classifier model for one run |

**Custom rules:** copy `pi-auto-mode-rules.json` to `~/.pi/agent/` and edit it there. Each rule has
this shape:

```json
{ "match": "regex", "then": "decision", "why": "short explanation" }
```

Decisions are `allow`, `run`, `3a`, `3b`, `ask` and `deny`. The strictest rule wins for chained
commands, and an invalid rules file blocks all tools until it is fixed.

## Benchmark

100 realistic tool calls with `opencode-go/glm-5.3`:

| Metric | v0.3.1 | v0.4.0 | Change |
| --- | ---: | ---: | ---: |
| Decided by rules, without AI | 82 / 100 | 89 / 100 | +7 calls |
| Model API calls | 18 | 12 | -33.3% |
| Wall-clock time | 21.5 s | 24.0 s | +11.6% |
| Latency per classifier check | 4,266 ms | 8,203 ms | +92.3% |
| Total tokens | 7,834 | 6,100 | -22.1% |
| Estimated token cost | $0.007669 | $0.006120 | -20.2% |
| Classification accuracy | 99 / 100 | 99 / 100 | unchanged |

Run it yourself:

```bash
BENCH_MODEL=opencode-go/glm-5.3 pi -p x -ne -e ./benchmark.ts
```

## Code structure

```mermaid
flowchart LR
    toolcall["Tool call"] --> index["index.ts<br/>extension, commands, limits"]
    index --> rules["rules.ts<br/>rules engine"]
    json["pi-auto-mode-rules.json"] --> rules
    index -->|ambiguous| classifier["classifier.ts<br/>3a fast · 3b reasoning"]
    index -->|ask| user["User"]
    benchmark["benchmark.ts"] --> rules
    benchmark --> classifier
```
