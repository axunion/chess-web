import { describe, expect, it } from "vitest";
import { formatGameResult } from "./gameResultText";

describe("formatGameResult", () => {
  it("names the winner of a checkmate", () => {
    expect(formatGameResult({ kind: "checkmate", winner: "w" })).toBe(
      "Checkmate — White wins",
    );
    expect(formatGameResult({ kind: "checkmate", winner: "b" })).toBe(
      "Checkmate — Black wins",
    );
  });

  it("reports stalemate as a draw", () => {
    expect(formatGameResult({ kind: "stalemate" })).toBe("Draw — Stalemate");
  });

  it("names the reason for every kind of draw", () => {
    expect(formatGameResult({ kind: "draw", reason: "threefold" })).toBe(
      "Draw — Threefold repetition",
    );
    expect(formatGameResult({ kind: "draw", reason: "insufficient" })).toBe(
      "Draw — Insufficient material",
    );
    expect(formatGameResult({ kind: "draw", reason: "fifty-move" })).toBe(
      "Draw — Fifty-move rule",
    );
    expect(formatGameResult({ kind: "draw", reason: "agreement" })).toBe(
      "Draw — Agreement",
    );
  });

  it("names the side that resigned and the side that wins", () => {
    expect(formatGameResult({ kind: "resigned", winner: "w" })).toBe(
      "Black resigns — White wins",
    );
    expect(formatGameResult({ kind: "resigned", winner: "b" })).toBe(
      "White resigns — Black wins",
    );
  });

  it("is empty while the game is still being played", () => {
    expect(formatGameResult({ kind: "playing", check: false })).toBe("");
  });
});
