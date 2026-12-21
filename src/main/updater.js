// electron-updater against this project's private GitHub Releases.
const fs = require('fs');
const { app } = require('electron');
const { autoUpdater } = require('electron-updater');
const { getPackagedAsset } = require('./paths');
const { readSettings } = require('./settings');
const { sendToMain } = require('./windows');

const sendStatus = (payload) => sendToMain('update-status', payload);

// Read-only fine-grained PAT, shipped as an extraResource (never in git).
function getUpdateToken() {
  try {
    return fs.readFileSync(getPackagedAsset('update-token.txt'), 'utf8').trim() || null;
  } catch {
    return null;
  }
}

function setupAutoUpdater() {
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;

  // The token MUST go through setFeedURL({ token }) — electron-updater only
  // picks its private-repo provider when it sees `private` plus a token there
  // (or GH_TOKEN). Setting it via requestHeaders instead silently falls back
  // to the public provider and 404s against a private repo.
  const token = getUpdateToken();
  if (token) {
    autoUpdater.setFeedURL({ provider: 'github', owner: 'E2yeong', repo: 'music-player-pro', private: true, token });
  }

  autoUpdater.on('checking-for-update', () => sendStatus({ status: 'checking' }));
  autoUpdater.on('update-available', (info) => sendStatus({ status: 'available', version: info.version }));
  autoUpdater.on('update-not-available', () => sendStatus({ status: 'not-available' }));
  autoUpdater.on('error', (err) => sendStatus({ status: 'error', message: err ? err.message : '알 수 없는 오류' }));
  autoUpdater.on('download-progress', (p) => sendStatus({ status: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', () => sendStatus({ status: 'downloaded' }));

  // 설정 tab's "자동 업데이트 확인" toggle — a silent check on launch, reported
  // through the same events as the manual "업데이트 확인" button.
  if (app.isPackaged && readSettings().autoUpdateCheck !== false) {
    autoUpdater.checkForUpdates().catch(() => {});
  }
}

async function checkForUpdates() {
  if (!app.isPackaged) return { status: 'dev-mode' };
  try {
    await autoUpdater.checkForUpdates();
  } catch (err) {
    sendStatus({ status: 'error', message: err.message });
  }
  return { status: 'ok' };
}

module.exports = {
  setupAutoUpdater,
  checkForUpdates,
  downloadUpdate: () => autoUpdater.downloadUpdate(),
  installUpdate: () => autoUpdater.quitAndInstall()
};
