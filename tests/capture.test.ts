import { describe, expect, it } from 'vitest';
import { CaptureQueue, putBack } from '../src/core/capture';
import { readExpense } from '../src/core/expenses';

describe('putBack', () => {
  it('returns an entry that could not be saved to its empty field', () => {
    const field = { value: ' ', isConnected: true };
    expect(putBack(field, '120 groceries')).toBe(true);
    expect(field.value).toBe('120 groceries');
  });

  it('never joins it with something typed since', () => {
    const field = { value: '50 bus', isConnected: true };
    expect(putBack(field, '120 groceries')).toBe(false);
    expect(field.value).toBe('50 bus');
    expect(readExpense(`- ${field.value}`)).toBe(50);
  });

  it('does not hide it in a field that is gone', () => {
    const field = { value: '', isConnected: false };
    expect(putBack(field, '120 groceries')).toBe(false);
    expect(field.value).toBe('');
  });
});

describe('CaptureQueue', () => {
  it('saves in order, and tries again for the day an entry was sent on', async () => {
    const queue = new CaptureQueue();
    const saved: string[] = [];
    const retries: (() => void)[] = [];
    let broken = true;
    const save = (text: string) => async (day: string) => {
      if (text === '120 groceries' && broken) throw new Error('disk');
      saved.push(`${day} ${text}`);
    };
    const failed = (_error: unknown, retry: () => void) => void retries.push(retry);
    const first = queue.send('2027-01-05', save('120 groceries'), failed);
    const second = queue.send('2027-01-05', save('50 bus'), failed);
    expect(await Promise.all([first, second])).toEqual([false, true]);
    expect(saved).toEqual(['2027-01-05 50 bus']);

    // Midnight passes. It fails once more, then works.
    retries[0]!();
    const third = queue.send('2027-01-06', save('9 tea'), failed);
    expect(await third).toBe(true);
    broken = false;
    retries[1]!();
    await queue.send('2027-01-06', save('8 bread'), failed);
    expect(saved).toEqual([
      '2027-01-05 50 bus',
      '2027-01-06 9 tea',
      '2027-01-05 120 groceries',
      '2027-01-06 8 bread',
    ]);
  });
});
