# Database and Season Semantics Audit

**Repository:** `AdamCMacKinnon/mlb_score_batch`  
**Branch:** `docs/database-season-audit`  
**Reviewed source ref:** `main` at `ee0d1ae51dd5ca00f60ea2f6e3adcab3d0e2b2e7`  
**Status:** Preliminary source-model audit; live PostgreSQL validation is still required.

## 1. Scope and evidence boundary

This review maps the TypeORM entities and ingestion code to expected table semantics. It does not claim that the deployed PostgreSQL schema matches the entities. No database connection, production schema dump, or representative live rows were available during this review.

Do not run migrations or backfills based on this preliminary document. First compare the live schema and data with the inventory below.

## 2. Table inventory and season classification

| Table | Current key in entity | Source-level purpose | Date/season interpretation | Preliminary classification |
|---|---|---|---|---|
| `batch` | `job_id` | Scheduled-job execution audit | `job_start` / `job_end` are execution timestamps, not baseball season identifiers | Operational/audit; no season key required |
| `game_data` | `game_pk` | MLB game-level scores and status | `game_date` is the game date; `season` exists but ingestion does not populate it | Game-level; retain game date and populate/validate season |
| `pitcher_name` | `fg_id` | Player identity/name lookup | No date or season field; identity data is not inherently season-specific | Reference/dimension; avoid duplicating by season unless source semantics require it |
| `batter_name` | `fg_id` | Player identity/name lookup | No date or season field; identity data is not inherently season-specific | Reference/dimension; avoid duplicating by season unless source semantics require it |
| `pitcher_stats` | `fg_id` | FanGraphs pitcher statistics | FanGraphs query is season-filtered via a source-code constant, but the row stores no season | Season-level snapshot; current key overwrites prior seasons |
| `batter_stats` | `fg_id` | FanGraphs batter statistics | FanGraphs query is season-filtered via a source-code constant, but the row stores no season | Season-level snapshot; current key overwrites prior seasons |
| `stuff_plus` | `fg_id` | FanGraphs pitcher Stuff+ metrics | Query is season/date-window filtered; table stores no season or as-of date | Season-level snapshot; current key overwrites prior seasons |
| `sc_pitch_percentiles` | `xmlbamid` | Statcast percentile/expected-stat metrics | Entity includes `year`, but the primary key omits it | Season-level; key does not currently allow multiple years per player |

### Important interpretation notes

- `pitcher_stats`, `batter_stats`, and `stuff_plus` are not historical tables as currently modeled. Their single-player primary keys and upserts on `fg_id` replace the prior row.
- `sc_pitch_percentiles` includes `year`, but `xmlbamid` alone is its primary key. If multiple years are intended, a composite key such as (`xmlbamid`, `year`) is a candidate, subject to inspection of the actual database and consumers.
- `game_data.game_pk` is a natural candidate for a stable game identifier, but the actual deployed constraints and write behavior must be verified. `game_date` and `season` are useful for filtering and reporting; they do not necessarily need to be part of the game primary key.
- The name tables appear to be reference/dimension tables. Player name/identity history (trades, name changes, identity merges) is a separate requirement from season-specific performance rows.
- The `batch` timestamps record job execution, not necessarily the source data's season or exact snapshot date. Do not use them alone to assign a season to existing player-stat rows.

## 3. Source-level findings

1. `src/utils/globals.ts` hard-codes `season = '2026'` and builds the FanGraphs endpoints from it.
2. `game_data` declares a nullable `season` column, but `DataService.dailyResults()` does not set it.
3. Batter and pitcher stats upsert on `['fg_id']`; neither entity declares a season column.
4. Stuff+ upserts on `['fg_id']`; its entity declares neither season nor snapshot date.
5. Statcast percentile entity declares `year`, but its primary key is only `xmlbamid`. No Statcast ingestion path was found in the reviewed application code.
6. No migration files or migrations directory were present in the reviewed repository tree. TypeORM configuration has `synchronize: false` and `migrationsRun: true`, with migrations expected under `dist/migrations/*.js`.

## 4. Existing-row season assignment: what can and cannot be inferred

The current source model does **not** provide enough information to reliably assign a historical season to existing `pitcher_stats`, `batter_stats`, or `stuff_plus` rows. The current constant only describes the query configuration in source code; it is not persisted with each row and does not prove which query produced existing data.

Potential evidence to examine before assigning seasons:

