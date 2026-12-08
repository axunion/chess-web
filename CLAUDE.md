# chess-web

Client-only chess app (no server, no multi-user state): SolidJS, chess.js, Stockfish (UCI),
@kobalte/core.

## Layer boundary

Permanent rule:

- `src/components/` never imports chess.js, the engine adapter, or `localStorage`
  directly — only through `src/store` actions.
- `src/game/`, `src/engine/`, `src/persistence/` never import `solid-js`, and never
  import from each other — only `src/game/types.ts` may be shared across them.
- `src/game/chessGame.ts` never returns or exports a raw chess.js `Chess` instance —
  only plain serializable snapshots.

## Project facts

- Test: `pnpm test`
- Typecheck: `pnpm exec tsc -b`
- Lint: `pnpm exec biome check .`
- E2E: `pnpm test:e2e` — starting a game and moving on the real board, undo (including
  re-requesting the CPU move), draw offer accept/decline and its survival across a
  reload, copy PGN, and the wide-sidebar vs narrow-dialog move history. Each run builds
  and serves on port 4173, but locally reuses a server already listening there, which then
  tests a stale build; the first run needs `pnpm exec playwright install chromium`.
  Add a spec only for a durable flow worth protecting, ideally one with evidence it
  broke before — not for a one-off check.
- Enforced by: lefthook — pre-commit runs biome on staged files; pre-push runs
  `pnpm check` (biome + tsc) and `pnpm test`. GitHub Actions (`.github/workflows/ci.yml`)
  runs biome, tsc, unit tests, and E2E on every pull request and push to `main`; it
  blocks a merge only where branch protection requires those checks.
- Tests live in `src/**` as `*.test.ts(x)` beside the file under test (vitest +
  happy-dom), and in `e2e/*.spec.ts` (Playwright); new tests follow the neighbouring files.
- Risk areas: `src/game` — chess move/state logic; a subtle bug corrupts games silently.
- Risk areas: `src/engine` — Stockfish UCI adapter; parsing or sequencing bugs stall or
  mislead the CPU opponent.
- Risk areas: `src/persistence` — localStorage saves; a bad round-trip loses the user's
  game on reload.
- Risk areas: `src/components/pieces/pieceSvg.tsx` — Cburnett SVGs vendored verbatim
  from lila (GPLv2+); never edit it.
- Conventions: this file's "Layer boundary" and "Product character" sections, `biome.json`.
- External APIs to look up rather than recall: chess.js, stockfish (UCI protocol and
  worker), @kobalte/core, solid-js reactivity (versions pinned in `package.json`)
- Running the app: `pnpm dev` serves http://localhost:5173; no seed data or login. A
  game in progress is restored from localStorage on reload.

## Workflow

- Every behavior change starts with a test that fails without it; then implement until
  it passes. Before each commit, run the test, typecheck, and lint commands above in
  full, not just the tests near the change, plus E2E when the change touches a flow it
  covers, and commit only when all pass. Fix the cause; never weaken a check or a test's
  intent.
- Before committing anything beyond a trivial change, run the `reviewer` agent without
  asking, telling it the task and, when `/brief` set them, the current milestone's
  done-conditions. Trivial means a typo, a config tweak, or a few lines outside the risk
  areas that change no public interface or rendered screen; when in doubt, it isn't.
  Resolve every blocking finding and re-run reviewer until none remain; answer a finding
  you judge wrong with the reason instead of a change. Weigh non-blocking findings
  yourself.
- When the change touches rendered UI, check it with `/run` while implementing; before
  review, save screenshots of the screens, states, and viewports its visual criteria
  name (agreed in `/brief`, or with the user otherwise), outside the repository, and
  give reviewer the criteria and the paths.
- Long or multi-step tasks: propose `/brief`, which agrees the goal and done-conditions
  and produces a `/goal` condition that runs this loop for each milestone.
- Implementation always stays in this conversation. Use the built-in `Explore` agent for
  codebase search and `researcher` for the external APIs listed above.

## Product character

A casual chess game played by one person, or two sharing a device, with nothing to
sign in to. Calm and unhurried: "Walnut and maple. One move at a time."

- Direction is a dark salon: walnut and maple board, brass accent (`--accent`),
  espresso surfaces; tokens live in `src/theme/tokens.css`.
- Serif display type (Iowan Old Style / Palatino) for headings, system sans for the UI.
  Hairlines and layered shadows instead of heavy borders; motion stays around 120–160ms
  (the board flip, at 240ms, is the one exception).
- Avoids Unicode chess glyphs (pieces are the Cburnett SVGs only), saturated UI colors,
  and online or social features (chat, clocks).
- Wide screens show the move-history sidebar; narrow ones use the dialog.
