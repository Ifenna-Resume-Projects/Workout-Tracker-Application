# Getting started: run it locally, then put it online

This is the one place to start. Part 1 runs everything on your machine and needs no accounts.
Part 2 puts it online for free and lists every value you have to supply, where it comes
from, and where it goes. [deploy.md](deploy.md) has the same deployment in short form, plus
the cold-start measurements and rollback notes.

**Nothing you type in Part 2 goes into a file in this repository.** Every value goes into a
provider's dashboard. Never commit a password or connection string.

---

## Part 1: run it on your machine

### What you need installed

| Tool | Version | Check with |
|---|---|---|
| Docker | Any recent one, with Compose | `docker compose version` |
| Java (JDK) | 21 | `java -version` |
| Node.js | 22 (20.19 or later works) | `node -v` |
| openssl | Any | `openssl version` |

Gradle comes with the repo (`backend/gradlew`); don't install it separately.

### Start it: three terminals

**Terminal 1: the database.** Postgres 17 in Docker, on port 55432 so it can't clash with
a Postgres you may already run.

```bash
docker compose -f infra/docker-compose.yml up -d --wait
```

**Terminal 2: the API**, on http://localhost:8080. It creates the tables itself on first
start (Flyway runs the files in `backend/src/main/resources/db/migration/`).

```bash
cd backend
JWT_SECRET=$(openssl rand -base64 32) ./gradlew bootRun
```

Wait for `Started WorkoutTrackerApplication`. Check it: `curl localhost:8080/api/v1/health`
should print `{"status":"ok"}`. The database settings default to the Docker database
(see `backend/src/main/resources/application.yml`), so `JWT_SECRET` is the only setting
you need to give it. A new secret on each start only expires access tokens; the app
refreshes them by itself.

**Terminal 3: the web app**, on http://localhost:5173.

```bash
cd client
npm ci
npm run dev
```

The dev server forwards `/api` to the API on port 8080, so no CORS setup is needed locally.

### Try it

Open http://localhost:5173 and:

1. **Create an account.**
2. **Log a workout:** Start workout → + Add exercises → pick a few → fill in sets → Finish.
   Reload the page midway: the workout in progress is kept.
3. **Go offline:** in the browser's developer tools, open Network → set "Offline". Log
   another workout; the pill at the top says it isn't synced. Go back online and it syncs
   within a few seconds.
4. **Use two devices:** open the app in a second browser (or a private window), sign in as
   the same user, and the workouts appear there.
5. **Cause a conflict:** create a routine and let both windows sync it. Take window A
   offline, rename the routine there and save. In window B (online), rename it differently
   and save. Bring window A back online: its pill says "1 to review". Click it to choose
   which version to keep.

### Run the tests

```bash
cd backend && ./gradlew build     # unit, architecture and Postgres tests (needs Docker)
cd client && npm test             # sync-core and web tests
cd client && npm run typecheck
```

Expected: 101 backend tests, and 134 client tests (110 sync-core, 24 web), all passing.

### Stop it

`Ctrl+C` in terminals 2 and 3, then:

```bash
docker compose -f infra/docker-compose.yml down       # keeps the data
docker compose -f infra/docker-compose.yml down -v    # deletes the data too
```

---

## Part 2: put it online

Three free accounts, about 30 minutes. The order matters: the API needs the database's
details, and then the API needs to know the web app's address.

```
Neon (database)  ──values──>  Render (API)  <──address──  Cloudflare Workers (web app)
                                   │                            │
                                   └──── its address goes ─────>┘
```

### Everything you'll supply, at a glance

| Value | Where you get it | Where you enter it |
|---|---|---|
| Database host | Neon → Connect | Render → `DATABASE_URL` (inside a JDBC URL) |
| Database name | Neon → Connect | Render → `DATABASE_URL` (inside a JDBC URL) |
| Database role (user) | Neon → Connect | Render → `DATABASE_USERNAME` |
| Database password | Neon → Connect | Render → `DATABASE_PASSWORD` |
| API address, e.g. `https://workout-tracker-api.onrender.com` | Render → your service's page | Cloudflare → build variable `VITE_API_URL` |
| Web app address, e.g. `https://workout-tracker-application.<account>.workers.dev` | Cloudflare → your Worker's page | Render → `ALLOWED_ORIGINS` |

Render creates `JWT_SECRET` itself. `CLIENT_IP_HEADER` and `TRUSTED_PROXY_HOPS` are already
set in [`render.yaml`](../render.yaml), and step 5 checks them.

Render and Cloudflare both need read access to this GitHub repository. It belongs to the
`Ifenna-Resume-Projects` organization, so when GitHub asks which repositories to grant,
choose that organization and this repository. As an organization owner you can approve it
on the spot.

Dashboards change their wording from time to time. If a button below has a slightly
different name, look for the closest match.

### Step 1: Neon (database)

