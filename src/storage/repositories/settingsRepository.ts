import { DEFAULT_CACHE_OPEN_THRESHOLD } from '@/shared/constants/product';
import type { AppSettings, SettingsPatch } from '@/shared/types/records';
import { applySettingsPatch } from '@/shared/utils/validate';
import type { AppDatabase } from '../db';

export class SettingsRepository {
  constructor(private readonly db: AppDatabase) {}

  async get(now = Date.now()): Promise<AppSettings> {
    return this.db.transaction('rw', this.db.settings, async () => {
      const existing = await this.db.settings.get('app');
      if (existing) return existing;
      const created: AppSettings = {
        id: 'app',
        cacheOpenThreshold: DEFAULT_CACHE_OPEN_THRESHOLD,
        autoLocalPlayback: true,
        storageLimitBytes: null,
        autoDownloadEligible: false,
        updatedAt: now,
      };
      await this.db.settings.put(created);
      return created;
    });
  }

  async update(patch: SettingsPatch, now = Date.now()): Promise<AppSettings> {
    const changes = applySettingsPatch(patch);
    return this.db.transaction('rw', this.db.settings, async () => {
      const current = await this.get(now);
      const next: AppSettings = { ...current, ...changes, id: 'app', updatedAt: now };
      await this.db.settings.put(next);
      return next;
    });
  }
}
