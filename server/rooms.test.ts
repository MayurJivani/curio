import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Claim, Rooms } from './rooms';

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

  it('lets only the host clear an away dealer, and only in the lobby', () => {
    const { r, m: host } = rooms.create('Ada', 0);
    const bea = rooms.join(r.code, 'Bea', 1);
    const cy = rooms.join(r.code, 'Cy', 2);
    expect(() => rooms.remove(r, bea, cy.id)).toThrow('Only the host');
    expect(() => rooms.remove(r, host, cy.id)).toThrow('away');
    expect(() => rooms.remove(r, host, host.id)).toThrow('No such dealer');
    cy.connected = false;
    rooms.remove(r, host, cy.id);
    expect(r.members.map(m => m.name)).toEqual(['Ada', 'Bea']);
    rooms.join(r.code, 'Cy', 2);
    rooms.start(r, host);
    r.members[1].connected = false;
    expect(() => rooms.remove(r, host, bea.id)).toThrow('fixed');
  });

  it('lets only the host call another sale, and only once the last one is over', () => {
    const { r, m: host } = rooms.create('Ada', 0);
    const bea = rooms.join(r.code, 'Bea', 1);
    rooms.join(r.code, 'Cy', 2);
    expect(() => rooms.rematch(r, host)).toThrow('still running');
    rooms.start(r, host);
    expect(() => rooms.rematch(r, host)).toThrow('still running');
    r.game!.phase = { kind: 'over' };
    expect(() => rooms.rematch(r, bea)).toThrow('Only the host');
    rooms.rematch(r, host);
    expect(r.game).toBeNull();
    expect(r.members).toHaveLength(3);
    rooms.start(r, host);
    expect(r.game!.round).toBe(1);
  });

  it('gives an away seat back silently only to its Club account; a name alone needs the host', () => {
    const { r, m: host } = rooms.create('Ada', 0, 'club-ada');
    const bea = rooms.join(r.code, 'Bea', 1);
    rooms.join(r.code, 'Cy', 2);
    expect(() => rooms.join(r.code, 'bea', 3)).toThrow('taken');
    bea.connected = false;
    const claim = (name: string) => { try { rooms.join(r.code, name, 3); } catch (e) { return e; } };
    expect(claim(' BEA ')).toBeInstanceOf(Claim);
    expect((claim(' BEA ') as Claim).seat).toBe(bea);
    rooms.start(r, host);
    expect(() => rooms.join(r.code, 'Other name', 0, 'club-ada')).toThrow('already started');
    host.connected = false;
    expect(claim('Ada')).toBeInstanceOf(Claim);
    expect(rooms.join(r.code, 'Other name', 0, 'club-ada')).toBe(host);
    expect(() => rooms.join(r.code, 'Other name', 0, 'club-bea')).toThrow('already started');
    expect(r.members).toHaveLength(3);

    const old = bea.token;
    rooms.reissue(r, bea);
    expect(() => rooms.auth(r.code, bea.id, old)).toThrow('someone else');
    expect(rooms.auth(r.code, bea.id, bea.token).m).toBe(bea);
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
