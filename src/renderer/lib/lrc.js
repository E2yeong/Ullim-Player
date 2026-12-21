// LRC (timestamped lyrics) parser. See lib/util.js for the module wrapper.
(function (root, factory) {
  const lib = factory();
  if (typeof module === 'object' && module.exports) module.exports = lib;
  else root.UllimLib = Object.assign(root.UllimLib || {}, lib);
})(typeof self !== 'undefined' ? self : this, () => {
  const TIME_TAG = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

  // "[00:12.34]Hello" -> [{ time: 12.34, text: 'Hello' }], sorted by time.
  // A line with several tags ("[00:10][00:50]Chorus") yields one entry per
  // tag; metadata lines ([ar:...], [ti:...]) and empty lines are skipped.
  function parseLRC(text) {
    const result = [];
    for (const line of text.split(/\r?\n/)) {
      const tags = [...line.matchAll(TIME_TAG)];
      if (!tags.length) continue;
      const content = line.replace(TIME_TAG, '').trim();
      if (!content) continue;
      for (const [, min, sec, frac] of tags) {
        const ms = frac ? parseInt(frac.padEnd(3, '0').slice(0, 3), 10) : 0;
        result.push({ time: parseInt(min, 10) * 60 + parseInt(sec, 10) + ms / 1000, text: content });
      }
    }
    return result.sort((a, b) => a.time - b.time);
  }

  // Index of the last line whose time has passed, or -1 before the first.
  function activeLineIndex(lines, t) {
    let idx = -1;
    for (let i = 0; i < lines.length && lines[i].time <= t; i++) idx = i;
    return idx;
  }

  return { parseLRC, activeLineIndex };
});
