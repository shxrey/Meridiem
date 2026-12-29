import { describe, expect, it } from 'vitest';
import { MAX_PHOTO_BYTES, fitWithin, photoProblem } from '../src/core/photo';

describe('photoProblem', () => {
  it('accepts images up to 12 MB, and files a phone gave no type', () => {
    expect(photoProblem({ type: 'image/heic', size: 5 })).toBeNull();
    expect(photoProblem({ type: '', size: 5 })).toBeNull();
    expect(photoProblem({ type: 'image/png', size: MAX_PHOTO_BYTES })).toBeNull();
  });

  it('says why a file is refused', () => {
    expect(photoProblem({ type: 'application/pdf', size: 5 })).toMatch(/isn't a photo/);
    expect(photoProblem({ type: 'image/png', size: MAX_PHOTO_BYTES + 1 })).toMatch(/12 MB/);
  });
});

describe('fitWithin', () => {
  it('shrinks the longest side to 1024 and never enlarges', () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: 1024, height: 768 });
    expect(fitWithin(3024, 4032)).toEqual({ width: 768, height: 1024 });
    expect(fitWithin(640, 480)).toEqual({ width: 640, height: 480 });
    expect(fitWithin(20_000, 5)).toEqual({ width: 1024, height: 1 });
    expect(fitWithin(5, 20_000)).toEqual({ width: 1, height: 1024 });
  });
});
