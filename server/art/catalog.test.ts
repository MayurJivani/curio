import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CARDS_PER_ARTIST } from '../../shared/engine';
import type { Artwork } from './providers';

const catalog: { artists: { name: string; works: Artwork[] }[] } = JSON.parse(readFileSync(new URL('./catalog.json', import.meta.url), 'utf8'));
const all = catalog.artists.flatMap(a => a.works);
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

describe('catalog', () => {
  it('has enough distinct works for every artist deck', () => {
    catalog.artists.forEach((a, i) => expect(a.works.length, a.name).toBeGreaterThanOrEqual(CARDS_PER_ARTIST[i]));
  });

  it('never hangs the same work twice', () => {
    const dupes = (key: (w: Artwork) => string) => all.map(key).filter((k, i, ks) => ks.indexOf(k) !== i);
    expect(dupes(w => w.id)).toEqual([]);
    expect(dupes(w => w.imageUrl)).toEqual([]);
    expect(dupes(w => `${norm(w.title)}|${norm(w.artist)}`)).toEqual([]);
  });

  it('only hangs paintings, never prints or drawings', () => {
    for (const w of all) expect(w.medium, w.id).toMatch(/\b(oil|tempera|acrylic|encaustic|distemper)\b/i);
  });

  it('only lists open-access records with an attribution', () => {
    for (const w of all) {
      expect(w.title, w.id).toBeTruthy();
      expect(w.sourceUrl, w.id).toMatch(/^https:\/\//);
      expect(w.license, w.id).toBeTruthy();
    }
  });
});
