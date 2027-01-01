import { isNamedIn } from './organisers';

describe('the extra organisers', () => {
  it('are found however their names are separated', () => {
    for (const list of ['سارة', 'سارة، هدى', 'هدى,سارة', 'هدى سارة نور', 'هدى   سارة', 'هدى وسارة', 'هدى و سارة', 'سارة وهدى', 'سارة ♡', 'سارة\u200f / هدى', 'هدى-سارة.']) {
      expect(isNamedIn(list, 'سارة')).withContext(list).toBeTrue();
    }
  });

  it('by a whole name, its beginning, or a name with a dot', () => {
    expect(isNamedIn('سارة محمد، هدى', 'سارة محمد')).toBeTrue();
    expect(isNamedIn('سارة محمد، هدى', 'سارة')).toBeTrue();
    expect(isNamedIn('أم سارة وهدى', 'أم سارة')).toBeTrue();
    expect(isNamedIn('هدى، د. سارة', 'د. سارة')).toBeTrue();
    expect(isNamedIn('وفاء هدى', 'وفاء')).toBeTrue();
  });

  it('but not by a part of someone else’s name', () => {
    expect(isNamedIn('نورة', 'نور')).toBeFalse();
    expect(isNamedIn('إيمان، هدى', 'إيما')).toBeFalse();
    for (const list of ['أم سارة', 'أمّ سارة، هدى', 'ام سارة', 'هدى أبو سارة', 'هدى وأم سارة', 'هدى بنت سارة']) {
      expect(isNamedIn(list, 'سارة')).withContext(list).toBeFalse();
    }
    // Both are there.
    expect(isNamedIn('أم سارة، سارة', 'سارة')).toBeTrue();
  });

  it('nor when there is no list, or no name', () => {
    expect(isNamedIn(undefined, 'سارة')).toBeFalse();
    expect(isNamedIn('', 'سارة')).toBeFalse();
    expect(isNamedIn('سارة', '')).toBeFalse();
  });
});
