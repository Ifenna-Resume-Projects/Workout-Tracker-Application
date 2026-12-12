export interface Point {
  date: string; // YYYY-MM-DD
  value: number;
}

const HEIGHT = 240;
const MARGIN = { top: 28, right: 28, bottom: 28, left: 48 };
const DAY_MS = 24 * 60 * 60 * 1000;

// Evenly spaced round numbers that cover min to max, such as 90, 100, 110.
export function niceTicks(min: number, max: number): number[] {
  if (min === max) {
    min = Math.max(0, min - 5);
    max += 5;
  }
  const roughStep = (max - min) / 4;
  const power = 10 ** Math.floor(Math.log10(roughStep));
  const multiple = [1, 2, 5, 10].find((candidate) => candidate * power >= roughStep) ?? 10;
  const step = Math.max(1, multiple * power);

  const ticks: number[] = [];
  for (let i = Math.floor(min / step); i <= Math.ceil(max / step); i++) ticks.push(i * step);
  return ticks;
}

// Up to `count` different days, spread evenly from first to last.
export function dateTicks(first: number, last: number, count: number): number[] {
  const days = Math.round((last - first) / DAY_MS);
  const gaps = Math.min(days, Math.max(1, count - 1));
  if (gaps === 0) return [first];
  return Array.from({ length: gaps + 1 }, (_, i) => first + Math.round((i * days) / gaps) * DAY_MS);
}

const shortDate = (time: number, withYear: boolean) =>
  new Date(time).toLocaleDateString(undefined, {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    ...(withYear && { year: "2-digit" }),
  });

// A line chart of values over time. Hover, tap or use the arrow keys to read a point.
export class LineChart {
  private points: Point[] = [];
  private unit = "";
  private selected: number | null = null;
  private positions: { x: number; y: number }[] = [];

  constructor(private readonly canvas: HTMLCanvasElement) {
    new ResizeObserver(() => this.draw()).observe(canvas);
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => this.draw());

