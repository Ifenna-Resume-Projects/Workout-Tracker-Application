import { useState, type FormEvent } from "react";
import { ApiError, logIn, register, type TokenResponse } from "../api";
import { Field } from "../ui/Field";

interface Props {
  onSignedIn(tokens: TokenResponse, email: string): void;
  notice?: string | null;
}

/** Sign in, or create an account. */
export function AuthScreen({ onSignedIn, notice }: Props) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setFieldErrors({});
    try {
      const tokens = mode === "login" ? await logIn(email, password) : await register(email, password, name);
      onSignedIn(tokens, email.trim());
    } catch (e) {
      if (e instanceof ApiError) {
        // Field errors say it better than the generic "invalid values" summary.
        setError(e.errors.length > 0 ? null : e.message);
        setFieldErrors(Object.fromEntries(e.errors.map((f) => [f.path, f.message])));
      } else {
        setError("Something went wrong. Try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  const registering = mode === "register";
  return (
    <main className="auth">
      <h1 className="brand">Workout Tracker</h1>
      <p className="muted">Log every set, even offline. It syncs when you're back online.</p>
      {notice ? <p className="notice">{notice}</p> : null}
      <form className="card stack" onSubmit={submit} noValidate>
        <h2>{registering ? "Create an account" : "Sign in"}</h2>
        {registering ? (
          <Field label="Name" error={fieldErrors.display_name && `Name ${fieldErrors.display_name}`}>
            {(c) => <input {...c} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={50} required />}
          </Field>
        ) : null}
        <Field label="Email" error={fieldErrors.email && `Email ${fieldErrors.email}`}>
          {(c) => <input {...c} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />}
        </Field>
        <Field
          label="Password"
          hint={registering ? "At least 8 characters." : undefined}
          error={fieldErrors.password && `Password ${fieldErrors.password}`}
        >
          {(c) => (
            <input
              {...c}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={registering ? "new-password" : "current-password"}
              minLength={8}
              required
            />
          )}
        </Field>
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        <button className="primary" type="submit" disabled={busy}>
          {busy ? "Please wait…" : registering ? "Create account" : "Sign in"}
        </button>
        <button type="button" className="link" onClick={() => setMode(registering ? "login" : "register")}>
          {registering ? "I already have an account" : "Create an account"}
        </button>
      </form>
    </main>
  );
}
