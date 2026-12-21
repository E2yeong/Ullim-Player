// Where bundled assets live, dev vs. installed.
const path = require('path');
const { app } = require('electron');

const PROJECT_ROOT = path.join(__dirname, '..', '..');

// Files under build/ and assets/ (icons, the intro video) only exist next to
// the source at dev time. electron-builder does NOT bundle those folders into
// the packaged app by default — they have to be listed under extraResources
// in package.json and read back from process.resourcesPath at runtime, or
// the file silently doesn't exist once installed (this is exactly what broke
// the tray icon: it rendered blank because nativeImage got a path to a file
// that wasn't there in the packaged build).
function getPackagedAsset(filename, devSubdir = '') {
  return app.isPackaged
    ? path.join(process.resourcesPath, filename)
    : path.join(PROJECT_ROOT, devSubdir, filename);
}

// Windows path -> file:/// URL that survives spaces and Korean filenames.
function toFileUrl(filePath) {
  const encoded = encodeURI(filePath.replace(/\\/g, '/'));
  return 'file:///' + encoded.replace(/^\/+/, '');
}

module.exports = { getPackagedAsset, toFileUrl };
