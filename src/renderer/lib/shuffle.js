// Shuffle order + history. See lib/util.js for the module wrapper.
//
// A real shuffle rather than an independent random pick per track: every
// track in the list plays once before any repeats ("one cycle"), and
// "previous" walks back through what actually played. Works on track paths,
// not indexes, so adding/removing/reordering tracks mid-cycle is harmless —
// the live list is passed in on every call.
(function (root, factory) {
  const lib = factory();
  if (typeof module === 'object' && module.exports) module.exports = lib;
  else root.UllimLib = Object.assign(root.UllimLib || {}, lib);
})(typeof self !== 'undefined' ? self : this, () => {
  const HISTORY_MAX = 500;

  function createShuffle(random = Math.random) {
    let played = new Set(); // paths played in the current cycle (including the current track)
    let history = [];       // paths in the order they were left, for "previous"
    let upcoming = null;    // pre-picked next path, so peeking (crossfade) and advancing agree

    // Start fresh — on toggling shuffle, switching lists, or restoring a session.
    function reset(currentPath) {
      played = new Set(currentPath ? [currentPath] : []);
      history = [];
      upcoming = null;
    }

    // Call whenever a track goes on stage. `fromHistory` is set when this
    // load *is* a step back, so it doesn't get pushed onto the history again.
    function trackStarted(path, previousPath, { fromHistory = false } = {}) {
      if (previousPath && previousPath !== path && !fromHistory) {
        history.push(previousPath);
        if (history.length > HISTORY_MAX) history.shift();
      }
      played.add(path);
      upcoming = null;
    }

    // The path that "next" should play, or null when the cycle is over and
    // repeat is off. Stable across calls until a track actually starts.
    function peekNext(paths, currentPath, repeatAll) {
      if (upcoming && upcoming !== currentPath && paths.includes(upcoming) && !played.has(upcoming)) return upcoming;
      let pool = paths.filter((p) => p !== currentPath && !played.has(p));
      if (!pool.length) {
        if (!repeatAll) return null;
        played = new Set(currentPath ? [currentPath] : []); // new cycle
        pool = paths.filter((p) => p !== currentPath);
        if (!pool.length) return paths.length ? paths[0] : null; // one-track list loops itself
      }
      upcoming = pool[Math.floor(random() * pool.length)];
      return upcoming;
    }

    // The most recently left track that's still in the list, or null.
    function popPrevious(paths) {
      while (history.length) {
        const p = history.pop();
        if (paths.includes(p)) return p;
      }
      return null;
    }

    return { reset, trackStarted, peekNext, popPrevious };
  }

  return { createShuffle };
});
