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

## 6. Proposed uniqueness direction (not yet approved)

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

## 7. Remaining acceptance work

- [x] Code-defined table inventory and source-level date/season classification documented.
- [ ] Compare live local schema with TypeORM entity definitions.
- [ ] Compare live production schema with local schema (without exposing credentials).
- [ ] Inspect representative rows and establish which existing rows have defensible season provenance.
- [ ] Document per-table uniqueness rules after confirming actual data and intended snapshot semantics.
- [ ] Decide how to preserve unassignable legacy rows without fabricating a season.

**Current conclusion:** no schema migration or historical season backfill should be started until the live inspection output and source-data provenance have been reviewed.
