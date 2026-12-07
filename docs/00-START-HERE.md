# Start Here — Brand Kit

Welcome to `pdf-brand-kit`. This guide explains the gated, doc-first workflow this project follows from idea to release, and where each document lives.

## How to use this guide

1. Work through each lifecycle stage in order.
2. Do **not** start a stage until its prerequisite document has `Status: Approved` signed off by the project owner.
3. Keep [AGENTS.md](../AGENTS.md) as the single source of truth for agent rules and project commands.

## Project lifecycle

| Stage | Activity | Document | Gate to advance |
|---|---|---|---|
| 0. Naming | Names (repo, package, plugin id) follow the naming rules; the plugin name and id are decided (D1, final) | [CONVENTIONS.md](CONVENTIONS.md) | Names decided (D1 in [PRD.md](PRD.md)) |
| 1. PRD | Define problem, users, v1 scope, non-goals, success metrics | [PRD.md](PRD.md) | `PRD.md` marked `Approved` |
| 2. App Flow | Design information architecture, user flows, screen list, empty/loading/error states | [APP-FLOW.md](APP-FLOW.md) | `APP-FLOW.md` marked `Approved` |
| 3. TRD | Decide stack, architecture, data model, APIs, security, environments | [TRD.md](TRD.md) | `TRD.md` marked `Approved` + `AGENTS.md` Project facts filled |
| 4. Implementation Plan | Break milestones into single-session tasks with acceptance criteria | [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md) | `IMPLEMENTATION-PLAN.md` marked `Approved` |
| 5. Build & Test | Implement tasks and verify per test strategy and manual checklist | [TESTING-GUIDE.md](TESTING-GUIDE.md) | `TESTING-GUIDE.md` marked `Approved` + all checks pass |
| 6. Release | SemVer bump, changelog, tag, deploy, smoke test, rollback readiness | [RELEASE.md](RELEASE.md) | `RELEASE.md` marked `Approved` + smoke test passes |
| 7. Post-release | Record lessons learned and architecture decisions | [LESSONS.md](LESSONS.md) & [decisions/](decisions/README.md) | Entries recorded for notable findings/decisions |

## Reading order

### For humans

1. `docs/00-START-HERE.md` (this file)
2. `docs/CONVENTIONS.md`
3. The current stage's document (`PRD.md` → `APP-FLOW.md` → `TRD.md` → `IMPLEMENTATION-PLAN.md` → `TESTING-GUIDE.md` → `RELEASE.md`)
4. `docs/decisions/` and `docs/LESSONS.md` for historical context

### For coding agents

1. [AGENTS.md](../AGENTS.md) (rules, project facts, and tool-specific sections)
2. `docs/00-START-HERE.md` (this file — check which stage is active)
3. `docs/CONVENTIONS.md`
4. All `Approved` stage docs up to the current stage (`PRD.md` → `APP-FLOW.md` → `TRD.md` → `IMPLEMENTATION-PLAN.md` → `TESTING-GUIDE.md` → `RELEASE.md`)
5. `docs/decisions/` and `docs/LESSONS.md`

## Optional: model routing (Claude Code only)

This project includes an optional Claude Code model routing kit that delegates planning, architecture judgment, execution, and acceptance gating across specialized subagents to control cost and quality. See the [Model routing (Claude Code only)](../AGENTS.md#model-routing-claude-code-only) section in `AGENTS.md`.

To turn it off, delete the text between `<!-- model-routing:start -->` and `<!-- model-routing:end -->` in [AGENTS.md](../AGENTS.md) and delete the three files in `.claude/agents/` (`deep-reasoner.md`, `fast-worker.md`, `gatekeeper.md`).

## Folder map

```text
.
├── AGENTS.md                   # Single source of truth for all coding agents
├── CLAUDE.md                   # Pointer to AGENTS.md for Claude Code
├── GEMINI.md                   # Pointer to AGENTS.md for Gemini / Antigravity
├── README.md                   # User guide for the plugin
├── CHANGELOG.md                # Release history (Keep a Changelog format)
├── LICENSE                     # GNU GPL version 3 (project license: GPL-3.0-or-later)
├── manifest.json               # Obsidian plugin manifest (id, name, version, minAppVersion, isDesktopOnly)
├── versions.json               # Plugin version → minimum Obsidian version
├── styles.css                  # Plugin styles (classes prefixed pdf-brand-kit-)
├── esbuild.config.mjs          # Bundles src/obsidian/main.ts into main.js
├── package.json                # Scripts (dev, build, test, typecheck, lint, check:no-network) and dependencies
├── tsconfig.json
├── vitest.config.ts
├── src/                        # Plugin source
│   ├── core/                   # Pure stamping core (no Obsidian, no Node)
│   ├── importers/              # Pure importers (Rhino theme)
│   ├── ports/                  # Extension interfaces (KitStore, DocumentTarget)
│   ├── obsidian/               # Everything that imports 'obsidian'
│   └── platform/               # Desktop-only file pickers
├── tools/
│   └── lint/                   # Isolated ESLint tooling (own package.json, lockfile and TypeScript 5)
├── test/                       # Vitest tests, fixtures and helpers (purity.test.ts is the import guard)
├── .claude/
│   └── agents/                 # Optional Claude Code model routing agents
├── docs/
│   ├── 00-START-HERE.md        # Lifecycle table, reading order, folder map
│   ├── PRD.md                  # Stage 1: Problem, users, v1 scope, non-goals, metrics
│   ├── APP-FLOW.md             # Stage 2: IA, user flows, screens, empty/loading/error states
│   ├── TRD.md                  # Stage 3: Stack choice, architecture, data, APIs, security
│   ├── IMPLEMENTATION-PLAN.md  # Stage 4: Milestones and single-session tasks
│   ├── TESTING-GUIDE.md        # Stage 5: Test strategy and manual checklist
│   ├── CONVENTIONS.md          # Naming, commits, SemVer, cross-platform rules
│   ├── RELEASE.md              # Stage 6: Release, deploy, smoke test, rollback
│   ├── LESSONS.md              # Stage 7: Try-and-fail log
│   ├── assets/                 # Screenshots used by README.md
│   ├── research/               # Answers to the 12 research questions, with sources
│   ├── proposals/              # Draft edits to Approved docs, waiting for the owner's approval
│   └── decisions/              # Stage 7: Architecture Decision Records (ADRs 0001 to 0011)
├── .github/
│   ├── ISSUE_TEMPLATE/
│   └── workflows/
│       ├── ci.yml              # Docs lint; plugin lint/test/build (Linux); unit tests on Windows and macOS
│       └── release.yml         # Tag push: lint/test/build, version checks, attest and publish the GitHub release
└── scripts/
    ├── check-no-network.mjs    # Network guard: fails the build if main.js contains a network API
    └── lint.mjs                # Runs ESLint (eslint-plugin-obsidianmd) from tools/lint
```
