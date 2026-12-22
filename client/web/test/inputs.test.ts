import { describe, expect, it } from "vitest";
import { formatClock, parseClock } from "../src/ui/NumberInput";
import { fromLocalInput, toLocalInput } from "../src/screens/EditWorkout";
import { defaultName } from "../src/data/drafts";
import { fromUnit, toUnit } from "../src/ui/units";

describe("durations", () => {
  it("reads m:ss, h:mm:ss and bare seconds", () => {
    expect(parseClock("1:30")).toBe(90);
    expect(parseClock("1:02:03")).toBe(3723);
    expect(parseClock("45")).toBe(45);
    expect(parseClock("")).toBeNull();
    expect(parseClock("1:75")).toBeNaN();
    expect(parseClock("abc")).toBeNaN();
  });

  it("shows them back", () => {
    expect(formatClock(90)).toBe("1:30");
    expect(formatClock(3723)).toBe("1:02:03");
  });
});

describe("dates", () => {
  it("round-trips datetime-local values", () => {
    const iso = new Date(2026, 11, 20, 18, 5).toISOString();
    expect(toLocalInput(iso)).toBe("2026-12-20T18:05");
    expect(fromLocalInput("2026-12-20T18:05")).toBe(iso);
    expect(fromLocalInput("")).toBe("");
  });

  it("names a workout by time of day", () => {
    expect(defaultName(new Date(2026, 0, 1, 7))).toBe("Morning workout");
    expect(defaultName(new Date(2026, 0, 1, 18))).toBe("Evening workout");
  });
});

describe("weight units", () => {
  it("stores kilograms and shows pounds that round-trip what was typed", () => {
    for (const lb of [2.5, 45, 135, 225, 315.5, 1000]) {
      expect(toUnit(fromUnit(lb, "lb"), "lb")).toBe(lb);
    }
    expect(fromUnit(225, "lb")).toBe(102.058);
    expect(toUnit(100, "lb")).toBe(220.46);
  });

  it("leaves kilograms, open values and invalid text alone", () => {
    expect(fromUnit(102.5, "kg")).toBe(102.5);
    expect(toUnit(102.5, "kg")).toBe(102.5);
    expect(fromUnit(null, "lb")).toBeNull();
    expect(fromUnit(Number.NaN, "lb")).toBeNaN();
  });
});
