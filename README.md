# Workout Tracker

An offline-first strength-training log in the style of Hevy. Workouts are logged on the
device with no connection needed, and sync to the server when one is available.

| Part | Technology | Hosting (free tiers) |
|---|---|---|
| API | Java 21, Spring Boot | Render |
| Database | PostgreSQL 17, Flyway migrations | Neon |
| Client | React, TypeScript, IndexedDB | Vercel or Cloudflare Pages |

**Status: Phase 1.** The schema, sync contract and design documents exist. The backend and
client code come next.

## Layout

```
backend/                              Spring Boot service (Gradle)
  src/main/java/dev/ifenna/workouttracker/
    domain/                           Plain Java records and rules: workouts, sets, personal
                                      records, sync conflict decisions. No Spring, no SQL.
    application/                      Use cases such as ApplyMutations, and the interfaces
                                      (ports) they need: repositories, clock, transactions.
                                      Plain Java.
    adapter/
      web/                            Controllers, request and response DTOs, error mapping
      persistence/                    JdbcClient repositories implementing the ports
      security/                       Spring Security and tokens
    config/                           Wires the plain classes together as Spring beans
  src/main/resources/db/migration/    Flyway SQL migrations
  src/test/java/                      Domain unit tests; persistence tests on Testcontainers

client/                               pnpm workspace
  sync-core/                          Framework-free TypeScript: IndexedDB mutation queue,
                                      backoff, conflict states. Tested without React.
  web/                                React app (Vite); uses sync-core

infra/
  docker-compose.yml                  Local Postgres matching Neon
  perf/                               Seed data and EXPLAIN queries for docs/perf.md
  render.yaml                         Render blueprint (Phase 2)

docs/
  sync-protocol.md                    Sync rules: versions, conflicts, idempotency, retries
  api/openapi.yaml                    The HTTP contract
  perf.md                             Query budgets and EXPLAIN ANALYZE results

.github/workflows/                    CI (Phase 2)
```

Spring appears only in `adapter/` and `config/`. In Phase 2 an ArchUnit test will fail the
build if `domain/` or `application/` imports `org.springframework`, so the rule doesn't
depend on review.

## What exists now

- [V1__init_workout_schema.sql](backend/src/main/resources/db/migration/V1__init_workout_schema.sql):
  users, exercises, routines, workouts with their exercises and sets, personal records, and
  the two tables that make sync safe to retry (`idempotency_records`, `sync_mutations`).
- [docs/sync-protocol.md](docs/sync-protocol.md): how `POST /api/v1/sync/mutations` decides
  each mutation, and what the client does with each answer.
- [docs/api/openapi.yaml](docs/api/openapi.yaml): request and response schemas with examples.
- [docs/perf.md](docs/perf.md): query budgets and a first baseline.

## Local database

```bash
docker compose -f infra/docker-compose.yml up -d --wait
docker run --rm --network host \
  -v "$PWD/backend/src/main/resources/db/migration:/flyway/sql:ro" flyway/flyway:11 \
  -url=jdbc:postgresql://127.0.0.1:55432/workouts -user=workouts -password=workouts migrate
```

Postgres listens on port 55432, to stay clear of any local install. Once the backend exists,
it will run migrations itself at startup.

## Roadmap

1. **Foundations** (this phase): layout, schema, sync contract, design documents.
2. **Backend core:** Gradle project, domain model, the sync endpoint, auth, Testcontainers
   tests, CI.
3. **sync-core:** the queue, coalescing, backoff and conflict states, tested against a fake
   server.
4. **Web client:** logging, history, routines, conflict resolution screens.
5. **Pull sync and deployment:** the changes feed, then Render, Neon and Pages.
