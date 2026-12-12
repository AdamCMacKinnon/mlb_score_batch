import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { AppModule } from '../app.module';
import { BatchService } from './batch.service';
import { SeasonConfigService } from '../data/season-config.service';

const JOBS = {
  'score-update': 'getScoreUpdate',
  'stuff-plus': 'getDailyStuffPlus',
  'pitcher-stats': 'getPitcherStats',
  'pitcher-list': 'getPitcherList',
  'batter-stats': 'getBatterStats',
  'batter-list': 'getBatterList',
} as const;

type JobName = keyof typeof JOBS;

async function runBatch() {
  let app;

  try {
    const [jobName, seasonArg, ...extraArgs] = process.argv.slice(2);

    if (!jobName || !(jobName in JOBS)) {
      throw new Error(
        `Unknown job "${jobName ?? ''}". Available jobs: ${Object.keys(JOBS).join(', ')}`,
      );
    }

    if (extraArgs.length > 0) {
      throw new Error('Too many arguments provided.');
    }

    let seasonOverride: number | undefined;

    if (seasonArg !== undefined) {
      if (!/^\d+$/.test(seasonArg)) {
        throw new Error('Season must be a whole number.');
      }

      seasonOverride = Number(seasonArg);

      if (
        !Number.isInteger(seasonOverride) ||
        seasonOverride < 1900 ||
        seasonOverride > 2100
      ) {
        throw new Error(`Invalid MLB season: ${seasonArg}`);
      }
    }

    app = await NestFactory.createApplicationContext(AppModule);

    const batchService = app.get(BatchService);
    const seasonConfig = app.get(SeasonConfigService);

    // Validate the configured default season when no override is supplied.
    const season = seasonConfig.resolveSeason(seasonOverride);

    Logger.log(`Running ${jobName} for MLB season ${season}`);

    const methodName = JOBS[jobName as JobName];
    await batchService[methodName](season, true);

    Logger.log(`${jobName} execution completed.`);
  } catch (error) {
    Logger.error(`Batch execution failed: ${error.message ?? error}`);
    process.exitCode = 1;
  } finally {
    if (app) {
      await app.close();
    }
  }
}

runBatch();
