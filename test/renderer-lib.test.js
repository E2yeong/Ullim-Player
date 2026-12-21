// Unit tests for the renderer's pure logic (src/renderer/lib).
const test = require('node:test');
const assert = require('node:assert/strict');

const { fmtTime, extOf, baseName, toFileUrl, moveBefore } = require('../src/renderer/lib/util');
const { parseLRC, activeLineIndex } = require('../src/renderer/lib/lrc');
const { createShuffle } = require('../src/renderer/lib/shuffle');
const { reverbLabel, synthesizeImpulse, EQ_PRESETS, EQ_BANDS } = require('../src/renderer/lib/audio-config');

test('fmtTime formats m:ss and tolerates bad input', () => {
  assert.equal(fmtTime(0), '0:00');
  assert.equal(fmtTime(83.9), '1:23');
  assert.equal(fmtTime(NaN), '0:00');
  assert.equal(fmtTime(-5), '0:00');
});

test('path helpers', () => {
  assert.equal(extOf('C:\\Music\\Song.MP3'), 'mp3');
  assert.equal(extOf('noext'), '');
  assert.equal(baseName('C:\\Music\\sub/Song.mp3'), 'Song.mp3');
  assert.equal(toFileUrl('C:\\내 음악\\a b.mp3'), 'file:///C:/%EB%82%B4%20%EC%9D%8C%EC%95%85/a%20b.mp3');
});

test('moveBefore: drag-to-reorder semantics', () => {
  const a = ['a', 'b', 'c', 'd'];
  assert.equal(moveBefore(a, 'd', 'b'), true);
  assert.deepEqual(a, ['a', 'd', 'b', 'c']);
  assert.equal(moveBefore(a, 'a', 'd'), false, 'onto the immediate successor is a no-op');
  assert.deepEqual(a, ['a', 'd', 'b', 'c']);
  assert.equal(moveBefore(a, 'x', 'b'), false);
  const objs = [{ id: 1 }, { id: 2 }, { id: 3 }];
  moveBefore(objs, 3, 1, (o) => o.id);
  assert.deepEqual(objs.map((o) => o.id), [3, 1, 2]);
});

test('parseLRC: timestamps, multi-tag lines, metadata lines, sorting', () => {
  const lines = parseLRC('[ar:Someone]\n[00:12.50]Second\n[00:01.2]First\n[00:30][01:05.123]Chorus\n[00:40.00]\n');
  assert.deepEqual(lines, [
    { time: 1.2, text: 'First' },
    { time: 12.5, text: 'Second' },
    { time: 30, text: 'Chorus' },
    { time: 65.123, text: 'Chorus' }
  ]);
  assert.equal(activeLineIndex(lines, 0.5), -1);
  assert.equal(activeLineIndex(lines, 12.5), 1);
  assert.equal(activeLineIndex(lines, 999), 3);
});

// Deterministic "random" for repeatable shuffles.
function seeded(seed) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
}

test('shuffle: one full cycle without repeats, then stops when repeat is off', () => {
  const paths = ['a', 'b', 'c', 'd', 'e'];
  const s = createShuffle(seeded(7));
  let cur = 'a';
  s.reset(cur);
  const played = [cur];
  for (let i = 0; i < 4; i++) {
    const next = s.peekNext(paths, cur, false);
    s.trackStarted(next, cur);
    cur = next;
    played.push(cur);
  }
  assert.equal(new Set(played).size, 5);
  assert.equal(s.peekNext(paths, cur, false), null);
});

test('shuffle: repeat all starts a new cycle; peek is stable until a track starts', () => {
  const paths = ['a', 'b', 'c'];
  const s = createShuffle(seeded(3));
  let cur = 'a';
  s.reset(cur);
  for (let i = 0; i < 2; i++) {
    const n = s.peekNext(paths, cur, true);
    s.trackStarted(n, cur);
    cur = n;
  }
  const first = s.peekNext(paths, cur, true);
  assert.ok(first && first !== cur, 'new cycle picks something other than the current track');
  assert.equal(s.peekNext(paths, cur, true), first, 'peeking twice gives the same answer');
});

test('shuffle: previous retraces history and skips removed tracks', () => {
  const s = createShuffle(seeded(1));
  s.reset('a');
  s.trackStarted('b', 'a');
  s.trackStarted('c', 'b');
  s.trackStarted('d', 'c');
  assert.equal(s.popPrevious(['a', 'b', 'c', 'd']), 'c');
  s.trackStarted('c', 'd', { fromHistory: true }); // a step back isn't re-recorded
  assert.equal(s.popPrevious(['a', 'c', 'd']), 'a', "'b' was removed from the list, so it's skipped");
  assert.equal(s.popPrevious(['a']), null);
});

test('shuffle: one-track list', () => {
  const s = createShuffle();
  s.reset('a');
  assert.equal(s.peekNext(['a'], 'a', false), null);
  assert.equal(s.peekNext(['a'], 'a', true), 'a');
});

test('reverb label shows % and dB', () => {
  assert.equal(reverbLabel(0), '0 % (−∞ dB)');
  assert.equal(reverbLabel(50), '50 % (-6.0 dB)');
  assert.equal(reverbLabel(100), '100 % (0.0 dB)');
});

test('EQ presets have one value per band', () => {
  for (const [name, preset] of Object.entries(EQ_PRESETS)) {
    assert.equal(preset.bands.length, EQ_BANDS.length, name);
  }
});

test('impulse synthesis fills every channel with a decaying, finite signal', () => {
  const rate = 8000;
  const channels = [new Float32Array(rate), new Float32Array(rate)];
  synthesizeImpulse(channels, rate, 'room', seeded(5));
  for (const data of channels) {
    assert.ok(data.every(Number.isFinite));
    const energy = (from, to) => data.slice(from, to).reduce((sum, v) => sum + v * v, 0);
    assert.ok(energy(0, rate / 10) > energy(rate - rate / 10, rate), 'louder at the start than the tail');
  }
});