- Production and local database schema, including actual column types, nullability, primary keys, unique constraints, indexes, and defaults.
- Representative records and date/season distributions from `game_data` and `sc_pitch_percentiles`.
- Backups, CSV exports, ingestion logs, or known import dates that can establish the provenance of current player-stat rows.
- Whether local and production databases have diverged.

If provenance cannot be established, preserve the existing rows as **season unknown / legacy snapshot** during migration planning. Do not silently label them 2026 or any other year.

## 5. Read-only PostgreSQL inspection queries

Run these against the local database first, then production if permitted. They are read-only. Review the output before sharing it and remove hostnames, credentials, or any unrelated personal data. Do not share a `DATABASE_URL`.

### 5.1 Actual columns, types, nullability, and defaults

```sql
SELECT
  table_name,
  ordinal_position,
  column_name,
  data_type,
  udt_name,
  is_nullable,
  column_default,
  numeric_precision,
  numeric_scale
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN (
    'batch',
    'game_data',
    'pitcher_name',
    'batter_name',
    'pitcher_stats',
    'batter_stats',
    'stuff_plus',
    'sc_pitch_percentiles'
  )
ORDER BY table_name, ordinal_position;
```

### 5.2 Actual primary keys, unique constraints, and foreign keys

```sql
SELECT
  tc.table_name,
  tc.constraint_name,
  tc.constraint_type,
  kcu.column_name,
  kcu.ordinal_position
FROM information_schema.table_constraints tc
LEFT JOIN information_schema.key_column_usage kcu
  ON tc.constraint_schema = kcu.constraint_schema
 AND tc.constraint_name = kcu.constraint_name
 AND tc.table_name = kcu.table_name
WHERE tc.constraint_schema = 'public'
  AND tc.table_name IN (
    'batch',
    'game_data',
    'pitcher_name',
    'batter_name',
    'pitcher_stats',
    'batter_stats',
    'stuff_plus',
    'sc_pitch_percentiles'
  )
ORDER BY tc.table_name, tc.constraint_name, kcu.ordinal_position;
```

### 5.3 Index definitions

```sql
SELECT tablename, indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename IN (
    'batch',
    'game_data',
    'pitcher_name',
    'batter_name',
    'pitcher_stats',
    'batter_stats',
    'stuff_plus',
    'sc_pitch_percentiles'
  )
ORDER BY tablename, indexname;
```

### 5.4 Row counts and date/season coverage

```sql
SELECT 'batch' AS table_name, COUNT(*) AS row_count FROM batch
UNION ALL SELECT 'game_data', COUNT(*) FROM game_data
UNION ALL SELECT 'pitcher_name', COUNT(*) FROM pitcher_name
UNION ALL SELECT 'batter_name', COUNT(*) FROM batter_name
UNION ALL SELECT 'pitcher_stats', COUNT(*) FROM pitcher_stats
UNION ALL SELECT 'batter_stats', COUNT(*) FROM batter_stats
UNION ALL SELECT 'stuff_plus', COUNT(*) FROM stuff_plus
UNION ALL SELECT 'sc_pitch_percentiles', COUNT(*) FROM sc_pitch_percentiles;

SELECT
  season,
  MIN(game_date) AS first_game_date,
  MAX(game_date) AS last_game_date,
  COUNT(*) AS games
FROM game_data
GROUP BY season
ORDER BY season NULLS FIRST;

SELECT
  year,
  COUNT(*) AS players
FROM sc_pitch_percentiles
GROUP BY year
ORDER BY year;
```

### 5.5 Representative game and player rows

These return small samples. Player rows deliberately include identifiers and a few fields only.

```sql
SELECT game_pk, game_date, season, home_team, away_team, game_code
FROM game_data
ORDER BY game_date DESC
LIMIT 20;

SELECT fg_id, xmlbamid, innings_pitched, era, f_war
FROM pitcher_stats
ORDER BY fg_id
LIMIT 20;

SELECT fg_id, xmlbamid, pa, hr, obp, slg
FROM batter_stats
ORDER BY fg_id
LIMIT 20;

SELECT fg_id, xmlbamid, sp_stuff, sp_location, sp_pitching
FROM stuff_plus
ORDER BY fg_id
LIMIT 20;

SELECT xmlbamid, year, xwoba, xera, exit_velo
FROM sc_pitch_percentiles
ORDER BY year DESC, xmlbamid
LIMIT 20;

SELECT job_type, job_status, MIN(job_start) AS first_run,
       MAX(job_start) AS last_run, COUNT(*) AS executions
FROM batch
GROUP BY job_type, job_status
ORDER BY job_type, job_status;
```

## 6. Preliminary findings from the supplied live-database exports

