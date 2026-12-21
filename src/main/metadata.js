// Track tags: reading (music-metadata: ID3 / MP4 / Vorbis), writing (node-id3,
// mp3 only), and the album-art theme color.
//
// Both libraries are required lazily so a load failure only breaks this one
// feature instead of the whole app at startup. Text tags are cached by the
// renderer inside the settings file; cover art is NOT cached there (it would
// bloat the JSON badly) — it's re-read per track load.
const path = require('path');
const { nativeImage } = require('electron');

const COVER_MAX_PX = 600; // longest side of the art sent over IPC — plenty for the stage
const COLOR_SAMPLE_PX = 48; // downsample before averaging; doesn't need to be exact

let musicMetadata = null;
let nodeId3 = null;
const getMusicMetadata = () => (musicMetadata ||= require('music-metadata'));
const getNodeId3 = () => (nodeId3 ||= require('node-id3'));

// ---------- Dynamic color theme (§4.17) ----------
// Computed here rather than in the renderer: nativeImage.toBitmap() gives
// synchronous, reliable pixel access, whereas the renderer-side equivalent
// (draw to <canvas>, HTMLImageElement.decode()) turned out to hang/fail
// intermittently in this environment's rendering pipeline.
function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, s, l];
}

function hslToRgb(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x]
    : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return { r: Math.round((r + m) * 255), g: Math.round((g + m) * 255), b: Math.round((b + m) * 255) };
}

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

// Keeps hue but reins in saturation/lightness so a near-black or neon-bright
// cover doesn't produce an ambient wash that's invisible or garish against
// the dark Nocturne background.
function clampThemeColor(r, g, b) {
  const [h, s, l] = rgbToHsl(r, g, b);
  return hslToRgb(h, clamp(s, 0.35, 0.62), clamp(l, 0.32, 0.5));
}

function resizeToFit(img, maxPx) {
  const { width, height } = img.getSize();
  if (Math.max(width, height) <= maxPx) return img;
  return width >= height ? img.resize({ width: maxPx }) : img.resize({ height: maxPx });
}

function extractThemeColor(img) {
  try {
    const { width, height } = img.getSize();
    if (!width || !height) return null;
    const bitmap = resizeToFit(img, COLOR_SAMPLE_PX).toBitmap(); // BGRA, Electron's native pixel order
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < bitmap.length; i += 4) {
      b += bitmap[i]; g += bitmap[i + 1]; r += bitmap[i + 2]; n++;
    }
    return n ? clampThemeColor(r / n, g / n, b / n) : null;
  } catch {
    return null;
  }
}

// Returns { picture: dataURL|null, themeColor: {r,g,b}|null } for the first
// embedded cover, or nulls if there is none / it can't be decoded.
function readCover(common) {
  const pic = common.picture && common.picture[0];
  if (!pic) return { picture: null, themeColor: null };
  try {
    const img = nativeImage.createFromBuffer(Buffer.from(pic.data));
    if (img.isEmpty()) return { picture: null, themeColor: null };
    return { themeColor: extractThemeColor(img), picture: resizeToFit(img, COVER_MAX_PX).toDataURL() };
  } catch {
    return { picture: null, themeColor: null }; // unreadable embedded image — just skip the art
  }
}

// `wantPicture` is false for the bulk playlist fill (text tags only, fast)
// and true only for the track being put on the stage.
async function readTrackMetadata(trackPath, wantPicture) {
  const { common, format } = await getMusicMetadata().parseFile(trackPath, {
    duration: true,
    skipCovers: !wantPicture
  });
  const { picture, themeColor } = wantPicture ? readCover(common) : { picture: null, themeColor: null };
  return {
    title: common.title || null,
    artist: common.artist || (Array.isArray(common.artists) && common.artists[0]) || null,
    album: common.album || null,
    albumartist: common.albumartist || null,
    year: common.year || null,
    trackNo: (common.track && common.track.no) || null,
    themeColor,
    durationSec: format.duration || null,
    picture
  };
}

// mp3-only: node-id3 reads/writes ID3v2, which is the mp3 tag format — mp4
// (atoms) and flac/ogg (Vorbis comments) use entirely different tag formats
// that this library doesn't touch. Returns { ok: true } or { error }.
const EDITABLE_TAGS = ['title', 'artist', 'album', 'year'];

function writeMp3Tags(trackPath, tags) {
  if (!trackPath || !tags) return { error: '잘못된 요청' };
  if (path.extname(trackPath).toLowerCase() !== '.mp3') {
    return { error: 'mp3 파일만 태그 편집을 지원합니다' };
  }
  // An empty string clears a field in node-id3's update(); only fields the
  // editor actually sent are touched (year stays a 4-digit string).
  const id3Tags = {};
  for (const key of EDITABLE_TAGS) {
    if (typeof tags[key] === 'string') id3Tags[key] = tags[key];
  }
  try {
    // update() merges into the existing tag (album art, track number, etc.
    // stay untouched) instead of write()'s full replace.
    const result = getNodeId3().update(id3Tags, trackPath);
    if (result !== true) return { error: (result && result.message) || '태그 저장에 실패했습니다' };
    return { ok: true };
  } catch (err) {
    return { error: (err && err.message) || '태그 저장 중 오류가 발생했습니다' };
  }
}

module.exports = { readTrackMetadata, writeMp3Tags, rgbToHsl, hslToRgb, clampThemeColor };
