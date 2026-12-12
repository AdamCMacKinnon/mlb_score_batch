import { Injectable, Logger } from '@nestjs/common';
// eslint-disable-next-line @typescript-eslint/no-unused-vars
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { JobType } from './enum/jobType.enum';
import { format } from 'date-fns';
import { JobStatus } from './enum/jobStatus.enum';
import { DataService } from '../data/data.service';
import { Batch } from './Entities/batch.entity';
import { Repository } from 'typeorm';
import { jobIdCreator } from '../utils/globals';
import { SeasonConfigService } from '../data/season-config.service';

@Injectable()
export class BatchService {
  constructor(
    private dataService: DataService,
    private seasonConfigService: SeasonConfigService,
    @InjectRepository(Batch)
    private batchRepository: Repository<Batch>,
  ) {}

  /**
   * BATCH SCHEDULE:
   * Every 5 minutes = score_updates
   * Daily, 5AM = pitcher_name_update
   * Daily, 8AM = pitcher_stats_update
   * Weekly, 6AM Friday = stuff_plus_update
   */

  // runs every 5 minutes, daily.
  @Cron(CronExpression.EVERY_5_MINUTES, {
    name: 'score_updates',
    timeZone: 'America/New_York',
  })
  async getScoreUpdate(season?: number, manualRun = false) {
    Logger.log('Starting Score Update Batch Job');
    try {
      const jobType = JobType.score_update;
      const date = format(new Date(), 'yyyy-LL-dd');
      const selectedSeason = this.seasonConfigService.resolveSeason(season);
      const getScores = await this.dataService.getScores(
        date,
        selectedSeason,
        manualRun,
      );
      const jobStatus =
        getScores.length <= 0 ? JobStatus.blank : JobStatus.success;
      await this.batchJobData(jobType, jobStatus, manualRun);
      Logger.log('Job Complete');
    } catch (error) {
      Logger.error('THERE WAS AN ERROR IN BATCH JOB! *** ' + error);
      await this.batchJobData(
        JobType.score_update,
        JobStatus.failure,
        manualRun,
      );
      if (manualRun) {
        throw error;
      }
    }
  }

  // runs every Friday at 6AM
  @Cron('0 6 * * 5', {
    name: 'stuff_plus_update',
    timeZone: 'America/New_York',
  })
  async getDailyStuffPlus(season?: number, manualRun = false) {
    Logger.log('Starting FG Pitcher Job');
    try {
      const jobType = JobType.stuff_plus_update;
      const selectedSeason = this.seasonConfigService.resolveSeason(season);
      const getStats = await this.dataService.getDailyStuffPlus(
        selectedSeason,
        manualRun,
      );
      const jobStatus =
        getStats.length <= 0 ? JobStatus.blank : JobStatus.success;
      await this.batchJobData(jobType, jobStatus, manualRun);
      Logger.log('Job Complete');
    } catch (error) {
      Logger.error('THERE WAS AN ERROR IN BATCH JOB! *** ' + error);
      await this.batchJobData(
        JobType.stuff_plus_update,
        JobStatus.failure,
        manualRun,
      );
      if (manualRun) {
        throw error;
      }
    }
  }

  @Cron(CronExpression.EVERY_DAY_AT_8AM, {
    name: 'pitcher_stats_update',
    timeZone: 'America/New_York',
  })
  async getPitcherStats(season?: number, manualRun = false) {
    Logger.log('Starting Daily Stuff Plus Job');
    try {
      const jobType = JobType.pitcher_stats_update;
      const selectedSeason = this.seasonConfigService.resolveSeason(season);
      const getStats = await this.dataService.getDailyPitcherStats(
        selectedSeason,
        manualRun,
      );
      const jobStatus =
        getStats.length <= 0 ? JobStatus.blank : JobStatus.success;
      await this.batchJobData(jobType, jobStatus, manualRun);
      Logger.log('Job Complete');
    } catch (error) {
      Logger.error('THERE WAS AN ERROR IN BATCH JOB! *** ' + error);
      await this.batchJobData(
        JobType.pitcher_stats_update,
        JobStatus.failure,
        manualRun,
      );
      if (manualRun) {
        throw error;
      }
    }
  }

