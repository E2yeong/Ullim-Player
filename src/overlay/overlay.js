// Overlay (mini player) renderer. A thin remote control: it never touches
// audio directly. Controls send commands to the main window through
// window.overlayApi.sendCommand(), and the main window — the source of
// truth — echoes the real state back through onState()/onLevel(), which is
// what actually moves these sliders and labels.
(() => {
  'use strict';

  const { fmtTime, EQ_BANDS, EQ_RANGE_DB, PLAY_ICON, PAUSE_ICON } = window.UllimLib;
  const $ = (id) => document.getElementById(id);
  const send = (cmd) => window.overlayApi.sendCommand(cmd);

  const panelEl = document.querySelector('.panel');
  // Which window shape main built (§4.18): 'floating' (resizable widget) or
  // 'bar' (fixed strip along the bottom). Fixed for the window's lifetime,
  // so it comes in on the URL rather than over IPC.
  const mode = new URLSearchParams(window.location.search).get('mode') === 'bar' ? 'bar' : 'floating';
  panelEl.dataset.mode = mode;

  const titleEl = $('title');
  const dotEl = document.querySelector('.dot');
  const btnPlay = $('btnPlay');
  const volume = $('volume');
  const seekBar = $('seekBar');
  const curTimeEl = $('curTime');
  const miniReverb = $('miniReverb');

  function updateRangeFill(input) {
    const min = Number(input.min) || 0;
    const max = Number(input.max) || 100;
    input.style.setProperty('--fill', ((Number(input.value) - min) / (max - min)) * 100 + '%');
  }

  function setSlider(input, value) {
    input.value = String(value);
    updateRangeFill(input);
  }

  // While a slider is being dragged, incoming state for it is ignored so the
  // echo doesn't fight the drag. The release is caught on the whole window:
  // letting go outside the slider never fires its own mouseup, which used to
  // leave the flag stuck and the slider frozen.
  const dragging = { volume: false, seek: false, eq: false };
  function holdWhileDragging(input, key) {
    input.addEventListener('pointerdown', () => { dragging[key] = true; });
  }
  window.addEventListener('pointerup', () => {
    dragging.volume = false;
    dragging.eq = false;
    // seek is released by its own 'change', after the new position is sent
  });

  // ---------- Mini EQ ----------
  const miniSliders = EQ_BANDS.map((band, i) => {
    const wrap = document.createElement('div');
    wrap.className = 'eq-mini-band';
    const sliderWrap = document.createElement('div');
    sliderWrap.className = 'eq-mini-slider-wrap';
    const input = document.createElement('input');
    Object.assign(input, { type: 'range', min: String(-EQ_RANGE_DB), max: String(EQ_RANGE_DB), step: '1', value: '0' });
    sliderWrap.appendChild(input);
    const freq = document.createElement('span');
    freq.className = 'eq-mini-freq';
    freq.textContent = band.label;
    wrap.append(sliderWrap, freq);
    $('eqMiniBands').appendChild(wrap);

    holdWhileDragging(input, 'eq');
    input.addEventListener('input', () => {
      updateRangeFill(input);
      send({ type: 'eq-band', index: i, value: Number(input.value) });
    });
    return input;
  });

  // The mini sliders are rotated horizontal inputs (see overlay.css), so
  // their pre-rotation width becomes their on-screen height. The overlay is
  // resizable, so that width has to follow the wrap's height from JS.
  function syncMiniSliderSizes() {
    miniSliders.forEach((input) => {
      const wrapHeight = input.parentElement.clientHeight;
      if (wrapHeight > 0) input.style.width = wrapHeight + 'px';
    });
  }

  // ---------- State from the main window ----------
  let lastDuration = 0;

  window.overlayApi.onState((state) => {
    titleEl.textContent = state.title
      ? `${state.title}${state.total ? ` (${state.index + 1}/${state.total})` : ''}`
      : '재생 중인 곡 없음';
    btnPlay.innerHTML = state.playing ? PAUSE_ICON : PLAY_ICON;

    if (!dragging.volume && typeof state.volume === 'number') setSlider(volume, Math.round(state.volume * 100));
    if (typeof state.duration === 'number') {
      lastDuration = state.duration;
      $('durTime').textContent = fmtTime(state.duration);
    }
    if (!dragging.seek && typeof state.currentTime === 'number') {
      curTimeEl.textContent = fmtTime(state.currentTime);
      if (lastDuration) setSlider(seekBar, (state.currentTime / lastDuration) * 1000);
    }
    if (!dragging.eq && state.eq) {
      if (Array.isArray(state.eq.bands)) {
        miniSliders.forEach((s, i) => { if (state.eq.bands[i] != null) setSlider(s, state.eq.bands[i]); });
      }
      if (typeof state.eq.reverb === 'number') setSlider(miniReverb, state.eq.reverb);
    }
  });

  // The pulsing dot next to the title follows the audio level.
  window.overlayApi.onLevel((level) => {
    dotEl.style.transform = `scale(${1 + Math.min(1, level) * 1.6})`;
    dotEl.style.boxShadow = `0 0 ${4 + level * 10}px rgba(108, 92, 231, ${0.4 + level * 0.5})`;
  });

  // ---------- Controls ----------
  btnPlay.addEventListener('click', () => send({ type: 'toggle-play' }));
  $('btnPrev').addEventListener('click', () => send({ type: 'prev' }));
  $('btnNext').addEventListener('click', () => send({ type: 'next' }));
  $('btnClose').addEventListener('click', () => window.overlayApi.close());

  holdWhileDragging(volume, 'volume');
  volume.addEventListener('input', () => {
    updateRangeFill(volume);
    send({ type: 'volume', value: Number(volume.value) / 100 });
  });

  holdWhileDragging(seekBar, 'seek');
  seekBar.addEventListener('input', () => {
    updateRangeFill(seekBar);
    if (lastDuration) curTimeEl.textContent = fmtTime((Number(seekBar.value) / 1000) * lastDuration);
  });
  seekBar.addEventListener('change', () => {
    send({ type: 'seek', fraction: Number(seekBar.value) / 1000 });
    dragging.seek = false;
  });

  holdWhileDragging(miniReverb, 'eq');
  miniReverb.addEventListener('input', () => {
    updateRangeFill(miniReverb);
    send({ type: 'eq-reverb', value: Number(miniReverb.value) });
  });

  // The mini EQ appears once the floating widget is resized tall enough.
  // The bar is a fixed-height strip with no room for it.
  const EXPAND_THRESHOLD = 260;
  function updateExpanded() {
    if (mode === 'bar') return;
    panelEl.classList.toggle('expanded', window.innerHeight >= EXPAND_THRESHOLD);
    syncMiniSliderSizes();
  }
  window.addEventListener('resize', updateExpanded);
  updateExpanded();

  [volume, seekBar, miniReverb, ...miniSliders].forEach(updateRangeFill);
})();
