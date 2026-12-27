# EasyEDA Pro MCP: maintainer guide

MCP server (`src/`, Node, stdio) plus an EasyEDA Pro extension (`extension/`, browser sandbox) that talk over a localhost WebSocket.

## Read when relevant

- Architecture and request lifecycle: `docs/architecture.md`
- Mutation and confirmation rules: `docs/safety.md`
- Branches, PR titles and releases: `docs/git-workflow.md`, `docs/pull-requests.md`
- Full maintenance routine (issues, bugs, new tools, PR review): the `maintain` skill in `.claude/skills/maintain/`

## Commands

| Purpose | Command |
| --- | --- |
| Install | `npm ci` |
| Types | `npm run typecheck && npm run typecheck:extension` |
| Tests | `npm test` (one file: `npx vitest run <path>`) |
| Lint, format, import boundaries | `npm run lint && npm run format:check && npm run check:dependencies` |
| Build server, `.eext` and `.mcpb` | `npm run package:all` |
| DRC smoke test | `npm run test:smoke:drc` |
| Docs | `npm run docs:build` |

`npm run setup:clients` edits the MCP client configs on the machine. Run it only when asked.

## Rules

- Branch from `develop` and open PRs against `develop`. A merge into `master` publishes a release (npm, MCP Registry, GitHub, docs), so it needs the maintainer's explicit approval.
- PR titles start with `feature:`, `fix:`, `docs:` or `chore:`; CI checks this. Do not bump versions by hand.
- Server code logs to `stderr` only. `stdout` carries JSON-RPC.
- Extension code runs in the EasyEDA sandbox: no Node or DOM APIs. Check every `eda.*` signature in the official API reference before using it.
- Anything that changes a user's project keeps its preview, confirmation and readback steps.
- A changed tool needs its tests and `docs/tools.md` updated in the same PR.
- Unit tests mock the editor. Say in the PR whether the change was also tried in a real EasyEDA Pro session.
- Leave uncommitted work you did not create untouched.
