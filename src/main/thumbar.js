// Windows taskbar thumbnail toolbar: ⏮ ⏯ ⏭ under the hover preview.
const { nativeImage } = require('electron');

const ICON_PX = 16;
const SUPERSAMPLE = 4; // 4x4 samples per pixel keeps the triangle edges smooth

// Hit-tests for each glyph in a 16x16 box.
const GLYPHS = {
  play: (x, y) => x >= 4.5 && Math.abs(y - 8) <= 5 && x <= 4.5 + (1 - Math.abs(y - 8) / 5) * 8.5,
  pause: (x, y) => y >= 3 && y <= 13 && ((x >= 3.5 && x <= 6.5) || (x >= 9.5 && x <= 12.5)),
  next: (x, y) => (y >= 3 && y <= 13 && x >= 11.5 && x <= 13.5)
    || (x >= 2.5 && x <= 11 && y >= 3 && y <= 13 && Math.abs(y - 8) <= ((11 - x) / 8.5) * 5),
  prev: (x, y) => (y >= 3 && y <= 13 && x >= 2.5 && x <= 4.5)
    || (x >= 5 && x <= 13.5 && y >= 3 && y <= 13 && Math.abs(y - 8) <= ((x - 5) / 8.5) * 5)
};

// Draws a white glyph straight into a BGRA buffer — no image assets to ship.
function drawGlyph(inside) {
  const buf = Buffer.alloc(ICON_PX * ICON_PX * 4);
  for (let py = 0; py < ICON_PX; py++) {
    for (let px = 0; px < ICON_PX; px++) {
      let hits = 0;
      for (let sy = 0; sy < SUPERSAMPLE; sy++) {
        for (let sx = 0; sx < SUPERSAMPLE; sx++) {
          if (inside(px + (sx + 0.5) / SUPERSAMPLE, py + (sy + 0.5) / SUPERSAMPLE)) hits++;
        }
      }
      const o = (py * ICON_PX + px) * 4;
      buf[o] = buf[o + 1] = buf[o + 2] = 255;
      buf[o + 3] = Math.round((hits / (SUPERSAMPLE * SUPERSAMPLE)) * 255);
    }
  }
  return nativeImage.createFromBuffer(buf, { width: ICON_PX, height: ICON_PX });
}

// `getWindow()` returns the window to attach to; `onCommand(type)` receives
// 'prev' | 'toggle-play' | 'next'. Call update(playing) on every state push —
// it only touches Windows when the playing flag actually flips (the whole
// button array has to be re-set just to swap the play/pause icon).
function createThumbar({ getWindow, onCommand }) {
  let icons = null;
  let shownPlaying = null;

  function update(playing) {
    if (process.platform !== 'win32') return;
    const win = getWindow();
    if (!win || win.isDestroyed()) return;
    playing = !!playing;
    if (playing === shownPlaying) return;
    icons ||= Object.fromEntries(Object.entries(GLYPHS).map(([k, fn]) => [k, drawGlyph(fn)]));
    shownPlaying = playing;
    win.setThumbarButtons([
      { tooltip: '이전 곡', icon: icons.prev, click: () => onCommand('prev') },
      { tooltip: playing ? '일시정지' : '재생', icon: playing ? icons.pause : icons.play, click: () => onCommand('toggle-play') },
      { tooltip: '다음 곡', icon: icons.next, click: () => onCommand('next') }
    ]);
  }

  // A freshly created window has no buttons yet.
  function reset() {
    shownPlaying = null;
  }

  return { update, reset };
}

module.exports = { createThumbar };
