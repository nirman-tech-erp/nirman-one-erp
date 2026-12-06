import { describe, expect, it } from "vitest";
import {
  ScheduleError, computeSchedule, rollupProgress, slipDays, addDays,
} from "@erp/shared";

const START = "2026-08-01";

describe("schedule: forward pass", () => {
  it("chains finish-to-start, each task beginning the day after its predecessor", () => {
    const s = computeSchedule(
      [{ id: "a", durationDays: 5 }, { id: "b", durationDays: 3 }, { id: "c", durationDays: 2 }],
      [{ predecessorId: "a", successorId: "b" }, { predecessorId: "b", successorId: "c" }],
      START,
    );
    const by = Object.fromEntries(s.map((t) => [t.id, t]));
    expect(by.a).toMatchObject({ start: "2026-08-01", end: "2026-08-05" });
    expect(by.b).toMatchObject({ start: "2026-08-06", end: "2026-08-08" });
    expect(by.c).toMatchObject({ start: "2026-08-09", end: "2026-08-10" });
  });

  it("honours lag — curing time between pour and next lift", () => {
    const s = computeSchedule(
      [{ id: "pour", durationDays: 1 }, { id: "strike", durationDays: 2 }],
      [{ predecessorId: "pour", successorId: "strike", lagDays: 14 }],
      START,
    );
    const strike = s.find((t) => t.id === "strike")!;
    expect(strike.start).toBe("2026-08-16"); // pour ends 08-01, +1 day, +14 curing
  });

  it("starts independent tasks together", () => {
    const s = computeSchedule(
      [{ id: "x", durationDays: 4 }, { id: "y", durationDays: 9 }], [], START);
    expect(s.every((t) => t.start === START)).toBe(true);
  });
});

describe("schedule: critical path and float", () => {
  // a(5) → b(10) ┐
  //            → d(2)
  // a(5) → c(3) ┘
  const tasks = [
    { id: "a", durationDays: 5 }, { id: "b", durationDays: 10 },
    { id: "c", durationDays: 3 }, { id: "d", durationDays: 2 },
  ];
  const deps = [
    { predecessorId: "a", successorId: "b" }, { predecessorId: "a", successorId: "c" },
    { predecessorId: "b", successorId: "d" }, { predecessorId: "c", successorId: "d" },
  ];

  it("marks the longest chain critical and gives the short branch slack", () => {
    const by = Object.fromEntries(computeSchedule(tasks, deps, START).map((t) => [t.id, t]));
    expect(by.a.critical).toBe(true);
    expect(by.b.critical).toBe(true);
    expect(by.d.critical).toBe(true);
    expect(by.c.critical).toBe(false);
    expect(by.c.floatDays).toBe(7); // c can slip 7 days before it delays d
    expect(by.d.end).toBe("2026-08-17");
  });

  it("a delay on the slack branch does not move the finish; on the critical one it does", () => {
    const base = computeSchedule(tasks, deps, START);
    const finish = (r: typeof base) => r.reduce((x, y) => (x.end > y.end ? x : y)).end;

    const slower_c = computeSchedule(
      tasks.map((t) => (t.id === "c" ? { ...t, durationDays: 8 } : t)), deps, START);
    expect(finish(slower_c)).toBe(finish(base));

    const slower_b = computeSchedule(
      tasks.map((t) => (t.id === "b" ? { ...t, durationDays: 13 } : t)), deps, START);
    expect(finish(slower_b)).toBe(addDays(finish(base), 3));
  });
});

describe("schedule: safety", () => {
  it("refuses a dependency loop instead of hanging", () => {
    expect(() =>
      computeSchedule(
        [{ id: "a", durationDays: 1 }, { id: "b", durationDays: 1 }],
        [{ predecessorId: "a", successorId: "b" }, { predecessorId: "b", successorId: "a" }],
        START,
      ),
    ).toThrow(ScheduleError);
  });

  it("handles an empty plan", () => {
    expect(computeSchedule([], [], START)).toEqual([]);
  });
});

describe("progress and slip", () => {
  it("weights progress by duration, not task count", () => {
    // a 10-day task finished plus a 5-day task untouched is 66.67%, not 50%
    expect(rollupProgress([
      { id: "a", durationDays: 10, progressPct: 100 },
      { id: "b", durationDays: 5, progressPct: 0 },
    ])).toBeCloseTo(66.67, 1);
  });

  it("reports days late against the approved baseline", () => {
    expect(slipDays("2026-08-10", "2026-08-15")).toBe(5);
    expect(slipDays("2026-08-10", "2026-08-08")).toBe(-2); // ahead
    expect(slipDays(null, "2026-08-15")).toBeNull();       // no baseline set yet
  });
});
