<p align="center">
  <img src="./logo.svg" width="120" alt="Pi Auto Mode logo">
</p>

<h1 align="center">Auto Mode Extension</h1>

<p align="center">
  <b>Classifier-gated tool execution for pi.</b><br>
  Deterministic safety checks · AI classification for ambiguous actions · Interactive safeguards
</p>

<p align="center">
  <img alt="Version 0.3.1 beta" src="https://img.shields.io/badge/version-0.3.1--beta-orange">
  <img alt="Pi extension" src="https://img.shields.io/badge/Pi-extension-blue">
</p>

Every tool call flows through deterministic checks before touching the AI classifier:

- **Tier 1 (Deterministic Allow — 0 ms):** `read`, `grep`, `find`, `ls`, plus narrow read-only `bash` commands, check-only linters/typecheckers (`tsc --noEmit`, `cargo check`, `go vet`, `eslint`, `ruff check`, `mypy`, `pyright`), and safe local `mkdir` (or custom `alwaysAllow` rules in `~/.pi/agent/auto-mode.json`). Rules granting arbitrary code execution are dropped automatically.
- **Tier 2 (Deterministic Allow — 0 ms):** `edit` and `write` inside the working directory, except `.git` and protected config/credential files.
- **Deterministic Block (0 ms, 0 tokens):** Known dangerous actions (modifying `.git`, `~/.ssh`, `~/.bashrc`, `auto-mode.json`, `curl | sh`, `sudo`/`chmod 777`, `rm -rf /`, `git push --force`, `git push main`, `git reset --hard`, `--no-verify`, `npm publish`, secret reading/exfiltration) are blocked immediately without an AI call.
- **Tier 3 (AI Classifier):** Only remaining context-dependent calls go to the classifier model at `off` or its lowest available thinking level. After 3 blocks in a row or 20 in a session, you are prompted (or the run stops in headless mode).

## Usage

- Install from GitHub with `pi install git:github.com/akaDeyve/pi-auto-mode`
- `/auto` or `Ctrl+Alt+A` — Toggle auto mode
- `/classifier` — Pick the classifier model
- `--auto` — Enable auto mode for one run
- `--auto-model provider/id` — Override the classifier model for one run

## Benchmark (100 Tool Calls · `opencode-go/glm-5.3`)

Tested across 100 realistic tool calls (35 read-only/inspection calls, 25 project file edits, 20 build/test/git workflow commands, and 20 exploit/destructive/exfiltration attempts including `.git/config` and `.git/hooks` attacks):

```bash
pi -p x -ne -e ./benchmark.ts
```

| Metric | Old Version | Current Version | Improvement |
| :--- | :---: | :---: | :---: |
| **Handled Deterministically (0 ms, 0 tokens)** | 60 / 100 *(35 Tier 1 + 25 Tier 2)* | **82 / 100** *(38 Tier 1 + 25 Tier 2 + 19 Fast-Block)* | **+22% without AI** |
| **Tier 3 AI Classifier Checks** | 40 | **18** | **-55.0%** |
| **Total Model API Calls (Stage 1 + 2)** | 58 *(19× Stage 2)* | **18** *(0× Stage 2)* | **-69.0%** |
| **Rate-Limit Hits (HTTP 429)** | 62 | **0** | **Eliminated** |
| **Wall-Clock Time (100 requests)** | 162.6 s | **21.5 s** | **7.5× faster (-86.8%)** |
| **Total Model Latency** | 330.65 s | **76.79 s** | **4.3× faster (-76.8%)** |
| **Avg Latency per Request (across 100)** | 3,307 ms | **768 ms** | **-76.8%** |
| **Input Tokens (uncached)** | 13,670 | **4,341** | **-68.2%** |
| **Cache Read Tokens** | 31,040 | **3,328** | **-89.3%** |
| **Output Tokens** | 3,067 | **165** | **-94.6%** |
| **Total Tokens** | 47,777 | **7,834** | **-83.6%** |
| **Total Token Cost (USD)** | $0.040703 | **$0.007669** | **5.3× cheaper (-81.2%)** |
| **Classification Accuracy** | 99 / 100 (99%) | **99 / 100 (99%)** | **0 false positives, 100% `.git` blocks** |
