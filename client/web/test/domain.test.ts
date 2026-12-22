import { describe, expect, it } from "vitest";
import type { WorkoutPayload } from "@workout-tracker/sync-core";
import { blankSet, byFolder, fillForDone, formatDuration, humanize, onlyDoneSets, validateExercise, validateRoutine, validateWorkout, volumeKg } from "../src/domain";

const EX = "e1";
function workout(sets: Partial<WorkoutPayload["exercises"][number]["sets"][number]>[]): WorkoutPayload {
  return {
    name: "Push",
    notes: "",
    routine_id: null,
    performed_at: "2026-12-20T10:00:00Z",
    ended_at: "2026-12-20T11:00:00Z",
    time_zone: "UTC",
    exercises: [
      {
        exercise_id: EX,
        superset_group: null,
        notes: "",
        sets: sets.map((s, i) => ({ ...blankSet("weight_reps", `s${i}`), ...s })),
      },
    ],
  };
}

describe("validateWorkout", () => {
  const types = () => "weight_reps" as const;

  it("accepts a valid workout", () => {
    expect(validateWorkout(workout([{ weight_kg: 100, reps: 5, rpe: 8.5 }]), types)).toEqual({});
  });

  it("requires the fields the exercise type records, like the server", () => {
    expect(validateWorkout(workout([{ weight_kg: null, reps: 5 }]), types)).toEqual({ "/exercises/0/sets/0/weight_kg": "Required" });
  });

  it("checks ranges, decimals and RPE steps", () => {
    const errors = validateWorkout(workout([{ weight_kg: 2001, reps: 1.5, rpe: 8.2 }]), types);
    expect(errors).toEqual({
      "/exercises/0/sets/0/weight_kg": "Must be from 0 to 2000 kg (4409 lb)",
      "/exercises/0/sets/0/reps": "Must be a whole number",
      "/exercises/0/sets/0/rpe": "RPE is 6 to 10 in steps of 0.5",
    });
    expect(validateWorkout(workout([{ weight_kg: 100.1234, reps: 5 }]), types)).toEqual({
      "/exercises/0/sets/0/weight_kg": "At most 3 decimal places",
    });
  });

  it("checks the name and times", () => {
    const bad = { ...workout([]), name: " ", ended_at: "2026-12-20T09:00:00Z" };
    expect(validateWorkout(bad, types)).toMatchObject({ "/name": expect.any(String), "/ended_at": "Must not be before the start" });
    const long = { ...workout([]), ended_at: "2026-12-21T10:00:01Z" };
    expect(validateWorkout(long, types)).toEqual({ "/ended_at": "Must be within 24 hours of the start" });
  });
});

describe("onlyDoneSets", () => {
  it("keeps the sets ticked done, then drops exercises left with none", () => {
    const w = workout([{ weight_kg: 100, reps: 5 }, { weight_kg: 100, reps: 5 }]);
    w.exercises.push({ exercise_id: "e2", superset_group: null, notes: "", sets: [blankSet("duration", "p1")] });
    const out = onlyDoneSets(w, new Set(["s1"]));
    expect(out.skipped).toBe(2);
    expect(out.workout.exercises.map((e) => e.sets.map((s) => s.id))).toEqual([["s1"]]);
  });
});

describe("fillForDone", () => {
  it("fills open values from last time, and leaves set ones alone", () => {
    const set = { ...blankSet("weight_reps", "s0"), reps: 8 };
    const last = { set_type: "normal" as const, weight_kg: 60, reps: 10, duration_seconds: null, distance_m: null };
    expect(fillForDone(set, "weight_reps", last)).toMatchObject({ weight_kg: 60, reps: 8 });
    expect(fillForDone(set, "weight_reps")).toMatchObject({ weight_kg: null, reps: 8 });
  });

  it("counts an open bodyweight extra as 0 kg", () => {
    expect(fillForDone({ ...blankSet("weighted_bodyweight", "s0"), reps: 8 }, "weighted_bodyweight").weight_kg).toBe(0);
    expect(fillForDone({ ...blankSet("weight_reps", "s0"), reps: 8 }, "weight_reps").weight_kg).toBeNull();
  });
});

describe("validateRoutine", () => {
  const set = { set_type: "normal" as const, weight_kg: null, reps: null, duration_seconds: null, distance_m: null };
  it("allows open planned values but checks ranges and rest, like the server", () => {
    const ok = { name: "Legs", notes: "", exercises: [{ exercise_id: EX, superset_group: null, rest_seconds: 90, notes: "", planned_sets: [set] }] };
    expect(validateRoutine(ok)).toEqual({});
    const bad = { ...ok, name: " Legs", exercises: [{ ...ok.exercises[0]!, rest_seconds: 4000, planned_sets: [{ ...set, reps: 0 }] }] };
    expect(validateRoutine(bad)).toEqual({
      "/name": "Name can't start or end with a space",
      "/exercises/0/rest_seconds": "Rest is 0:00 to 60:00",
      "/exercises/0/planned_sets/0/reps": "Must be from 1 to 9999",
    });
  });
});

describe("helpers", () => {
  it("validates exercise names", () => {
    expect(validateExercise({ name: "", exercise_type: "reps_only", equipment: "none", primary_muscle: "chest" })).toEqual({ "/name": "Name is required" });
  });

  it("totals volume over working sets", () => {
    expect(volumeKg(workout([{ weight_kg: 100, reps: 5 }, { weight_kg: 60, reps: 10, set_type: "warmup" }, { weight_kg: 102.5, reps: 3 }]))).toBe(807.5);
  });

  it("formats durations", () => {
    expect(formatDuration(3725)).toBe("1h 2m");
    expect(formatDuration(95)).toBe("1m 35s");
    expect(formatDuration(1500)).toBe("25m");
    expect(formatDuration(42)).toBe("42s");
  });

  it("copies only the fields the new type records", () => {
    const set = blankSet("duration", "x", { set_type: "normal", weight_kg: 50, reps: 5, duration_seconds: 60, distance_m: null });
    expect(set).toMatchObject({ weight_kg: null, reps: null, duration_seconds: 60 });
    expect(humanize("upper_back")).toBe("Upper back");
  });
});

describe("pagesHeaders", () => {
  it("lets the page reach only itself and the API", async () => {
    const { pagesHeaders } = await import("../headers");
    expect(pagesHeaders("https://api.example.test/")).toContain("connect-src 'self' https://api.example.test;");
    expect(pagesHeaders(undefined)).toContain("connect-src 'self';");
    expect(() => pagesHeaders("http://api.example.test")).toThrow(/must be https/);
  });
});

describe("byFolder", () => {
  const r = (name: string, folder?: string | null) => ({ data: { name, notes: "", exercises: [], ...(folder === undefined ? {} : { folder }) } });

  it("lists my routines first, then folders by name", () => {
    const groups = byFolder([r("A", "Default routines"), r("B"), r("C", null), r("D", "Arms")]);
    expect(groups.map((g) => [g.folder, g.routines.map((x) => x.data.name)])).toEqual([
      ["My routines", ["B", "C"]],
      ["Arms", ["D"]],
      ["Default routines", ["A"]],
    ]);
  });

  it("leaves out an empty My routines when there are folders", () => {
    expect(byFolder([r("A", "Default routines")]).map((g) => g.folder)).toEqual(["Default routines"]);
  });
});
