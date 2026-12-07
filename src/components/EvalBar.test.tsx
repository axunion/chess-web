import { cleanup, render, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import type { EngineEvaluation } from "../game/types";
import { EvalBar } from "./EvalBar";

afterEach(cleanup);

describe("EvalBar", () => {
  it("shows a signed pawn score inside the bar and labels it for assistive tech", () => {
    const { container } = render(() => (
      <EvalBar evaluation={{ kind: "cp", value: 50 }} flipped={false} />
    ));

    const bar = screen.getByRole("img", { name: "Evaluation: +0.5" });
    expect(bar.textContent).toBe("+0.5");
    expect(container.querySelector("[aria-hidden='true']")?.textContent).toBe(
      "+0.5",
    );
  });

  it("shows a forced mate as M<n>", () => {
    render(() => (
      <EvalBar evaluation={{ kind: "mate", value: 3 }} flipped={false} />
    ));

    expect(
      screen.getByRole("img", { name: "Evaluation: M3" }).textContent,
    ).toBe("M3");
  });

  it("sits at 50/50 with no score shown, and reads as pending, before the first evaluation", () => {
    const { container } = render(() => (
      <EvalBar evaluation={null} flipped={false} />
    ));

    const bar = screen.getByRole("img", { name: "Evaluation: pending" });
    expect(bar.textContent).toBe("");
    const fills = [
      ...container.querySelectorAll<HTMLElement>("[style*='flex-basis']"),
    ];
    expect(fills.map((el) => el.style.flexBasis)).toEqual(["50%", "50%"]);
  });

  it("shows the score once the first evaluation arrives", () => {
    const [evaluation, setEvaluation] = createSignal<EngineEvaluation | null>(
      null,
    );
    render(() => <EvalBar evaluation={evaluation()} flipped={false} />);

    setEvaluation({ kind: "cp", value: -30 });

    expect(
      screen.getByRole("img", { name: "Evaluation: -0.3" }).textContent,
    ).toBe("-0.3");
  });
});
