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

Install: `pi install git:github.com/akaDeyve/pi-auto-mode`, then toggle with `/auto` or
`Ctrl+Alt+A`. `/classifier` picks the model. For your own rules, copy the rules file to
`~/.pi/agent/` and edit it there.

> [!WARNING]
> No guarantee of safety: rules and classifier can be wrong or bypassed, for example through
> prompt injection. Run it in a sandbox whenever possible.

## Screenshots

_No screenshot yet._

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