    const selectNearest = (event: PointerEvent) => {
      const distance = (index: number) => Math.abs(this.positions[index]!.x - event.offsetX);
      this.select(
        this.positions.reduce<number | null>(
          (best, _, index) => (best === null || distance(index) < distance(best) ? index : best),
          null,
        ),
      );
    };
    canvas.addEventListener("pointermove", selectNearest);
    canvas.addEventListener("pointerdown", selectNearest);
    canvas.addEventListener("pointerleave", (event) => {
      if (event.pointerType === "mouse") this.select(null); // a tapped value stays visible
    });
    canvas.addEventListener("blur", () => this.select(null));
    canvas.addEventListener("keydown", (event) => {
      const last = this.points.length - 1;
      if (event.key === "ArrowLeft") this.select(Math.max(0, (this.selected ?? last + 1) - 1));
      else if (event.key === "ArrowRight") this.select(Math.min(last, (this.selected ?? -1) + 1));
      else return;
      event.preventDefault();
    });
  }

  // Points must be sorted by date, with at least one.
  show(points: Point[], unit: string, description: string): void {
    this.points = points;
    this.unit = unit;
    this.selected = null;
    this.canvas.setAttribute("aria-label", description);
    this.draw();
  }

  private select(index: number | null): void {
    if (index === this.selected) return;
    this.selected = index;
    this.draw();
  }

  // Resolves a CSS variable to a color the canvas understands, for the current theme.
  private color(variable: string): string {
    this.canvas.style.color = `var(${variable})`;
    return getComputedStyle(this.canvas).color;
  }

  private draw(): void {
    const width = this.canvas.clientWidth;
    const context = this.canvas.getContext("2d");
    if (!context || width === 0 || this.points.length === 0) return;

    // Draw at the screen's real resolution, so lines and text stay sharp.
    const scale = devicePixelRatio;
    this.canvas.width = Math.round(width * scale);
    this.canvas.height = Math.round(HEIGHT * scale);
    context.scale(scale, scale);

    const colors = {
      text: this.color("--text"),
      muted: this.color("--muted"),
      grid: this.color("--line"),
      line: this.color("--chart"),
      page: this.color("--page"),
    };
    const font = getComputedStyle(this.canvas).fontFamily;
    context.font = `12px ${font}`;

    const right = width - MARGIN.right;
    const bottom = HEIGHT - MARGIN.bottom;
    const times = this.points.map(({ date }) => Date.parse(date));
    const values = this.points.map(({ value }) => value);
    const firstTime = times[0]!;
    const lastTime = times.at(-1)!;
    const yTicks = niceTicks(Math.min(...values), Math.max(...values));
    const yMin = yTicks[0]!;
    const yMax = yTicks.at(-1)!;

    const x = (time: number) =>
      firstTime === lastTime
        ? (MARGIN.left + right) / 2
        : MARGIN.left + ((time - firstTime) / (lastTime - firstTime)) * (right - MARGIN.left);
    const y = (value: number) =>
      bottom - ((value - yMin) / (yMax - yMin)) * (bottom - MARGIN.top);
    this.positions = this.points.map(({ value }, i) => ({ x: x(times[i]!), y: y(value) }));

    // Grid and axis labels
    context.lineWidth = 1;
    context.strokeStyle = colors.grid;
    context.fillStyle = colors.muted;
    context.textAlign = "right";
    context.textBaseline = "middle";
    for (const tick of yTicks) {
      const lineY = Math.round(y(tick)) + 0.5;
      context.beginPath();
      context.moveTo(MARGIN.left, lineY);
      context.lineTo(right, lineY);
      context.stroke();
      context.fillText(String(tick), MARGIN.left - 8, lineY);
    }
    context.textAlign = "center";
    context.textBaseline = "alphabetic";
    const spansYears = new Date(firstTime).getUTCFullYear() !== new Date(lastTime).getUTCFullYear();
    for (const tick of dateTicks(firstTime, lastTime, Math.min(6, Math.floor(width / 90)))) {
      context.fillText(shortDate(tick, spansYears), x(tick), HEIGHT - 8);
    }

    const selected = this.selected === null ? undefined : this.positions[this.selected];
    if (selected) {
      context.strokeStyle = colors.muted;
      context.beginPath();
      context.moveTo(Math.round(selected.x) + 0.5, MARGIN.top);
      context.lineTo(Math.round(selected.x) + 0.5, bottom);
      context.stroke();
    }

    // Line, then dots with a ring in the page color to lift them off it
    context.strokeStyle = colors.line;
    context.lineWidth = 2;
    context.lineJoin = "round";
    context.lineCap = "round";
    context.beginPath();
    for (const position of this.positions) context.lineTo(position.x, position.y);
    context.stroke();

    const last = this.points.length - 1;
    const crowded = (right - MARGIN.left) / this.points.length < 14;
    this.positions.forEach((position, index) => {
      if (crowded && index !== last && index !== this.selected) return;
      context.beginPath();
      context.arc(position.x, position.y, 4, 0, 2 * Math.PI);
      context.strokeStyle = colors.page;
      context.lineWidth = 4;
      context.stroke();
      context.fillStyle = colors.line;
      context.fill();
    });

    // Label the selected point, or the latest one
    const index = this.selected ?? last;
    const point = this.points[index]!;
    const position = this.positions[index]!;
    let label = `${point.value} ${this.unit}`;
    if (this.selected !== null) label += `, ${shortDate(times[index]!, spansYears)}`;
    context.font = `600 13px ${font}`;
    const half = context.measureText(label).width / 2;
    const labelX = Math.min(Math.max(position.x, half + 2), width - half - 2);
    context.lineWidth = 4;
    context.strokeStyle = colors.page;
    context.strokeText(label, labelX, position.y - 12);
    context.fillStyle = colors.text;
    context.fillText(label, labelX, position.y - 12);
  }
}
