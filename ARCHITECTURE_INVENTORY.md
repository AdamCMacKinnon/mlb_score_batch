# Architecture Inventory — MLB Score Batch

**Repository:** `AdamCMacKinnon/mlb_score_batch`  
**Branch:** `docs/architecture-inventory`  
**Reviewed ref:** `main` at tree `ee0d1ae51dd5ca00f60ea2f6e3adcab3d0e2b2e7`  
**Review type:** Static source review; no application or database was executed.

## 1. Executive summary

This is a small NestJS 10 / TypeScript batch application backed by PostgreSQL through TypeORM 0.3. It runs six scheduled jobs. The MLB Stats API is used to retrieve the daily schedule and scores; FanGraphs endpoints provide pitcher and batter leaderboard/statistical data. The repository README also mentions Statcast, and a Statcast percentile entity is present, but the reviewed application code does not contain a Statcast ingestion client or write path.

The current implementation is compact, but several responsibilities are concentrated in a single `DataService`, season selection is a source-code constant, and the persistence model is mostly current-state rather than season-versioned. Job status reporting can also misclassify outcomes because service methods return inconsistent shapes and frequently catch and suppress their own errors.

No schema migrations, environment files, Docker configuration, or dedicated unit-test files are present in the tracked repository tree at the reviewed ref. The e2e test appears to be the default NestJS scaffold and does not match the current application (there is no root controller).

## 2. Application structure and runtime

### Modules and providers

- `AppModule` loads `ConfigModule.forRoot({ isGlobal: true, envFilePath: .env.<STAGE> })`, configures TypeORM asynchronously, and imports `BatchModule` and `DataModule`.
- `BatchModule` imports `ScheduleModule.forRoot()`, registers the eight entities through `TypeOrmModule.forFeature()`, and provides `BatchService`, `DataService`, and `BatchRepository`.
- `DataModule` registers the same entities and also provides `DataService` and `BatchService`.
- `BatchService` owns the cron schedules and delegates ingestion to `DataService`.
- `DataService` combines HTTP access, response parsing, data transformation, and TypeORM persistence.

**Architecture concern:** `BatchService` and `DataService` are declared as providers in both feature modules. Since both modules are imported by `AppModule`, this creates separate provider instances and may result in duplicate scheduler discovery/registration or confusing dependency ownership. Consolidate ownership so each service is provided once (and export/import it where needed).

### Runtime and deployment

- `src/main.ts` bootstraps a Nest HTTP application, enables permissive CORS, and listens on `PORT` or 5600.
- There are no controllers in `AppModule`; the app is primarily a scheduled worker despite exposing an HTTP listener.
- `Procfile` starts `npm run start:prod`.
- `package.json` targets Node 22 and uses NestJS 10, TypeORM 0.3, PostgreSQL's `pg` driver, Axios, Cheerio, and `@nestjs/schedule`.
- `STAGE=dev` is used by `start:dev`; `STAGE=prod` is used by production start scripts. Configuration loads `.env.<STAGE>`.
- TypeORM uses `DATABASE_URL`, disables schema synchronization, enables migrationsRun, enables SQL logging, and points migrations at `dist/migrations/*.js`. No migrations directory or migration files are present in the reviewed tree.
- No tracked `.env.*`, Dockerfile, docker-compose file, or CI workflow was found in the repository tree.

## 3. Scheduled batch jobs

All cron schedules specify `America/New_York`.

| Job type | Method | Schedule | DataService operation | Main destination |
|---|---|---|---|---|
| `score_updates` | `getScoreUpdate` | Every 5 minutes | `getScores(date)` | `game_data` |
| `stuff_plus_update` | `getDailyStuffPlus` | Friday at 6:00 AM | `getDailyStuffPlus()` | `stuff_plus` |
| `pitcher_stats_update` | `getPitcherStats` | Daily at 8:00 AM | `getDailyPitcherStats()` | `pitcher_stats` |
| `pitcher_list_update` | `getPitcherList` | Daily at 5:00 AM | `updatePitcherList()` | `pitcher_name` |
| `batter_list_update` | `getBatterList` | Daily at 7:00 AM | `updateBatterList()` | `batter_name` |
| `batter_stats_update` | `getBatterStats` | Daily at 9:00 AM | `getDailyBatterStats()` | `batter_stats` |

