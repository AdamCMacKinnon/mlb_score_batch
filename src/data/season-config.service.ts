import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class SeasonConfigService {
  constructor(private configService: ConfigService) {}

  resolveSeason(override?: number): number {
    const season = override ?? Number(this.configService.get('MLB_SEASON'));

    if (!Number.isInteger(season) || season < 1900 || season > 2100) {
      throw new Error(`Invalid MLB season: ${season}`);
    }

    return season;
  }
}
