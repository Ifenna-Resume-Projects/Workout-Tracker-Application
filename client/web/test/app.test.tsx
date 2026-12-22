import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";

/** The API, enough for these screens: auth, catalog, and an empty sync server. */
function fakeApi() {
  const pushed: { mutation_id: string; entity: string; op: string; payload?: unknown }[] = [];
  /** Answers one mutation instead of applying it. Return undefined to apply it. */
  const override: { result?: (m: { mutation_id: string; entity: string; entity_id: string; payload?: unknown }) => unknown } = {};
  const handler = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    if (url.endsWith("/api/v1/auth/register") || url.endsWith("/api/v1/auth/login")) {
      return json(url.endsWith("register") ? 201 : 200, {
        user_id: "u1",
        token_type: "Bearer",
        access_token: "access",
        expires_in: 900,
        refresh_token: "refresh",
        refresh_expires_in: 5_184_000,
      });
    }
    if (url.endsWith("/api/v1/catalog/exercises")) {
      return json(200, { exercises: [{ id: "b1", name: "Bench Press (Barbell)", exercise_type: "weight_reps", equipment: "barbell", primary_muscle: "chest" }] });
    }
    if (url.endsWith("/api/v1/health")) return json(200, { status: "UP" });
    if (url.includes("/api/v1/sync/changes")) return json(200, { changes: [], cursor: 0, has_more: false, server_time: "" });
    if (url.endsWith("/api/v1/sync/mutations")) {
      const body = JSON.parse(String(init?.body)) as { mutations: (typeof pushed[number] & { entity_id: string })[] };
      pushed.push(...body.mutations);
      return json(200, {
        results: body.mutations.map((m) => override.result?.(m) ?? { mutation_id: m.mutation_id, status: "APPLIED", entity_version: 1 }),
        server_time: "",
      });
    }
    return json(404, { title: "Not found" });
  });
  return { handler, pushed, override };
}

