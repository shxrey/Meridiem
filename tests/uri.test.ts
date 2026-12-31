import { describe, expect, it } from 'vitest';
import { LINK, metricPatch, parseMeridiemUri } from '../src/core/uri';

/** What Obsidian 1.16 hands a plugin: the query, with `action` replaced by the link's own name. */
function open(link: string) {
  const [name, query] = link.slice('obsidian://'.length).split('?') as [string, string?];
  const params: Record<string, string> = {};
  for (const pair of query?.split('&') ?? []) {
    const [key, value] = pair.split('=') as [string, string?];
    params[decodeURIComponent(key)] = value === undefined ? 'true' : decodeURIComponent(value);
  }
  return parseMeridiemUri({ ...params, action: name });
}

describe('links as Obsidian delivers them', () => {
  it('reads the verb from `do`, because Obsidian overwrites `action`', () => {
    expect(open('obsidian://meridiem')).toEqual({ kind: 'open-today' });
    expect(open('obsidian://meridiem?vault=My%20notes')).toEqual({ kind: 'open-today' });
    expect(open(`${LINK}add-todo&text=Buy%20milk%20%26%20eggs`)).toEqual({
      kind: 'add-todo',
      text: 'Buy milk & eggs',
    });
    expect(open(`${LINK}set-habit&id=${encodeURIComponent('पानी-पीना')}`)).toEqual({
      kind: 'set-habit',
      id: 'पानी-पीना',
      state: true,
    });
  });

  it('says so when a link never names what to do, instead of only opening today', () => {
    const error = 'This Meridiem link needs to say what to do, such as do=add-todo.';
    expect(open('obsidian://meridiem?action=add-todo&text=Milk')).toEqual({ error });
    expect(open('obsidian://meridiem?minutes=50')).toEqual({ error });
  });

  it('keeps a text with line breaks on one line', () => {
    expect(open(`${LINK}add-note&text=One%0A%23%23%20Big%203%0D%0Atwo`)).toEqual({
      kind: 'add-note',
      text: 'One ## Big 3 two',
    });
    expect(open(`${LINK}add-todo&text=%0A%20`)).toEqual({ error: 'Missing text for Meridiem link.' });
  });

  it('is not fooled by names every object has', () => {
    expect(open(`${LINK}constructor`)).toEqual({ error: 'Unknown Meridiem action "constructor".' });
    expect(open(`${LINK}log-metric&field=__proto__&value=1`)).toEqual({
      error: 'Unknown metric "__proto__".',
    });
    expect(open(`${LINK}set-habit&id=__proto__`)).toEqual({ error: 'Invalid habit id.' });
  });
});

