import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEngineAdapter, EngineBusyError } from "./engineAdapter";

type Listener = (event: unknown) => void;

/** Minimal `Worker` stand-in (mock Worker via `vi.stubGlobal`). */
class MockWorker {
  static instances: MockWorker[] = [];
  url: string;
  posted: string[] = [];
  terminated = false;
  private listeners: Record<string, Listener[]> = {
    message: [],
    error: [],
    messageerror: [],
  };

  constructor(url: string) {
    this.url = url;
    MockWorker.instances.push(this);
  }

  postMessage(data: string): void {
    this.posted.push(data);
  }

  addEventListener(type: string, listener: Listener): void {
    this.listeners[type].push(listener);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners[type] = this.listeners[type].filter((l) => l !== listener);
  }

  terminate(): void {
    this.terminated = true;
  }

  /** Simulates the worker posting a UCI line back to the main thread. */
  emitMessage(line: string): void {
    for (const listener of [...this.listeners.message]) {
      listener({ data: line });
    }
  }

  emitError(): void {
    for (const listener of [...this.listeners.error]) {
      listener({});
    }
  }
}

function latestWorker(): MockWorker {
  const worker = MockWorker.instances.at(-1);
  if (!worker) throw new Error("no MockWorker instance was created");
  return worker;
}

/** Drives a fresh adapter through init() and returns its worker, already handshaken. */
async function initializedAdapter() {
  const adapter = createEngineAdapter("/stockfish/mock.js");
  const initPromise = adapter.init();
  const worker = latestWorker();
  worker.emitMessage("id name Mock Stockfish");
  worker.emitMessage("uciok");
  worker.emitMessage("readyok");
  await initPromise;
  return { adapter, worker };
}

