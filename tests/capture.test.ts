import { describe, expect, it } from 'vitest';
import { putBack } from '../src/core/capture';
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
