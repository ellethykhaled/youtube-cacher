import { YOUTUBE_API_KEY_FIELD } from '@/shared/constants/product';
import { assertApiKey } from '@/shared/utils/validate';

export interface SecretStore {
  getYoutubeApiKey(): Promise<string | null>;
  setYoutubeApiKey(value: string | null): Promise<void>;
}

export function chromeSecretStore(): SecretStore {
  return {
    async getYoutubeApiKey() {
      const stored = await chrome.storage.local.get(YOUTUBE_API_KEY_FIELD);
      const value: unknown = stored[YOUTUBE_API_KEY_FIELD];
      return typeof value === 'string' && value.length > 0 ? value : null;
    },
    async setYoutubeApiKey(value) {
      if (!value) {
        await chrome.storage.local.remove(YOUTUBE_API_KEY_FIELD);
        return;
      }
      await chrome.storage.local.set({ [YOUTUBE_API_KEY_FIELD]: value });
    },
  };
}

export async function writeYoutubeApiKey(store: SecretStore, apiKey: string): Promise<boolean> {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    await store.setYoutubeApiKey(null);
    return false;
  }
  await store.setYoutubeApiKey(assertApiKey(trimmed));
  return true;
}