The user confirmed that the supplied CSV exports labelled 5.1–5.5 were taken from the **production PostgreSQL database**. The findings below therefore describe the production snapshot represented by those exports. Local-vs-production comparison remains outstanding.

### 6.1 Columns and types (5.1)

- The exported columns broadly match the TypeORM entity model for the eight tables.
- The live table types confirm `game_data.game_pk` is an integer primary key candidate; `game_date` is stored as character varying, and `season` is nullable character varying.
- `pitcher_stats` numeric columns use precision 5 with scales matching the entity definitions (for example innings pitched 5,1; ERA/FIP family 5,2; BABIP against 5,3).
- `batter_stats` rate and percentage columns use numeric precision 5, scale 3; exit velocity uses 5,1. This matches the intended numeric definitions in the entity.
- `stuff_plus` metrics are nullable integers, consistent with the current integer-like Stuff+ model.
- **Potential data-model concern:** every nullable metric in `sc_pitch_percentiles` is stored as integer, including `xwoba`, `xba`, `xslg`, `xiso`, `xobp`, `brl_percent`, `exit_velo`, `fb_velo`, and spin metrics. Several of these are commonly fractional measurements/statistics. The current entity's bare `@Column()` declarations also infer integer for TypeScript `number`. Verify the upstream values and actual stored precision before changing types; this is a strong candidate for a targeted precision review.
- `batch.job_start` and `job_end` are `timestamp without time zone`, with `now()` defaults. Any interpretation of these timestamps as local time or UTC needs an explicit convention.
- The export shows the five visible `batch` columns with ordinal positions 2 through 6. Since the first ordinal position is absent from the CSV, confirm whether an omitted first column exists or whether the export shifted ordinal positions before treating this as an entity/schema mismatch.

### 6.2 Constraints and indexes (5.2 and 5.3)

- Primary keys match the entity definitions: `batch.job_id`; `game_data.game_pk`; `pitcher_name.fg_id`; `batter_name.fg_id`; `pitcher_stats.fg_id`; `batter_stats.fg_id`; `stuff_plus.fg_id`; and `sc_pitch_percentiles.xmlbamid`.
- The constraints export shows primary keys and generated NOT NULL check constraints. No foreign-key constraints or additional unique constraints appear in the supplied output.
- The index export shows exactly one unique primary-key index per table and no additional indexes.
- Therefore, the current database confirms the central historical-data limitation: pitcher/batter/stuff+ are unique by player only, and Statcast percentiles are unique by MLBAM player ID only, not by season/year.
- No additional query indexes were found for common date/season lookups. Whether these are needed depends on actual query patterns and row volumes.

### 6.3 Batch execution history (5.5)

All six job types in the supplied grouped result appear only with `SUCCESS` status:

| Job type | Executions | First recorded run | Last recorded run |
|---|---:|---|---|
| `score_updates` | 64,661 | 2026-04-18 13:25:00.166 | 2026-11-29 02:25:00.119 |
| `pitcher_list_update` | 224 | 2026-04-19 09:00:36.928 | 2026-11-28 10:00:03.160 |
| `batter_list_update` | 224 | 2026-04-19 11:00:37.953 | 2026-11-28 12:00:06.212 |
| `pitcher_stats_update` | 224 | 2026-04-19 12:00:24.412 | 2026-11-28 13:00:03.137 |
| `batter_stats_update` | 225 | 2026-04-19 13:00:31.848 | 2026-11-28 14:00:06.404 |
| `stuff_plus_update` | 32 | 2026-04-24 10:00:13.811 | 2026-11-27 11:00:03.019 |

This establishes that the batch table contains a substantial execution history, but it does **not** establish that all writes succeeded. The source review found catch-and-log paths that suppress errors below the scheduler, so a recorded `SUCCESS` can be misleading. The timestamp columns lack timezone metadata; the displayed values should not be assigned a timezone without confirming the application's convention.

### 6.4 Row counts and date/season coverage (5.4.1 and 5.4.2)

The user subsequently supplied the two available 5.4 result exports:

| Table | Rows |
|---|---:|
| `batch` | 65,591 |
| `game_data` | 2,179 |
| `pitcher_name` | 464 |
| `batter_name` | 1,472 |
| `pitcher_stats` | 464 |
| `batter_stats` | 1,472 |
| `stuff_plus` | 464 |
| `sc_pitch_percentiles` | 0 |

Interpretation:

