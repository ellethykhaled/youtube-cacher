const SENSITIVE_KEY = /api[_-]?key|authorization|cookie|secret|token|password|url|query|signature/i;

function redactString(value: string): string {
  const lowered = value.toLowerCase();
  if (
    lowered.includes('googlevideo.com') ||
    lowered.includes('videoplayback') ||
    lowered.includes('signature=') ||
    /^https?:\/\//i.test(value)
  ) {
    return '[redacted-url]';
  }
  return value;
}

export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => redact(entry));
  if (typeof value === 'string') return redactString(value);
  if (!value || typeof value !== 'object') return value;
  const output: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    output[key] = SENSITIVE_KEY.test(key) ? '[redacted]' : redact(child);
  }
  return output;
}
