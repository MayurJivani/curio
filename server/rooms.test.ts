import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Rooms } from './rooms';

let dir = '';
let rooms: Rooms;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'curio-rooms-')); rooms = new Rooms(dir, { artists: [] }); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('rooms security', () => {
  it('resumes a seat only with its exact token', () => {
    const { r, m } = rooms.create('Ada', 0);
    expect(rooms.auth(r.code, m.id, m.token).m).toBe(m);
    expect(() => rooms.auth(r.code, m.id, m.token.slice(0, -1))).toThrow('someone else');
    expect(() => rooms.auth(r.code, m.id, m.token + 'x')).toThrow('someone else');
    expect(() => rooms.auth(r.code, m.id, undefined as unknown as string)).toThrow('someone else');
    expect(() => rooms.auth(r.code, 'other', m.token)).toThrow('someone else');
  });

  it('rejects a museum that is not a whole seat number', () => {
    const { r, m } = rooms.create('Ada', 0);
    expect(() => rooms.setMuseum(r, m, 1.5)).toThrow('taken');
    expect(() => rooms.setMuseum(r, m, '2' as unknown as number)).toThrow('taken');
    rooms.setMuseum(r, m, 2);
    expect(m.museum).toBe(2);
  });

  it('strips control and invisible characters from names', () => {
    const { m } = rooms.create('A\u200bd\u0000a\u202e', 0);
    expect(m.name).toBe('Ada');
    expect(() => rooms.create('\u200b\u200b', 0)).toThrow('Enter a name');
  });

  it('evicts an abandoned room instead of refusing when the house is full', () => {
    const all = Array.from({ length: 500 }, () => rooms.create('Ada', 0).r);
    expect(() => rooms.create('Bea', 0)).toThrow('full');
    all[7].members[0].connected = false;
    const { r } = rooms.create('Bea', 0);
    expect(rooms.rooms.has(all[7].code)).toBe(false);
    expect(rooms.rooms.get(r.code)).toBe(r);
    expect(rooms.rooms.size).toBe(500);
  });
});
