import { describe, expect, it } from "vitest";
import { currentPath, match, navigate } from "../src/router";

describe("router", () => {
  it("matches patterns with parameters", () => {
    expect(match("/workout/:id", "/workout/abc")).toEqual({ id: "abc" });
    expect(match("/workout/:id", "/workout")).toBeNull();
    expect(match("/", "/")).toEqual({});
    expect(match("/exercises", "/exercises?x=1")).toEqual({});
  });

  it("navigates with the hash", () => {
    navigate("/exercises");
    expect(currentPath()).toBe("/exercises");
  });
});