beforeEach(() => {
  MockWorker.instances = [];
  vi.stubGlobal("Worker", MockWorker);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("engineAdapter.init()", () => {
  it("completes the uci -> uciok -> isready -> readyok handshake", async () => {
    const adapter = createEngineAdapter("/stockfish/mock.js");
    const initPromise = adapter.init();
    const worker = latestWorker();

    expect(worker.posted).toEqual(["uci"]);
    worker.emitMessage("id name Mock Stockfish");
    expect(worker.posted).toEqual(["uci"]); // ignored, not uciok yet

    worker.emitMessage("uciok");
    expect(worker.posted).toEqual(["uci", "isready"]);

    worker.emitMessage("readyok");
    await expect(initPromise).resolves.toBeUndefined();
  });

  it("is idempotent: a second call reuses the same worker/handshake", async () => {
    const { adapter } = await initializedAdapter();
    await adapter.init();
    expect(MockWorker.instances).toHaveLength(1);
  });

  it("rejects and terminates the worker when init() times out", async () => {
    vi.useFakeTimers();
    const adapter = createEngineAdapter("/stockfish/mock.js");
    const initPromise = adapter.init();
    const worker = latestWorker();

    const assertion = expect(initPromise).rejects.toThrow(/timed out/);
    await vi.advanceTimersByTimeAsync(10_001);
    await assertion;
    expect(worker.terminated).toBe(true);
  });

  it("rejects when the worker fires an error event", async () => {
    const adapter = createEngineAdapter("/stockfish/mock.js");
    const initPromise = adapter.init();
    const worker = latestWorker();

    const assertion = expect(initPromise).rejects.toThrow();
    worker.emitError();
    await assertion;
    expect(worker.terminated).toBe(true);
  });
});

describe("engineAdapter.bestMove()", () => {
  it("sends UCI_LimitStrength/UCI_Elo/position/go for an elo-tier difficulty", async () => {
    const { adapter, worker } = await initializedAdapter();

    const movePromise = adapter.bestMove("8/8/8/8/8/8/8/8 w - - 0 1", "normal");
    await Promise.resolve();
    await Promise.resolve();

    expect(worker.posted).toContain(
      "setoption name UCI_LimitStrength value true",
    );
    expect(worker.posted).toContain("setoption name UCI_Elo value 2100");
    expect(worker.posted).toContain("position fen 8/8/8/8/8/8/8/8 w - - 0 1");
    expect(worker.posted).toContain("go movetime 700");

    worker.emitMessage("info depth 1 score cp 10");
    worker.emitMessage("bestmove e2e4 ponder e7e5");

    await expect(movePromise).resolves.toEqual({
      move: "e2e4",
      evaluation: { kind: "cp", value: 10 },
    });
  });

  it("sends UCI_LimitStrength false and Skill Level for a skill-tier difficulty", async () => {
    const { adapter, worker } = await initializedAdapter();

    const movePromise = adapter.bestMove("fen", "elite");
    await Promise.resolve();
    await Promise.resolve();

    expect(worker.posted).toContain(
      "setoption name UCI_LimitStrength value false",
    );
    expect(worker.posted).toContain("setoption name Skill Level value 20");
    expect(worker.posted).toContain("go movetime 2500");
    expect(
      worker.posted.some((cmd) => cmd.startsWith("setoption name UCI_Elo")),
    ).toBe(false);

    worker.emitMessage("bestmove e2e4");
    await expect(movePromise).resolves.toMatchObject({ move: "e2e4" });
  });

  it("resends UCI_LimitStrength on every search, never carrying it over between games", async () => {
    const { adapter, worker } = await initializedAdapter();

    const first = adapter.bestMove("fen1", "master"); // elo tier: LimitStrength true
    await Promise.resolve();
    await Promise.resolve();
    worker.emitMessage("bestmove e2e4");
    await first;

    const postedBeforeSecond = worker.posted.length;
    const second = adapter.bestMove("fen2", "beginner"); // skill tier: LimitStrength false
    await Promise.resolve();
    await Promise.resolve();

    const secondCommands = worker.posted.slice(postedBeforeSecond);
    expect(secondCommands).toContain(
      "setoption name UCI_LimitStrength value false",
    );
    expect(secondCommands).toContain("setoption name Skill Level value 0");

    worker.emitMessage("bestmove d2d4");
    await expect(second).resolves.toMatchObject({ move: "d2d4" });
  });

  it("normalizes score to White's perspective when Black is to move", async () => {
    const { adapter, worker } = await initializedAdapter();

    const movePromise = adapter.bestMove(
      "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1",
      "normal",
    );
    await Promise.resolve();
    await Promise.resolve();

    worker.emitMessage("info depth 10 score cp 40");
    worker.emitMessage("bestmove e7e5");

    await expect(movePromise).resolves.toEqual({
      move: "e7e5",
      evaluation: { kind: "cp", value: -40 },
    });
  });

  it("reports mateIn normalized to White's perspective", async () => {
    const { adapter, worker } = await initializedAdapter();

    const movePromise = adapter.bestMove(
      "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1",
      "normal",
    );
    await Promise.resolve();
    await Promise.resolve();

    worker.emitMessage("info depth 3 score mate 2");
    worker.emitMessage("bestmove d8h4");

    await expect(movePromise).resolves.toEqual({
      move: "d8h4",
      evaluation: { kind: "mate", value: -2 },
    });
  });

  it("resolves with a null evaluation when the engine never sent a score line", async () => {
    const { adapter, worker } = await initializedAdapter();

    const movePromise = adapter.bestMove("fen", "easy");
    await Promise.resolve();
    await Promise.resolve();
    worker.emitMessage("bestmove e2e4");

    await expect(movePromise).resolves.toEqual({
      move: "e2e4",
      evaluation: null,
    });
  });

  it("ignores upperbound/lowerbound lines, keeping the last exact score", async () => {
    const { adapter, worker } = await initializedAdapter();

    const movePromise = adapter.bestMove("fen", "easy");
    await Promise.resolve();
    await Promise.resolve();

    worker.emitMessage("info depth 8 score cp 35 pv e2e4");
    worker.emitMessage("info depth 9 score cp 120 upperbound");
    worker.emitMessage("bestmove e2e4");

    await expect(movePromise).resolves.toEqual({
      move: "e2e4",
      evaluation: { kind: "cp", value: 35 },
    });
  });

  it("rejects when the engine reports bestmove (none)", async () => {
    const { adapter, worker } = await initializedAdapter();

    const movePromise = adapter.bestMove("fen", "easy");
    await Promise.resolve();
    await Promise.resolve();
    worker.emitMessage("bestmove (none)");

    await expect(movePromise).rejects.toThrow(/no legal move/);
  });

  it("rejects (after sending stop) when no bestmove arrives before the timeout", async () => {
    vi.useFakeTimers();
    const adapter = createEngineAdapter("/stockfish/mock.js");
    const initPromise = adapter.init();
    const worker = latestWorker();
    worker.emitMessage("uciok");
    worker.emitMessage("readyok");
    await initPromise;

    const movePromise = adapter.bestMove("fen", "easy"); // easy: movetime 400ms
    const assertion = expect(movePromise).rejects.toThrow(/timed out/);
    await vi.advanceTimersByTimeAsync(400 + 5_000 + 1);
    await assertion;

    expect(worker.posted.at(-1)).toBe("stop");
  });

  it("stops and rejects (EngineBusyError) the previous in-flight call when a new one is issued", async () => {
    const { adapter, worker } = await initializedAdapter();

    const first = adapter.bestMove("fen1", "easy");
    await Promise.resolve();
    await Promise.resolve();
    expect(worker.posted).toContain("go movetime 400");

    const firstRejection =
      expect(first).rejects.toBeInstanceOf(EngineBusyError);
    const second = adapter.bestMove("fen2", "easy");

    expect(worker.posted.at(-1)).toBe("stop");
    await firstRejection;

    await Promise.resolve();
    await Promise.resolve();
    worker.emitMessage("bestmove d2d4");
    await expect(second).resolves.toMatchObject({ move: "d2d4" });
  });

  it("when called again during the handshake, rejects the first call (EngineBusyError) and runs only the newer search", async () => {
    const adapter = createEngineAdapter("/stockfish/mock.js");
    const first = adapter.bestMove("fen1", "easy");
    const firstRejection =
      expect(first).rejects.toBeInstanceOf(EngineBusyError);
    const second = adapter.bestMove("fen2", "easy");
    await firstRejection;

    const worker = latestWorker();
    worker.emitMessage("uciok");
    worker.emitMessage("readyok");
    await Promise.resolve();
    await Promise.resolve();

    expect(MockWorker.instances).toHaveLength(1);
    expect(worker.posted.filter((c) => c.startsWith("position"))).toEqual([
      "position fen fen2",
    ]);
    worker.emitMessage("bestmove d2d4");
    await expect(second).resolves.toMatchObject({ move: "d2d4" });
  });

  it("rejects when the handshake times out, and the next call starts a fresh worker", async () => {
    vi.useFakeTimers();
    const adapter = createEngineAdapter("/stockfish/mock.js");
    const failed = adapter.bestMove("fen", "easy");
    const stalled = latestWorker();
    const assertion = expect(failed).rejects.toThrow(/timed out/);
    await vi.advanceTimersByTimeAsync(10_001);
    await assertion;
    expect(stalled.terminated).toBe(true);

    const retry = adapter.bestMove("fen", "easy");
    const fresh = latestWorker();
    expect(fresh).not.toBe(stalled);
    fresh.emitMessage("uciok");
    fresh.emitMessage("readyok");
    await Promise.resolve();
    await Promise.resolve();
    fresh.emitMessage("bestmove e2e4");
    await expect(retry).resolves.toMatchObject({ move: "e2e4" });
  });

  it("rejects the pending call and terminates the worker when the worker crashes mid-search", async () => {
    const { adapter, worker } = await initializedAdapter();

    const movePromise = adapter.bestMove("fen", "easy");
    await Promise.resolve();
    await Promise.resolve();

    const assertion = expect(movePromise).rejects.toThrow();
    worker.emitError();
    await assertion;

    expect(worker.terminated).toBe(true);
  });
});

describe("engineAdapter.dispose()", () => {
  it("terminates the worker and rejects an in-flight bestMove()", async () => {
    const { adapter, worker } = await initializedAdapter();
    const movePromise = adapter.bestMove("fen", "easy");
    await Promise.resolve();
    await Promise.resolve();

    const assertion = expect(movePromise).rejects.toThrow(/disposed/);
    adapter.dispose();
    await assertion;

    expect(worker.terminated).toBe(true);
  });

  it("is safe to call when nothing was ever started", () => {
    const adapter = createEngineAdapter("/stockfish/mock.js");
    expect(() => adapter.dispose()).not.toThrow();
  });
});
