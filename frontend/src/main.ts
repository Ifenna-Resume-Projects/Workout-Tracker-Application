import * as api from "./api.js";
import { attempt, byId, create, onSubmit } from "./dom.js";
import { formatDate, summarizeSets, today } from "./format.js";
import { refreshProgress } from "./progress.js";

// What the page shows. Change it, then call render().
const state = {
  exercises: [] as api.Exercise[],
  workouts: [] as api.Workout[], // newest first
  currentWorkoutId: null as number | null,
};

const loginForm = byId<HTMLFormElement>("login-form");
const workoutForm = byId<HTMLFormElement>("workout-form");
const setForm = byId<HTMLFormElement>("set-form");
const exerciseForm = byId<HTMLFormElement>("exercise-form");
const exerciseSelect = setForm.elements.namedItem("exercise_id") as HTMLSelectElement;

function setLines(workout: api.Workout): HTMLLIElement[] {
  return summarizeSets(workout.sets, state.exercises).map((line) => create("li", "", line));
}

function renderCurrentWorkout(): void {
  const workout = state.workouts.find(({ id }) => id === state.currentWorkoutId);
  workoutForm.hidden = workout !== undefined;
  byId("current-workout").hidden = workout === undefined;
  if (!workout) return;

  const hasExercises = state.exercises.length > 0;
  byId("current-title").textContent = formatDate(workout.performed_on);
  byId("current-sets").replaceChildren(...setLines(workout));
  byId("need-exercise").hidden = hasExercises;
  setForm.hidden = !hasExercises;
}

function renderExercises(): void {
  const selected = exerciseSelect.value;
  exerciseSelect.replaceChildren(
    ...state.exercises.map(({ id, name }) => new Option(name, String(id))),
  );
  if (state.exercises.some(({ id }) => String(id) === selected)) exerciseSelect.value = selected;

  byId("exercise-list").replaceChildren(
    ...state.exercises.map(({ name }) => create("li", "", name)),
  );
}

function renderWorkout(workout: api.Workout): HTMLElement {
  const details = create("div", "", create("h3", "", formatDate(workout.performed_on)));
  if (workout.notes) details.append(create("p", "notes", workout.notes));
  details.append(
    workout.sets.length > 0
      ? create("ul", "set-list", ...setLines(workout))
      : create("p", "empty", "No sets logged"),
  );

  const addSets = create("button", "quiet", "Add sets");
  addSets.type = "button";
  addSets.setAttribute("aria-label", `Add sets to ${formatDate(workout.performed_on)}`);
  addSets.addEventListener("click", () => {
    state.currentWorkoutId = workout.id;
    render();
    byId("log-heading").scrollIntoView();
  });
  return create("article", "workout", details, addSets);
}

function render(): void {
  renderExercises();
  renderCurrentWorkout();
  byId("history").replaceChildren(
    ...(state.workouts.length > 0
      ? state.workouts.map(renderWorkout)
      : [create("p", "empty", "Your workouts will appear here.")]),
  );
}

async function loadWorkouts(): Promise<void> {
  state.workouts = await api.listWorkouts();
}

async function loadExercises(): Promise<void> {
  state.exercises = await api.listExercises();
}

function showLogin(): void {
  // Leave nothing behind for the next person to use this browser.
  Object.assign(state, { exercises: [], workouts: [], currentWorkoutId: null });
  for (const form of document.forms) form.reset();
  setDefaultDate();
  render();
  void refreshProgress([]);
  byId("app").hidden = true;
  byId("log-out").hidden = true;
  byId("login").hidden = false;
}

async function showApp(): Promise<void> {
  await Promise.all([loadExercises(), loadWorkouts()]);
  render();
  await refreshProgress(state.exercises);
  byId("login").hidden = true;
  byId("app").hidden = false;
  byId("log-out").hidden = false;
}

onSubmit(loginForm, async (data, button) => {
  const username = String(data.get("username")).trim();
  const password = String(data.get("password"));
  if (button === "sign-up") await api.signUp(username, password);
  await api.logIn(username, password);
  loginForm.reset();
  await showApp();
});

byId("log-out").addEventListener("click", () =>
  attempt(async () => {
    await api.logOut();
    showLogin();
  }),
);

onSubmit(workoutForm, async (data) => {
  const workout = await api.createWorkout(String(data.get("performed_on")), String(data.get("notes")));
  state.currentWorkoutId = workout.id;
  workoutForm.reset();
  setDefaultDate();
  await loadWorkouts();
  render();
});

onSubmit(setForm, async (data) => {
  if (state.currentWorkoutId === null) return;
  await api.addSet(state.currentWorkoutId, {
    exercise_id: Number(data.get("exercise_id")),
    reps: Number(data.get("reps")),
    weight_kg: Number(data.get("weight_kg")),
  });
  // The form keeps its values, since the next set is often the same.
  await loadWorkouts();
  render();
  await refreshProgress(state.exercises);
});

onSubmit(exerciseForm, async (data) => {
  const exercise = await api.createExercise(String(data.get("name")));
  exerciseForm.reset();
  await loadExercises();
  render();
  exerciseSelect.value = String(exercise.id);
  await refreshProgress(state.exercises);
});

byId("finish").addEventListener("click", () => {
  state.currentWorkoutId = null;
  render();
});

function setDefaultDate(): void {
  (workoutForm.elements.namedItem("performed_on") as HTMLInputElement).value = today();
}

// The session can end while the page is open, for example when it expires.
window.addEventListener("logged-out", () => {
  if (!byId("app").hidden) showLogin();
});

setDefaultDate();
void attempt(async () => {
  try {
    await showApp();
  } catch (error) {
    showLogin();
    const loggedOut = error instanceof api.ApiError && error.status === 401;
    if (!loggedOut) throw error;
  }
});
