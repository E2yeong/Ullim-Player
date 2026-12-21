// Every IPC channel the renderers can use (see the preload scripts and the
// channel table in PROJECT_SPEC.md §5), grouped by feature.
const { app, dialog, ipcMain } = require('electron');
const { toFileUrl } = require('./paths');
const settings = require('./settings');
const windows = require('./windows');
const updater = require('./updater');
const { fetchLyrics } = require('./lyrics');
const { readTrackMetadata, writeMp3Tags } = require('./metadata');
const { AUDIO_EXTENSIONS, expandAudioPaths } = require('./library-scan');

const errorMessage = (err, fallback) => (err && err.message) || fallback;

function registerLibraryIpc() {
  ipcMain.handle('open-files-dialog', async () => {
    const result = await dialog.showOpenDialog(windows.getMainWindow(), {
      title: '음악/영상 파일 선택',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '오디오/비디오 파일', extensions: AUDIO_EXTENSIONS },
        { name: '모든 파일', extensions: ['*'] }
      ]
    });
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle('open-folder-dialog', async () => {
    const result = await dialog.showOpenDialog(windows.getMainWindow(), {
      title: '음악 폴더 선택 (하위 폴더 포함)',
      properties: ['openDirectory', 'multiSelections']
    });
    return result.canceled ? [] : expandAudioPaths(result.filePaths);
  });

  // Drag & drop: the renderer can't tell files from folders, so it hands
  // every dropped path here and gets back only playable files.
  ipcMain.handle('expand-paths', (_event, paths) => expandAudioPaths(paths));
}

function registerOverlayIpc() {
  ipcMain.handle('toggle-overlay', () => windows.toggleOverlay());
  ipcMain.on('overlay-close', () => windows.closeOverlay());

  // overlay -> main window (playback commands)
  ipcMain.on('overlay-command', (_event, cmd) => windows.sendToMain('remote-command', cmd));

  // main window -> overlay + taskbar buttons (state for display)
  ipcMain.on('player-state-update', (_event, state) => {
    if (state) windows.updateThumbar(state.playing);
    windows.sendToOverlay('state-update', state);
  });

  // main window -> overlay (lightweight audio level for the pulsing dot)
  ipcMain.on('player-level-update', (_event, level) => windows.sendToOverlay('level-update', level));
}

function registerUpdateIpc() {
  ipcMain.handle('get-app-version', () => app.getVersion());
  ipcMain.handle('check-for-update', () => updater.checkForUpdates());
  ipcMain.handle('download-update', () => updater.downloadUpdate());
  ipcMain.handle('install-update', () => updater.installUpdate());
}

function registerSettingsIpc() {
  ipcMain.handle('load-settings', () => settings.prepareSettingsForRenderer(settings.readSettings()));
  ipcMain.on('save-settings', (_event, data) => settings.writeSettings(data));
}

function registerTrackIpc() {
  ipcMain.handle('fetch-lyrics', (_event, payload) => fetchLyrics(payload));

  ipcMain.handle('read-metadata', async (_event, payload) => {
    const { path: trackPath, wantPicture } = payload || {};
    if (!trackPath) return { error: 'no path' };
    try {
      return await readTrackMetadata(trackPath, !!wantPicture);
    } catch (err) {
      return { error: errorMessage(err, 'metadata read failed') };
    }
  });

  ipcMain.handle('write-metadata', (_event, payload) => {
    const { path: trackPath, tags } = payload || {};
    return writeMp3Tags(trackPath, tags);
  });
}

function registerSplashIpc() {
  ipcMain.handle('get-intro-video-url', () => toFileUrl(windows.getIntroVideoPath()));
  ipcMain.on('splash-done', () => windows.closeSplash());
}

function registerIpcHandlers() {
  registerLibraryIpc();
  registerOverlayIpc();
  registerUpdateIpc();
  registerSettingsIpc();
  registerTrackIpc();
  registerSplashIpc();
}

module.exports = { registerIpcHandlers };
