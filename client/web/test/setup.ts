import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => {
  cleanup();
  localStorage.clear();
  window.location.hash = "";
  // Every test signs up as the same user, so each one gets empty databases.
  globalThis.indexedDB = new IDBFactory();
});
