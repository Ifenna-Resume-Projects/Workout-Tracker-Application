import { useEffect, useState } from "react";
import { logOut, type TokenResponse } from "./api";
import { AppData } from "./data/app-data";
import { AppDataContext, useSyncStatus } from "./data/hooks";
import { match, navigate, usePath } from "./router";
import { AuthScreen } from "./screens/Auth";
import { EditWorkoutScreen } from "./screens/EditWorkout";
import { ExercisesScreen } from "./screens/Exercises";
import { LogWorkoutScreen } from "./screens/LogWorkout";
import { ReviewScreen } from "./screens/Review";
import { RoutineEditScreen, RoutinesScreen } from "./screens/Routines";
import { HistoryScreen } from "./screens/History";
import { localSession, loadUser, saveUser, type SignedInUser } from "./session";
import { SyncPill } from "./ui/SyncPill";
import { setWeightUnit, useWeightUnit } from "./ui/units";

export function App() {
  const [user, setUser] = useState<SignedInUser | null>(loadUser);
  const [data, setData] = useState<AppData | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (user === null) return;
    let open: AppData | null = null;
    let cancelled = false;
    void AppData.open(user).then((d) => {
      if (cancelled) return void d.close();
      open = d;
      d.start();
      setData(d);
    });
    return () => {
      cancelled = true;
      void open?.close();
      setData(null);
    };
  }, [user]);

  async function signedIn(tokens: TokenResponse, email: string) {
    const signed = { userId: tokens.user_id, email };
    await localSession.save({
      accessToken: tokens.access_token,
      accessExpiresAt: Date.now() + tokens.expires_in * 1000,
      refreshToken: tokens.refresh_token,
    });
    saveUser(signed);
    setNotice(null);
    setUser(signed);
    navigate("/", { replace: true });
  }

  async function signOut(reason: string | null) {
    const session = await localSession.load();
    if (session !== null && reason === null) void logOut(session.refreshToken).catch(() => undefined);
    await localSession.save(null);
    saveUser(null);
    setNotice(reason);
    setUser(null);
  }

  if (user === null) return <AuthScreen onSignedIn={signedIn} notice={notice} />;
  if (data === null) return <p className="muted center">Opening your log…</p>;
  return (
    <AppDataContext.Provider value={data}>
      <Shell onSignOut={() => void signOut(null)} onExpired={() => void signOut("Your session ended. Sign in again; nothing you logged is lost.")} />
    </AppDataContext.Provider>
  );
}

function Shell({ onSignOut, onExpired }: { onSignOut(): void; onExpired(): void }) {
  const path = usePath();
  const status = useSyncStatus();
  const unit = useWeightUnit();
  useEffect(() => {
    if (status.phase === "signed_out") onExpired();
  }, [status.phase, onExpired]);

  const tab = (to: string, label: string) => (
    <a href={`#${to}`} className={path === to || (to !== "/" && path.startsWith(to)) ? "active" : undefined}>
      {label}
    </a>
  );
  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="#/">
          Workout Tracker
        </a>
        <div className="row tight">
          <select className="unit-select" aria-label="Weight unit" value={unit} onChange={(e) => setWeightUnit(e.target.value === "lb" ? "lb" : "kg")}>
            <option value="kg">kg</option>
            <option value="lb">lb</option>
          </select>
          <SyncPill />
        </div>
      </header>
      <nav className="tabs">
        {tab("/", "History")}
        {tab("/routines", "Routines")}
        {tab("/exercises", "Exercises")}
        <button type="button" className="link" onClick={onSignOut}>
          Sign out
        </button>
      </nav>
      <main className="content">{route(path)}</main>
    </div>
  );
}

function route(path: string) {
  if (match("/exercises", path)) return <ExercisesScreen />;
  if (match("/log", path)) return <LogWorkoutScreen />;
  if (match("/routines", path)) return <RoutinesScreen />;
  if (match("/review", path)) return <ReviewScreen />;
  const routine = match("/routine/:id", path);
  if (routine?.id) return <RoutineEditScreen key={routine.id} id={routine.id} />;
  const workout = match("/workout/:id", path);
  if (workout?.id) return <EditWorkoutScreen key={workout.id} id={workout.id} />;
  if (match("/", path)) return <HistoryScreen />;
  return (
    <div className="card empty">
      <p>Nothing here.</p>
      <a href="#/">Back to history</a>
    </div>
  );
}
