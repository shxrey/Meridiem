export const MAX_PHOTO_BYTES = 12 * 1024 * 1024;
export const MAX_PHOTO_EDGE = 1024;

/** Why a file can't be used as a meal photo, or `null` when it can. */
export function photoProblem({ type, size }: { type: string; size: number }): string | null {
  // Some phones hand over a photo without a type; reading it will tell.
  if (type !== '' && !type.startsWith('image/')) return "That file isn't a photo.";
  if (size > MAX_PHOTO_BYTES) return 'That photo is over 12 MB. Choose a smaller one.';
  return null;
}

/** The size a photo is drawn at: its longest side at most `edge`, and never enlarged. */
export function fitWithin(
  width: number,
  height: number,
  edge = MAX_PHOTO_EDGE,
): { width: number; height: number } {
  const scale = Math.min(1, edge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
