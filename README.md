# Workout Tracker

[![CI](https://github.com/Ifenna-Resume-Projects/Workout-Tracker-Application/actions/workflows/ci.yml/badge.svg)](https://github.com/Ifenna-Resume-Projects/Workout-Tracker-Application/actions/workflows/ci.yml)

Log strength workouts and see your progress on each exercise. The backend is C++20
with SQLite, and the frontend is TypeScript without a framework.

- Create an account, and see only your own data
- Create exercises and log workouts with sets, reps and weight
- Read your history, and chart your best set per day for each exercise

## Run it

With Docker:

```bash
docker build -t workout-tracker .
docker run --rm -p 8080:8080 -v workout-data:/data workout-tracker
```

Or from source on Ubuntu 24.04, with Node 20 or later:

```bash
sudo apt install cmake g++ libsqlite3-dev libsodium-dev pkg-config
(cd frontend && npm ci && npm run build)
cmake -S backend -B build && cmake --build build -j
./build/workout-tracker
```

Then open http://localhost:8080. Run the program from the repository root so it finds
`frontend/`.

## Test it

```bash
ctest --test-dir build --output-on-failure
(cd frontend && npm test)
```

To match CI, configure with `-DCMAKE_BUILD_TYPE=Debug -DSANITIZE=ON`, which turns on
the address and undefined behaviour sanitizers.

## How it fits together

```
backend/
  src/http/       reads requests, writes responses
  src/services/   the rules: validation, ownership, passwords, sessions
  src/db/         SQL, and RAII wrappers over the SQLite C API
  tests/
frontend/
  index.html  style.css  src/  tests/
db/schema.sql     compiled into the program and applied at startup
```

Each layer calls only the one below it, so the rules are tested without a server.

Some choices worth knowing:

- **One database connection per request.** Opening SQLite is cheap, and this avoids
  sharing a connection between threads. Write-ahead logging lets reads continue during
  a write.
- **Sessions, not JWTs.** The browser holds a random token in an `HttpOnly`,
  `SameSite=Strict` cookie. The database stores only its hash. Logging out deletes the
  session, so a copied token stops working.
- **Passwords use Argon2id** from libsodium. Hashing is limited to two at a time because
  each one uses 64 MiB of memory.
- **Other people's data looks missing.** Asking for another user's workout gives the same
  404 as one that doesn't exist.

## API

Bodies are JSON. Errors look like `{"error": "name is required"}`. Everything except
`/health`, `POST /users` and `/sessions` needs the session cookie.

| Request | Body | Returns |
|---|---|---|
| `GET /health` | | `{status}` |
| `POST /users` | `{username, password}` | `{id, username}` |
| `POST /sessions` | `{username, password}` | `{username}` and the cookie |
| `DELETE /sessions` | | Nothing; logs out |
| `GET /exercises` | | `[{id, name}]` |
| `POST /exercises` | `{name}` | `{id, name}` |
| `GET /exercises/{id}/progress` | | `[{date, max_weight_kg, max_reps}]`, oldest first |
| `GET /workouts` | | `[{id, performed_on, notes, sets}]`, newest first |
| `POST /workouts` | `{performed_on, notes?}` | The workout |
| `POST /workouts/{id}/sets` | `{exercise_id, reps, weight_kg}` | The set |

## Settings

Set these as environment variables.

| Name | Default | Meaning |
|---|---|---|
| `HOST` | `127.0.0.1` (`0.0.0.0` in Docker) | Address to listen on |
| `PORT` | `8080` | Port to listen on |
| `DATABASE_PATH` | `workout-tracker.db` (`/data/workout-tracker.db` in Docker) | Database file, created if missing |
| `FRONTEND_PATH` | `frontend` | Folder holding `index.html` |
| `SECURE_COOKIES` | `0` | Set to `1` when serving over HTTPS |

## Deploy it

You need a Linux server with Docker, ports 80 and 443 open, and a domain name that
points to it. Clone the repository there, then:

```bash
echo "DOMAIN=workouts.example.com" > .env
docker compose up -d --build
```

Caddy gets the HTTPS certificate and renews it. To update, run `git pull` and the same
`docker compose` command again.

All data is in one SQLite file. Stop the app while copying it, so the copy is complete:

```bash
docker compose stop app
docker compose cp app:/data/workout-tracker.db backup.db
docker compose start app
```

## Not in version 1

Editing or deleting entries, password reset, login rate limiting, and database
migrations. `schema.sql` only creates missing tables, so changing an existing one needs a
migration step first.