  @Cron(CronExpression.EVERY_DAY_AT_5AM, {
    name: 'pitcher_list_update',
    timeZone: 'America/New_York',
  })
  async getPitcherList(season?: number, manualRun = false) {
    Logger.log('Starting Daily Pitcher List Job');
    try {
      const jobType = JobType.pitcher_list_update;
      const selectedSeason = this.seasonConfigService.resolveSeason(season);
      await this.dataService.updatePitcherList(selectedSeason, manualRun);
      const jobStatus = JobStatus.success;
      await this.batchJobData(jobType, jobStatus, manualRun);
      Logger.log('Job Complete');
    } catch (error) {
      Logger.error(
        `THERE WAS AN ERROR IN BATCH JOB! ${JobType.pitcher_list_update} *** ${error}`,
      );
      await this.batchJobData(
        JobType.pitcher_list_update,
        JobStatus.failure,
        manualRun,
      );
      if (manualRun) {
        throw error;
      }
    }
  }

  @Cron(CronExpression.EVERY_DAY_AT_7AM, {
    name: 'batter_list_update',
    timeZone: 'America/New_York',
  })
  async getBatterList(season?: number, manualRun = false) {
    Logger.log('Starting Daily Batter List Job');
    try {
      const jobType = JobType.batter_list_update;
      const selectedSeason = this.seasonConfigService.resolveSeason(season);
      await this.dataService.updateBatterList(selectedSeason, manualRun);
      const jobStatus = JobStatus.success;
      await this.batchJobData(jobType, jobStatus, manualRun);
      Logger.log('Job Complete');
    } catch (error) {
      Logger.error(
        `THERE WAS AN ERROR IN BATCH JOB! ${JobType.batter_list_update} *** ${error}`,
      );
      await this.batchJobData(
        JobType.batter_list_update,
        JobStatus.failure,
        manualRun,
      );
      if (manualRun) {
        throw error;
      }
    }
  }

  @Cron(CronExpression.EVERY_DAY_AT_9AM, {
    name: 'batter_stats_update',
    timeZone: 'America/New_York',
  })
  async getBatterStats(season?: number, manualRun = false) {
    Logger.log('Starting Daily Batter Stats Job');
    try {
      const jobType = JobType.batter_stats_update;
      const selectedSeason = this.seasonConfigService.resolveSeason(season);
      const getStats = await this.dataService.getDailyBatterStats(
        selectedSeason,
        manualRun,
      );
      const jobStatus =
        getStats.length <= 0 ? JobStatus.blank : JobStatus.success;
      await this.batchJobData(jobType, jobStatus, manualRun);
      Logger.log('Job Complete');
    } catch (error) {
      Logger.error('THERE WAS AN ERROR IN BATCH JOB! *** ' + error);
      await this.batchJobData(
        JobType.batter_stats_update,
        JobStatus.failure,
        manualRun,
      );
      if (manualRun) {
        throw error;
      }
    }
  }

  // runs after every batch job
  async batchJobData(
    jobType: JobType,
    jobStatus: JobStatus,
    manualRun = false,
  ) {
    const jobId = jobIdCreator(jobType);
    try {
      const batch = this.batchRepository.create({
        job_id: jobId,
        job_type: jobType,
        job_status: jobStatus,
      });
      await this.batchRepository.save(batch);
      Logger.log(`${jobType} Completed, Saving Status ${jobStatus} to table`);
    } catch (error) {
      Logger.error(`ERROR INSERTING BATCH DATA: ${error}`);
      if (manualRun) {
        throw error;
      }
    }
  }
}
