// Owns every BrowserWindow: the main player, the intro splash, and the
// overlay (floating mini player or bottom bar). Other modules reach windows
// only through the helpers exported here.
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, Menu, screen } = require('electron');
const { getPackagedAsset } = require('./paths');
const { readSettings, writeSettings } = require('./settings');
const { createThumbar } = require('./thumbar');

const SRC_DIR = path.join(__dirname, '..');

// Windows we create don't need Node integration, so they all share the same
// locked-down preferences; only `preload` differs per window.
const webPreferences = (preload) => ({
  preload: path.join(SRC_DIR, preload),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: false
});

let mainWindow = null;
let overlayWindow = null;
let splashWindow = null;

const isAlive = (win) => !!win && !win.isDestroyed();

function sendToMain(channel, payload) {
  if (isAlive(mainWindow)) mainWindow.webContents.send(channel, payload);
}

function sendToOverlay(channel, payload) {
  if (isAlive(overlayWindow)) overlayWindow.webContents.send(channel, payload);
}

// Playback commands from the tray, thumbnail buttons and overlay all land
// in the renderer's onRemoteCommand handler.
function sendRemoteCommand(type, extra = {}) {
  sendToMain('remote-command', { type, ...extra });
}

const thumbar = createThumbar({ getWindow: () => mainWindow, onCommand: (type) => sendRemoteCommand(type) });

