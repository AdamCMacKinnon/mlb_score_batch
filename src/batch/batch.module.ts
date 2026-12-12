import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BatchService } from './batch.service';
import { Batch } from './Entities/batch.entity';
import { BatchRepository } from './batch.repository';
import { DataModule } from '../data/data.module';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    DataModule,
    TypeOrmModule.forFeature([Batch]),
  ],
  providers: [BatchService, BatchRepository],
})
export class BatchModule {}
