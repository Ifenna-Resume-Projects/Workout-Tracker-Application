import { useEffect, useState, type InputHTMLAttributes } from "react";

type Base = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type">;

interface Props extends Base {
  value: number | null;
  /** null when empty, NaN when the text isn't a number (validation reports it). */
  onValue(value: number | null): void;
  /** "duration" reads and shows m:ss or h:mm:ss; a bare number is seconds. */
  format?: "number" | "duration";
}

export function formatClock(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function parseClock(text: string): number | null {
  const t = text.trim();
  if (t === "") return null;
  if (/^\d+$/.test(t)) return Number(t);
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})$/.exec(t);
  if (m === null) return Number.NaN;
  const [, h, min, s] = m;
  if (Number(s) > 59 || (h !== undefined && Number(min) > 59)) return Number.NaN;
  return Number(h ?? 0) * 3600 + Number(min) * 60 + Number(s);
}

function show(value: number | null, format: "number" | "duration"): string {
  if (value === null || Number.isNaN(value)) return "";
  return format === "duration" ? formatClock(value) : String(value);
}

function parse(text: string, format: "number" | "duration"): number | null {
  if (format === "duration") return parseClock(text);
  const t = text.trim().replace(",", ".");
  if (t === "") return null;
  return /^-?\d*\.?\d+$|^-?\d+\.$/.test(t) ? Number(t) : Number.NaN;
}

/**
 * A number field that keeps what the user typed ("102.", "1:3") while it's incomplete, and
 * reports the parsed value. Text input with a numeric keyboard, because type=number fights
 * decimal commas and hides invalid text.
 */
export function NumberInput({ value, onValue, format = "number", ...rest }: Props) {
  const [text, setText] = useState(() => show(value, format));
  useEffect(() => {
    // Follow outside changes (another set copied in), but not our own parse of the same text.
    setText((current) => {
      const parsed = parse(current, format);
      return Object.is(parsed, value) || (parsed !== null && value !== null && parsed === value) ? current : show(value, format);
    });
  }, [value, format]);
  return (
    <input
      {...rest}
      type="text"
      inputMode={format === "duration" ? "numeric" : "decimal"}
      autoComplete="off"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onValue(parse(e.target.value, format));
      }}
      onBlur={(e) => {
        // Tidy a finished duration ("90" becomes "1:30"); leave invalid text for the user to see.
        if (format === "duration" && value !== null && !Number.isNaN(value)) setText(show(value, format));
        rest.onBlur?.(e);
      }}
    />
  );
}