1. Go to https://console.neon.tech and sign up. Signing in with GitHub is fine.
2. Create a project:
   - **Name:** anything, e.g. `workout-tracker`.
   - **Postgres version:** 17.
   - **Region:** **AWS US East 2 (Ohio)**. This matters: the API will run in Render's
     Ohio region, and every query crosses between them.
3. On the project's dashboard, click **Connect**. In the dialog:
   - Leave the branch as `main` and the role as the default (e.g. `neondb_owner`).
   - **Database:** keep the default `neondb`, or create one called `workouts` and pick it.
     Either works; just use the same name below.
   - Turn **Connection pooling off**. The host must *not* contain `-pooler`. Flyway needs a
     direct connection, and the API keeps its own small pool.
   - Reveal the password, then copy the connection string. It looks like this:

     ```
     postgresql://neondb_owner:npg_AbC123xyz@ep-quiet-leaf-a1b2c3d4.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require
                  └── role ──┘ └─ password ─┘ └──────────────── host ────────────────────┘ └─ db ─┘
     ```
4. Take it apart into the three values for Render:

   | Render setting | Value | From the example |
   |---|---|---|
   | `DATABASE_URL` | `jdbc:postgresql://<host>/<db>?sslmode=require` | `jdbc:postgresql://ep-quiet-leaf-a1b2c3d4.us-east-2.aws.neon.tech/neondb?sslmode=require` |
   | `DATABASE_USERNAME` | The role | `neondb_owner` |
   | `DATABASE_PASSWORD` | The password | `npg_AbC123xyz` |

   The API's driver needs the `jdbc:postgresql://` form, with the user and password kept
   separate. Leave out `channel_binding=require`; `sslmode=require` is what matters.

Keep these three values somewhere private until step 2. You don't need to create any tables:
the API does that on its first start.

### Step 2: Render (API)

1. Go to https://dashboard.render.com and sign up with GitHub.
2. Click **New** → **Blueprint**.
3. Connect GitHub if asked, give access to `Ifenna-Resume-Projects/Workout-Tracker-Application`,
   and select that repository. Render finds [`render.yaml`](../render.yaml) at the root and
   shows one service, `workout-tracker-api`, on the Free plan.
4. Render asks for the values the blueprint leaves blank. Enter:

   | Key | Value |
   |---|---|
   | `DATABASE_URL` | The JDBC URL from step 1.4 |
   | `DATABASE_USERNAME` | The role from step 1.4 |
   | `DATABASE_PASSWORD` | The password from step 1.4 |
   | `ALLOWED_ORIGINS` | `https://example.invalid` for now. You'll replace it in step 4, once the web app has an address. |

5. Click **Apply** (or **Deploy Blueprint**). The first build takes several minutes: it
   compiles the API inside Docker (see [`backend/Dockerfile`](../backend/Dockerfile)).
6. When the service shows **Live**, copy its address from the top of the service's page,
   e.g. `https://workout-tracker-api.onrender.com`. Render adds a suffix if the name is
   taken. **You'll need this address in step 3.**
7. Check it: open `<your address>/api/v1/health` in a browser. It should show `{"status":"ok"}`.

If the deploy fails, open the service's **Logs**. A database error means one of the three
database values is wrong: fix it under the service → **Environment** and save, which
redeploys.

If the log reaches `Started WorkoutTrackerApplication` and then says **Timed Out**, the API
is running but Render's health check isn't passing. Open the service → **Settings** →
**Health Check Path** and set it to `/api/v1/health`, then **Manual Deploy** → **Deploy
latest commit**. This happens when the service was made with **New** → **Web Service**
instead of the Blueprint: Render then fills in `/healthz`, which older builds of the API
answered with 401. Builds from 21 December 2026 on answer `/healthz` too.

If you made the service by hand, also check these settings, which the Blueprint would have
set for you:

| Setting | Value |
|---|---|
| Language / Runtime | Docker |
| Root Directory | empty |
| Dockerfile Path | `./backend/Dockerfile` |
| Docker Build Context Directory | `./backend` |
| Instance Type | Free |
| `JWT_SECRET` | The output of `openssl rand -base64 32`, run on your machine |
| `CLIENT_IP_HEADER` | `X-Forwarded-For` |
| `TRUSTED_PROXY_HOPS` | `1` |

The free service sleeps after 15 minutes without requests, and the next request wakes it in
about 30 seconds. The web app keeps working offline meanwhile and syncs once the API
answers.

### Step 3: Cloudflare Workers (web app)

The web app is static files, which Cloudflare serves for free as a Worker with static assets.
[`client/wrangler.jsonc`](../client/wrangler.jsonc) tells Cloudflare what to deploy.

