// Lyrics lookup: local .lrc -> on-disk cache -> LRCLIB.
// Runs entirely in the main process: the renderer's CSP (default-src 'self')
// can't reach an external host directly, and this also keeps the on-disk
// lyrics cache and local-.lrc lookup (both filesystem access) off the
// renderer. Electron 31 bundles Node 20, which has a global fetch().
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { app } = require('electron');

const LRCLIB_HEADERS = {
  'User-Agent': 'Ullim-Music-Player (personal desktop app, https://github.com/E2yeong/music-player-pro)'
};
const NOT_FOUND = { source: 'none', synced: false, lrc: null, plain: null };

function findLocalLrc(trackPath) {
  const lrcPath = trackPath.replace(/\.[^./\\]+$/, '.lrc');
  try {
    if (fs.existsSync(lrcPath)) return fs.readFileSync(lrcPath, 'utf8');
  } catch {
    // fall through to network lookup
  }
  return null;
}

// Keyed by a hash of the full track path rather than the filename, so two
// same-named files in different folders (or a file that gets renamed) don't
// collide or return a stale entry.
function cachePath(trackPath) {
  const dir = path.join(app.getPath('userData'), 'lyricsCache');
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    // best-effort
  }
  const key = crypto.createHash('sha1').update(trackPath).digest('hex');
  return path.join(dir, key + '.json');
}

function readCache(trackPath) {
  try {
    return JSON.parse(fs.readFileSync(cachePath(trackPath), 'utf8'));
  } catch {
    return null;
  }
}

function writeCache(trackPath, data) {
  try {
    fs.writeFileSync(cachePath(trackPath), JSON.stringify(data));
  } catch {
    // best-effort; a cache miss just means we hit the network again next time
  }
}

// Best-effort split of a "Artist - Title.ext" filename, the most common
// convention for downloaded mp3s. Only a fallback: real tags win when present.
function parseArtistTitle(name) {
  const base = name.replace(/\.[^.]+$/, '');
  const dashSplit = base.split(/\s-\s/);
  if (dashSplit.length >= 2) {
    return { artist: dashSplit[0].trim(), title: dashSplit.slice(1).join(' - ').trim() };
  }
  return { artist: '', title: base.trim() };
}

async function lrclibRequest(endpoint, params) {
  try {
    const res = await fetch(`https://lrclib.net/api/${endpoint}?${params.toString()}`, { headers: LRCLIB_HEADERS });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

async function queryLrclib({ name, artist, title, durationSec }) {
  if (!artist || !title) {
    const parsed = parseArtistTitle(name || '');
    artist = artist || parsed.artist;
    title = title || parsed.title;
  }
  const params = new URLSearchParams({ track_name: title });
  if (artist) params.set('artist_name', artist);

  // /api/get wants an exact title/artist/duration match and returns the
  // single best hit; try it first since it's the highest-confidence result.
  const exactParams = new URLSearchParams(params);
  if (durationSec) exactParams.set('duration', String(Math.round(durationSec)));
  const exact = await lrclibRequest('get', exactParams);
  if (exact && (exact.syncedLyrics || exact.plainLyrics)) return exact;

  // Fuzzy fallback for filenames that don't line up exactly.
  const list = await lrclibRequest('search', params);
  if (Array.isArray(list) && list.length) return list.find((x) => x.syncedLyrics) || list[0];
  return null;
}

function toResult(source, synced, plain) {
  return { source, synced: !!synced, lrc: synced || null, plain: plain || null };
}

// `synced` in the result tells the renderer whether `lrc` is timestamped LRC
// it should parse and scroll, vs. `plain` being untimed text.
async function fetchLyrics({ path: trackPath, name, artist, title, durationSec } = {}) {
  if (!trackPath || !name) return NOT_FOUND;
  const haveTags = !!(artist && title);

  const local = findLocalLrc(trackPath);
  if (local) return { source: 'local', synced: true, lrc: local, plain: null };

  const cached = readCache(trackPath);
  if (cached && !cached.notFound) return toResult('cache', cached.syncedLyrics, cached.plainLyrics);
  // A previous "not found" that was only a filename guess is worth retrying
  // now that real tags are available; any other miss stays cached.
  if (cached && !(cached.by === 'filename' && haveTags)) return { ...NOT_FOUND, source: 'cache' };

  const result = await queryLrclib({ name, artist, title, durationSec });
  if (result && (result.syncedLyrics || result.plainLyrics)) {
    writeCache(trackPath, { syncedLyrics: result.syncedLyrics || null, plainLyrics: result.plainLyrics || null });
    return toResult('lrclib', result.syncedLyrics, result.plainLyrics);
  }

  writeCache(trackPath, { notFound: true, by: haveTags ? 'id3' : 'filename' });
  return NOT_FOUND;
}

module.exports = { fetchLyrics, parseArtistTitle };
