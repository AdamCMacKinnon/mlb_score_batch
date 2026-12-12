import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataService } from './data.service';
import { BatchService } from '../batch/batch.service';
import { Batch } from '../batch/Entities/batch.entity';
import { GameData } from './Entities/gameData.entity';
import { StuffPlusMetrics } from './Entities/stuffplus.entity';
import { PitcherStats } from './Entities/pitcherStats.entity';
import { SCPitchPercentiles } from './Entities/sc_pitch_percentiles.entity';
import { PitcherName } from './Entities/pitcherName.entity';
import { BatterName } from './Entities/batterName.entity';
import { BatterStats } from './Entities/batterStats.entity';
import { SeasonConfigService } from './season-config.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Batch,
      GameData,
      StuffPlusMetrics,
      PitcherStats,
      SCPitchPercentiles,
      PitcherName,
      BatterName,
      BatterStats,
    ]),
  ],
  controllers: [],
  providers: [DataService, BatchService, SeasonConfigService],
})
export class DataModule {}
