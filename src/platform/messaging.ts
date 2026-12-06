import type { ClientRequest, Envelope, ResponseDataMap } from '@/shared/types/messages';

export class BackgroundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackgroundError';
  }
}

export async function callBackground<T extends ClientRequest['type']>(
  request: Extract<ClientRequest, { type: T }>,
): Promise<ResponseDataMap[T]> {
  const response = (await chrome.runtime.sendMessage(request)) as Envelope<ResponseDataMap[T]> | undefined;
  if (!response) throw new BackgroundError('YouTube Manager is not available.');
  if (!response.ok) throw new BackgroundError(response.error.message);
  return response.data;
}
