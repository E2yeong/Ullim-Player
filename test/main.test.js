// Unit tests for main-process logic that doesn't need a running Electron.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { prepareSettingsForRenderer } = require('../src/main/settings');
const { expandAudioPaths } = require('../src/main/library-scan');
const { parseArtistTitle } = require('../src/main/lyrics');
const { rgbToHsl, hslToRgb, clampThemeColor } = require('../src/main/metadata');

test('settings: empty file -> null', () => {
  assert.equal(prepareSettingsForRenderer({}), null);
  assert.equal(prepareSettingsForRenderer(null), null);
});

test('settings: migrates the old {tracks, currentIndex} shape', () => {
  const out = prepareSettingsForRenderer({ tracks: [{ path: 'A' }, { path: 'B' }], currentIndex: 1, volume: 0.5 }, () => true);
  assert.deepEqual(out.library, [{ path: 'A' }, { path: 'B' }]);
  assert.deepEqual(out.playlists, []);
  assert.equal(out.activePlaylistId, 'library');
  assert.equal(out.currentPath, 'B');
  assert.equal(out.volume, 0.5);
  assert.ok(!('tracks' in out) && !('currentIndex' in out));
});

test('settings: prunes missing files from library, playlists and now-playing', () => {
  const raw = {
    library: [{ path: 'keep' }, { path: 'gone' }, null],
    playlists: [{ id: 'p1', name: 'x', paths: ['keep', 'gone'] }, { name: 'no id' }],
    currentPath: 'gone'
  };
  const out = prepareSettingsForRenderer(raw, (p) => p === 'keep');
  assert.deepEqual(out.library, [{ path: 'keep' }]);
  assert.deepEqual(out.playlists, [{ id: 'p1', name: 'x', paths: ['keep'] }]);
  assert.equal(out.currentPath, null);
  assert.equal(raw.library.length, 3, 'input is not mutated');
});

test('library scan: recursive, natural order, filtered, skips hidden + node_modules', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ullim-scan-'));
  const touch = (rel) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), '');
  };
  ['10.mp3', '2.mp3', 'notes.txt', 'sub/x.FLAC', 'sub/deep/y.m4a', '.hidden/z.mp3', 'node_modules/q.mp3'].forEach(touch);
  try {
    const files = (await expandAudioPaths([root])).map((f) => path.relative(root, f).replace(/\\/g, '/'));
    assert.deepEqual(files, ['2.mp3', '10.mp3', 'sub/deep/y.m4a', 'sub/x.FLAC']);

    const explicit = await expandAudioPaths([path.join(root, 'notes.txt'), path.join(root, 'missing.mp3'), 42]);
    assert.deepEqual(explicit, [path.join(root, 'notes.txt')], 'explicit files are kept; missing / non-strings dropped');
    assert.deepEqual(await expandAudioPaths(undefined), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('lyrics: "Artist - Title" filename parsing', () => {
  assert.deepEqual(parseArtistTitle('IU - Blueming.mp3'), { artist: 'IU', title: 'Blueming' });
  assert.deepEqual(parseArtistTitle('A - B - C.mp3'), { artist: 'A', title: 'B - C' });
  assert.deepEqual(parseArtistTitle('JustTitle.mp3'), { artist: '', title: 'JustTitle' });
});

test('theme color: HSL round-trip and clamping', () => {
  const [h, s, l] = rgbToHsl(200, 40, 40);
  assert.deepEqual(hslToRgb(h, s, l), { r: 200, g: 40, b: 40 });
  const black = clampThemeColor(0, 0, 0);
  const [, , lb] = rgbToHsl(black.r, black.g, black.b);
  assert.ok(lb >= 0.31, 'near-black art is lifted to a visible tint');
  const neon = clampThemeColor(0, 255, 0);
  const [, sn, ln] = rgbToHsl(neon.r, neon.g, neon.b);
  assert.ok(sn <= 0.63 && ln <= 0.51, 'neon art is toned down');
});
