// System tray icon + context menu.
const { app, Menu, Tray, nativeImage } = require('electron');
const { getPackagedAsset } = require('./paths');
const { showMainWindow, sendRemoteCommand } = require('./windows');

let tray = null; // module-level so it isn't garbage-collected (which would remove the icon)

function createTray() {
  // A dedicated, pre-rendered 32x32 PNG is used here instead of build/icon.ico:
  // extracting a frame from the .ico and resizing it at runtime rendered as a
  // blank/transparent icon in the Windows notification area.
  tray = new Tray(nativeImage.createFromPath(getPackagedAsset('tray-icon.png', 'build')));
  tray.setToolTip('Ullim');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '열기', click: showMainWindow },
    { type: 'separator' },
    { label: '재생 / 일시정지', click: () => sendRemoteCommand('toggle-play') },
    { label: '다음 곡', click: () => sendRemoteCommand('next') },
    { label: '이전 곡', click: () => sendRemoteCommand('prev') },
    { type: 'separator' },
    {
      label: '종료',
      click: () => {
        app.isQuitting = true;
        app.quit();
      }
    }
  ]));
  tray.on('click', showMainWindow);
}

module.exports = { createTray };