1. Go to https://dash.cloudflare.com and sign up.
2. Open **Workers & Pages** → **Create** → **Import a repository** (Connect to Git).
3. Connect GitHub, give access to the same repository, and select it.
4. Set up the build:

   | Field | Value |
   |---|---|
   | Project (Worker) name | `workout-tracker-application`, the `name` in `client/wrangler.jsonc`. If you pick another name, change it there too. |
   | Production branch | `main` |
   | Root directory (under **Advanced settings**) | `client` |
   | Build command | `npm ci && npm run build --workspace web` |
   | Deploy command | `npx wrangler deploy` |
   | Non-production branch deploy command | `npx wrangler versions upload` (the default) |
   | Build variable | Name `VITE_API_URL`, value: the Render address from step 2.6, e.g. `https://workout-tracker-api.onrender.com`, with no trailing path. It must be a **build** variable (Settings → Build → Variables and secrets), not a runtime one. |

   The Node version is picked up from `client/.node-version`.
5. Click **Deploy**. When it finishes, copy the address from the Worker's page, e.g.
   `https://workout-tracker-application.<your-account>.workers.dev`. **You'll need it in step 4.**

Cloudflare also builds each pull request and reports the result on GitHub as "Workers
Builds".

`VITE_API_URL` is built into the app and into its security policy (see
[`client/web/headers.ts`](../client/web/headers.ts)). If the API's address ever changes,
change the variable and redeploy the web app.

### Step 4: connect the two

1. On Render, open the service → **Environment**.
2. Change `ALLOWED_ORIGINS` to your web app's address, e.g. `https://workout-tracker-application.<account>.workers.dev`,
   exactly as the browser shows it: no trailing slash.
3. Save. Render redeploys, which takes a few minutes.

Without this, the browser blocks every request from the web app to the API (a CORS error in
the browser console).

### Step 5: test the live system

Work through these in order. Each one has a clear pass or fail.

| # | Do this | Pass |
|---|---|---|
| 1 | Open `<Render address>/api/v1/health` | `{"status":"ok"}` |
| 2 | Open your web app's address and create an account | You land on an empty History |
| 3 | Log a workout and finish it | The pill at the top says **Synced** |
| 4 | Open the site in another browser and sign in as the same user | The workout is there |
| 5 | Go offline in developer tools, log a workout, go back online | It syncs by itself |
| 6 | Leave the site alone for 20 minutes, then log something | It syncs after the API wakes up, in about 30 to 60 seconds |
| 7 | Rename the same routine in both browsers, the first one while offline, then reconnect it | "1 to review" appears; choosing a version clears it |
| 8 | Sign in with a wrong password 11 times | The 11th says "Too many failed sign-ins for this account. Try again in …" |

**Check that rate limiting sees real addresses.** Do this once, after the first deploy:

1. Render → service → **Environment** → add
   `LOGGING_LEVEL_DEV_IFENNA_WORKOUTTRACKER_ADAPTER_SECURITY` = `DEBUG`. Save, and wait for
   the redeploy.
2. From your computer:
   ```bash
   curl -s -X POST <Render address>/api/v1/auth/login \
     -H 'Content-Type: application/json' -H 'X-Forwarded-For: 203.0.113.1' \
     -d '{"email":"nobody@example.com","password":"x"}'
   ```
3. Render → service → **Logs**. Search for `Auth request from`. The address right after
   `from` should be **your own public address** (search "what is my IP" to see it), not
   `203.0.113.1`. If it isn't yours, follow "Check the client address" in
   [deploy.md](deploy.md).
4. Delete the logging variable again.

### What I need from you to test it with you

Send me:

- **The Render address**, e.g. `https://workout-tracker-api.onrender.com`
- **The web app's address**, e.g. `https://workout-tracker-application.<account>.workers.dev`
- **For anything that fails:** the step number, what you saw, and the matching lines
  from Render → **Logs** or from the browser console (developer tools → Console).

With the two addresses I can run the end-to-end smoke test
(`client/sync-core/scripts/smoke.mjs`) and a scripted browser check against the live site.
Neither needs a password.

**Don't send me** the Neon password, the connection string or `JWT_SECRET`. Nothing I'd do
needs them.

If you'd rather I create the three services myself, I'd need an API token from each provider
instead. Say so and I'll tell you exactly which token, with the narrowest permissions.

### If something goes wrong

| Symptom | Likely cause | Fix |
|---|---|---|
| Render deploy fails with a database or "Connection" error in the logs | A wrong database value, or the `-pooler` host | Recheck step 1.3–1.4; edit under Environment |
| Signing in says "Can't reach the server" and the console shows a CORS error | `ALLOWED_ORIGINS` doesn't match the web app's address exactly | Step 4; no trailing slash, `https://` included |
| The console shows "Refused to connect … Content Security Policy" | `VITE_API_URL` is wrong, or the API's address changed | Fix the build variable in Cloudflare → Settings → Build, then redeploy |
| The first request after a while takes ~30 s | Render's free service was asleep | Expected; the app retries by itself |
| `503` with "Database unavailable" right after a quiet period | Neon was waking up | Expected; clients retry after the `Retry-After` time |