- `sc_pitch_percentiles` is empty in this database snapshot. This explains why the 5.4 query grouping by `year` and counting `players` returned no rows. There are no existing Statcast percentile rows or year values to preserve in this database. The entity/table design may still need to support future data, but there is no live data migration for this table in this snapshot.
- The three pitcher tables (`pitcher_name`, `pitcher_stats`, `stuff_plus`) each contain 464 rows. The batter name/stats tables each contain 1,472 rows. These matching counts are consistent with one current row per player in each table, but do not by themselves prove referential completeness or that every player has valid stats.
- `game_data` contains 2,179 rows.
- The season aggregation returned one group with `season = NULL`, `first_game_date = 2026-04-18`, `last_game_date = 2026-10-28`, and `games = 2,179`. Thus every game row is in the NULL-season group. The date range is consistent with 2026 games, but this is date-based inference—not a season value persisted in the database. The source-code finding that ingestion does not populate `season` is corroborated by the live data.
- The row count for `batch` is 65,591, while the six job-type counts in the supplied 5.5 grouped export sum to 65,590. Treat this as a low-priority reporting anomaly for now; do not spend further audit time reconciling the single-row difference unless it recurs or points to a broader integrity issue. The higher-value follow-up is to redesign batch-run recording and error reporting.

The 5.5 CSV is still only the grouped batch execution summary, not the representative game/player rows. Those samples remain outstanding.

## 7. Proposed uniqueness direction (not yet approved)

| Table | Candidate uniqueness | Decision still needed |
|---|---|---|
| `batch` | `job_id` | Existing key appears appropriate; confirm live constraint |
| `game_data` | `game_pk` | Confirm MLB game IDs are unique in the retained data and whether game records need doubleheader/game-type distinctions beyond MLB game PK |
| `pitcher_name` | `fg_id` | Keep as player identity lookup unless identity history is explicitly required |
| `batter_name` | `fg_id` | Keep as player identity lookup unless identity history is explicitly required |
| `pitcher_stats` | (`fg_id`, `season`) | Confirm whether the source row is season-to-date, final-season, or another snapshot; if snapshots are needed, include an as-of date/version |
| `batter_stats` | (`fg_id`, `season`) | Same snapshot semantics decision as pitcher stats |
| `stuff_plus` | (`fg_id`, `season`) or (`fg_id`, `season`, `as_of_date`) | Determine whether metrics are a season aggregate or periodic snapshots |
| `sc_pitch_percentiles` | (`xmlbamid`, `year`) | Confirm year-level source semantics and inspect existing duplicates before changing key |

These are design candidates, not migration instructions. A composite season key is appropriate only if each row represents one canonical record per player per season. If the application needs periodic snapshots during a season, the model needs an additional snapshot/as-of dimension.

## 8. Remaining acceptance work

- [x] Code-defined table inventory and source-level date/season classification documented.
- [x] Compare supplied database columns/types with TypeORM entity definitions (subject to the batch ordinal-position export anomaly).
- [x] Confirm supplied primary keys and index definitions.
- [x] Confirm supplied exports are from production.
- [x] Local database comparison deemed unnecessary for this audit; the user can rebuild the disposable local database from scratch and synchronize the schema from NestJS if needed.
- [x] Obtain row counts, game-season coverage, and Statcast year distribution (5.4.1–5.4.3); Statcast table is empty and all game rows have NULL season.
- [ ] Inspect representative game and player rows (5.5 queries 1–5; not present in the supplied CSV).
- [ ] Establish which existing player-stat rows have defensible season provenance.
- [ ] Document final per-table uniqueness rules after confirming actual data and intended snapshot semantics.
- [ ] Decide how to preserve unassignable legacy rows without fabricating a season.

**Batch observability follow-up:** The one-row discrepancy between the batch table count and grouped execution counts is explicitly deprioritized as a likely anomaly. The follow-on work should focus on a better batch execution record and reliable error logging/status semantics, rather than reconciling this isolated count. Existing Trello work items cover this: [Standardize batch-job execution contract](https://trello.com/c/8JmpXvuX/14-standardize-batch-job-execution-contract) and [Propagate ingestion and persistence failures](https://trello.com/c/L3GUkpjQ).

**Local-environment note:** The user does not require a local-vs-production comparison. The local database can be treated as rebuildable/disposable and recreated from scratch with the NestJS TypeORM schema synchronization workflow if needed. This does not change the production safety requirement: do not enable `synchronize` against production; use reviewed, versioned migrations for production schema changes.

**Current conclusion:** no production schema migration or historical season backfill should be started until the remaining representative-row evidence, player-stat provenance, and snapshot semantics have been reviewed.