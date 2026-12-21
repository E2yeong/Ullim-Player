// player-settings.json: the single settings file both processes write.
// Writes are merge-based because the renderer and main each save partial
// updates (e.g. the renderer saves the library; main saves overlay bounds).
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

function getSettingsPath() {
  return path.join(app.getPath('userData'), 'player-settings.json');
}

// The app was renamed from "music-player-pro" to "ullim", which moves userData
// to a new folder. Bring over the old settings file once so nobody loses their
// playlist/EQ on the first launch after updating.
function migrateLegacyUserData() {
  const newPath = getSettingsPath();
  if (fs.existsSync(newPath)) return;
  const oldPath = path.join(path.dirname(app.getPath('userData')), 'music-player-pro', 'player-settings.json');
  try {
    if (fs.existsSync(oldPath)) {
      fs.mkdirSync(path.dirname(newPath), { recursive: true });
      fs.copyFileSync(oldPath, newPath);
    }
  } catch {
    // best-effort; a missing old file just means a fresh start
  }
}

function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(getSettingsPath(), 'utf8'));
  } catch {
    return {};
  }
}

function writeSettings(partial) {
  const merged = { ...readSettings(), ...partial };
  // Once the renderer has written the library/playlists shape, drop the
  // pre-migration keys so the shallow merge above stops carrying them.
  if (Array.isArray(merged.library)) {
    delete merged.tracks;
    delete merged.currentIndex;
  }
  try {
    fs.writeFileSync(getSettingsPath(), JSON.stringify(merged));
  } catch {
    // ignore write failures (e.g. disk full)
  }
}

// Shapes the raw file for the renderer: migrates the pre-playlists format
// { tracks, currentIndex } -> { library, playlists, activePlaylistId,
// currentPath }, then drops tracks whose file no longer exists (and prunes
// those paths from every playlist and the "now playing" pointer).
// `fileExists` is injectable so this can be unit-tested without a disk.
function prepareSettingsForRenderer(raw, fileExists = fs.existsSync) {
  if (!raw || Object.keys(raw).length === 0) return null;
  const data = { ...raw };

  if (Array.isArray(data.tracks) && !Array.isArray(data.library)) {
    data.library = data.tracks;
    data.playlists = Array.isArray(data.playlists) ? data.playlists : [];
    data.activePlaylistId = 'library';
    const cur = data.tracks[data.currentIndex];
    data.currentPath = cur && cur.path ? cur.path : null;
  }
  delete data.tracks;
  delete data.currentIndex;

  if (Array.isArray(data.library)) {
    data.library = data.library.filter((t) => t && typeof t.path === 'string' && fileExists(t.path));
    const alive = new Set(data.library.map((t) => t.path));
    if (Array.isArray(data.playlists)) {
      data.playlists = data.playlists
        .filter((p) => p && typeof p.id === 'string')
        .map((p) => ({ ...p, paths: Array.isArray(p.paths) ? p.paths.filter((pp) => alive.has(pp)) : [] }));
    }
    if (data.currentPath && !alive.has(data.currentPath)) data.currentPath = null;
  }
  return data;
}

module.exports = { migrateLegacyUserData, readSettings, writeSettings, prepareSettingsForRenderer };
