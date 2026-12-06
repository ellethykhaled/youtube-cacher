import type { AppDatabase } from '@/storage/db';
import { Logger } from '@/shared/logging/logger';
import { RuntimeRepository } from '@/storage/repositories/runtimeRepository';
import { SettingsRepository } from '@/storage/repositories/settingsRepository';

let started = false;

export function resetBootstrapForTests(): void {
  started = false;
}

export async function bootstrap(deps: {
  db: AppDatabase;
  now: () => number;
  createAlarm: () => Promise<void>;
  logger: Logger;
}): Promise<void> {
  const settings = new SettingsRepository(deps.db);
  const runtime = new RuntimeRepository(deps.db);
  await settings.get(deps.now());
  if (!started) {
    started = true;
    await runtime.markBoot(deps.now());
    try {
      await deps.logger.info('background', 'Service worker started');
    } catch (error) {
      console.error('[youtube-manager] background: log failed', error);
    }
  }
  await deps.createAlarm();
}
