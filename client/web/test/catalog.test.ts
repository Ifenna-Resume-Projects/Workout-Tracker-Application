import { afterEach, describe, expect, it, vi } from "vitest";
import { Catalog } from "../src/data/catalog";

const squat = { id: "a8b6", name: "Squat (Barbell)", exercise_type: "weight_reps", equipment: "barbell", primary_muscle: "quadriceps" };

describe("Catalog", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("caches the list and revalidates it with the ETag", async () => {
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>;
      if (headers["If-None-Match"] === '"v1"') return new Response(null, { status: 304 });
      return new Response(JSON.stringify({ exercises: [squat] }), { status: 200, headers: { ETag: '"v1"' } });
    });
    vi.stubGlobal("fetch", fetch);

    const first = new Catalog();
    expect(await first.refresh("token")).toBe(true);
    expect(first.exercises).toEqual([{ id: "a8b6", data: { name: "Squat (Barbell)", exercise_type: "weight_reps", equipment: "barbell", primary_muscle: "quadriceps" } }]);

    // A new page load starts from localStorage, and the server answers 304.
    const second = new Catalog();
    expect(second.exercises).toHaveLength(1);
    expect(await second.refresh("token")).toBe(false);
    expect((fetch.mock.calls[1]![1].headers as Record<string, string>).Authorization).toBe("Bearer token");
  });
});
