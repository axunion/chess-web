import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BestMoveResult, EngineAdapter } from "../engine/engineAdapter";
import type { Difficulty, EngineEvaluation } from "../game/types";
import { STORAGE_KEY } from "../persistence/schema";
import { saveGame } from "../persistence/storage";
import { createGameStore } from "./gameStore";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Waits long enough for any pending microtask chains in the store to settle. */
function flushAsync(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * A controllable `EngineAdapter` double: `init()`
 * and `bestMove()` stay pending until the test explicitly resolves/rejects
 * them, and every call is recorded for assertions.
 */
function createControllableEngine() {
  let initDeferred = createDeferred<void>();
  let initSettledOk = false;
  let bestMoveDeferred: Deferred<BestMoveResult> | null = null;

  const bestMoveCalls: { fen: string; difficulty: Difficulty }[] = [];
  let initCallCount = 0;
  let disposeCallCount = 0;

  const adapter: EngineAdapter = {
    init: () => {
      initCallCount += 1;
      return initSettledOk ? Promise.resolve() : initDeferred.promise;
    },
    bestMove: (fen, difficulty) => {
      bestMoveCalls.push({ fen, difficulty });
      bestMoveDeferred = createDeferred<BestMoveResult>();
      return bestMoveDeferred.promise;
    },
    dispose: () => {
      disposeCallCount += 1;
    },
  };

  return {
    adapter,
    bestMoveCalls,
    get initCallCount() {
      return initCallCount;
    },
    get disposeCallCount() {
      return disposeCallCount;
    },
    resolveInit(): void {
      initSettledOk = true;
      initDeferred.resolve();
    },
    rejectInit(err: unknown): void {
      initDeferred.reject(err);
      initDeferred = createDeferred<void>(); // fresh deferred for a future retry
    },
    resolveBestMove(
      uci: string,
      evalCp: number | null = null,
      mateIn: number | null = null,
    ): void {
      const evaluation: EngineEvaluation | null =
        mateIn !== null
          ? { kind: "mate", value: mateIn }
          : evalCp !== null
            ? { kind: "cp", value: evalCp }
            : null;
      bestMoveDeferred?.resolve({ move: uci, evaluation });
    },
    rejectBestMove(err: unknown): void {
      bestMoveDeferred?.reject(err);
    },
  };
}

describe("gameStore (CPU)", () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    localStorage.clear();
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    warn.mockRestore();
  });

  it("thinks and auto-applies the engine's move after the human's move", async () => {
    const engine = createControllableEngine();
    const store = createGameStore(() => engine.adapter);
    store.newGame({ mode: "cpu", difficulty: "normal", playerColor: "w" });
    engine.resolveInit();
    await flushAsync();
    expect(store.state.engine).toBe("ready");

    store.tapSquare("e2");
    store.tapSquare("e4");
    await flushAsync();

    expect(store.state.engine).toBe("thinking");
    expect(engine.bestMoveCalls.at(-1)).toEqual({
      fen: store.state.fen,
      difficulty: "normal",
    });

    engine.resolveBestMove("e7e5", 24, null);
    await flushAsync();

    expect(store.state.history.map((e) => e.san)).toEqual(["e4", "e5"]);
    expect(store.state.turn).toBe("w");
    expect(store.state.engine).toBe("ready");
    expect(store.state.evaluation).toEqual({ kind: "cp", value: 24 });
  });

  it("clears evaluation as soon as the human moves, before the engine's reply arrives", async () => {
    const engine = createControllableEngine();
    const store = createGameStore(() => engine.adapter);
    store.newGame({ mode: "cpu", difficulty: "normal", playerColor: "w" });
    engine.resolveInit();
    await flushAsync();

    store.tapSquare("e2");
    store.tapSquare("e4");
    await flushAsync();
    engine.resolveBestMove("e7e5", 24, null);
    await flushAsync();
    expect(store.state.evaluation).toEqual({ kind: "cp", value: 24 });

    store.tapSquare("g1");
    store.tapSquare("f3");
    await flushAsync();

    // The engine hasn't replied yet, but the old evaluation described the
    // pre-Nf3 position and must not linger on screen.
    expect(store.state.engine).toBe("thinking");
    expect(store.state.evaluation).toBeNull();
  });

  it("clears evaluation when the human's move ends the game (checkmate), not just when it hands the turn to the engine", async () => {
    const engine = createControllableEngine();
    const store = createGameStore(() => engine.adapter);
    // Human plays black so the engine (white) can blunder into Fool's mate:
    // 1. f3 e5 2. g4 Qh4#.
    store.newGame({ mode: "cpu", difficulty: "normal", playerColor: "b" });
    engine.resolveInit();
    await flushAsync();
    engine.resolveBestMove("f2f3", 0, null);
    await flushAsync();

    store.tapSquare("e7");
    store.tapSquare("e5");
    await flushAsync();
    engine.resolveBestMove("g2g4", -15, null);
    await flushAsync();
    expect(store.state.evaluation).toEqual({ kind: "cp", value: -15 });

    store.tapSquare("d8");
    store.tapSquare("h4"); // Qh4# — delivered by the human, ends the game
    await flushAsync();

    expect(store.state.status.kind).toBe("checkmate");
    // The engine never re-evaluates this position (the game is over), so
    // the pre-Qh4# evaluation must not linger behind GameOverModal.
    expect(store.state.evaluation).toBeNull();
  });

  it("keeps evaluation null throughout a pvp game", async () => {
    const engine = createControllableEngine();
    const store = createGameStore(() => engine.adapter);
    store.newGame({ mode: "pvp", difficulty: "normal", playerColor: "w" });

    store.tapSquare("e2");
    store.tapSquare("e4");

    expect(store.state.evaluation).toBeNull();
  });

  it("warms up the engine immediately and moves first when the CPU plays white", async () => {
    const engine = createControllableEngine();
    const store = createGameStore(() => engine.adapter);
    store.newGame({ mode: "cpu", difficulty: "easy", playerColor: "b" });

    expect(store.state.engine).toBe("loading");
    engine.resolveInit();
    await flushAsync();

    expect(engine.bestMoveCalls).toHaveLength(1);
    expect(store.state.engine).toBe("thinking");

    engine.resolveBestMove("e2e4");
    await flushAsync();

    expect(store.state.history.map((e) => e.san)).toEqual(["e4"]);
    expect(store.state.turn).toBe("b");
  });

  describe("input lock while the CPU is involved", () => {
    it("ignores tapSquare while engine is thinking", async () => {
      const engine = createControllableEngine();
      const store = createGameStore(() => engine.adapter);
      store.newGame({ mode: "cpu", difficulty: "normal", playerColor: "w" });
      engine.resolveInit();
      await flushAsync();

      store.tapSquare("e2");
      store.tapSquare("e4");
      await flushAsync();
      expect(store.state.engine).toBe("thinking");

      store.tapSquare("d2"); // human's own pawn — would otherwise be selectable
      expect(store.state.selected).toBeNull();
    });

    it("accepts the human's first move while the engine is still warming up", async () => {
      const engine = createControllableEngine();
      const store = createGameStore(() => engine.adapter);
      store.newGame({ mode: "cpu", difficulty: "normal", playerColor: "w" });
      expect(store.state.engine).toBe("loading"); // init() still pending

      store.tapSquare("e2");
      store.tapSquare("e4");
      expect(store.state.history.map((e) => e.san)).toEqual(["e4"]);

      engine.resolveInit();
      await flushAsync();

      expect(store.state.engine).toBe("thinking");
      expect(engine.bestMoveCalls).toHaveLength(1);
      expect(engine.bestMoveCalls[0].fen).toBe(store.state.fen);
    });

    it("lands in error on the CPU's turn when warm-up fails after the human moved, and retry requests the reply", async () => {
      const engine = createControllableEngine();
      const store = createGameStore(() => engine.adapter);
      store.newGame({ mode: "cpu", difficulty: "normal", playerColor: "w" });
      store.tapSquare("e2");
      store.tapSquare("e4");

      engine.rejectInit(new Error("wasm failed"));
      await flushAsync();
      expect(store.state.engine).toBe("error");
      expect(store.state.turn).toBe("b");

      store.retryEngine();
      engine.resolveInit();
      await flushAsync();
      expect(engine.bestMoveCalls).toHaveLength(1);
      expect(engine.bestMoveCalls[0].fen).toBe(store.state.fen);
    });

    it("ignores tapSquare when it isn't the human's turn yet (engine not ready)", async () => {
      const engine = createControllableEngine();
      const store = createGameStore(() => engine.adapter);
      store.newGame({ mode: "cpu", difficulty: "normal", playerColor: "b" });
      // init() still pending -> engine stays "loading", it's white's (CPU's) turn.

      store.tapSquare("e7"); // black pawn, would be selectable once it's black's turn
      expect(store.state.selected).toBeNull();
    });
  });

  describe("generation management", () => {
    it("discards a bestmove response that resolves after newGame() replaced the game", async () => {
      const engine = createControllableEngine();
      const store = createGameStore(() => engine.adapter);
      store.newGame({ mode: "cpu", difficulty: "normal", playerColor: "b" });
      engine.resolveInit();
      await flushAsync();
      expect(engine.bestMoveCalls).toHaveLength(1);

      // A new game starts before the CPU's first move resolves.
      store.newGame({ mode: "pvp", difficulty: "normal", playerColor: "w" });

      // The stale response for the abandoned CPU game now arrives.
      engine.resolveBestMove("e2e4");
      await flushAsync();

      expect(store.state.config.mode).toBe("pvp");
      expect(store.state.history).toHaveLength(0);
      expect(store.state.turn).toBe("w");
    });

    it("discards a bestmove response that resolves after the human resigned", async () => {
      const engine = createControllableEngine();
      const store = createGameStore(() => engine.adapter);
      store.newGame({ mode: "cpu", difficulty: "normal", playerColor: "w" });
      engine.resolveInit();
      await flushAsync();

      store.tapSquare("e2");
      store.tapSquare("e4");
      await flushAsync();
      expect(store.state.engine).toBe("thinking");

      store.resign("w");
      engine.resolveBestMove("e7e5");
      await flushAsync();

      expect(store.state.status).toEqual({ kind: "resigned", winner: "b" });
      expect(store.state.history.map((e) => e.san)).toEqual(["e4"]); // CPU's reply was not applied
      // engine must not stay stuck at "thinking" after the discard.
      expect(store.state.engine).toBe("ready");
    });

    it("does not resurrect the save when a bestmove response resolves after abandonGame()", async () => {
      const engine = createControllableEngine();
      const store = createGameStore(() => engine.adapter);
      store.newGame({ mode: "cpu", difficulty: "normal", playerColor: "w" });
      engine.resolveInit();
      await flushAsync();

      store.tapSquare("e2");
      store.tapSquare("e4");
      await flushAsync();
      expect(store.state.engine).toBe("thinking");

      store.abandonGame();
      // The stale response for the abandoned game now arrives.
      engine.resolveBestMove("e7e5");
      await flushAsync();

      expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
      expect(engine.disposeCallCount).toBe(1);
    });

    it("resets engine to ready (not error) when a bestMove() rejection arrives after the human resigned", async () => {
      const engine = createControllableEngine();
      const store = createGameStore(() => engine.adapter);
      store.newGame({ mode: "cpu", difficulty: "normal", playerColor: "w" });
      engine.resolveInit();
      await flushAsync();

      store.tapSquare("e2");
      store.tapSquare("e4");
      await flushAsync();
      expect(store.state.engine).toBe("thinking");

      store.resign("w");
      engine.rejectBestMove(new Error("timed out"));
      await flushAsync();

      expect(store.state.status).toEqual({ kind: "resigned", winner: "b" });
      expect(store.state.engine).toBe("ready");
      expect(warn).not.toHaveBeenCalled();
    });
  });

  describe("error handling and retry", () => {
    it("sets engine=error when bestMove() rejects, and retryEngine() resumes the CPU's turn", async () => {
      const engine = createControllableEngine();
      const store = createGameStore(() => engine.adapter);
      store.newGame({ mode: "cpu", difficulty: "normal", playerColor: "w" });
      engine.resolveInit();
      await flushAsync();

      store.tapSquare("e2");
      store.tapSquare("e4");
      await flushAsync();
      expect(store.state.engine).toBe("thinking");

      engine.rejectBestMove(new Error("engine crashed"));
      await flushAsync();
      expect(store.state.engine).toBe("error");
      expect(warn).toHaveBeenCalled();

      // Still locked (it's the CPU's turn) — tapping does nothing.
      store.tapSquare("d2");
      expect(store.state.selected).toBeNull();

      store.retryEngine();
      await flushAsync();
      expect(store.state.engine).toBe("thinking");
      expect(engine.bestMoveCalls).toHaveLength(2);

      engine.resolveBestMove("e7e5");
      await flushAsync();
      expect(store.state.history.map((e) => e.san)).toEqual(["e4", "e5"]);
      expect(store.state.engine).toBe("ready");
    });

    it("sets engine=error when init() rejects", async () => {
      const engine = createControllableEngine();
      const store = createGameStore(() => engine.adapter);
      store.newGame({ mode: "cpu", difficulty: "normal", playerColor: "b" });

      engine.rejectInit(new Error("404: worker script not found"));
      await flushAsync();

      expect(store.state.engine).toBe("error");
      expect(warn).toHaveBeenCalled();
    });

    it("retryEngine() is a no-op unless engine is in the error state", () => {
      const engine = createControllableEngine();
      const store = createGameStore(() => engine.adapter);
      store.newGame({ mode: "pvp", difficulty: "normal", playerColor: "w" });

      store.retryEngine();

      expect(store.state.engine).toBe("off");
      expect(engine.initCallCount).toBe(0);
    });
  });

  describe("mode switching", () => {
    it("disposes the engine when switching from cpu to pvp", () => {
      const engine = createControllableEngine();
      const store = createGameStore(() => engine.adapter);
      store.newGame({ mode: "cpu", difficulty: "normal", playerColor: "w" });
      engine.resolveInit();

      store.newGame({ mode: "pvp", difficulty: "normal", playerColor: "w" });

      expect(engine.disposeCallCount).toBe(1);
      expect(store.state.engine).toBe("off");
    });
  });

  describe("undo", () => {
    it("takes back both the human's move and the engine's reply, landing back on the human's turn", async () => {
      const engine = createControllableEngine();
      const store = createGameStore(() => engine.adapter);
      store.newGame({ mode: "cpu", difficulty: "normal", playerColor: "w" });
      engine.resolveInit();
      await flushAsync();

      store.tapSquare("e2");
      store.tapSquare("e4");
      await flushAsync();
      engine.resolveBestMove("e7e5", 18, null);
      await flushAsync();
      expect(store.state.history).toHaveLength(2);
      expect(store.state.evaluation).not.toBeNull();

      store.undo();

      expect(store.state.history).toHaveLength(0);
      expect(store.state.turn).toBe("w");
      // No new engine request — undo landed back on the human's own turn.
      expect(engine.bestMoveCalls).toHaveLength(1);
      // Undo must not leave the previous move's evaluation on screen.
      expect(store.state.evaluation).toBeNull();
    });

    it("is a no-op while the engine is thinking or loading", async () => {
      const engine = createControllableEngine();
      const store = createGameStore(() => engine.adapter);
      store.newGame({ mode: "cpu", difficulty: "normal", playerColor: "w" });
      engine.resolveInit();
      await flushAsync();

      store.tapSquare("e2");
      store.tapSquare("e4");
      await flushAsync();
      expect(store.state.engine).toBe("thinking");

      store.undo();

      expect(store.state.history).toHaveLength(1);
    });

    it("takes back only the human's move when the engine errored before replying", async () => {
      const engine = createControllableEngine();
      const store = createGameStore(() => engine.adapter);
      store.newGame({ mode: "cpu", difficulty: "normal", playerColor: "w" });
      engine.resolveInit();
      await flushAsync();

      store.tapSquare("e2");
      store.tapSquare("e4");
      await flushAsync();
      engine.rejectBestMove(new Error("engine crashed"));
      await flushAsync();
      expect(store.state.engine).toBe("error");

      store.undo();

      expect(store.state.history).toHaveLength(0);
      expect(store.state.turn).toBe("w");
      // A stale "error" must not survive undo — the human can move right
      // away, but EngineStatus would otherwise keep showing the error/Retry
      // banner over a perfectly playable position.
      expect(store.state.engine).toBe("off");
    });

    it("regression: re-requests the engine's move after undoing a cpu-plays-first opening move, instead of stalling", async () => {
      const engine = createControllableEngine();
      const store = createGameStore(() => engine.adapter);
      store.newGame({ mode: "cpu", difficulty: "normal", playerColor: "b" });
      engine.resolveInit();
      await flushAsync();
      engine.resolveBestMove("e2e4");
      await flushAsync();
      expect(store.state.history).toHaveLength(1);
      expect(store.state.turn).toBe("b");

      store.undo();
      await flushAsync();

      expect(store.state.history).toHaveLength(0);
      expect(store.state.turn).toBe("w");
      // The engine must be re-requested for its (now-empty-board) move, not
      // left idle with the human permanently unable to act.
      expect(store.state.engine).toBe("thinking");
      expect(engine.bestMoveCalls).toHaveLength(2);
    });
  });

  describe("boot() with a saved cpu-mode game", () => {
    it("resumes engine thinking on boot() when restored mid-CPU-turn, and applies the CPU's move once bestMove() resolves", async () => {
      // Human (white) played e4; it's the CPU's (black's) turn — as if the
      // page was reloaded while the CPU was mid-think.
      saveGame({
        version: 1,
        savedAt: new Date().toISOString(),
        config: { mode: "cpu", difficulty: "normal", playerColor: "w" },
        pgn: "1. e4",
      });

      const engine = createControllableEngine();
      const store = createGameStore(() => engine.adapter);
      const restored = store.boot();

      expect(restored).toBe(true);
      expect(store.state.turn).toBe("b");
      expect(store.state.engine).toBe("loading");

      engine.resolveInit();
      await flushAsync();
      expect(store.state.engine).toBe("thinking");
      expect(engine.bestMoveCalls).toEqual([
        { fen: store.state.fen, difficulty: "normal" },
      ]);

      engine.resolveBestMove("e7e5");
      await flushAsync();

      expect(store.state.history.map((e) => e.san)).toEqual(["e4", "e5"]);
      expect(store.state.turn).toBe("w");
      expect(store.state.engine).toBe("ready");
    });
  });
});
