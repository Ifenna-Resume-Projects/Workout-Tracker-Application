# Query performance

How we check that the hot queries stay fast and use the indexes meant for them, and the
results so far. Add a run when a migration adds or changes an index, when a hot query
changes, and before each release.

## How to run

```bash
docker compose -f infra/docker-compose.yml up -d --wait
# Apply migrations with Flyway (the backend does this at startup), then:
export DATABASE_URL=postgres://workouts:workouts@127.0.0.1:55432/workouts
psql "$DATABASE_URL" -f infra/perf/seed.sql      # about 30 seconds, on an empty database
psql "$DATABASE_URL" -f infra/perf/queries.sql   # plans and sizes for every query
```

`queries.sql` runs each query under `EXPLAIN (ANALYZE, BUFFERS, SETTINGS)`. To compare
fairly:

- **Warm:** run `queries.sql` three times and report the median of the last two.
- **Cold:** restart Postgres, then run once. Locally this only empties Postgres's own buffers,
  because the operating system still caches the files. On Neon, run it as the first query
  after the compute has scaled to zero, which is the case real users hit first.
- Report **Execution Time**, not wall-clock time, so network latency doesn't hide plan changes.
  Network time to Neon matters too, but belongs in API latency measurements.

## Data set

[infra/perf/seed.sql](../infra/perf/seed.sql) creates:

| What | Amount |
|---|---|
| Users | 1,001: one heavy user and 1,000 typical ones |
| Workouts | Heavy user: 1,500 (about 5 years). Others: 100 each. 101,500 in total |
| Exercises per workout | 6, from 60 built-in exercises |
| Sets | 4 per exercise, so 2.44 million |

The heavy user is the one every query targets, since they show the worst case per request.
The other users exist so indexes and tables are realistically large and shared.

## Budgets

Execution time on a warm cache, per query. A run over budget, or a plan that changes node
type, needs an explanation in the PR.

| ID | Query | Used by | Expected access path | Budget |
|---|---|---|---|---|
| Q1 | History, first page of 20 | Home screen | Index Scan `workouts_history`, no Sort | 2 ms |
| Q2 | History, deep page by keyset | Scrolling | Index Scan `workouts_history` with a row comparison in Index Cond | 2 ms |
| Q3 | One workout with its sets | Workout detail, sync writes | `workout_exercises_pkey`, then `workout_sets_position_key` | 2 ms |
| Q4 | Newest 50 sets of one exercise | Exercise history | `workout_exercises_history`, then `workout_sets_position_key` | 5 ms |
| Q5 | Heaviest set of one exercise | Personal record recalculation after a write | `workout_exercises_history`, then `workout_sets_position_key` | 10 ms |
| Q6 | Workouts changed after a cursor | Pull sync | Index Scan `workouts_changes` | 2 ms |
| Q7 | Aggregates changed after a cursor, all three tables | `GET /sync/changes` (`JdbcChanges`) | Merge Append of three limited branches; Index Scan `workouts_changes` | 2 ms |
| Q8 | Sets of a page of 200 workouts | `GET /sync/changes` (`JdbcWorkouts.findMany`) | Bitmap Index Scan `workout_sets_position_key` | 10 ms |

## Results

Times are Execution Time in milliseconds.

### Template

Copy this block for each run.

```markdown
### YYYY-MM-DD: <reason for the run>

- Commit: `<sha>`, migrations up to `V<n>`
- Where: <local Docker | Neon free, region> · Postgres <version> · shared_buffers <size>
- Data: <seed.sql unchanged | what changed>

| ID | Warm (ms) | Cold (ms) | Rows | Buffers hit / read (cold) | Plan as expected? | Notes |
|---|---|---|---|---|---|---|
| Q1 | | | | | | |
| Q2 | | | | | | |
| Q3 | | | | | | |
| Q4 | | | | | | |
| Q5 | | | | | | |
| Q6 | | | | | | |

Sizes: workout_sets <table> + <indexes>; database <total>.

Findings: <anything over budget, any plan change, and what was done about it>
```

### 2026-12-21: pull feed (Q7, Q8)

- Commit: working tree on top of `66ccf74`, migrations up to `V2`
- Where and data: as the V1 baseline below

| ID | Warm (ms) | Rows | Buffers hit (warm) | Plan as expected? | Notes |
|---|---|---|---|---|---|
| Q7 | 0.09 | 100 | 8 | Yes | The exercises and routines branches seq-scan only because the seed gives the heavy user almost none; each branch stops at its own limit either way |
| Q8 | 2.2 | 2,400 | 335 | Yes | One query for all 200 workouts' sets instead of 200; the page also needs one query each for roots and workout exercises |

A full page of 200 workouts is 4 queries, or about 0.5 MB of JSON with this seed's 12 sets a
workout.

### 2026-12-21: baseline for V1

- Commit: working tree on top of `ad250e5`, migrations up to `V1`
- Where: local Docker (`infra/docker-compose.yml`), 22 cores · Postgres 17.12 · shared_buffers 128MB
- Data: seed.sql as committed

| ID | Warm (ms) | Cold (ms) | Rows | Buffers hit / read (cold) | Plan as expected? | Notes |
|---|---|---|---|---|---|---|
| Q1 | 0.03 | 0.05 | 20 | 3 / 2 | Yes | |
| Q2 | 0.05 | 0.06 | 20 | 3 / 2 | Yes | Row comparison is an Index Cond, so cost doesn't grow with depth |
| Q3 | 0.19 | 0.24 | 24 | 38 / 11 | Yes | Planner adds a Memoize node; harmless |
| Q4 | 0.21 | 0.62 | 50 | 41 / 72 | Yes | Incremental Sort over the index order; stops after 14 workouts |
| Q5 | 1.2 | 3.0 | 1 | 536 / 533 | Yes | Reads all 560 of the user's sets for the exercise, then a top-N sort |
| Q6 | 0.03 | 0.05 | 100 | 3 / 6 | Yes | Row estimate is 1 against 100 actual, since the seed's change_seq values are unusually dense; check again with real data |

Cold here means Postgres's buffers were empty but the OS file cache was warm, so these
understate Neon's cold case.

Sizes: workout_sets 221 MB + 214 MB of indexes; database 631 MB.

Findings:

1. **Every query used its intended index**, and all are well within budget.
2. **Q5 grows with a user's history of that exercise** (about 4 sets per workout). That is
   fine for years of data. If it becomes a problem, recalculate records incrementally, by
   comparing only the changed workout's sets with the stored record, and do a full scan only
   when the set that held a record is edited or deleted.
3. **Storage, not speed, is the free-tier limit.** A set costs about 187 bytes including its
   two indexes, and a typical workout of 24 sets about 6.4 KB across the three tables. This
   data set needs 631 MB, more than Neon Free's 0.5 GB. That allows roughly 75,000 workouts,
   for example 750 users with 100 workouts each. That's fine for launch, but needs watching:
   - `workout_sets_position_key` (120 MB) and `workout_sets_pkey` (94 MB) are two indexes on
     the largest table. One could go if sets were keyed only by position, at the cost of
     stable set IDs, which personal records and the UI use.
   - Storing each exercise's sets as a JSON array in `workout_exercises` would shrink storage
     several times, at the cost of foreign keys and constraints on sets. Revisit if storage
     gets close to the limit.
