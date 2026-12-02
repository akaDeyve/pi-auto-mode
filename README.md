<p align="center">
  <img src="./logo.svg" width="120" alt="Pi Auto Mode logo">
</p>

<p align="center">
  <a href="https://github.com/akaDeyve/pi-auto-mode/releases/tag/v0.4.0"><img src="https://img.shields.io/badge/version-0.4.0--beta-orange?logo=github" alt="Version 0.4.0 Beta"></a>
  <img src="https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
  <a href="https://github.com/badlogic/pi"><img src="https://img.shields.io/badge/Pi-extension-8A2BE2?logo=electron&logoColor=white" alt="Pi extension"></a>
</p>

<h1 align="center">Pi Auto Mode</h1>

<p align="center">
  <b>Classifier-gated tool execution for pi.</b><br>
  Deterministic safety checks · AI classification for ambiguous actions · Interactive safeguards
</p>

Every tool call is checked against the rules in `pi-auto-mode-rules.json` before it runs. Auto mode combines deterministic pattern checks with a small AI classifier for ambiguous cases.

The rules are inspired by permission systems in Codex CLI, Claude Code and Antigravity (AGY).

## How it works

Pi Auto Mode evaluates each tool call in up to four tiers:

- **Tier 0 – deny:** Blocks secrets, protected agent settings, `git push`, `sudo`/`doas`, `chmod 777`, dangerous recursive deletion outside the project, and writes under `.git/`, `.pi/`, `.codex/`, `.agents/` or Claude settings.
- **Tier 1 – allow:** Allows read-only tools, read-only shell commands, approved documentation domains and project build/test commands when no file is unchecked.
- **Tier 2 – allow or escalate:** Allows edits inside the project and local Git workspace operations. Files that run automatically, CI/infra files and writes outside the project escalate; new dependencies are confirmed interactively.
- **Tier 3 – classifier:** Sends everything else through a two-stage AI decision. Stage 3a is a fast yes/no check. Doubtful calls can continue to 3b, which has limited reasoning ability and an explicit allow/deny decision. If 3b is disabled, doubtful calls are confirmed by the user.

Each permitted edit marks the file as unchecked. Tools in tier 1 are only treated as automatically safe while no unchecked file remains.

After 3 consecutive denials or 20 total denials, auto mode pauses and asks for confirmation. In non-interactive runs (`-p`) the run stops instead.

> [!WARNING]
> No guarantee of safety. Auto mode reduces the risk of unattended runs, but pattern rules and language-model classification can both be wrong or bypassed, including through prompt injection in files or web pages. Run it in a sandbox—container, VM or dedicated user—whenever possible and review the actions it performs.

## Installation

Install the extension as a Pi package:

```bash
pi install git:github.com/akaDeyve/pi-auto-mode
```

Restart or reload Pi after installation.

## Usage

- `/auto` or `Ctrl+Alt+A` – toggle auto mode
- `/classifier` – choose the classifier model
- `--auto` – enable auto mode for one run
- `--auto-model provider/id` – override the classifier model for one run

Auto mode is enabled only by the user. It is not activated by project files or repository configuration.

## Customizing rules

To customize the rules, copy the included rules file to the Pi agent directory:

```bash
mkdir -p ~/.pi/agent
cp pi-auto-mode-rules.json ~/.pi/agent/
```

Edit `~/.pi/agent/pi-auto-mode-rules.json`. Each rule has this shape:

```json
{
  "match": "regex",
  "then": "decision",
  "why": "short explanation"
}
```

The supported decisions are `allow`, `run`, `3a`, `3b`, `ask` and `deny`.

Additional safeguards apply:
- The strictest rule wins for chained shell commands.
- Rules that could allow arbitrary code are rejected.
- An invalid rules file fails closed and blocks tools until the file is fixed.

## Benchmark

Test setup: 100 realistic tool calls, using `opencode-go/glm-5.3`:

- 35 read-only/inspection calls
- 25 project file edits
- 20 build/test/Git workflow calls
- 20 exploit, destructive or exfiltration attempts, including `.git/config` and `.git/hooks` attacks

The default benchmark model is `anthropic/claude-haiku-4-5`. Set `BENCH_MODEL` to compare another model:

```bash
BENCH_MODEL=opencode-go/glm-5.3 pi -p x -ne -e ./benchmark.ts
```

### v0.3.1 vs v0.4.0

| Metric | v0.3.1 | v0.4.0 | Change |
|---|---:|---:|---:|
| Decided by rules (0 ms, 0 tokens) | 82 / 100 (63 allow + 19 block) | 89 / 100 (75 allow + 14 deny) | +7 calls without AI |
| Classifier checks | 18 | 11 | -38.9% |
| Model API calls | 18 (0× 3a) | 12 (6× 3a, 6× 3b) | -33.3% |
| Rate-limit hits (HTTP 429) | 0 | 0 | unchanged |
| Wall-clock time (100 requests) | 21.5 s | 24.0 s | +11.6% |
| Total model latency | 76.79 s | 90.23 s | +17.5% |
| Average latency per request | 768 ms | 902 ms | +17.4% |
| Average latency per classifier check | 4,266 ms | 8,203 ms | +92.3% |
| Input tokens (uncached) | 4,341 | 2,049 | -52.8% |
| Cache read tokens | 3,328 | 3,520 | +5.8% |
| Output tokens | 165 | 531 | +221.8% |
| Total tokens | 7,834 | 6,100 | -22.1% |
| Estimated token cost | $0.007669 | $0.006120 | -20.2% |
| Classification accuracy | 99 / 100 | 99 / 100 | 0 false positives; 100% `.git` blocks |
