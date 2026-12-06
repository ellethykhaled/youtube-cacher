import type { LogLevel } from '@/shared/types/records';
import { redact } from '@/shared/utils/redact';
import { LogRepository } from '@/storage/repositories/logRepository';

export class Logger {
  constructor(private readonly logs: LogRepository) {}

  debug(scope: string, message: string, data?: unknown): Promise<void> {
    return this.write('debug', scope, message, data);
  }

  info(scope: string, message: string, data?: unknown): Promise<void> {
    return this.write('info', scope, message, data);
  }

  warn(scope: string, message: string, data?: unknown): Promise<void> {
    return this.write('warn', scope, message, data);
  }

  error(scope: string, message: string, data?: unknown): Promise<void> {
    return this.write('error', scope, message, data);
  }

  private async write(level: LogLevel, scope: string, message: string, data?: unknown): Promise<void> {
    const safe = data === undefined ? null : redact(data);
    console[level](`[youtube-manager] ${scope}: ${message}`);
    await this.logs.write({ at: Date.now(), level, scope, message, data: safe });
  }
}