// ---------- Main window ----------
function createMainWindow({ startHidden = false } = {}) {
  thumbar.reset();
  mainWindow = new BrowserWindow({
    width: 1000,
    height: 700,
    minWidth: 760,
    minHeight: 560,
    backgroundColor: '#14141a',
    autoHideMenuBar: true,
    show: !startHidden,
    icon: getPackagedAsset('icon.ico', 'build'),
    webPreferences: webPreferences('preload.js')
  });

  Menu.setApplicationMenu(null);
  mainWindow.loadFile(path.join(SRC_DIR, 'renderer', 'index.html'));
  mainWindow.once('ready-to-show', () => thumbar.update(false));

  // Closing the window minimizes to the tray instead of quitting, so playback
  // (and the overlay) can keep running in the background. This is the 설정
  // tab's "닫아도 트레이에 상주" toggle — off means close really quits, so the
  // settings file is read fresh on every close rather than cached at launch.
  mainWindow.on('close', (e) => {
    const trayOnClose = readSettings().trayOnClose !== false;
    if (!app.isQuitting && trayOnClose) {
      e.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('closed', () => {
    closeOverlay();
    mainWindow = null;
  });
  return mainWindow;
}

function showMainWindow() {
  if (!isAlive(mainWindow)) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

const getMainWindow = () => mainWindow;

// ---------- Splash intro video ----------
const getIntroVideoPath = () => getPackagedAsset('Ullim_intro.mp4', 'assets');

function createSplashWindow(onDone) {
  // 설정 tab's "시작할 때 인트로 영상" toggle.
  const introEnabled = readSettings().introEnabled !== false;
  if (!introEnabled || !fs.existsSync(getIntroVideoPath())) {
    onDone();
    return;
  }

  const display = screen.getPrimaryDisplay();
  const width = Math.min(720, Math.round(display.workAreaSize.width * 0.6));
  const height = Math.round((width * 9) / 16);

  splashWindow = new BrowserWindow({
    width,
    height,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: '#000000',
    icon: getPackagedAsset('icon.ico', 'build'),
    webPreferences: webPreferences('preload-splash.js')
  });
  splashWindow.loadFile(path.join(SRC_DIR, 'splash', 'index.html'));

  // safety net in case the video never fires 'ended' (bad codec, huge file, etc.)
  const fallbackTimer = setTimeout(closeSplash, 20000);

  splashWindow.on('closed', () => {
    clearTimeout(fallbackTimer);
    splashWindow = null;
    onDone();
  });
}

function closeSplash() {
  if (isAlive(splashWindow)) splashWindow.close();
}

// ---------- Overlay (floating widget or bottom bar, §4.3 / §4.18) ----------
const OVERLAY_DEFAULT = { width: 340, height: 128, margin: 24 };
const OVERLAY_LIMITS = { minWidth: 260, minHeight: 110, maxWidth: 640, maxHeight: 420 };
// The "작업표시줄 모드" strip: full width, pinned just above the real
// taskbar. Not a real Windows AppBar — Windows 11 has all but removed custom
// taskbar docking and there's no stable Electron API for it.
const BAR_HEIGHT = 64;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function getFloatingBounds() {
  const area = screen.getPrimaryDisplay().workArea;
  const saved = readSettings().overlayBounds;
  let bounds = {
    width: OVERLAY_DEFAULT.width,
    height: OVERLAY_DEFAULT.height,
    x: area.x + area.width - OVERLAY_DEFAULT.width - OVERLAY_DEFAULT.margin,
    y: area.y + OVERLAY_DEFAULT.margin
  };
  if (saved && typeof saved.width === 'number' && typeof saved.height === 'number') {
    bounds = { ...bounds, ...saved };
  }
  bounds.width = clamp(bounds.width, OVERLAY_LIMITS.minWidth, OVERLAY_LIMITS.maxWidth);
  bounds.height = clamp(bounds.height, OVERLAY_LIMITS.minHeight, OVERLAY_LIMITS.maxHeight);
  // keep it on-screen even if the saved position came from a monitor that's gone
  bounds.x = clamp(bounds.x, area.x, area.x + area.width - bounds.width);
  bounds.y = clamp(bounds.y, area.y, area.y + area.height - bounds.height);
  return bounds;
}

function getBarBounds() {
  const area = screen.getPrimaryDisplay().workArea;
  return { x: area.x, y: area.y + area.height - BAR_HEIGHT, width: area.width, height: BAR_HEIGHT };
}

function createOverlayWindow() {
  const barMode = readSettings().overlayMode === 'bar';

  overlayWindow = new BrowserWindow({
    ...(barMode ? getBarBounds() : { ...getFloatingBounds(), ...OVERLAY_LIMITS }),
    frame: false,
    resizable: !barMode,
    movable: !barMode,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: !barMode,
    alwaysOnTop: true,
    webPreferences: webPreferences('preload-overlay.js')
  });

  overlayWindow.setAlwaysOnTop(true, 'screen-saver');
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWindow.loadFile(path.join(SRC_DIR, 'overlay', 'index.html'), { query: { mode: barMode ? 'bar' : 'floating' } });

  // The bar is recomputed from the current display on every open — nothing to
  // remember. The floating widget keeps its dragged/resized bounds.
  let saveTimer = null;
  if (!barMode) {
    const scheduleBoundsSave = () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        if (isAlive(overlayWindow)) writeSettings({ overlayBounds: overlayWindow.getBounds() });
      }, 400);
    };
    overlayWindow.on('resize', scheduleBoundsSave);
    overlayWindow.on('move', scheduleBoundsSave);
  }

  overlayWindow.on('closed', () => {
    clearTimeout(saveTimer);
    overlayWindow = null;
    sendToMain('overlay-closed');
  });
}

function closeOverlay() {
  if (overlayWindow) {
    overlayWindow.close();
    overlayWindow = null;
  }
}

// Returns whether the overlay is open afterwards.
function toggleOverlay() {
  if (overlayWindow) {
    closeOverlay();
    return false;
  }
  createOverlayWindow();
  return true;
}

module.exports = {
  createMainWindow,
  showMainWindow,
  getMainWindow,
  createSplashWindow,
  closeSplash,
  getIntroVideoPath,
  toggleOverlay,
  closeOverlay,
  sendToMain,
  sendToOverlay,
  sendRemoteCommand,
  updateThumbar: (playing) => thumbar.update(playing)
};
