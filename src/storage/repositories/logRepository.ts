import { LOG_LIMIT } from '@/shared/constants/product';
import type { LogRecord } from '@/shared/types/records';
import type { AppDatabase } from '../db';

export class LogRepository {
  constructor(private readonly db: AppDatabase) {}

  async write(entry: Omit<LogRecord, 'seq'>): Promise<void> {
    await this.db.logs.add(entry);
    const count = await this.db.logs.count();
    if (count <= LOG_LIMIT) return;
    const excess = await this.db.logs.orderBy('seq').limit(count - LOG_LIMIT).primaryKeys();
    await this.db.logs.bulkDelete(excess);
  }
}
