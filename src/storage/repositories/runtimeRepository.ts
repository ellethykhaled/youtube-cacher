import type { RuntimeStateRecord } from '@/shared/types/records';
import type { AppDatabase } from '../db';

export class RuntimeRepository {
  constructor(private readonly db: AppDatabase) {}

  async get(now = Date.now()): Promise<RuntimeStateRecord> {
    return this.db.transaction('rw', this.db.runtimeState, async () => {
      const existing = await this.db.runtimeState.get('runtime');
      if (existing) return existing;
      const created: RuntimeStateRecord = {
        id: 'runtime',
        bootedAt: now,
        lastAlarmAt: null,
        lastContentHelloAt: null,
      };
      await this.db.runtimeState.put(created);
      return created;
    });
  }

  async markBoot(at: number): Promise<RuntimeStateRecord> {
    const current = await this.get(at);
    const next = { ...current, bootedAt: at };
    await this.db.runtimeState.put(next);
    return next;
  }

  async markAlarm(at: number): Promise<void> {
    const current = await this.get(at);
    await this.db.runtimeState.put({ ...current, lastAlarmAt: at });
  }

  async markContentHello(at: number): Promise<void> {
    const current = await this.get(at);
    await this.db.runtimeState.put({ ...current, lastContentHelloAt: at });
  }
}
