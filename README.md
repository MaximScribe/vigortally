<div align="center">

# VigorTally

### Eat, cook, train and see it all, in one app you host yourself.

VigorTally brings together nutrition and weight tracking, a kitchen with recipes, a meal planner and a shopping list that keeps itself up to date, a set-and-rep workout logger alongside all your other sports, and a dashboard you build yourself. It runs as one Docker container on your homelab, and the companion app connects to it with a QR code.

<br />

![Version](https://img.shields.io/badge/Version-1.0.0-3a95e9?style=for-the-badge)
&nbsp;
![Docker](https://img.shields.io/badge/Docker-ready-2496ED?style=for-the-badge)
&nbsp;
[![License](https://img.shields.io/badge/License-MIT-6B7280?style=for-the-badge)](LICENSE)

</div>

---

## Why

Today, keeping track of your fitness usually means a calorie tracker, a recipe manager, a workout logger, a running app and a climbing logbook. None of them share data, and each one keeps your data on someone else's server.

VigorTally brings them together on a server you control:

- **Plan your meals and get your shopping list for free.** VigorTally knows which recipes are scheduled, compares them with what you've bought and eaten, and keeps the list of basics up to date.
- **Log your lifting the way you're used to.** Templates, a SET / PREVIOUS / KG / REPS table, warm-up, drop and failure sets, and a rest timer.
- **Keep every sport in one place.** Use presets for running, cycling, swimming, hiking, skiing and bouldering, or define your own activity with its own fields.
- **Build your own dashboard.** Chart any metric: weight trend, calories, training volume, estimated 1RM, distance and more.

## The app

The web app and the companion app share the same layout. There are three tabs, with **Activities** in the middle, and your profile picture in the top-right corner opens the side menu.

```
┌───────────────────────────────────────┐
│                                 (TT)  │  ← side menu
│  Activities                           │
│                                       │
├───────────────────────────────────────┤
│   🥗 Nutrition  🏃 Activities  📊 Stats │
└───────────────────────────────────────┘
```

On desktop, the bottom bar becomes a sidebar. The side menu covers the whole screen on an upright phone and keeps that width when the phone is sideways.

### 🥗 Nutrition

- **Macro ring**: a donut of where today's calories came from, with calories eaten and left in the middle and a labelled bar per macro. The colours were checked to be distinguishable with colour blindness.
- **Food diary** by meal. You can search your household's foods or pick a recent one. Barcodes are looked up on [Open Food Facts](https://world.openfoodfacts.org/) through your server and cached there. You can also quick-add calories and macros, or create a food. Each entry stores a snapshot of its nutrients, so editing a food later never changes your history.
- **Water** with one-tap buttons, and **weigh-ins** (one per day) next to your intake.
- **Daily targets** for calories, protein, carbs, fat and water:
  - A new account is asked a few questions first: sex (for the energy formula, with "prefer not to say"), birth year, height, current weight, goal (lose, maintain or gain), goal weight, weekly pace and activity level. The answers can be skipped.
  - VigorTally calculates the targets from the answers and shows how long reaching the goal weight should take. The current weight becomes the first weigh-in.
  - **Profile & goals** has **Recalculate targets** for later, and every number can be changed by hand.

  <details>
  <summary>How the targets are calculated</summary>

  - **Resting energy:** the Mifflin-St Jeor formula. "Prefer not to say" uses the average of the male and female versions.
  - **Daily energy:** resting energy times an activity factor, from 1.2 (mostly sitting) to 1.9 (extremely active).
  - **Goal:** about 7700 kcal per kg of body weight, spread over the week, so 0.5 kg a week is about 550 kcal a day. Calories never go below your resting energy or 1200 kcal.
  - **Protein:** 2.0 g per kg of goal weight when losing, 1.8 g per kg when gaining, 1.6 g per kg when maintaining.
  - **Fat:** 25 % of calories (at least 0.6 g per kg). Carbs make up the rest.
  - **Water:** 35 ml per kg.

  These are estimates to start from, not medical advice.

  </details>

### 🍳 Kitchen (pull-down panel in Nutrition)

- **Today**: what's planned for today, logged to your diary in one tap.
- **Recipes**:
  - Ingredients are linked to foods, and nutrition per serving is worked out automatically. An amount is either grams or a quantity and unit ("1 tbsp"); see [Ingredient units](#ingredient-units).
  - A recipe can state its nutrition directly, for example after an import. The stated values then win over the linked ingredients.
  - Description, prep, cook and total time, tags, and categories ("Mealprep", "Breakfast") that plan rules can filter on.
  - Recipes can be imported from a URL (schema.org recipe data, which most recipe sites publish).
- **Plan**: a 7-day planner with breakfast, lunch, dinner, snack, side, drink and dessert slots. An entry is a recipe or just a note ("leftovers", "eating out"). A meal can repeat weekly, or [recurring rules](#recurring-meal-plan-rules) fill the plan for you.
- **Shopping**: the list worked out from your plan, plus a forecast of when you need to shop next.

#### How the shopping list works

You never count your cupboards. VigorTally works it out from what you already enter:

1. **Plan.** The planner knows which ingredients the meals up to your next shopping day need.
2. **Buy.** Ticking an item off the list records it as bought.
3. **Eat.** Foods and recipes logged in the diary by anyone in the household count as used.
4. **Gap.** What's planned minus what's assumed to be at home becomes the list. The forecast shows how long the planned meals are covered.

The assumed stock is a running balance that never goes below zero, so food eaten before you bought it, or extra food eaten off the plan, can't cancel out a purchase. Anything else you need can be added to the list by hand.

Ingredients the list can't count (not linked to a food, or without an amount that turns into grams) are listed under **Not on the list**, so you can buy them by hand.

#### Ingredient units

An ingredient has either an amount in grams or a quantity and a unit. A quantity and unit become grams like this, in order:

1. The linked food's serving with the same name: "1 tbsp" of oats with an 8 g `tbsp` serving is 8 g.
2. The unit's default: 1 `tbsp` is 15 g.
3. Otherwise the ingredient stays out of the nutrition and the shopping list. It still shows in the recipe.

Each household starts with g, kg, ml, l, tsp, tbsp, cup and pinch, which have defaults (volumes count as water), and piece, clove, slice and can, which don't because they depend on the food. Units are managed through `GET/PUT/DELETE /api/units`.

#### Recurring meal plan rules

A rule fills one meal on one weekday, for example "lunch on Monday: a recipe tagged Mealprep". There is at most one rule per weekday and meal.

- **Filter rules** pick a recipe that has every tag in `all`, at least one tag in `any` (if given) and no tag in `none`, ignoring case, and that is in one of the rule's categories (if given). The pick is seeded by household, date, meal and rule, so every device shows the same recipe for the same day.
- **Fixed rules** rotate through a list of recipes, one step per week (Monday to Sunday).

Rules don't write anything by themselves:

- `GET /api/meal-plan/preview?from=…&to=…` shows the plan with rule suggestions for the free slots (`source: "rule"`) next to the stored entries (`source: "entry"`).
- `POST /api/meal-plan/apply-rules` writes the suggestions. By default it fills 28 days: from today up to, but not including, `until`. It never changes a slot that already has an entry and never deletes anything, so it is safe to run again. With `dryRun: true` it only reports what it would create.

Rules are managed through `GET/PUT/DELETE /api/meal-plan/rules`, categories through `GET/PUT/DELETE /api/categories`.

#### Migrating from Mealie

`POST /api/import/mealie` loads a converted Mealie export in one call. You generate the ids (UUIDs), so running the import again updates the same rows instead of adding new ones. Do a dry run first:

```bash
# Sign in once and keep the session cookie.
curl -c vt.cookies -H 'content-type: application/json' \
  -d '{"email":"you@example.com","password":"…"}' http://localhost:8080/api/auth/login
# With "dryRun": true in the file nothing is written; then set it to false and run again.
curl -b vt.cookies -H 'content-type: application/json' \
  --data-binary @mealie.json http://localhost:8080/api/import/mealie
```

The body has up to five sections. All are optional and processed in this order, so later sections can refer to rows of earlier ones (and to anything already in VigorTally):

```json
{
  "dryRun": false,
  "units": [{ "id": "uuid", "name": "scoop", "gramsDefault": 30 }],
  "categories": [{ "id": "uuid", "name": "Mealprep", "colour": "#3a95e9" }],
  "recipes": [
    {
      "id": "uuid",
      "name": "Taco Rice",
      "servings": 2,
      "ingredients": [
        {
          "foodId": null,
          "text": "250 g ground beef",
          "grams": null,
          "quantity": null,
          "unitId": null
        }
      ],
      "instructions": "step 1\nstep 2",
      "tags": ["Beef", "Mealprep"],
      "categoryIds": [],
      "sourceUrl": null,
      "description": "…",
      "prepMinutes": 10,
      "cookMinutes": 20,
      "totalMinutes": 30,
      "nutritionOverride": { "kcal": 620, "protein": 42, "carbs": 60, "fat": 21 }
    }
  ],
  "mealPlan": [
    {
      "id": "uuid",
      "date": "2026-11-29",
      "meal": "dinner",
      "recipeId": "uuid or null",
      "label": "",
      "servings": 1
    }
  ],
  "rules": [
    {
      "id": "uuid",
      "dayOfWeek": 1,
      "meal": "lunch",
      "kind": "filter",
      "tagFilter": { "all": ["Mealprep"], "any": [], "none": [] },
      "categoryIds": [],
      "recipeIds": [],
      "servings": null,
      "active": true
    }
  ]
}
```

- Each row has the same fields and limits as the matching single-item endpoint (`PUT /api/recipes/:id` and so on).
- A plan entry has either a `recipeId` or a `label`, never both. `dayOfWeek` runs from 1 (Monday) to 7 (Sunday). Meals are `breakfast`, `lunch`, `dinner`, `snack`, `side`, `drink` and `dessert`.
- Unit and category names are unique per household, ignoring case. If a name already exists (every household has the default units), the row is rejected and the message names the existing id. Use that id instead; `GET /api/units` lists them.
- Rows are checked one by one. A bad row (invalid, an unknown reference, a second rule for the same weekday and meal) is listed in `errors` and skipped, and the rest is written. Each section is written in one transaction.
- The response counts what was `created`, `updated` and `skipped` in each section:

  ```json
  {
    "dryRun": false,
    "created": { "units": 1, "categories": 1, "recipes": 1, "mealPlan": 1, "rules": 1 },
    "updated": { "units": 0, "categories": 0, "recipes": 0, "mealPlan": 0, "rules": 0 },
    "skipped": { "units": 0, "categories": 0, "recipes": 0, "mealPlan": 0, "rules": 1 },
    "errors": [
      {
        "section": "rules",
        "index": 1,
        "id": "uuid",
        "message": "Another rule already plans this slot (id …)"
      }
    ]
  }
  ```

### 🏃 Activities

- **Strength training** with a set-and-rep logger in the style of a paper log:
  - Templates (with supersets and notes) and quick start
  - A PREVIOUS column with your last numbers. Ticking an empty set copies them.
  - Warm-up, drop and failure sets, and a rest timer after every set
  - Estimated 1RM, and the volume of each workout
- **Every other sport**:
  - Presets for running, cycling, swimming, hiking, skiing/snowboarding, bouldering and yoga
  - Custom activities with your own fields (numbers with units, distances, durations, text)
  - Sessions logged with date, duration and notes

### 📊 Statistics

You build the dashboard from widgets. Each widget charts a metric as a **line**, **bars** or a **big number**, over a range from 7 days to a year, grouped by day, week or month. The metrics are:

- Body weight, calories, protein, carbs, fat and water
- Workouts, training volume, and the estimated 1RM of a chosen exercise
- Sessions, active time and distance, across all activities or for one

Every chart shows the value under your cursor or finger and has a "Show data" table. New accounts start with a useful default dashboard.

### 📱 Companion app (Android and iOS)

- **Pairing:** scan the QR code from **Profile → Connected devices → Connect app**, or type in the server address and code.
- **Offline first:**
  - Workouts, diary entries, water and weigh-ins are queued on the phone and sent once the server is reachable.
  - The badge on your profile picture shows changes that are still waiting.
  - Every write uses a client-generated ID, so retries never create duplicates.
- **Screens:**
  - The workout logger, with haptic feedback when a rest ends
  - Nutrition, with a camera barcode scanner
  - Today's planned meals (notes such as "leftovers" have no log button)
  - The same dashboard as the web app

Recipes, templates, settings and the dashboard layout are edited in the web app.

## Self-hosting

You need Docker with the Compose plugin (`docker compose version` should print a version). VigorTally is one container that serves both the API and the web app. There is no published image yet, so Compose builds it from this repository. The first build takes a few minutes.

### Run it with Docker Compose

1. **Get the code.**

   ```bash
   git clone https://github.com/MaximScribe/vigortally.git
   cd vigortally/docker
   ```

2. **Optional: configure it.** Copy the example settings and set `PUBLIC_URL` to the address your phone will use:

   ```bash
   cp .env.example .env
   ```

   Without a `.env`, VigorTally runs on port 8080 in UTC, and you can still pair the app by typing in the server address.

3. **Start it.**

   ```bash
   docker compose up -d --build
   ```

4. **Check that it's running.** `docker compose ps` shows `healthy` after a few seconds, and `docker compose logs -f` follows the logs.

5. **Open `http://<your-server>:8080`** and create the admin account. The first account becomes the admin.

This is the whole compose file ([`docker/compose.yml`](docker/compose.yml)):

```yaml
name: vigortally

services:
  vigortally:
    image: vigortally/vigortally:latest
    build:
      context: ..
    pull_policy: build
    container_name: vigortally
    restart: unless-stopped
    ports:
      - '${VIGORTALLY_PORT:-8080}:8080'
    environment:
      PUBLIC_URL: ${PUBLIC_URL:-}
      TZ: ${TZ:-UTC}
    volumes:
      - vigortally-data:/data

volumes:
  vigortally-data:
```

With no `DATABASE_URL` set, VigorTally uses an embedded PostgreSQL (PGlite) stored in the `vigortally-data` volume.

| Task       | Command (in `vigortally/docker`)                   |
| ---------- | -------------------------------------------------- |
| Update     | `git pull && docker compose up -d --build`         |
| Stop       | `docker compose down` (your data stays)            |
| Logs       | `docker compose logs -f vigortally`                |
| Delete all | `docker compose down -v` (also deletes your data!) |

### With PostgreSQL

For several users, or if you already run Postgres, use the second compose file. It starts a `postgres:17` container next to VigorTally. Set `POSTGRES_PASSWORD` in `.env` first:

```bash
docker compose -f compose.postgres.yml up -d --build
```

To use a Postgres server you already run instead, keep `compose.yml` and add `DATABASE_URL: postgres://user:password@host:5432/vigortally` under `environment`.

### Configuration

These go in `docker/.env`:

| Variable            | Default | Meaning                                                                                                     |
| ------------------- | ------- | ----------------------------------------------------------------------------------------------------------- |
| `PUBLIC_URL`        | –       | The address your devices use, e.g. `https://vigortally.your-tailnet.ts.net`. Goes into the pairing QR code. |
| `VIGORTALLY_PORT`   | `8080`  | The port on the host.                                                                                       |
| `TZ`                | `UTC`   | The server's time zone, e.g. `Europe/Berlin`.                                                               |
| `POSTGRES_PASSWORD` | –       | Only for `compose.postgres.yml`: the database password.                                                     |

The container also reads these, set under `environment` in the compose file:

| Variable       | Default | Meaning                                                                                           |
| -------------- | ------- | ------------------------------------------------------------------------------------------------- |
| `DATABASE_URL` | –       | `postgres://…` for an external database. Without it, the embedded database in `DATA_DIR` is used. |
| `DATA_DIR`     | `/data` | Where the embedded database lives.                                                                |
| `PORT`         | `8080`  | HTTP port inside the container.                                                                   |
| `LOG_LEVEL`    | `info`  | `debug`, `info`, `warn` or `error`. Logs are one JSON object per line.                            |

Database migrations run automatically on start, and the container has a healthcheck on `/api/health`. The image is tested on `amd64`; `docker buildx build --platform linux/arm64 .` builds it for a Raspberry Pi or ARM NAS (not yet tested on ARM).

### Reaching your server

The recommended setup is [Tailscale](https://tailscale.com/). Put the server on your tailnet, use `tailscale serve` for automatic HTTPS, install Tailscale on your phone, and set `PUBLIC_URL` to the tailnet address. Your server never has to be exposed to the internet.

Any other route works too: a reverse proxy with HTTPS (Caddy, Traefik, Nginx Proxy Manager), WireGuard, or a tunnel. The companion app warns you if you use plain HTTP outside a private network.

### Backups

- **Built-in database:** stop the container and archive the volume:

  ```bash
  docker compose stop
  docker run --rm -v vigortally_vigortally-data:/data -v "$PWD":/backup alpine tar czf /backup/vigortally-data.tgz -C /data .
  docker compose start
  ```

  `docker volume ls` lists the volume.

- **PostgreSQL:** `docker compose -f compose.postgres.yml exec db pg_dump -U vigortally vigortally > vigortally.sql`.
- **Any user:** **Profile → Export & server → Download my data** gives a JSON file with everything they logged.

### Building the companion app

The app is in `apps/mobile` (Expo SDK 58). For development, run `npm install` at the repository root, then `npm run start -w @vigortally/mobile`. Open it in a development build, or build an APK or IPA with [EAS Build](https://docs.expo.dev/build/introduction/). Store releases are planned.

## Privacy and security

- Your data stays on your server, with no telemetry. The only outside requests are barcode lookups to Open Food Facts (only the barcode is sent) and pages you import recipes from.
- Passwords are hashed with scrypt, and session and device tokens are stored only as hashes.
- Web sessions use an HttpOnly cookie. Phones get their own device token, which you can revoke from **Connected devices**.
- Failed logins and pairing attempts are rate-limited. Pairing codes work once and expire after 10 minutes.
- Every API route requires a session except an explicit list of public endpoints. Users can only read or change their own records and their household's shared ones.

## Architecture

```
┌───────────────┐        ┌──────────────────────────────────┐
│ Web app       │───────▶│ VigorTally server (Node, Hono)   │──▶ PostgreSQL or embedded PGlite
│ (React)       │ cookie │  REST API · web app · migrations │──▶ Open Food Facts (cached)
└───────────────┘        │                                  │
┌───────────────┐ Bearer │                                  │
│ Companion app │───────▶│                                  │
│ (Expo) +      │ token  └──────────────────────────────────┘
│ offline queue │
└───────────────┘
```

### Tech stack

The whole project is TypeScript, in one npm-workspaces monorepo:

| Part            | Technology                                                                                                               |
| --------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Server          | Node.js, [Hono](https://hono.dev/), [Drizzle ORM](https://orm.drizzle.team/), PostgreSQL or PGlite                       |
| Web app         | React 19, Vite, TanStack Router and Query, hand-drawn SVG charts                                                         |
| Companion app   | [Expo](https://expo.dev/) (React Native), expo-router, expo-camera, SQLite key-value storage                             |
| Shared packages | `schema` (Zod API contract), `core` (domain logic), `client` (typed API client and offline outbox), `ui` (design tokens) |
| Tests           | Vitest, with an in-memory database and an in-memory fake API for the web app                                             |

## Roadmap

**1.0 (this release):** everything described above.

**Next:**

- [ ] Integrations: Health Connect / Apple Health (weight, workouts, Slopes ski days), Strava, GPX/FIT/CSV import, theCrag. Kilter is still being researched.
- [ ] Logging sport sessions and editing recipes on the phone
- [ ] Profile pictures, per-user dashboards shared with the household
- [ ] App store releases of the companion app
- [ ] Bloodwork and other body markers, next to weight in Nutrition

## Contributing

Ideas and feedback are welcome through issues. See [CONTRIBUTING.md](CONTRIBUTING.md) for the branching model, commit conventions, repository layout and development commands. The [CHANGELOG](CHANGELOG.md) lists what changed in each release.

## Inspiration and credits

VigorTally takes ideas from apps it admires: set-based workout loggers, calorie trackers, and [Mealie](https://github.com/mealie-recipes/mealie) for recipes and meal planning. VigorTally is an independent project and is not affiliated with any of them, or with any service named above.

Data sources:

- [Open Food Facts](https://world.openfoodfacts.org/): food and barcode data (ODbL)
- The built-in exercise library and activity presets are VigorTally's own.

## License

[MIT](LICENSE) © 2026 Thomas Lammerich
