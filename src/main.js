// Ullim main process entry point: app lifecycle only. The actual work lives
// in src/main/ — windows.js (every BrowserWindow), tray.js, updater.js,
// ipc.js (all IPC channels), plus the feature modules those call into
// (settings, lyrics, metadata, library-scan, thumbar). Renderers never touch
// Node/Electron APIs directly (contextIsolation is on everywhere); they go
// through the preload scripts.
const { app, BrowserWindow } = require('electron');
const { migrateLegacyUserData } = require('./main/settings');
const windows = require('./main/windows');
const { createTray } = require('./main/tray');
const { setupAutoUpdater } = require('./main/updater');
const { registerIpcHandlers } = require('./main/ipc');

function start() {
  registerIpcHandlers();

  app.whenReady().then(() => {
    migrateLegacyUserData();
    // Created hidden so it can load behind the intro splash, then shown.
    windows.createMainWindow({ startHidden: true });
    createTray();
    setupAutoUpdater();
    windows.createSplashWindow(windows.showMainWindow);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) windows.createMainWindow();
      else windows.showMainWindow();
    });
  });

  // Launching Ullim again while it's already running (e.g. from the Start
  // menu while it sits in the tray) brings the existing window forward
  // instead of starting a second copy — two copies would each add a tray
  // icon and overwrite each other's player-settings.json.
  app.on('second-instance', windows.showMainWindow);

  app.on('before-quit', () => {
    app.isQuitting = true;
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}

if (app.requestSingleInstanceLock()) {
  start();
} else {
  app.quit();
}
