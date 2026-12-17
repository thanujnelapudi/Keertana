import { readFile, writeFile, mkdir, copyFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { teluguToRoman, hindiToRoman } from '../../src/lib/transliterate.ts';
import { normalizeTitle, searchTitles } from '../../public/title-search.js';
import { curatedCollections } from '../../src/lib/collection-definitions.ts';
import { suggestSongCollections } from '../../src/lib/song-themes.ts';

export const SONG_COLLECTIONS = curatedCollections.map(({ slug, title, nativeTitle, summary }) => ({ slug, title, nativeTitle, summary }));
const VALID_COLLECTION_SLUGS = new Set(SONG_COLLECTIONS.map(c => c.slug));

const fingerprint = text => createHash('sha256').update(text).digest('hex');
function detectLanguage(text) {
  if (/[\u0c00-\u0c7f]/.test(text)) return 'telugu';
  if (/[\u0900-\u097f]/.test(text)) return 'hindi';
  return 'english';
}
function romanize(title, langId) {
  if (langId === 'telugu') return teluguToRoman(title);
  if (langId === 'hindi') return hindiToRoman(title);
  return title;
}
function excerptLyrics(lyrics = '') {
  const snippet = lyrics.split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(0, 2).join(' · ');
  return snippet.length > 140 ? `${snippet.slice(0, 137)}…` : snippet;
}
export function generateSlug(title) {
  const roman = romanize(title, detectLanguage(title));
  return roman.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
export function findSongs(songs, rawQuery, limit = 12) {
  const query = typeof rawQuery === 'string' ? rawQuery.trim() : '';
  const maxResults = Math.max(1, Math.min(Number(limit) || 12, 30));
  if (!query) return { query: '', count: songs.length, results: [] };
  const index = songs.map(song => {
    const language = detectLanguage(`${song.title}\n${song.lyrics || ''}`);
    return {
      s: song.slug,
      t: song.title,
      g: language,
      r: [romanize(song.title, language), song.slug.replace(/-/g, ' ')],
      song,
    };
  });
  const matchedSlugs = new Set();
  const results = [];
  for (const item of searchTitles(index, query, maxResults)) {
    matchedSlugs.add(item.s);
    results.push({ slug: item.s, title: item.t, language: item.g, excerpt: excerptLyrics(item.song.lyrics), matchType: 'title' });
  }
  const normalizedQuery = normalizeTitle(query);
  if (results.length < maxResults && normalizedQuery.length >= 2) {
    for (const item of index) {
      if (matchedSlugs.has(item.s)) continue;
      if (normalizeTitle(item.song.lyrics || '').includes(normalizedQuery)) {
        results.push({ slug: item.s, title: item.t, language: item.g, excerpt: excerptLyrics(item.song.lyrics), matchType: 'lyrics' });
        if (results.length >= maxResults) break;
      }
    }
  }
  return { query, count: songs.length, results };
}
export async function searchCatalog(file, rawQuery, limit = 12) {
  const raw = await readFile(file, 'utf8');
  const songs = JSON.parse(raw);
  if (!Array.isArray(songs)) throw new Error('The catalog must be a JSON array.');
  return findSongs(songs, rawQuery, limit);
}
export async function getSong(file, slug) {
  const raw = await readFile(file, 'utf8');
  const songs = JSON.parse(raw);
  if (!Array.isArray(songs)) throw new Error('The catalog must be a JSON array.');
  const target = typeof slug === 'string' ? slug.trim() : '';
  const song = songs.find(item => item.slug === target);
  if (!song) throw new Error('Song not found in catalog.');
  return { song, fingerprint: fingerprint(raw), count: songs.length };
}
function parseCollections(input) {
  const raw = Array.isArray(input.collections)
    ? input.collections
    : typeof input.collection === 'string' && input.collection.trim()
      ? [input.collection.trim()]
      : [];
  return [...new Set(raw.map(item => (typeof item === 'string' ? item.trim() : '')).filter(Boolean))];
}
export function reviewSong(input, songs) {
  const editingSlug = typeof input.editingSlug === 'string' ? input.editingSlug.trim() : '';
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  const lyrics = typeof input.lyrics === 'string' ? input.lyrics.replace(/\r\n?/g, '\n').trim() : '';
  const transliteration = typeof input.transliteration === 'string' ? input.transliteration.replace(/\r\n?/g, '\n').trim() : '';
  const slug = editingSlug || (typeof input.slug === 'string' && input.slug.trim() ? input.slug.trim() : generateSlug(title));
  const collections = parseCollections(input);
  const errors = [];
  if (editingSlug && !songs.some(song => song.slug === editingSlug)) errors.push('Original song not found in catalog.');
  if (!title || title.length > 300) errors.push('Enter a title of 1–300 characters.');
  if (!lyrics || lyrics.length > 100000) errors.push('Enter lyrics of 1–100,000 characters.');
  if (transliteration.length > 100000) errors.push('Transliteration / English text must be at most 100,000 characters.');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 150) errors.push('Use a slug of up to 150 lowercase letters, numbers and single hyphens.');
  if (collections.some(c => !VALID_COLLECTION_SLUGS.has(c))) errors.push('Choose a valid song kind from the website collections.');
  const candidates = editingSlug ? songs.filter(song => song.slug !== editingSlug) : songs;
  const matching = candidates.filter(song => song.slug === slug || normalizeTitle(song.title) === normalizeTitle(title) || (lyrics && song.lyrics.replace(/\s+/g, ' ').trim() === lyrics.replace(/\s+/g, ' ').trim()));
  if (matching.length) errors.push('Possible duplicate found. Review the existing songs before saving this entry.');
  const song = { slug, title, lyrics };
  if (collections.length) song.collections = collections;
  if (transliteration) song.transliteration = transliteration;
  const suggestedCollections = collections.length ? collections : suggestSongCollections({ slug, title, lyrics });
  return { song, errors, duplicates: matching.map(({ slug, title }) => ({ slug, title })), suggestedCollections };
}
export async function previewSong(file, input) {
  const raw = await readFile(file, 'utf8');
  const songs = JSON.parse(raw);
  if (!Array.isArray(songs)) throw new Error('The catalog must be a JSON array.');
  return { ...reviewSong(input, songs), fingerprint: fingerprint(raw), count: songs.length };
}
async function writeCatalogWithBackup(file, expectedFingerprint, backupDir, transform) {
  // An exclusive lock serializes writes from multiple local tool instances.
  const lock = `${file}.entry-lock`;
  await writeFile(lock, '', { flag: 'wx' }).catch(() => { throw new Error('Another save is in progress. Try again shortly.'); });
  let temporary;
  try {
    const raw = await readFile(file, 'utf8');
    if (!expectedFingerprint || fingerprint(raw) !== expectedFingerprint) throw new Error('The catalog changed. Preview this song again before saving.');
    const songs = JSON.parse(raw);
    const { nextSongs, song } = transform(songs);
    await mkdir(backupDir, { recursive: true });
    const backup = path.join(backupDir, `songs-${Date.now()}-${randomUUID()}.json`);
    await copyFile(file, backup);
    temporary = `${file}.${randomUUID()}.tmp`;
    await writeFile(temporary, `${JSON.stringify(nextSongs, null, 2)}\n`, { flag: 'wx' });
    // Catch external edits while the temporary file was prepared.
    if (fingerprint(await readFile(file, 'utf8')) !== expectedFingerprint) throw new Error('The catalog changed. Preview again; no song was saved.');
    await rename(temporary, file);
    temporary = undefined;
    return { song, count: nextSongs.length, backup: path.basename(backup) };
  } finally {
    if (temporary) await unlink(temporary).catch(() => {});
    await unlink(lock);
  }
}
export async function addSong(file, input, expectedFingerprint, backupDir) {
  return writeCatalogWithBackup(file, expectedFingerprint, backupDir, songs => {
    const review = reviewSong({ ...input, editingSlug: '' }, songs);
    if (review.errors.length) throw new Error(review.errors.join(' '));
    return { nextSongs: [...songs, review.song], song: review.song };
  });
}
export async function updateSong(file, input, expectedFingerprint, backupDir) {
  const editingSlug = typeof input.editingSlug === 'string' ? input.editingSlug.trim() : '';
  if (!editingSlug) throw new Error('Select a song to edit first.');
  return writeCatalogWithBackup(file, expectedFingerprint, backupDir, songs => {
    const review = reviewSong({ ...input, editingSlug }, songs);
    if (review.errors.length) throw new Error(review.errors.join(' '));
    const nextSongs = songs.map(item => (item.slug === editingSlug ? review.song : item));
    return { nextSongs, song: review.song };
  });
}
