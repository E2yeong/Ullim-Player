// Play/pause button markup shared by the main window and the overlay.
// See lib/util.js for the module wrapper.
(function (root, factory) {
  const lib = factory();
  if (typeof module === 'object' && module.exports) module.exports = lib;
  else root.UllimLib = Object.assign(root.UllimLib || {}, lib);
})(typeof self !== 'undefined' ? self : this, () => ({
  PLAY_ICON: '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="6 3 20 12 6 21 6 3"/></svg>',
  PAUSE_ICON: '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>'
}));
