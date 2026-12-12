import * as api from "./api.js";
import { LineChart } from "./chart.js";
import { attempt, byId, create } from "./dom.js";
import { formatDate } from "./format.js";

const select = byId<HTMLSelectElement>("progress-exercise");
const chart = new LineChart(byId<HTMLCanvasElement>("progress-chart"));
let latestRequest = 0;

// Updates the exercise menu and redraws the chart for the chosen exercise.
export async function refreshProgress(exercises: api.Exercise[]): Promise<void> {
  const previous = select.value;
  select.replaceChildren(...exercises.map(({ id, name }) => new Option(name, String(id))));
  if (exercises.some(({ id }) => String(id) === previous)) select.value = previous;
  await loadChart();
}

async function loadChart(): Promise<void> {
  // A slow reply for one exercise must not replace the chart of one chosen later.
  const request = ++latestRequest;
  const exercise = select.selectedOptions[0];
  const points = exercise ? await api.getProgress(Number(exercise.value)) : [];
  if (request !== latestRequest) return;

  byId("progress-form").hidden = !exercise;
  byId("progress-empty").hidden = points.length > 0;
  byId("progress-figure").hidden = points.length === 0;
  if (!exercise || points.length === 0) return;

  // Weight says nothing about an exercise that only ever used bodyweight.
  const weighted = points.some((point) => point.max_weight_kg > 0);
  const title = weighted ? "Heaviest set each day" : "Most reps in a set each day";
  const unit = weighted ? "kg" : "reps";
  const series = points.map((point) => ({
    date: point.date,
    value: weighted ? point.max_weight_kg : point.max_reps,
  }));

  byId("progress-title").textContent = title;
  byId("progress-rows").replaceChildren(
    ...series
      .map(({ date, value }) =>
        create("tr", "", create("td", "", formatDate(date)), create("td", "", `${value} ${unit}`)),
      )
      .reverse(),
  );
  chart.show(series, unit, `${exercise.text}: ${title.toLowerCase()}. The table below has the same values.`);
}

select.addEventListener("change", () => void attempt(loadChart));
