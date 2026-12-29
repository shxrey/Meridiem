import { requestUrl } from 'obsidian';
import {
  backendName,
  estimateRequest,
  readResponse,
  type Backend,
  type MealEstimate,
  type PhotoData,
} from '../core/estimate';

/**
 * Asks a backend for a meal's numbers. This is the only place that sends anything, and it only runs
 * when someone presses the button. Resolves with what to tell them when it fails.
 */
export async function estimateMeal(
  backend: Backend,
  description: string,
  photo: PhotoData | null,
): Promise<MealEstimate | string> {
  const { url, headers, body } = estimateRequest(backend, description, photo);
  try {
    const { status, text } = await requestUrl({
      url,
      method: 'POST',
      contentType: 'application/json',
      headers,
      throw: false,
      body,
    });
    return readResponse(backend, status, text);
  } catch {
    return backend.provider === 'gemini'
      ? "Couldn't reach Gemini. Check your connection and try again."
      : `Couldn't reach ${backendName(backend)}. Check that it's running.`;
  }
}