describe("App", () => {
  let api: ReturnType<typeof fakeApi>;
  beforeEach(() => {
    api = fakeApi();
    vi.stubGlobal("fetch", api.handler);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("signs up, shows an empty history, and adds a custom exercise that syncs", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Create an account" }));
    await user.type(screen.getByLabelText("Name"), "Sam");
    await user.type(screen.getByLabelText("Email"), "sam@example.com");
    await user.type(screen.getByLabelText(/^Password/), "correct horse");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(await screen.findByText("No workouts yet.")).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("wt.user")!)).toEqual({ userId: "u1", email: "sam@example.com" });

    await user.click(screen.getByRole("link", { name: "Exercises" }));
    expect(await screen.findByText("Bench Press (Barbell)")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "New exercise" }));
    const form = screen.getByRole("heading", { name: "New exercise" }).closest("form")!;
    await user.click(within(form).getByRole("button", { name: "Save" }));
    expect(within(form).getByText("Name is required")).toBeTruthy();
    await user.type(within(form).getByLabelText("Name"), "Landmine Press");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Landmine Press")).toBeTruthy();
    // AutoSync sends it 2 seconds after the change.
    await waitFor(() => expect(api.pushed).toHaveLength(1), { timeout: 4000 });
    expect(api.pushed[0]).toMatchObject({ entity: "exercise", op: "create", payload: { name: "Landmine Press" } });
    await waitFor(() => expect(screen.getByRole("button", { name: /Synced/ })).toBeTruthy());
  });

  it("shows the server's message when sign-in fails", async () => {
    api.handler.mockImplementationOnce(async () =>
      new Response(JSON.stringify({ title: "Invalid credentials", detail: "Wrong email or password, or the session has ended." }), { status: 401 }),
    );
    const user = userEvent.setup();
    render(<App />);
    await user.type(screen.getByLabelText("Email"), "sam@example.com");
    await user.type(screen.getByLabelText(/^Password/), "wrong-password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Wrong email or password, or the session has ended.");
  });

  async function signUp(user: ReturnType<typeof userEvent.setup>) {
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Create an account" }));
    await user.type(screen.getByLabelText("Name"), "Sam");
    await user.type(screen.getByLabelText("Email"), "sam@example.com");
    await user.type(screen.getByLabelText(/^Password/), "correct horse");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    await screen.findByText("No workouts yet.");
  }

  it("logs a workout: picks an exercise, fills sets, catches a mistake, finishes and syncs", async () => {
    Object.defineProperty(window, "confirm", { value: vi.fn(() => true), configurable: true });
    const user = userEvent.setup();
    await signUp(user);

    await user.click(screen.getByRole("button", { name: "Start workout" }));
    expect(await screen.findByText("In progress")).toBeTruthy();
    // The draft survives a reload.
    expect(JSON.parse(localStorage.getItem("wt.draft.u1")!).data.exercises).toEqual([]);

    await user.click(screen.getByRole("button", { name: "+ Add exercises" }));
    const picker = await screen.findByRole("dialog", { name: "Add exercises" });
    await user.click(within(picker).getByRole("button", { name: /Bench Press \(Barbell\)/ }));
    await user.click(within(picker).getByRole("button", { name: "Add 1 exercise" }));

    const card = screen.getByRole("region", { name: "Bench Press (Barbell)" });
    await user.type(within(card).getByLabelText("Set 1 kg"), "100");
    await user.type(within(card).getByLabelText("Set 1 Reps"), "5");
    await user.click(within(card).getByRole("button", { name: "+ Add set" }));
    // A new set starts as a copy of the last one.
    expect((within(card).getByLabelText("Set 2 kg") as HTMLInputElement).value).toBe("100");
    const reps2 = within(card).getByLabelText("Set 2 Reps");
    await user.clear(reps2);
    await user.type(reps2, "2.5");

    // Nothing is saved until a set is ticked done.
    await user.click(screen.getByRole("button", { name: "Finish" }));
    expect(await screen.findByText("Tick ✓ on at least one set first")).toBeTruthy();

    // Ticking a set logs it and starts the rest timer (90 s without a routine).
    await user.click(within(card).getByRole("button", { name: "Set 1 done" }));
    expect(within(card).getByRole("button", { name: "Set 1 done" }).getAttribute("aria-pressed")).toBe("true");
    const timer = screen.getByRole("timer", { name: "Rest timer" });
    expect(timer.textContent).toMatch(/1:(30|29)/);
    await user.click(within(timer).getByRole("button", { name: "Skip" }));
    expect(screen.queryByRole("timer")).toBeNull();

    // A set with a mistake can't be ticked.
    await user.click(within(card).getByRole("button", { name: "Set 2 done" }));
    expect(await screen.findByText("Set 2, reps: Must be a whole number")).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Set 2 done" }).getAttribute("aria-pressed")).toBe("false");
    expect(api.pushed).toHaveLength(0);

    await user.clear(reps2);
    await user.type(reps2, "3");
    await user.click(within(card).getByRole("button", { name: "Set 2 done" }));
    // A third set, left unticked, is left out of the saved workout.
    await user.click(within(card).getByRole("button", { name: "+ Add set" }));
    await user.click(screen.getByRole("button", { name: "Finish" }));

    const row = await screen.findByRole("link", { name: /(Morning|Afternoon|Evening|Night) workout/ });
    expect(row.textContent).toContain("2 sets");
    expect(row.textContent).toContain("800 kg");
    expect(localStorage.getItem("wt.draft.u1")).toBeNull();
    await waitFor(() => expect(api.pushed.some((m) => (m as { entity: string }).entity === "workout")).toBe(true), { timeout: 4000 });
    const workout = api.pushed.find((m) => (m as { entity: string }).entity === "workout") as { payload: { exercises: { exercise_id: string; sets: { weight_kg: number; reps: number }[] }[] } };
    expect(workout.payload.exercises[0]!.exercise_id).toBe("b1");
    expect(workout.payload.exercises[0]!.sets.map((x) => [x.weight_kg, x.reps])).toEqual([[100, 5], [100, 3]]);

    // Edit it: rename and save.
    await user.click(row);
    const name = await screen.findByLabelText("Workout name");
    await user.clear(name);
    await user.type(name, "Heavy bench");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("link", { name: /Heavy bench/ })).textContent).toContain("2 sets");
  });

  it("builds a routine and starts a workout from it with the planned sets", async () => {
    Object.defineProperty(window, "confirm", { value: vi.fn(() => true), configurable: true });
    const user = userEvent.setup();
    await signUp(user);

    await user.click(screen.getByRole("link", { name: "Routines" }));
    expect(await screen.findByText("No routines yet.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "New routine" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Name is required")).toBeTruthy();
    await user.type(screen.getByLabelText("Routine name"), "Push day");

    await user.click(screen.getByRole("button", { name: "+ Add exercises" }));
    const picker = await screen.findByRole("dialog", { name: "Add exercises" });
    await user.click(within(picker).getByRole("button", { name: /Bench Press \(Barbell\)/ }));
    await user.click(within(picker).getByRole("button", { name: "Add 1 exercise" }));

    const card = screen.getByRole("region", { name: "Bench Press (Barbell)" });
    // Three empty planned sets to start with.
    expect(within(card).getByLabelText("Set 3 kg")).toBeTruthy();
    await user.click(within(card).getByRole("button", { name: "Remove set 3" }));
    await user.type(within(card).getByLabelText("Set 1 kg"), "60");
    await user.type(within(card).getByLabelText("Set 1 Reps"), "8");
    await user.type(within(card).getByLabelText("Rest"), "90");
    await user.tab();
    expect((within(card).getByLabelText("Rest") as HTMLInputElement).value).toBe("1:30");
    await user.click(screen.getByRole("button", { name: "Save" }));

    const row = (await screen.findByText("Push day")).closest("li")!;
    expect(within(row).getByText("Bench Press (Barbell)")).toBeTruthy();
    await waitFor(() => expect(api.pushed.some((m) => m.entity === "routine")).toBe(true), { timeout: 4000 });
    const routine = api.pushed.find((m) => m.entity === "routine")!;
    expect(routine.payload).not.toHaveProperty("folder");
    expect(routine.payload).toMatchObject({
      name: "Push day",
      exercises: [{ rest_seconds: 90, planned_sets: [{ weight_kg: 60, reps: 8 }, { weight_kg: null, reps: null }] }],
    });

    await user.click(within(row).getByRole("button", { name: "Start workout" }));
    expect(await screen.findByText("In progress")).toBeTruthy();
    const logged = screen.getByRole("region", { name: "Bench Press (Barbell)" });
    expect((within(logged).getByLabelText("Set 1 kg") as HTMLInputElement).value).toBe("60");
    expect((within(logged).getByLabelText("Set 2 kg") as HTMLInputElement).value).toBe("");
    const draft = JSON.parse(localStorage.getItem("wt.draft.u1")!);
    expect(draft.data.name).toBe("Push day");
    expect(draft.data.routine_id).toBe((routine as unknown as { entity_id: string }).entity_id);
    // The routine's rest time is what the timer uses after a set.
    expect(draft.rest).toEqual({ b1: 90 });
  });

  it("edits a saved routine from its Edit button, in pounds, storing kilograms", async () => {
    const user = userEvent.setup();
    await signUp(user);

    await user.click(screen.getByRole("link", { name: "Routines" }));
    await user.click(await screen.findByRole("button", { name: "New routine" }));
    await user.type(screen.getByLabelText("Routine name"), "Pull day");
    await user.type(screen.getByLabelText("Folder"), "Back days");
    await user.click(screen.getByRole("button", { name: "+ Add exercises" }));
    const picker = await screen.findByRole("dialog", { name: "Add exercises" });
    await user.click(within(picker).getByRole("button", { name: /Bench Press \(Barbell\)/ }));
    await user.click(within(picker).getByRole("button", { name: "Add 1 exercise" }));
    await user.type(screen.getByLabelText("Set 1 kg"), "60");
    await user.click(screen.getByRole("button", { name: "Save" }));

    // Switch to pounds: stored kilograms are shown converted.
    await user.selectOptions(screen.getByRole("combobox", { name: "Weight unit" }), "lb");
    await user.click(await screen.findByRole("button", { name: "Edit Pull day" }));
    const card = await screen.findByRole("region", { name: "Bench Press (Barbell)" });
    expect((within(card).getByLabelText("Set 1 lb") as HTMLInputElement).value).toBe("132.28");
    expect(within(card).getByRole("columnheader", { name: "lb" })).toBeTruthy();

    await user.type(within(card).getByLabelText("Set 2 lb"), "225");
    expect((within(card).getByLabelText("Set 2 lb") as HTMLInputElement).value).toBe("225");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("button", { name: "Edit Pull day" });

    // Kilograms reach the server (edits not yet sent are merged into one).
    await waitFor(
      () =>
        expect(api.pushed.filter((m) => m.entity === "routine").at(-1)?.payload).toMatchObject({
          exercises: [{ planned_sets: [{ weight_kg: 60 }, { weight_kg: 102.058 }, { weight_kg: null }] }],
        }),
      { timeout: 4000 },
    );
    expect(localStorage.getItem("weight-unit")).toBe("lb");
    // Listed under its folder, and the folder reaches the server.
    expect(screen.getByRole("heading", { name: "Back days" })).toBeTruthy();
    expect(api.pushed.filter((m) => m.entity === "routine").at(-1)?.payload).toMatchObject({ folder: "Back days" });
  });

  it("parks a conflicting edit for review and keeps the user's version on request", async () => {
    const user = userEvent.setup();
    await signUp(user);

    let conflicted = false;
    api.override.result = (m) => {
      if (m.entity !== "exercise" || conflicted) return undefined;
      conflicted = true;
      return {
        mutation_id: m.mutation_id,
        status: "CONFLICT",
        conflict: {
          reason: "already_exists",
          server_version: 3,
          server_entity: {
            id: m.entity_id,
            version: 3,
            deleted: false,
            updated_at: "2026-12-01T10:00:00Z",
            data: { ...(m.payload as object), name: "Landmine Press (Other)" },
          },
        },
      };
    };

    await user.click(screen.getByRole("link", { name: "Exercises" }));
    await user.click(await screen.findByRole("button", { name: "New exercise" }));
    const form = screen.getByRole("heading", { name: "New exercise" }).closest("form")!;
    await user.type(within(form).getByLabelText("Name"), "Landmine Press");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    // The sync pill turns into the way in.
    await user.click(await screen.findByRole("button", { name: /1 to review/ }, { timeout: 4000 }));
    const card = (await screen.findByText(/changed on another device/)).closest("li")!;
    const compare = card.querySelector("dl.compare")!;
    expect(within(compare as HTMLElement).getByText("Landmine Press")).toBeTruthy();
    expect(within(compare as HTMLElement).getByText("Landmine Press (Other)")).toBeTruthy();

    await user.click(within(card).getByRole("button", { name: "Keep my version" }));
    expect(await screen.findByText("Nothing to review.")).toBeTruthy();
    await waitFor(() => expect(api.pushed.filter((m) => m.entity === "exercise")).toHaveLength(2));
    const retry = api.pushed.filter((m) => m.entity === "exercise")[1]!;
    expect(retry.mutation_id).not.toBe(api.pushed[0]!.mutation_id);
    expect(retry).toMatchObject({ op: "update", payload: { name: "Landmine Press" } });
    await waitFor(() => expect(screen.getByRole("button", { name: /Synced/ })).toBeTruthy());
  });
});