describe('parseMeridiemUri', () => {
  it('defaults to open-today and rejects unknown actions', () => {
    expect(parseMeridiemUri({})).toEqual({ kind: 'open-today' });
    expect(parseMeridiemUri({ do: 'OPEN-TODAY' })).toEqual({ kind: 'open-today' });
    expect(parseMeridiemUri({ do: 'delete-vault' })).toEqual({
      error: 'Unknown Meridiem action "delete-vault".',
    });
  });

  it('parses add-todo and add-note and requires text', () => {
    expect(parseMeridiemUri({ do: 'add-todo', text: '  Buy milk  ' })).toEqual({
      kind: 'add-todo',
      text: 'Buy milk',
    });
    expect(parseMeridiemUri({ do: 'add-note', text: 'Idea' })).toEqual({
      kind: 'add-note',
      text: 'Idea',
    });
    expect(parseMeridiemUri({ do: 'add-todo' })).toEqual({
      error: 'Missing text for Meridiem link.',
    });
  });

  it('parses log-metric set and add modes and validates field and value', () => {
    expect(parseMeridiemUri({ do: 'log-metric', field: 'steps', value: '2500', mode: 'add' })).toEqual({
      kind: 'log-metric',
      field: 'steps',
      value: 2500,
      mode: 'add',
    });
    expect(parseMeridiemUri({ do: 'log-metric', field: 'weight', value: '71,4' })).toEqual({
      kind: 'log-metric',
      field: 'weight',
      value: 71.4,
      mode: 'set',
    });
    expect(parseMeridiemUri({ do: 'log-metric', value: '10' })).toEqual({
      error: 'Unknown metric "(none)".',
    });
    expect(parseMeridiemUri({ do: 'log-metric', field: 'bad', value: '10' })).toEqual({
      error: 'Unknown metric "bad".',
    });
    expect(parseMeridiemUri({ do: 'log-metric', field: 'steps' })).toEqual({
      error: 'Invalid value for steps.',
    });
    expect(parseMeridiemUri({ do: 'log-metric', field: 'steps', value: 'abc' })).toEqual({
      error: 'Invalid value for steps.',
    });
    expect(parseMeridiemUri({ do: 'log-metric', field: 'waterl', value: '2.456' })).toMatchObject({
      field: 'waterL',
      value: 2.46,
    });
    expect(parseMeridiemUri({ do: 'log-metric', field: 'sleepHours', value: '25' })).toEqual({
      error: 'Invalid value for sleepHours.',
    });
  });

  it('logs a plain zero, but never adds one', () => {
    expect(parseMeridiemUri({ do: 'log-metric', field: 'deepWorkHours', value: '0' })).toMatchObject({
      value: 0,
      mode: 'set',
    });
    expect(parseMeridiemUri({ do: 'log-metric', field: 'steps', value: '0', mode: 'add' })).toEqual({
      error: 'Value for steps must be above 0.',
    });
  });

  it('refuses a mode it does not know, which could replace the total', () => {
    expect(parseMeridiemUri({ do: 'log-metric', field: 'steps', value: '500', mode: 'plus' })).toEqual({
      error: 'Unknown mode "plus". Use set or add.',
    });
  });

  it('adds to what the note holds, and leaves it alone past the limit', () => {
    const add = { field: 'steps', value: 2000, mode: 'add' } as const;
    expect(metricPatch({ steps: '8000' }, add)).toEqual({ steps: 10_000 });
    expect(metricPatch({}, add)).toEqual({ steps: 2000 });
    expect(metricPatch({ steps: 999_000 }, add)).toEqual({});
    expect(metricPatch({ steps: 8000 }, { ...add, mode: 'set' })).toEqual({ steps: 2000 });
    expect(metricPatch({ waterL: 0.1 }, { field: 'waterL', value: 0.2, mode: 'add' })).toEqual({ waterL: 0.3 });
  });

  it('parses set-habit for primary and extra habits with all states', () => {
    expect(parseMeridiemUri({ do: 'set-habit' })).toEqual({
      kind: 'set-habit',
      id: 'primary',
      state: true,
    });
    expect(parseMeridiemUri({ do: 'set-habit', id: 'Read Book', state: 'true' })).toEqual({
      kind: 'set-habit',
      id: 'read-book',
      state: true,
    });
    expect(parseMeridiemUri({ do: 'set-habit', id: 'read', state: 'reset' })).toEqual({
      kind: 'set-habit',
      id: 'read',
      state: false,
    });
    expect(parseMeridiemUri({ do: 'set-habit', id: 'read', state: 'false' })).toEqual({
      kind: 'set-habit',
      id: 'read',
      state: false,
    });
    expect(parseMeridiemUri({ do: 'set-habit', id: 'read', state: 'clear' })).toEqual({
      kind: 'set-habit',
      id: 'read',
      state: null,
    });
    expect(parseMeridiemUri({ do: 'set-habit', id: 'read', state: 'none' })).toEqual({
      kind: 'set-habit',
      id: 'read',
      state: null,
    });
    expect(parseMeridiemUri({ do: 'set-habit', id: '!!!' })).toEqual({
      error: 'Invalid habit id.',
    });
    expect(parseMeridiemUri({ do: 'set-habit', state: 'maybe' })).toEqual({
      error: 'Unknown habit state "maybe".',
    });
  });

  it('parses set-mood and clearing values', () => {
    expect(parseMeridiemUri({ do: 'set-mood', value: 'locked-in' })).toEqual({
      kind: 'set-mood',
      value: 'locked-in',
    });
    expect(parseMeridiemUri({ do: 'set-mood', value: 'Locked in' })).toEqual({
      kind: 'set-mood',
      value: 'locked-in',
    });
    // A link that lost its value must not wipe the mood.
    expect(parseMeridiemUri({ do: 'set-mood' })).toEqual({ error: 'Unknown mood "(none)".' });
    expect(parseMeridiemUri({ do: 'set-mood', value: 'clear' })).toEqual({
      kind: 'set-mood',
      value: null,
    });
    expect(parseMeridiemUri({ do: 'set-mood', value: 'angry' })).toEqual({
      error: 'Unknown mood "angry".',
    });
  });

  it('reads what a session is for', () => {
    expect(parseMeridiemUri({ do: 'start-focus', subject: ' #DSA ', task: 'Graphs\n## Study' })).toEqual({
      kind: 'start-focus',
      minutes: null,
      task: 'Graphs ## Study',
      subject: 'dsa',
    });
    expect(parseMeridiemUri({ do: 'start-focus', subject: '2026' })).toHaveProperty('error');
    expect(parseMeridiemUri({ subject: 'dsa' })).toHaveProperty('error');
  });

  it('parses log-focus, which needs its minutes', () => {
    const log = (more: Record<string, string>) => parseMeridiemUri({ do: 'log-focus', ...more });
    expect(log({ minutes: '45' })).toEqual({
      kind: 'log-focus',
      minutes: 45,
      status: 'completed',
      task: '',
      subject: '',
    });
    expect(log({ minutes: '12.4', status: 'Abandoned', subject: 'os', task: 'Paging' })).toEqual({
      kind: 'log-focus',
      minutes: 12,
      status: 'abandoned',
      task: 'Paging',
      subject: 'os',
    });
    const bad = [{}, { minutes: 'x' }, { minutes: '0' }, { minutes: '241' }];
    for (const more of bad) expect(log(more as Record<string, string>)).toEqual({ error: 'Focus minutes must be between 1 and 240.' });
    expect(log({ minutes: '5', status: 'done' })).toEqual({
      error: 'Unknown status "done". Use completed or abandoned.',
    });
    expect(log({ minutes: '5', subject: '!!' })).toHaveProperty('error');
  });

  it('parses start-focus with optional duration bounds', () => {
    expect(parseMeridiemUri({ do: 'start-focus' })).toEqual({
      kind: 'start-focus',
      minutes: null,
      task: '',
      subject: '',
    });
    expect(parseMeridiemUri({ do: 'start-focus', minutes: '45.4' })).toEqual({
      kind: 'start-focus',
      minutes: 45,
      task: '',
      subject: '',
    });
    expect(parseMeridiemUri({ do: 'start-focus', minutes: '0' })).toEqual({
      error: 'Focus minutes must be between 1 and 240.',
    });
    expect(parseMeridiemUri({ do: 'start-focus', minutes: '300' })).toEqual({
      error: 'Focus minutes must be between 1 and 240.',
    });
  });
});

