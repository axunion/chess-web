# chess-web

Client-only chess app (no server, no multi-user state): SolidJS, chess.js, Stockfish (UCI),
@kobalte/core.

## Layer boundary

`src/game`, `src/engine`, `src/persistence` hold the core rules (chess move/state logic,
the Stockfish UCI adapter, localStorage persistence) and are easy to get subtly wrong.
Permanent rule:

- `src/components/` never imports chess.js, the engine adapter, or `localStorage`
  directly — only through `src/store` actions.
- `src/game/`, `src/engine/`, `src/persistence/` never import `solid-js`, and never
  import from each other — only `src/game/types.ts` may be shared across them.
- `src/game/chessGame.ts` never returns or exports a raw chess.js `Chess` instance —
  only plain serializable snapshots.

## Verification

- **Structural correctness** (game state transitions, persistence round-trips, engine
  adapter parsing): `pnpm test` (vitest) and `pnpm check` (biome + tsc).
- **Real-browser flows** vitest's happy-dom can't cover (a save surviving a page reload,
  a move played through real DOM events): `pnpm test:e2e` (Playwright, `e2e/`). First run
  needs `pnpm exec playwright install chromium`. No CI and no lefthook hook runs it, and
  each run pays a full `pnpm build && pnpm preview`, so run it by hand only
  when touching persistence, the board's move flow, or the engine integration.
- **Visual judgment** (board layout, piece rendering, dialog polish): no script judges
  this reliably. Look at `pnpm dev`.
- Persist a new e2e/regression test only for a durable flow worth protecting, ideally one
  with evidence it broke before — not for a one-off check.

## Product character

A casual chess game played by one person, or two sharing a device, with nothing to
sign in to. Calm and unhurried: "Walnut and maple. One move at a time."

- Direction is a dark salon: walnut and maple board, brass accent (`--accent`),
  espresso surfaces; tokens live in `src/theme/tokens.css`.
- Serif display type (Iowan Old Style / Palatino) for headings, system sans for the UI.
  Hairlines and layered shadows instead of heavy borders; motion stays around 120–160ms.
- Avoids Unicode chess glyphs (pieces are the Cburnett SVGs only), saturated UI colors,
  and online or social features (chat, clocks).
- Wide screens show the move-history sidebar; narrow ones use the dialog.
