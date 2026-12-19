import catalog from '../data/songs.json' with { type: 'json' };
import { scoreSongThemes } from './song-themes.ts';
import { curatedCollections } from './collection-definitions.ts';

type CatalogEntry = { slug: string; title: string; lyrics: string; collections?: string[] };
const songs = catalog as CatalogEntry[];
const teluguSongs = songs.filter(song => /^[\u0c00-\u0c7f]/.test(song.title));
const membership = new Map(curatedCollections.map(collection => [collection.slug, new Set<string>(collection.songs)]));
for (const song of songs) {
  for (const colSlug of song.collections ?? []) membership.get(colSlug)?.add(song.slug);
}
export const collectionDecisions = teluguSongs.map(song => {
  const seeded = curatedCollections.filter(collection => collection.songs.includes(song.slug)).map(collection => collection.slug);
  const explicit = (song.collections ?? []).filter(slug => membership.has(slug));
  const matches = explicit.length ? [] : scoreSongThemes(song).slice(0, 2);
  const assigned = [...new Set([...seeded, ...explicit, ...matches.map(match => match.slug)])];
  if (!assigned.length) assigned.push('faith-and-devotion');
  assigned.forEach(slug => membership.get(slug)!.add(song.slug));
  return { slug: song.slug, title: song.title, collections: assigned, seeded, explicit, matches, broadFallback: !seeded.length && !explicit.length && !matches.length };
});
const titles = new Map(songs.map(song => [song.slug, song.title]));
// Familiar Christmas carols already in the catalog, surfaced first for seasonal discovery.
// Remaining songs stay alphabetized, and collection membership is unchanged.
const christmasFeaturedOrder = [
  'divi-nundi-bhuviki',
  'divya-thaara',
  'vinthaina-thaaraka',
  'christmas-vachchindayyaa',
  'dootha-paata-paadudi',
  'thaaraa-velisenu-ee-vela',
  'andaru-mechchina-andaala-thaara',
];
export const worshipCollections = curatedCollections.map(collection => {
  const ordered = [...membership.get(collection.slug)!].sort((a,b) => titles.get(a)!.localeCompare(titles.get(b)!, 'te'));
  if (collection.slug !== 'christmas') return { ...collection, songs: ordered };
  const priority = new Map(christmasFeaturedOrder.map((slug,index) => [slug,index]));
  ordered.sort((a,b) => (priority.get(a) ?? Number.MAX_SAFE_INTEGER) - (priority.get(b) ?? Number.MAX_SAFE_INTEGER));
  return { ...collection, songs: ordered };
});
export const featuredWorshipCollections = worshipCollections.filter(collection => collection.slug !== 'sunday-school').slice(0, 6);
export const COLLECTION_PAGE_SIZE = 36;
export function collectionPageUrl(slug: string, page = 1) { return page === 1 ? `/collections/${slug}/` : `/collections/${slug}/page/${page}/`; }
const bySong = new Map<string, typeof worshipCollections>();
for (const collection of worshipCollections) for (const slug of collection.songs) {
  const groups = bySong.get(slug) || []; groups.push(collection); bySong.set(slug, groups);
}

export function collectionsForSong(slug: string) { return bySong.get(slug) || []; }
export function relatedSongSlugs(slug: string, limit = 4) {
  const groups = collectionsForSong(slug).filter(group => group.slug !== 'faith-and-devotion');
  if (!groups.length) groups.push(...collectionsForSong(slug));
  const neighbours: string[] = [];
  for (let distance = 1; distance <= limit; distance++) for (const group of groups) {
    const index = group.songs.indexOf(slug);
    for (const next of [index + distance, index - distance]) if (next >= 0 && next < group.songs.length) neighbours.push(group.songs[next]);
  }
  return [...new Set(neighbours)].filter(s => s !== slug).slice(0, limit);
}
