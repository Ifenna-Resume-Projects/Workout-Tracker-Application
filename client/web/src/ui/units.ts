import { useSyncExternalStore } from "react";

/**
 * The unit weights are shown and typed in. Data is always stored and synced in kilograms
 * (weight_kg); this only changes what the screen shows, so switching never rewrites history.
 * It is a setting of this device, kept in localStorage.
 */
export type WeightUnit = "kg" | "lb";

const KEY = "weight-unit";
const KG_PER_LB = 0.45359237;
const listeners = new Set<() => void>();

export function getWeightUnit(): WeightUnit {
  return localStorage.getItem(KEY) === "lb" ? "lb" : "kg";
}

export function setWeightUnit(unit: WeightUnit): void {
  localStorage.setItem(KEY, unit);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab changed it.
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useWeightUnit(): WeightUnit {
  return useSyncExternalStore(subscribe, getWeightUnit);
}

function round(value: number, places: number): number {
  if (!Number.isFinite(value)) return value;
  const f = 10 ** places;
  return Math.round(value * f) / f;
}

/**
 * Stored kilograms → the number to show. Pounds are rounded to 2 places, which is enough to
 * turn a stored 102.058 kg back into the 225 lb that was typed.
 */
export function toUnit(kg: number, unit: WeightUnit): number;
export function toUnit(kg: number | null, unit: WeightUnit): number | null;
export function toUnit(kg: number | null, unit: WeightUnit): number | null {
  if (kg === null || unit === "kg") return kg;
  return round(kg / KG_PER_LB, 2);
}

/** A typed number → kilograms to store, at the 3 decimal places the server accepts. NaN stays NaN. */
export function fromUnit(value: number | null, unit: WeightUnit): number | null {
  if (value === null || unit === "kg") return value;
  return round(value * KG_PER_LB, 3);
}

/** A set field's value as shown: weight converted, everything else as stored. */
export function shownValue(field: string, value: number | null, unit: WeightUnit): number | null {
  return field === "weight_kg" ? toUnit(value, unit) : value;
}

/** A typed value as stored: weight back to kilograms, everything else as typed. */
export function storedValue(field: string, value: number | null, unit: WeightUnit): number | null {
  return field === "weight_kg" ? fromUnit(value, unit) : value;
}
