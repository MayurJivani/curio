import { existsSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { HEADERS, providers, type Artwork } from './providers';

// A query string is an artist name: results must have its first and last name in the real artist field.
// Prefix "~" for style queries that accept any artist.
interface Spec { name: string; queries: string[] }
const ARTISTS: Spec[] = [
  { name: 'Vera Lattice', queries: ['Vasily Kandinsky', 'Paul Klee', 'Robert Delaunay', 'Sonia Delaunay', 'Piet Mondrian', 'Kazimir Malevich', 'Lyonel Feininger', 'František Kupka', 'Fernand Léger', 'Juan Gris', 'Albert Gleizes', 'Jean Metzinger', 'Francis Picabia', 'Theo van Doesburg', 'Lyubov Popova', 'August Macke', 'Joseph Stella', 'Alexej von Jawlensky', 'Georges Braque', 'Stuart Davis', 'Marsden Hartley', 'Charles Demuth', 'Arthur Dove', '~cubist abstraction', '~geometric abstraction', '~abstract composition'] },
  { name: 'Otto Ruckus', queries: ['Vincent van Gogh', 'Edvard Munch', 'Ernst Ludwig Kirchner', 'Egon Schiele', 'Paula Modersohn-Becker', 'Henri de Toulouse-Lautrec', 'Chaïm Soutine', 'Georges Rouault', 'Oskar Kokoschka', 'Paul Gauguin', 'Emil Nolde', 'Max Pechstein'] },
  { name: 'Lucie Nocturne', queries: ['Odilon Redon', 'Arnold Böcklin', 'Gustave Moreau', 'Hieronymus Bosch', 'William Blake', 'Henry Fuseli', 'Henri Rousseau', 'Giorgio de Chirico', 'James Ensor', 'Edward Burne-Jones', 'Pierre Puvis de Chavannes', 'Fernand Khnopff', 'Elihu Vedder', 'Dante Gabriel Rossetti', 'John William Waterhouse', 'Caspar David Friedrich', 'Ralph Albert Blakelock'] },
  { name: 'Agnes Field', queries: ['Joseph Mallord William Turner', 'Claude Monet', 'James McNeill Whistler', 'George Inness', 'Camille Corot', 'Pierre Bonnard', 'Édouard Vuillard', 'Georges Seurat', 'Paul Signac', 'Henri-Edmond Cross', 'John Henry Twachtman', 'Albert Pinkham Ryder'] },
  // Most Fauves are still in copyright, so the open collections lean on the Nabis and other early colourists.
  { name: 'Juno Flux', queries: ['Henri Matisse', 'André Derain', 'Franz Marc', 'Alfred Henry Maurer', 'Maurice Prendergast', 'Paul Sérusier', 'Maurice Denis', 'Émile Bernard', 'Félix Vallotton', 'Louis Anquetin', 'Gustav Klimt', 'Joaquín Sorolla', 'Akseli Gallen-Kallela', 'Henri Evenepoel', 'Rik Wouters', 'Oscar Bluemner', 'Childe Hassam', 'Robert Henri', 'William Glackens', 'Ernest Lawson', 'Spencer Gore', 'Robert Bevan'] },
];
// Only paintings hang in the saleroom: oil, tempera and the like on canvas, board or panel. Museums file some
// works on paper (gouache, pastel) under "Painting", so the medium is checked too.
const PAINTED = /\b(oil|tempera|acrylic|encaustic|distemper)\b/i;
const isPainting = (a: Artwork) => PAINTED.test(a.medium ?? '');
const TARGET = 45, MIN = 16;
const LIMIT: Record<Artwork['provider'], number> = { aic: 12, cma: 8, met: 4 };
const BAD_TITLE = /\b(frame|verso|recto|fragment|photograph of|back of|study sheet|nude|assassinations?|starving)\b/i;

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const nameMatch = (artist: string, q: string) => { const a = ` ${norm(artist)} `, t = norm(q).split(' '); return a.includes(` ${t[0]} `) && a.includes(` ${t.at(-1)} `); };

async function imageOk(a: Artwork) {
  try {
    const res = await fetch(a.thumbnailUrl ?? a.imageUrl, { headers: HEADERS });
    await res.body?.cancel();
    return res.status === 200 && (res.headers.get('content-type') ?? '').startsWith('image/');
  } catch { return false; }
}

const seenIds = new Set<string>(), seenImages = new Set<string>(), seenKeys = new Set<string>();
const keyOf = (a: Artwork) => `${norm(a.title)}|${norm(a.artist)}`;
const mark = (a: Artwork) => { seenIds.add(a.id); seenImages.add(a.imageUrl); seenKeys.add(keyOf(a)); };
const failed = new Map<string, string>();

// A re-ingest keeps every catalogued work whose image still loads: live rooms hang cards by artwork id.
const file = fileURLToPath(new URL('./catalog.json', import.meta.url));
const previous = new Map<string, Artwork[]>(existsSync(file)
  ? (JSON.parse(readFileSync(file, 'utf8')).artists as { name: string; works: Artwork[] }[]).map(a => [a.name, a.works]) : []);
for (const works of previous.values()) works.forEach(mark);

async function collect(spec: Spec): Promise<Artwork[]> {
  // one list per (query, provider), then round-robin so no single painter dominates
  const lists: Artwork[][] = [];
  for (const raw of spec.queries) {
    const any = raw.startsWith('~'), q = raw.replace(/^~/, '');
    for (const p of providers) {
      if (failed.get(p.name)?.startsWith('HTTP 403')) continue; // provider's bot wall blocked us; stop hammering it
      try {
        const found = await p.search(q, LIMIT[p.name]);
        lists.push(found.filter((a) => any || nameMatch(a.artist, q)));
      } catch (e) {
        failed.set(p.name, String((e as Error).message ?? e));
        console.warn(`[${p.name}] "${q}" failed: ${(e as Error).message}`);
      }
    }
  }
  const out: Artwork[] = [];
  for (const a of previous.get(spec.name) ?? []) if (out.length < TARGET && isPainting(a) && !BAD_TITLE.test(a.title) && await imageOk(a)) out.push(a);
  for (let i = 0; out.length < TARGET && lists.some((l) => i < l.length); i++) {
    for (const l of lists) {
      const a = l[i];
      if (!a || out.length >= TARGET) continue;
      if (seenIds.has(a.id) || seenImages.has(a.imageUrl) || seenKeys.has(keyOf(a)) || BAD_TITLE.test(a.title) || !isPainting(a)) continue;
      if (a.width && a.height && (a.width / a.height < 0.5 || a.width / a.height > 2)) continue;
      mark(a);
      if (await imageOk(a)) out.push(a);
      else console.warn(`image check failed: ${a.id} ${a.thumbnailUrl ?? a.imageUrl}`);
    }
  }
  return out;
}

const artists = [];
for (const [index, spec] of ARTISTS.entries()) {
  const works = await collect(spec);
  artists.push({ index, name: spec.name, works });
  console.log(`${spec.name}: ${works.length}`);
}

await writeFile(file, JSON.stringify({ generatedAt: new Date().toISOString(), artists }, null, 2) + '\n');

console.log('\nartist            total  aic  cma  met');
const hosts = new Set<string>();
for (const a of artists) {
  const c = (p: string) => String(a.works.filter((w) => w.provider === p).length).padStart(4);
  a.works.forEach((w) => [w.imageUrl, w.thumbnailUrl].forEach((u) => u && hosts.add(new URL(u).hostname)));
  console.log(`${a.name.padEnd(16)} ${String(a.works.length).padStart(6)} ${c('aic')} ${c('cma')} ${c('met')}`);
}
console.log(`total ${artists.reduce((n, a) => n + a.works.length, 0)}; image hosts: ${[...hosts].join(', ')}`);
if (failed.size) console.log('provider errors:', Object.fromEntries(failed));
const short = artists.filter((a) => a.works.length < MIN);
if (short.length) { console.error(`below ${MIN}: ${short.map((a) => a.name).join(', ')}`); process.exitCode = 1; }
