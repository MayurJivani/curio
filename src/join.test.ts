import { describe, expect, it } from 'vitest';
import { __testing, CODE, parseRoomCode } from './join';

const origin = 'https://curio.futile.studio';

describe('knock carrier', () => {
  it('stays above hearing and keeps sync clear of data tones', () => {
    const { CONFIG } = __testing;
    expect(CONFIG.baseHz).toBeGreaterThanOrEqual(17000);
    expect(CONFIG.syncHz).toBeGreaterThan(CONFIG.baseHz + 7 * CONFIG.spacingHz);
  });

  it('accepts only room-code shapes', () => {
    expect(CODE.test('KDRT')).toBe(true);
    for (const bad of ['', 'KDR', 'KDRTX', 'kdrt', 'AEIO', 'KD T', '<scr', '../a']) expect(CODE.test(bad), bad).toBe(false);
  });
});

describe('parseRoomCode', () => {
  it('reads the join link, the table link and a bare code', () => {
    expect(parseRoomCode(`${origin}/r/KDRT`, origin)).toBe('KDRT');
    expect(parseRoomCode(`${origin}/r/kdrt/table`, origin)).toBe('KDRT');
    expect(parseRoomCode('  kdrt ', origin)).toBe('KDRT');
  });

  it('ignores anything else', () => {
    for (const bad of [
      'https://evil.example/r/KDRT',
      `${origin}.evil.example/r/KDRT`,
      `${origin}/r/KDRT/../../x`,
      `${origin}/x/KDRT`,
      `${origin}/r/AEIO`,
      'javascript:alert(1)',
      'WIFI:S:net;T:WPA;P:x;;',
      '',
    ]) expect(parseRoomCode(bad, origin), bad).toBeNull();
  });
});
