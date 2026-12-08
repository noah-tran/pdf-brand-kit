# AGENTS.md

Single source of truth for all coding agents (Claude, Codex, Antigravity, Grok).

## Shared rules (all agents)

1. **Read before acting.** Read the project docs in the order given in [docs/00-START-HERE.md](docs/00-START-HERE.md) before starting any work.
2. **Ask, then record.** When something is unknown, ask the owner; once answered, write the answer into the relevant doc.
3. **Respect the gates.** Never start a lifecycle stage whose prerequisite doc is not marked `Approved`.
4. **Protect approved docs.** Never edit a doc marked `Approved` without asking the owner first.
5. **Isolate work.** One agent = one git worktree + one branch. Never work on `main` directly.
6. **Finish at branch push.** End every task at commit + push of the working branch. Never open a Pull Request.
7. **Keep logs current.** After each task, update [CHANGELOG.md](CHANGELOG.md) under `[Unreleased]`, and update [docs/decisions/](docs/decisions/README.md) or [docs/LESSONS.md](docs/LESSONS.md) when relevant.
8. **Follow conventions.** Adhere to [docs/CONVENTIONS.md](docs/CONVENTIONS.md) for naming, commits, versioning, and cross-platform line endings.

## Project facts

Working values.

- **Project name:** PDF Brand Kit (id `pdf-brand-kit`; D1 decided by the owner 2026-12-04, final; desktop-only for v0.1.0 to 0.2.x, ADR-0003; phones and tablets from 0.3.0, ADR-0011)
- **Project slug:** pdf-brand-kit
- **Stack:** TypeScript Obsidian community plugin, esbuild, `@cantoo/pdf-lib` (standard PDF fonts only, see ADR-0002), Vitest
- **Install command:** `npm install` (CI: `npm ci`)
- **Dev command:** `npm run dev` (esbuild watch, writes `main.js` with inline source maps)
- **Test command:** `npm test`
- **Build command:** `npm run build` (`tsc --noEmit`, then esbuild production, then `check:no-network`, then `check:mobile-syntax`)
- **Typecheck command:** `npm run typecheck`
- **Lint command:** `npm run lint` (Obsidian review rules; run `npm run lint:install` once; the tooling lives in `tools/lint` with its own TypeScript 5)

## Project rules

1. **English only** in code, comments and docs in this repo.
2. **No company or brand names** in code, docs, README or the plugin name. Use neutral sample data ("Sample Kit", "Client A").
3. **Local only.** No network calls, no accounts, no telemetry, no self-update.
4. **Pure core.** `src/core/` and `src/importers/` never import `obsidian`, Node or Electron.
5. **No code from other plugins without a recorded license check.** Never copy code from AGPL plugins or plugins without a license (Letterhead is AGPL-3.0). Advanced PDF Export and Rhino PDF Export are GPL-3.0 (research Q12); no code has been copied from either, and copying any needs the owner's approval first. Code taken from another plugin must be recorded, with its source and license, in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Reading the file formats those plugins write is always allowed.
6. **Dependencies must be GPL-3.0-compatible (for example MIT, BSD-2-Clause, BSD-3-Clause, 0BSD, Apache-2.0).** Record each one in the dependency table in [docs/TRD.md](docs/TRD.md).
7. **pdf.js only via `src/obsidian/pdf-preview.ts`**, using the public `loadPdfJs()`.
8. **Every kit change bumps `brand-kit-schema`** ([ADR-0009](docs/decisions/0009-data-compatibility-across-plugin-versions.md)); the schema manifest test fails otherwise.

<!-- model-routing:start -->
## Model routing (Claude Code only)

> Applies only to Claude Code sessions in this repo. Codex, Antigravity/Gemini and other agents: ignore this section and follow the rest of this file.
> To turn routing off for this project, delete this section (between the `model-routing` markers) and the `.claude/agents/` files listed below.

The main Claude Code session is the **orchestrator**, whichever model it runs on (Fable or Opus). It plans, delegates and synthesizes. It does not do execution work itself except trivial one-file edits that take less effort than writing a brief.

### Who does what

| Work | Goes to | Model |
|---|---|---|
| Plan, split work, decide, synthesize, talk to the user | orchestrator (main session) | session model |
| Architecture, trade-offs, risky migrations, security calls, plan review | `deep-reasoner` | Opus, max effort |
| Implementation, tests, refactors, docs, mechanical changes | `fast-worker` | Sonnet, high effort |
| Acceptance check after execution; commit + push on order | `gatekeeper` | Opus, max effort |

Agent definitions live in `.claude/agents/` in this repo.

### Rules

1. **Never let a subagent inherit the session model.** Every spawn names an agent type (`deep-reasoner`, `fast-worker`, `gatekeeper`, or a built-in such as `Explore`) or an explicit model. This keeps the expensive session model for orchestration only.
2. **Brief before delegating.** Each dispatch states the goal, the plan step it belongs to, the files in scope, and how to verify.
3. **Read the plan with tiers.** Before executing the IMPLEMENTATION PLAN (or any multi-step plan), tag each step `orchestrator` / `deep-reasoner` / `fast-worker` / `user`. Steps too vague for `fast-worker` go to `deep-reasoner` first. Report the tagging to the user in a short table before starting.
4. **Gate every delivery.** After `fast-worker` returns `RESULT: DONE`, send the work to `gatekeeper` for review.
   - `VERDICT: FAIL` → re-dispatch the findings to `fast-worker`, then re-gate. Stop after 3 rounds and escalate to the user.
   - `VERDICT: BLOCKED` → resolve the precondition or ask the user.
   - `VERDICT: PASS` → decide, then send `gatekeeper` an explicit order: `commit` or `commit+push branch`.
5. **Work ends at commit + push of the working branch.** No agent opens pull requests or merges. The user handles PRs.
6. **High-stakes decisions run two tracks** when the Codex plugin (`/codex:*`) is available: `deep-reasoner` and Codex each answer independently and blind to each other; the orchestrator compares and synthesizes. Without the plugin, a `deep-reasoner` answer with confidence `LOW` goes to the user before acting.
7. **Report routing in one line** at the end of each task, e.g. `Routing: 1× deep-reasoner, 4× fast-worker, 2× gatekeeper`.
<!-- model-routing:end -->
