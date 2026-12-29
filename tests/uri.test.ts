import { describe, expect, it } from 'vitest';
import { parseMeridiemUri } from '../src/core/uri';

describe('parseMeridiemUri', () => {
  it('defaults to open-today and rejects unknown actions', () => {
    expect(parseMeridiemUri({})).toEqual({ kind: 'open-today' });
    expect(parseMeridiemUri({ action: 'OPEN-TODAY' })).toEqual({ kind: 'open-today' });
    expect(parseMeridiemUri({ action: 'delete-vault' })).toEqual({
      error: 'Unknown Meridiem action "delete-vault".',
    });
  });

  it('parses add-todo and add-note and requires text', () => {
    expect(parseMeridiemUri({ action: 'add-todo', text: '  Buy milk  ' })).toEqual({
      kind: 'add-todo',
      text: 'Buy milk',
    });
    expect(parseMeridiemUri({ action: 'add-note', text: 'Idea' })).toEqual({
      kind: 'add-note',
      text: 'Idea',
    });
    expect(parseMeridiemUri({ action: 'add-todo' })).toEqual({
      error: 'Missing text for Meridiem link.',
    });
  });

  it('parses log-metric set and add modes and validates field and value', () => {
    expect(parseMeridiemUri({ action: 'log-metric', field: 'steps', value: '2500', mode: 'add' })).toEqual({
      kind: 'log-metric',
      field: 'steps',
      value: 2500,
      mode: 'add',
    });
    expect(parseMeridiemUri({ action: 'log-metric', field: 'weight', value: '71,4' })).toEqual({
      kind: 'log-metric',
      field: 'weight',
      value: 71.4,
      mode: 'set',
    });
    expect(parseMeridiemUri({ action: 'log-metric', value: '10' })).toEqual({
      error: 'Unknown metric "(none)".',
    });
    expect(parseMeridiemUri({ action: 'log-metric', field: 'bad', value: '10' })).toEqual({
      error: 'Unknown metric "bad".',
    });
    expect(parseMeridiemUri({ action: 'log-metric', field: 'steps' })).toEqual({
      error: 'Invalid value for steps.',
    });
    expect(parseMeridiemUri({ action: 'log-metric', field: 'steps', value: 'abc' })).toEqual({
      error: 'Invalid value for steps.',
    });
    expect(parseMeridiemUri({ action: 'log-metric', field: 'steps', value: '0' })).toEqual({
      error: 'Value for steps must be above 0.',
    });
  });

  it('parses set-habit for primary and extra habits with all states', () => {
    expect(parseMeridiemUri({ action: 'set-habit' })).toEqual({
      kind: 'set-habit',
      id: 'primary',
      state: true,
    });
    expect(parseMeridiemUri({ action: 'set-habit', id: 'Read Book', state: 'true' })).toEqual({
      kind: 'set-habit',
      id: 'read-book',
      state: true,
    });
    expect(parseMeridiemUri({ action: 'set-habit', id: 'read', state: 'reset' })).toEqual({
      kind: 'set-habit',
      id: 'read',
      state: false,
    });
    expect(parseMeridiemUri({ action: 'set-habit', id: 'read', state: 'false' })).toEqual({
      kind: 'set-habit',
      id: 'read',
      state: false,
    });
    expect(parseMeridiemUri({ action: 'set-habit', id: 'read', state: 'clear' })).toEqual({
      kind: 'set-habit',
      id: 'read',
      state: null,
    });
    expect(parseMeridiemUri({ action: 'set-habit', id: 'read', state: 'none' })).toEqual({
      kind: 'set-habit',
      id: 'read',
      state: null,
    });
    expect(parseMeridiemUri({ action: 'set-habit', id: '!!!' })).toEqual({
      error: 'Invalid habit id.',
    });
    expect(parseMeridiemUri({ action: 'set-habit', state: 'maybe' })).toEqual({
      error: 'Unknown habit state "maybe".',
    });
  });

  it('parses set-mood and clearing values', () => {
    expect(parseMeridiemUri({ action: 'set-mood', value: 'locked-in' })).toEqual({
      kind: 'set-mood',
      value: 'locked-in',
    });
    expect(parseMeridiemUri({ action: 'set-mood' })).toEqual({
      kind: 'set-mood',
      value: null,
    });
    expect(parseMeridiemUri({ action: 'set-mood', value: 'clear' })).toEqual({
      kind: 'set-mood',
      value: null,
    });
    expect(parseMeridiemUri({ action: 'set-mood', value: 'angry' })).toEqual({
      error: 'Unknown mood "angry".',
    });
  });

  it('parses start-focus with optional duration bounds', () => {
    expect(parseMeridiemUri({ action: 'start-focus' })).toEqual({
      kind: 'start-focus',
      minutes: null,
    });
    expect(parseMeridiemUri({ action: 'start-focus', minutes: '45.4' })).toEqual({
      kind: 'start-focus',
      minutes: 45,
    });
    expect(parseMeridiemUri({ action: 'start-focus', minutes: '0' })).toEqual({
      error: 'Focus minutes must be between 1 and 240.',
    });
    expect(parseMeridiemUri({ action: 'start-focus', minutes: '300' })).toEqual({
      error: 'Focus minutes must be between 1 and 240.',
    });
  });
});
