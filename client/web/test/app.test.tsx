import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";

/** The API, enough for these screens: auth, catalog, and an empty sync server. */
function fakeApi() {
  const pushed: unknown[] = [];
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
      const body = JSON.parse(String(init?.body)) as { mutations: { mutation_id: string }[] };
      pushed.push(...body.mutations);
      return json(200, { results: body.mutations.map((m) => ({ mutation_id: m.mutation_id, status: "APPLIED", entity_version: 1 })), server_time: "" });
    }
    return json(404, { title: "Not found" });
  });
  return { handler, pushed };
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

    await user.click(screen.getByRole("button", { name: "Finish" }));
    expect(await screen.findByText("Set 2, reps: Must be a whole number")).toBeTruthy();
    expect(api.pushed).toHaveLength(0);

    await user.clear(reps2);
    await user.type(reps2, "3");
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
});
