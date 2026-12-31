import { JUZ_STATUS, KHITMA_GROUP_TYPE } from './entities/entities';
import { nameKey, namesIn } from './names';

describe('names written two ways', () => {
  it('compare as one name', () => {
    expect(nameKey('فاطمة')).toBe(nameKey('فاطمه'));
    expect(nameKey('أمّ محمّد')).toBe(nameKey('ام محمد'));
    expect(nameKey('هدى')).toBe(nameKey('هدي'));
    expect(nameKey('عائشة')).toBe(nameKey('عايشه'));
    // Marks WhatsApp copies along with a name, the tatweel, and spacing.
    expect(nameKey('سعاد\u200f')).toBe(nameKey('سعاد'));
    expect(nameKey('سعـاد')).toBe(nameKey('سعاد'));
    expect(nameKey('  أم   خالد ')).toBe(nameKey('ام خالد'));
    expect(nameKey('Sara')).toBe(nameKey('sara'));
    expect(nameKey('فاطمة')).not.toBe(nameKey('فاطمة الزهراء'));
  });
});

describe('the names in a khitma', () => {
  it('are whoever has a juz, once each, in alphabetical order', () => {
    const juz = (owner: string | null, status: number) => ({ owner, status });
    const ajza = [juz('هدى', JUZ_STATUS.BOOKED), juz(' سارة ', JUZ_STATUS.DONE), juz('هدى', JUZ_STATUS.DONE), juz('خالد', JUZ_STATUS.IDLE), juz('', JUZ_STATUS.BOOKED), juz(null, JUZ_STATUS.DONE)];
    expect(namesIn({ ajza })).toEqual(['سارة', 'هدى']);
    expect(namesIn({ type: KHITMA_GROUP_TYPE.SAME_TASK, members: { ' نور ': {}, 'أحمد': {} } })).toEqual(['أحمد', 'نور']);
    expect(namesIn(null)).toEqual([]);
  });
});
