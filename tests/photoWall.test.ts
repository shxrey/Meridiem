import { describe, expect, it } from 'vitest';
import { byMonth, photoDays } from '../src/core/photoWall';
import type { Picture } from '../src/core/pictures';

const file = (target: string): Picture => ({ target, caption: '', web: false });
const online: Picture = { target: 'https://example.com/a.jpg', caption: '', web: true };
const day = (date: string, pictures: Picture[], alias = '') => ({ date, data: { alias }, pictures });
/** A vault with every photo but the ones called “gone”. */
const find = ({ target, web }: Picture, date: string): string | null =>
  web || target === 'gone.jpg' ? null : `${date}/${target}`;

describe('photoDays', () => {
  it('has a tile for each day with photos, in the order the days come in', () => {
    const days = [
      day('2027-01-04', [file('a.jpg'), file('b.jpg')], 'Lake day'),
      day('2027-01-05', []),
      day('2027-01-06', [file('c.jpg')]),
    ];
    expect(photoDays(days, find)).toEqual([
      { date: '2027-01-04', alias: 'Lake day', count: 2, cover: '2027-01-04/a.jpg', web: false },
      { date: '2027-01-06', alias: '', count: 1, cover: '2027-01-06/c.jpg', web: false },
    ]);
  });

  it('shows the first photo that is in the vault', () => {
    const [found] = photoDays([day('2027-01-04', [online, file('gone.jpg'), file('b.jpg')])], find);
    expect(found).toMatchObject({ count: 3, cover: '2027-01-04/b.jpg' });
  });

  it('keeps a day without one, and says whether its photos are on the web or gone', () => {
    const days = [day('2027-01-04', [online]), day('2027-01-05', [file('gone.jpg')])];
    expect(photoDays(days, find)).toMatchObject([
      { cover: null, web: true },
      { cover: null, web: false },
    ]);
  });
});

describe('byMonth', () => {
  it('splits days into the months that have any', () => {
    const days = ['2027-01-04', '2027-01-31', '2027-03-01', '2028-03-01'].map((date) => ({ date }));
    expect(byMonth(days).map((month) => month.map(({ date }) => date))).toEqual([
      ['2027-01-04', '2027-01-31'],
      ['2027-03-01'],
      ['2028-03-01'],
    ]);
    expect(byMonth([])).toEqual([]);
  });
});