Each scheduled method attempts to write a status record to `batch`. The job ID is generated in `jobIdCreator()` using a UUID fragment, UTC date, and short job-type code.

### Data source and flow map

1. **MLB Stats API** — `https://statsapi.mlb.com/api/v1/schedule?sportId=1...` is queried for a single date. Game identifiers, team names, scores, run differentials, and status codes are mapped into `game_data`.
2. **FanGraphs API** — `https://www.fangraphs.com/api/leaders/major-league/data` is queried for pitcher and batter leaderboards. The pitcher endpoint supplies Stuff+ fields and conventional pitcher stats; the batter endpoint supplies batting and plate-discipline/contact fields.
3. **Persistence** — `DataService` writes through injected TypeORM repositories. Player/stat rows use `upsert` keyed by FanGraphs ID; game rows use `save`.
4. **Job audit** — `BatchService.batchJobData()` writes `job_id`, `job_type`, and `job_status` to `batch`.

**Important source-code distinction:** `updatePitcherList()` and `getDailyStuffPlus()` both use the same pitcher Stuff+ endpoint; `updateBatterList()` and `getDailyBatterStats()` both use the same batter endpoint. The exported `fgPlayerList` URL constant is not referenced elsewhere in the reviewed code. The repository contains a Statcast percentile entity, but no corresponding Statcast fetch/transform/persist flow was found.

## 4. Entity and table inventory

There are eight TypeORM entity classes. No explicit TypeORM relations or foreign-key relationship decorators are defined in the reviewed entities; associations are represented by shared identifiers.

| Entity | Table | Primary key | Purpose / notable fields |
|---|---|---|---|
| `Batch` | `batch` | `job_id` | Job type/status and start/end timestamps |
| `GameData` | `game_data` | `game_pk` | Date, home/away teams, scores, run differentials, game status, optional season |
| `PitcherName` | `pitcher_name` | `fg_id` | FanGraphs ID, MLBAM ID, player name |
| `BatterName` | `batter_name` | `fg_id` | FanGraphs ID, MLBAM ID, player name |
| `PitcherStats` | `pitcher_stats` | `fg_id` | Traditional and rate stats, innings pitched, ERA/FIP/xFIP, WAR |
| `BatterStats` | `batter_stats` | `fg_id` | Counting stats, AVG/OBP/SLG/ISO/BABIP, K/BB%, EV, barrel/hard-hit and swing rates |
| `StuffPlusMetrics` | `stuff_plus` | `fg_id` | Pitch-type Stuff+ short/long values and overall stuff/location/pitching values |
| `SCPitchPercentiles` | `sc_pitch_percentiles` | `xmlbamid` | Statcast-style expected stats, contact/discipline, arm strength and pitch metrics; includes a `year` column |

### Data-model observations

- `game_data` has a `season` column, but `dailyResults()` does not populate it.
- The player name and statistical tables are keyed only by `fg_id`; the upserts overwrite the prior row for that player. They therefore represent the latest imported season/state, not a historical season archive.
- `sc_pitch_percentiles` includes `year`, but its entity is described in code as a marker and no ingestion path is currently implemented.
- MLBAM and FanGraphs IDs are stored as columns, but the entities do not define relations between name, stats, game, or percentile tables.
- Many numeric fields are declared non-nullable even though ingestion code uses `?? null` for missing source values. This is a schema/ingestion contract mismatch worth validating against the live database.
- Pitcher rate-stat properties are typed as strings while represented as PostgreSQL numeric columns. Numeric precision/scale is explicitly specified for many rate fields, so source values and rounding should be validated before persistence.

## 5. Configuration and season semantics

- Season is hard-coded as `const season = '2026'` in `src/utils/globals.ts`.
- FanGraphs pitcher and batter endpoint query strings derive season and date windows from that constant.
- A separate `fgPlayerList` constant embeds a 2015–2025 range, but no references to it were found.
- The MLB schedule ingestion uses the current local date formatted by `date-fns`; it does not derive or persist a season value.
- The `game_data.season` column is nullable and not assigned by the ingestion method.

