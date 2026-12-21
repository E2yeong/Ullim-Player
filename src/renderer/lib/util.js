// Small pure helpers shared across the renderer.
//
// Every file in lib/ uses the same wrapper: in the app it's a classic
// <script> that adds its exports to window.UllimLib; under Node (unit tests,
// see test/) it's a plain CommonJS module.
(function (root, factory) {
  const lib = factory();
  if (typeof module === 'object' && module.exports) module.exports = lib;
  else root.UllimLib = Object.assign(root.UllimLib || {}, lib);
})(typeof self !== 'undefined' ? self : this, () => {
  // 83.4 -> "1:23"
  function fmtTime(sec) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  // "C:\\a\\Song.MP3" -> "mp3"
  function extOf(p) {
    const m = /\.([a-zA-Z0-9]+)$/.exec(p);
    return m ? m[1].toLowerCase() : '';
  }

  // "C:\\a\\Song.mp3" -> "Song.mp3"
  function baseName(p) {
    const parts = p.split(/[\\/]/);
    return parts[parts.length - 1];
  }

  // Windows path -> file:/// URL that survives spaces and Korean filenames.
  function toFileUrl(p) {
    const encoded = encodeURI(p.replace(/\\/g, '/'));
    return 'file:///' + encoded.replace(/^\/+/, '');
  }

  // Drag-to-reorder semantics: moves the item keyed `fromKey` so it sits right
  // before the item keyed `toKey`, in place. Returns whether anything moved.
  // (So dropping an item onto its immediate successor is a no-op by design.)
  function moveBefore(arr, fromKey, toKey, keyOf = (x) => x) {
    const from = arr.findIndex((x) => keyOf(x) === fromKey);
    const to = arr.findIndex((x) => keyOf(x) === toKey);
    if (from === -1 || to === -1 || to === from || to === from + 1) return false;
    const [moved] = arr.splice(from, 1);
    arr.splice(arr.findIndex((x) => keyOf(x) === toKey), 0, moved);
    return true;
  }

  return { fmtTime, extOf, baseName, toFileUrl, moveBefore };
});
