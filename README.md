<p align="center">
  <img src="./logo.svg" width="120" alt="Pi Auto Mode logo">
</p>

<h1 align="center">Auto Mode Extension</h1>

<p align="center">
  <b>Classifier-gated tool execution for pi.</b><br>
  Deterministic three-tier rules · Interactive confirmation · Fail-closed configuration
</p>

The extension classifies every tool call against the tier 0/1/2 rules in `~/.pi/agent/auto-mode.json`:

- **Tier 0 — deny:** secret paths, protected paths, and configured dangerous shell commands.
- **Tier 1 — allow:** read tools, listed read-only shell commands, and runners (unless there are unchecked edits).
- **Tier 2 — allow or ask:** project edits and local git operations are allowed; configured sensitive paths and unlisted actions require confirmation.
- **Limits:** after 3 consecutive denials or 20 total denials, non-read-only actions require interactive confirmation.
- **Fail closed:** if the rules file cannot be loaded, all tool calls are blocked.

## Setup

Copy the included ruleset to the Pi agent directory:

```bash
mkdir -p ~/.pi/agent
cp auto-mode.example.json ~/.pi/agent/auto-mode.json
```

Edit `~/.pi/agent/auto-mode.json` to customize rules. Rules are regular-expression strings; shell command rules are anchored at the start of the command. Keep the file valid JSON. The extension reads the rules when it loads, so restart the agent after changing them.

Install from GitHub with:

```bash
pi install git:github.com/akaDeyve/pi-auto-mode
```