**Implication:** there is no consistent, runtime-selectable season contract across sources and destinations. Before historical backfills or multi-season projections, define a canonical season parameter and decide whether tables store one current snapshot, one row per player-season, or append-only snapshots. This requires a migration and a deliberate uniqueness-key strategy, not just changing the constant.

## 6. Risks and technical debt (static-review findings)

### High priority

1. **Job result/status contracts are inconsistent.** `getScores()` is typed as `Promise<string>` but returns a game array on success, a status string for no games, and may return `undefined` after catching an error. The cron caller checks `.length`, so the no-games status string is truthy/non-empty and can be recorded as success. Other service methods also return inconsistent values or suppress exceptions.
2. **Errors can be hidden below the scheduler.** Several `DataService` methods catch and log errors instead of propagating a typed failure. Some row-level write methods also swallow persistence errors, allowing a job to be recorded as successful even when individual writes failed.
3. **Season history is not represented consistently.** Player/stat upserts use `fg_id` alone and overwrite previous data; game season is not populated. Historical imports need explicit season-aware keys and migration design.
4. **Duplicate provider registration.** `BatchService` and `DataService` are provided in both `BatchModule` and `DataModule`; this risks duplicate instances and scheduler side effects.

### Medium priority

5. **Player-list jobs are not clearly separate list feeds.** They currently reuse the same leaderboard/stat endpoint as the stats jobs. The `fgPlayerList` constant appears unused and hard-codes a different season range.
6. **Persistence schema contracts need review.** Nullable source values are passed to several non-nullable columns; numeric fields have mixed string/number TypeScript types and precision assumptions.
7. **Game writes are not idempotent by explicit upsert.** `game_pk` is the primary key, but `dailyResults()` uses `save()`; repeated schedule polls may update/insert according to TypeORM behavior and should be tested for the intended update semantics.
8. **No explicit API client boundary or request policy.** Axios calls are embedded in `DataService`; timeouts, retries, rate limiting, response validation, and structured API error handling are not centralized.
9. **Unused/legacy abstractions.** `BatchRepository` is registered as a provider but `BatchService` uses a standard injected TypeORM repository. `DataService` injects a Batch repository that is not used in the reviewed file.
10. **Test scaffolding does not reflect the app.** The only test is an e2e scaffold expecting `GET /` to return `Hello World!`, but no controller is present. The test imports the full `AppModule`, which also makes database/environment dependencies part of the test setup.

## 7. Recommended refactor boundaries and sequence

1. **Stabilize contracts first:** define typed job results (records processed, skipped/empty, failure), remove swallowed errors from orchestration boundaries, and make batch audit status reflect actual persistence outcomes.
2. **Normalize module ownership:** make one module own scheduling and one module own data ingestion/persistence; provide each service once. Remove or properly implement the unused custom repository.
3. **Separate external clients from persistence:** introduce MLB and FanGraphs client/provider classes, typed response DTOs, request timeout/retry policy, and mapping functions. Keep `DataService` or dedicated ingestion services focused on orchestration.
4. **Introduce canonical season context:** accept season as explicit job input/configuration; make all source URLs and persisted rows use the same value. Decide between player-season composite keys and snapshot/history tables before migrations.
5. **Design schema migrations:** inspect the live PostgreSQL schema and data before changing keys, nullability, numeric precision, or constraints. Add migration tests and preserve existing production data.
6. **Build test seams:** unit-test mapping and job orchestration with mocked clients/repositories; add integration tests against disposable PostgreSQL; add an end-to-end test that exercises an actual supported route or a worker bootstrap.
7. **Operational hardening:** add structured logs, per-job metrics/record counts, failure visibility, health/readiness behavior if an HTTP process remains, and CI for build/lint/test.

## 8. Scope limits and follow-up validation

This inventory is based on the tracked source at the reviewed `main` ref. It does not establish the live PostgreSQL schema, actual production environment variables, deployed scheduler behavior, external API availability, or runtime data quality. Before schema changes, compare the entity definitions with the live database and inspect production/development environment configuration without exposing secrets.

The next assessment card should verify database/season semantics against the actual PostgreSQL schema and representative rows. That is a necessary dependency before proposing or executing migrations.