describe('numbers in links', () => {
  const steps = (value: string) => parseMeridiemUri({ do: 'log-metric', field: 'steps', value });

  it('takes digits grouped the ways people write them', () => {
    for (const value of ['12431', '12,431', '12 431', '12\u202f431', '12431.0']) {
      expect(steps(value)).toMatchObject({ value: 12431 });
    }
    expect(steps('1,20,000')).toMatchObject({ value: 120_000 });
  });

  it('refuses a slip instead of guessing a bigger number', () => {
    for (const value of ['1,5', '1,,', '1,', ',5', '12,34', '1,2345', '20\n00', '2 0', '0,500', '1e3', '-5']) {
      expect(steps(value)).toEqual({ error: 'Invalid value for steps.' });
    }
    expect(parseMeridiemUri({ do: 'log-metric', field: 'weight', value: '71,4,2' })).toHaveProperty('error');
    for (const minutes of ['1e2', '0x20', '5 0', 'soon']) {
      expect(parseMeridiemUri({ do: 'start-focus', minutes })).toHaveProperty('error');
    }
  });

  it('adds to a total that was typed as text, and refuses to replace one it cannot read', () => {
    const add = { field: 'steps', value: 20, mode: 'add' } as const;
    expect(metricPatch({ steps: '8,000' }, add)).toEqual({ steps: 8020 });
    expect(metricPatch({ steps: '' }, add)).toEqual({ steps: 20 });
    expect(() => metricPatch({ steps: 'about 8000' }, add)).toThrow('not a number');
    expect(() => metricPatch({ steps: [8000] }, add)).toThrow('not a number');
  });

  it('keeps the text of a link on one line, whatever kind of break is in it', () => {
    expect(parseMeridiemUri({ do: 'add-todo', text: 'Call\u2028## Big 3' })).toEqual({
      kind: 'add-todo',
      text: 'Call ## Big 3',
    });
  });
});
