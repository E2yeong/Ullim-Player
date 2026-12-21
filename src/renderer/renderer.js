// Main window controller: app state, the Web Audio graph, the library and
// playlists, playback, settings persistence, and wiring every control.
//
// Self-contained pieces live in their own files and are loaded first (see
// index.html): pure logic in lib/ (window.UllimLib — also unit-tested under
// Node), and stand-alone UI widgets in ui/ (window.UllimUI). The main process
// is reached only through window.api (preload.js) — contextIsolation is on.
//
// Layout ("정석안", PROJECT_SPEC.md §4.12): a left icon rail switches between
// 홈 (재생목록 + 스테이지 + EQ on one screen) and 설정.
(() => {
  'use strict';

  const {
    fmtTime, extOf, baseName, toFileUrl, moveBefore,
    EQ_BANDS, EQ_RANGE_DB, EQ_PRESETS, reverbLabel, REVERB_SPACES, DEFAULT_REVERB_SPACE, buildImpulseResponse,
    createShuffle, PLAY_ICON, PAUSE_ICON
  } = window.UllimLib;
  const { createLyricsView, createWaveform, createTagEditor, initUpdatePanel } = window.UllimUI;
  const api = window.api;
  const $ = (id) => document.getElementById(id);

  // ---------- State ----------
  // Library + playlists model:
  //  - library  : every imported track { path, name, durationSec, meta? }
  //  - playlists : user lists [{ id, name, paths: [libraryPath, ...] }]
  //  - activePlaylistId : LIBRARY_ID or a playlist id — the list shown AND the
  //    one next/prev traverse
  //  - tracks   : DERIVED — the resolved active list (rebuildActiveList()),
  //    kept as a real array so playback code can index into it
  //  - currentPath : identity of the loaded track (survives switching lists);
  //    currentIndex is its position within `tracks`, recomputed
  const LIBRARY_ID = 'library';
  const state = {
    library: [],
    playlists: [],
    activePlaylistId: LIBRARY_ID,
    currentPath: null,
    tracks: [],
    currentIndex: -1,
    filterQuery: '',         // session-only: filters the rows of the current view
    repeatMode: 'off',       // off -> all -> one
    shuffle: false,
    eqEnabled: true,
    waveformEnabled: true,
    lyricsEnabled: false,
    currentPreset: null,     // EQ_PRESETS key, or null once the user hand-tweaks a slider
    reverbSpace: DEFAULT_REVERB_SPACE,
    crossfadeEnabled: false, // §4.19
    // read by the main process straight out of the settings file:
    trayOnClose: true,       // close button hides to tray
    introEnabled: true,      // splash video on launch
    autoUpdateCheck: true,   // silent update check on launch
    overlayMode: 'floating', // 'floating' | 'bar' — which overlay window opens next (§4.18)
    seeking: false           // the seek bar is being dragged
  };

  const currentTrack = () => (state.currentIndex >= 0 ? state.tracks[state.currentIndex] : null);

  // ---------- Elements ----------
  const mediaEl = $('mediaEl');
  const coverArt = $('coverArt');
  const albumArtEl = $('albumArt');
  const albumArtBgEl = $('albumArtBg');
  const playlistEl = $('playlist');
  const playlistTabsEl = $('playlistTabs');
  const searchInput = $('searchInput');
  const searchClear = $('searchClear');
  const selectionBarEl = $('selectionBar');
  const listTitleEl = $('listTitle');
  const trackCountEl = $('trackCount');
  const trackTitle = $('trackTitle');
  const trackSub = $('trackSub');
  const seekBar = $('seekBar');
  const volumeBar = $('volumeBar');
  const reverbSlider = $('reverbSlider');
  const spacePickerEl = $('spacePicker');

  const btnPlay = $('btnPlay');
  const btnRepeat = $('btnRepeat');
  const btnShuffle = $('btnShuffle');
  const btnOverlay = $('btnOverlay');
  const btnClearList = $('btnClearList');
  const btnEqToggle = $('btnEqToggle');
  const btnWaveToggle = $('btnWaveToggle');
  const btnLyricsToggle = $('btnLyricsToggle');
  const btnAddSelectionToPlaylist = $('btnAddSelectionToPlaylist');

  const toggleWave = $('toggleWave');
  const toggleLyrics = $('toggleLyrics');
  const toggleCrossfade = $('toggleCrossfade');
  const overlayModeSwitch = $('overlayModeSwitch');

  const VIDEO_EXT = new Set(['mp4', 'webm', 'mov', 'mkv']);

  // ---------- Small UI helpers ----------
  // Sliders paint their filled part from a --fill custom property.
  function updateRangeFill(input) {
    const min = Number(input.min) || 0;
    const max = Number(input.max) || 100;
    input.style.setProperty('--fill', ((Number(input.value) - min) / (max - min)) * 100 + '%');
  }

  const setToggleUI = (btn, on) => btn.classList.toggle('on', on);
  const setPlayIcon = (playing) => { btnPlay.innerHTML = playing ? PAUSE_ICON : PLAY_ICON; };

  // ---------- Rail + pages ----------
  // Only 홈/설정 are destinations; the overlay rail button is an action.
  const railBtns = document.querySelectorAll('.rail-btn[data-page]');
  const pages = { main: $('pageMain'), settings: $('pageSettings') };

  function switchPage(name) {
    if (!pages[name]) return;
    Object.entries(pages).forEach(([key, el]) => el.classList.toggle('active', key === name));
    railBtns.forEach((btn) => btn.classList.toggle('active', btn.dataset.page === name));
    // the waveform canvas measures its container, which is 0x0 while hidden
    if (name === 'main') waveform.resize();
  }
  railBtns.forEach((btn) => btn.addEventListener('click', () => switchPage(btn.dataset.page)));

  // ---------- EQ sliders ----------
  // Real <input type="range"> elements rotated with CSS (.eq-slider-wrap),
  // so they share the circular thumb and --fill gradient of every slider.
  const eqSliderEls = [];
  const eqValEls = [];
  EQ_BANDS.forEach((band, i) => {
    const wrap = document.createElement('div');
    wrap.className = 'eq-band';

    const val = document.createElement('span');
    val.className = 'eq-val';
    val.textContent = '0';

    const sliderWrap = document.createElement('div');
    sliderWrap.className = 'eq-slider-wrap';
    const input = document.createElement('input');
    Object.assign(input, { type: 'range', min: String(-EQ_RANGE_DB), max: String(EQ_RANGE_DB), step: '1', value: '0', id: `eqSlider${i}` });
    sliderWrap.appendChild(input);

    const freq = document.createElement('span');
    freq.className = 'eq-freq';
    freq.textContent = band.label;

    wrap.append(val, sliderWrap, freq);
    $('eqBands').appendChild(wrap);
    eqSliderEls.push(input);
    eqValEls.push(val);
  });

  const eqBandValues = () => eqSliderEls.map((s) => Number(s.value));

  // ---------- Web Audio graph ----------
  // source -> 8 EQ bands in series -> (dry + convolver->wet) -> master -> limiter -> out
  //                                                             master -> analyser (visuals only)
  // The dry level is a fixed 0.92 regardless of reverb — an early version
  // ducked dry as reverb went up, which made everything quieter and muddier.
  const DRY_LEVEL = 0.92;
  const graph = { ctx: null, eqFilters: [], dryGain: null, wetGain: null, convolver: null, masterGain: null, analyser: null };

  function initAudioGraph() {
    if (graph.ctx) return;
    const ctx = new AudioContext();
    graph.ctx = ctx;

    const source = ctx.createMediaElementSource(mediaEl);
    graph.eqFilters = EQ_BANDS.map((band) => {
      const filter = ctx.createBiquadFilter();
      filter.type = band.type;
      filter.frequency.value = band.freq;
      if (band.type === 'peaking') filter.Q.value = 1.1;
      return filter;
    });

    graph.convolver = ctx.createConvolver();
    graph.convolver.normalize = true;
    graph.convolver.buffer = buildImpulseResponse(ctx, state.reverbSpace);
    graph.dryGain = ctx.createGain();
    graph.wetGain = ctx.createGain();
    graph.wetGain.gain.value = 0;
    graph.masterGain = ctx.createGain();

    // Near-brickwall limiter: stacking ±36 dB bands and 100% wet reverb
    // must not hard-clip.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.knee.value = 4;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.25;

    const lastFilter = graph.eqFilters.reduce((prev, filter) => prev.connect(filter), source);
    lastFilter.connect(graph.dryGain);
    lastFilter.connect(graph.convolver);
    graph.convolver.connect(graph.wetGain);
    graph.dryGain.connect(graph.masterGain);
    graph.wetGain.connect(graph.masterGain);
    graph.masterGain.connect(limiter);
    limiter.connect(ctx.destination);

    graph.analyser = ctx.createAnalyser();
    graph.analyser.fftSize = 512;
    graph.analyser.smoothingTimeConstant = 0.8;
    graph.masterGain.connect(graph.analyser);

    syncAudioGraph();
  }

  // Pushes the slider values (and the EQ on/off switch) into the graph.
  function syncAudioGraph() {
    if (!graph.ctx) return;
    const on = state.eqEnabled;
    graph.eqFilters.forEach((filter, i) => { filter.gain.value = on ? Number(eqSliderEls[i].value) : 0; });
    graph.wetGain.gain.value = on ? Number(reverbSlider.value) / 100 : 0;
    graph.dryGain.gain.value = DRY_LEVEL;
  }

  // Slider + label + filter gain in one place — used by slider drags,
  // presets, settings restore, and overlay remote commands alike.
  function applyEqBand(index, value) {
    const slider = eqSliderEls[index];
    if (!slider) return;
    slider.value = value;
    eqValEls[index].textContent = value;
    updateRangeFill(slider);
    syncAudioGraph();
  }

  function applyReverb(value) {
    reverbSlider.value = value;
    updateRangeFill(reverbSlider);
    $('valReverb').textContent = reverbLabel(value);
    syncAudioGraph();
  }

  function setEqEnabled(on) {
    state.eqEnabled = on;
    btnEqToggle.classList.toggle('on', on);
    btnEqToggle.textContent = on ? 'EQ ON' : 'EQ OFF';
    syncAudioGraph();
  }

  // Re-synthesizing the impulse takes a couple of ms even for the 3.2 s
  // cathedral tail, so this runs live on click.
  function setReverbSpace(key) {
    if (!REVERB_SPACES[key]) return;
    state.reverbSpace = key;
    if (graph.convolver) graph.convolver.buffer = buildImpulseResponse(graph.ctx, key);
    spacePickerEl.querySelectorAll('.space-btn').forEach((btn) => btn.classList.toggle('on', btn.dataset.space === key));
    scheduleSave();
  }

  // ---------- EQ presets ----------
  function updatePresetButtons() {
    document.querySelectorAll('.preset-btn').forEach((btn) => btn.classList.toggle('active', btn.dataset.preset === state.currentPreset));
    const presetBtn = state.currentPreset && document.querySelector(`.preset-btn[data-preset="${state.currentPreset}"]`);
    $('presetLabel').textContent = presetBtn ? presetBtn.textContent : '사용자 설정';
  }

  // Hand-dragging a band or the reverb means the sound no longer matches a preset.
  function clearPreset() {
    if (state.currentPreset === null) return;
    state.currentPreset = null;
    updatePresetButtons();
  }

  function applyPreset(key) {
    const preset = EQ_PRESETS[key];
    if (!preset) return;
    preset.bands.forEach((value, i) => applyEqBand(i, value));
    applyReverb(preset.reverb);
    state.currentPreset = key;
    updatePresetButtons();
  }

  // ---------- Crossfade (§4.19) ----------
  // Not a true overlapping crossfade (that needs a second media element
  // playing in parallel). Instead masterGain fades out over the last
  // CROSSFADE_SECONDS of a track and back in once the next one is loaded —
  // the same "no hard cut" result without two tracks in the graph at once.
  const CROSSFADE_SECONDS = 3;
  let crossfadeState = 'idle';   // 'idle' | 'fading-out' | 'fading-in'
  let crossfadeHandoff = false;  // true only for the loadTrack() that continues a fade-out into a fade-in
  // Tells "the user paused" apart from the `pause` a track fires when it
  // reaches its end (right before `ended`; mediaEl.ended is NOT reliably
  // true yet at that point in this Chromium build). Only togglePlay() sets it.
  let userInitiatedPause = false;

  function rampMaster(from, to, seconds) {
    const now = graph.ctx.currentTime;
    graph.masterGain.gain.cancelScheduledValues(now);
    graph.masterGain.gain.setValueAtTime(from, now);
    graph.masterGain.gain.linearRampToValueAtTime(to, now + seconds);
  }

  function cancelCrossfade() {
    if (crossfadeState === 'idle') return;
    if (graph.masterGain) {
      graph.masterGain.gain.cancelScheduledValues(graph.ctx.currentTime);
      graph.masterGain.gain.setValueAtTime(1, graph.ctx.currentTime);
    }
    crossfadeState = 'idle';
  }

  // Runs every timeupdate; acts once, in the last CROSSFADE_SECONDS.
  function maybeStartCrossfadeOut() {
    if (!state.crossfadeEnabled || crossfadeState !== 'idle') return;
    if (!graph.masterGain || !mediaEl.duration) return;
    if (state.repeatMode === 'one') return; // fading into itself would just dip mid-loop
    const remaining = mediaEl.duration - mediaEl.currentTime;
    if (remaining > CROSSFADE_SECONDS || remaining <= 0) return;
    if (pickNextIndex() === -1) return; // nothing next — end at full volume
    crossfadeState = 'fading-out';
    rampMaster(graph.masterGain.gain.value, 0, Math.max(0.05, remaining));
  }

  function startCrossfadeIn() {
    if (!graph.masterGain) return;
    crossfadeState = 'fading-in';
    rampMaster(0, 1, CROSSFADE_SECONDS);
    setTimeout(() => { if (crossfadeState === 'fading-in') crossfadeState = 'idle'; }, CROSSFADE_SECONDS * 1000 + 50);
  }

  function setCrossfadeEnabled(on) {
    state.crossfadeEnabled = on;
    setToggleUI(toggleCrossfade, on);
    if (!on) cancelCrossfade();
  }

  // ---------- Waveform + dynamic color (§4.9, §4.17) ----------
  let lastLevelSent = 0;
  // The overlay's pulsing dot, throttled to 10 updates/s.
  function broadcastLevel(level) {
    const now = performance.now();
    if (now - lastLevelSent < 100) return;
    lastLevelSent = now;
    api.sendPlayerLevel(level);
  }

  const waveform = createWaveform({
    canvas: $('rippleCanvas'),
    container: coverArt,
    noteEl: document.querySelector('.cover-note'),
    getAnalyser: () => graph.analyser,
    onFrame: broadcastLevel
  });

  function startWaveform() {
    if (state.waveformEnabled) waveform.start();
  }

  function setWaveformEnabled(enabled) {
    state.waveformEnabled = enabled;
    btnWaveToggle.classList.toggle('off', !enabled);
    setToggleUI(toggleWave, enabled);
    updateCoverVisibility(false); // may reveal/hide the waveform over an mp4's own picture
    if (!enabled) waveform.stop();
    else if (!mediaEl.paused) startWaveform();
    scheduleSave();
  }

  // Video shows its own picture by default — a saved waveformEnabled:true
  // shouldn't silently hide video. But once the user clicks a waveform
  // toggle during this run, that's a clear "waveform even over video" signal.
  let userToggledWaveform = false;
  function toggleWaveformByUser() {
    userToggledWaveform = true;
    setWaveformEnabled(!state.waveformEnabled);
  }

  function updateCoverVisibility(forceCover) {
    const track = currentTrack();
    const isVideo = !!track && VIDEO_EXT.has(extOf(track.path)) && mediaEl.videoWidth > 0;
    const showCover = forceCover || !isVideo || (userToggledWaveform && state.waveformEnabled);
    coverArt.classList.toggle('hidden', !showCover);
    if (showCover) waveform.resize();
  }

  // The album-art tint ({r,g,b}, computed in the main process) only colors
  // ambient surfaces — the stage backdrop/glow and the waveform — never
  // controls, which keep the fixed Nocturne accent. null = static purple.
  function applyThemeColor(rgb) {
    const root = document.documentElement.style;
    if (rgb) {
      root.setProperty('--dyn-tint', `rgb(${rgb.r} ${rgb.g} ${rgb.b})`);
      root.setProperty('--dyn-glow', `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.55)`);
    } else {
      root.removeProperty('--dyn-tint');
      root.removeProperty('--dyn-glow');
    }
    waveform.setThemeColor(rgb);
  }

  // ---------- Lyrics (§4.13) ----------
  const lyrics = createLyricsView({ viewEl: $('lyricsView'), scrollEl: $('lyricsScroll'), fetchLyrics: api.fetchLyrics });

  function setLyricsEnabled(enabled) {
    state.lyricsEnabled = enabled;
    btnLyricsToggle.classList.toggle('off', !enabled);
    setToggleUI(toggleLyrics, enabled);
    lyrics.setEnabled(enabled, currentTrack(), mediaEl.duration);
    scheduleSave();
  }

  // ---------- Now playing + Windows media controls ----------
  // Real tags when we have them, the filename otherwise.
  const displayTitle = (track) => (track.meta && track.meta.title) || track.name;
  function displaySubtitle(track) {
    const { artist, album } = track.meta || {};
    if (!artist) return null;
    return album ? `${artist} · ${album}` : artist;
  }

  // navigator.mediaSession feeds Windows' media flyout (title / artist / art
  // next to the volume popup) and routes the keyboard's media keys here — but
  // only while Ullim is the active media app, unlike a global shortcut, which
  // would steal those keys from every other player.
  const mediaSession = 'mediaSession' in navigator ? navigator.mediaSession : null;
  let artworkUrl = null; // the stage's cover art data URL, if any

  function updateMediaSessionMetadata() {
    if (!mediaSession) return;
    const track = currentTrack();
    if (!track) {
      mediaSession.metadata = null;
      return;
    }
    const meta = track.meta || {};
    mediaSession.metadata = new MediaMetadata({
      title: displayTitle(track),
      artist: meta.artist || '',
      album: meta.album || '',
      artwork: artworkUrl ? [{ src: artworkUrl }] : []
    });
  }

  function updateMediaSessionPosition() {
    if (!mediaSession || !mediaSession.setPositionState) return;
    const duration = mediaEl.duration;
    if (!isFinite(duration) || duration <= 0) return;
    try {
      mediaSession.setPositionState({ duration, playbackRate: mediaEl.playbackRate || 1, position: Math.min(mediaEl.currentTime, duration) });
    } catch {
      // ignore transient invalid states during track changes
    }
  }

  function bindMediaSessionActions() {
    if (!mediaSession) return;
    const handlers = {
      play: () => { if (mediaEl.paused) togglePlay(); },
      pause: () => { if (!mediaEl.paused) togglePlay(); },
      previoustrack: playPrev,
      nexttrack: () => playNext(false),
      seekto: (details) => {
        if (!mediaEl.duration || details.seekTime == null) return;
        cancelCrossfade();
        mediaEl.currentTime = details.seekTime;
      }
    };
    for (const [action, handler] of Object.entries(handlers)) {
      try {
        mediaSession.setActionHandler(action, handler);
      } catch {
        // action not supported by this Chromium build
      }
    }
  }

  function updateNowPlaying(track) {
    trackTitle.textContent = displayTitle(track);
    trackTitle.title = track.path;
    trackSub.textContent = displaySubtitle(track) || `트랙 ${state.currentIndex + 1} / ${state.tracks.length}`;
    updateMediaSessionMetadata();
  }

  // ---------- Track metadata (ID3 / MP4 / Vorbis tags, §4.14) ----------
  // Read in the main process. Text tags are cached on the track and persisted
  // in the settings file; cover art is re-read on each track load.
  const pendingMetaLoads = new Set(); // paths being parsed right now
  let artLoadToken = 0;               // bumped per track load so slow art can't paint over a newer track

  function applyMeta(track, m) {
    if (!m || m.error) return;
    track.meta = { title: m.title || null, artist: m.artist || null, album: m.album || null, year: m.year || null };
    if (!track.durationSec && m.durationSec) track.durationSec = m.durationSec;
    renderPlaylist();
    if (currentTrack() === track) {
      updateNowPlaying(track);
      broadcastState();
      lyrics.retryWithTags(track, mediaEl.duration); // real artist/title may find what the filename couldn't
    }
    scheduleSave();
  }

  // Text tags only — fills the playlist in the background.
  async function loadMetaForTrack(track) {
    if (track.meta || pendingMetaLoads.has(track.path)) return;
    pendingMetaLoads.add(track.path);
    try {
      applyMeta(track, await api.readMetadata({ path: track.path, wantPicture: false }));
    } catch {
      // leave track.meta unset; the UI falls back to the filename
    } finally {
      pendingMetaLoads.delete(track.path);
    }
  }

  // Importing a big library wants every track's tags at once; parse at most
  // 4 in parallel. Tags are cached afterwards, so this only bites once.
  const META_CONCURRENCY = 4;
  const metaQueue = [];
  let metaActive = 0;
  function pumpMetaQueue() {
    while (metaActive < META_CONCURRENCY && metaQueue.length) {
      metaActive++;
      loadMetaForTrack(metaQueue.shift()).finally(() => { metaActive--; pumpMetaQueue(); });
    }
  }
  function queueMetaLoad(track) {
    if (track.meta) return;
    metaQueue.push(track);
    pumpMetaQueue();
  }

  // Text tags + resized cover art — for the track going on stage.
  async function loadArtForTrack(track) {
    const token = ++artLoadToken;
    clearAlbumArt();
    let m = null;
    try {
      m = await api.readMetadata({ path: track.path, wantPicture: true });
    } catch {
      m = null;
    }
    if (token !== artLoadToken) return; // a newer track has loaded since
    if (m && !m.error && !track.meta) applyMeta(track, m);
    if (m && m.picture) {
      albumArtEl.src = albumArtBgEl.src = artworkUrl = m.picture;
      albumArtEl.classList.remove('hidden');
      albumArtBgEl.classList.remove('hidden');
      applyThemeColor(m.themeColor || null);
      updateMediaSessionMetadata();
    }
  }

  function clearAlbumArt() {
    for (const img of [albumArtEl, albumArtBgEl]) {
      img.classList.add('hidden');
      img.removeAttribute('src');
    }
    artworkUrl = null;
    applyThemeColor(null);
    updateMediaSessionMetadata();
  }

  // Loads a throwaway <video> just far enough to read the duration, so the
  // playlist shows a length without playing the file. Never attached to the
  // DOM, so a Set keeps it alive until it settles (else GC could eat it).
  const pendingProbes = new Set();
  function probeDuration(track) {
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    pendingProbes.add(probe);
    const cleanup = () => pendingProbes.delete(probe);
    probe.addEventListener('loadedmetadata', () => {
      track.durationSec = probe.duration;
      renderPlaylist();
      cleanup();
    }, { once: true });
    probe.addEventListener('error', cleanup, { once: true });
    probe.src = toFileUrl(track.path);
  }

  const tagEditor = createTagEditor({
    writeMetadata: api.writeMetadata,
    onSaved: async (track) => {
      track.meta = null; // drop the cached tags so loadMetaForTrack re-reads the file
      await loadMetaForTrack(track);
    }
  });

  // ---------- Library / playlists (§4.15) ----------
  const shuffle = createShuffle();

  function activePlaylist() {
    if (state.activePlaylistId === LIBRARY_ID) return null;
    return state.playlists.find((p) => p.id === state.activePlaylistId) || null;
  }
  const findPlaylist = (id) => state.playlists.find((p) => p.id === id);

  // Re-derives state.tracks and currentIndex. Call after any change to the
  // library, the playlists, or which list is active.
  function rebuildActiveList() {
    const pl = activePlaylist();
    if (!pl) {
      state.tracks = state.library.slice();
    } else {
      const byPath = new Map(state.library.map((t) => [t.path, t]));
      state.tracks = pl.paths.map((p) => byPath.get(p)).filter(Boolean);
    }
    state.currentIndex = state.currentPath ? state.tracks.findIndex((t) => t.path === state.currentPath) : -1;
  }

  // Re-renders everything that shows the library/playlists and saves.
  function refreshLists() {
    rebuildActiveList();
    renderPlaylist();
    renderPlaylistTabs();
    scheduleSave();
  }

  function addFiles(paths) {
    const known = new Set(state.library.map((t) => t.path));
    const pl = activePlaylist();
    let firstNew = null;
    for (const p of paths) {
      if (!p) continue;
      if (!known.has(p)) {
        const track = { path: p, name: baseName(p), durationSec: null };
        state.library.push(track);
        known.add(p);
        probeDuration(track);
        queueMetaLoad(track);
        firstNew = firstNew || p;
      }
      // while viewing a playlist, added files also go into it
      if (pl && !pl.paths.includes(p)) pl.paths.push(p);
    }
    refreshLists();
    if (state.currentIndex === -1 && state.tracks.length) {
      const idx = firstNew ? state.tracks.findIndex((t) => t.path === firstNew) : 0;
      loadTrack(Math.max(idx, 0), false);
    }
  }

  async function addFromPicker(pick) {
    const paths = await pick();
    if (paths && paths.length) addFiles(paths);
  }

  function switchPlaylist(id) {
    if (id !== LIBRARY_ID && !findPlaylist(id)) return;
    state.activePlaylistId = id;
    resetSelection(); // a selection stays scoped to the list it was made in
    shuffle.reset(state.currentPath);
    refreshLists();
  }

  function createPlaylist(name) {
    const pl = { id: 'pl_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, paths: [] };
    state.playlists.push(pl);
    switchPlaylist(pl.id);
    return pl;
  }

  function renamePlaylist(id, name) {
    const pl = findPlaylist(id);
    if (!pl) return;
    pl.name = name.trim() || pl.name;
    renderPlaylistTabs();
    if (state.activePlaylistId === id) renderPlaylist(); // the list header shows the name
    scheduleSave();
  }

  function deletePlaylist(id) {
    const i = state.playlists.findIndex((p) => p.id === id);
    if (i === -1) return;
    state.playlists.splice(i, 1);
    if (state.activePlaylistId === id) switchPlaylist(LIBRARY_ID);
    else refreshLists();
  }

  // The single-row menu and the multi-select bar both funnel through here.
  function addPathsToPlaylist(paths, playlistId) {
    const pl = findPlaylist(playlistId);
    if (!pl) return;
    const added = paths.filter((p) => !pl.paths.includes(p));
    if (!added.length) return;
    pl.paths.push(...added);
    refreshLists();
  }

  // Tab order (state.playlists itself) — see moveTrackInPlaylist for tracks.
  function movePlaylistTab(fromId, toId) {
    if (moveBefore(state.playlists, fromId, toId, (p) => p.id)) refreshLists();
  }

  function moveTrackInPlaylist(fromPath, toPath) {
    const pl = activePlaylist();
    if (pl && moveBefore(pl.paths, fromPath, toPath)) refreshLists();
  }

  // Removes a row from the current view: from the playlist only, or — in
  // the library view — from the library and every playlist.
  function removeTrack(i) {
    const track = state.tracks[i];
    if (!track) return;
    const wasCurrent = i === state.currentIndex;
    const pl = activePlaylist();
    const without = (arr) => arr.filter((p) => p !== track.path);
    selectedPaths.delete(track.path);

    if (pl) {
      pl.paths = without(pl.paths);
    } else {
      state.library = state.library.filter((t) => t.path !== track.path);
      state.playlists.forEach((p) => { p.paths = without(p.paths); });
    }
    rebuildActiveList();

    if (wasCurrent) {
      if (state.tracks.length === 0) stopAndClearStage();
      else loadTrack(Math.min(i, state.tracks.length - 1), !mediaEl.paused);
    }
    refreshLists();
  }

  function clearPlaylist() {
    const pl = activePlaylist();
    if (pl) {
      if (pl.paths.length && !confirm(`"${pl.name}" 재생목록을 비울까요? (곡은 라이브러리에 남습니다)`)) return;
      pl.paths = [];
    } else {
      if (state.library.length && !confirm('라이브러리의 모든 곡과 재생목록을 삭제할까요?')) return;
      state.library = [];
      state.playlists = [];
      state.activePlaylistId = LIBRARY_ID;
    }
    resetSelection();
    rebuildActiveList();
    if (state.currentIndex === -1) stopAndClearStage();
    refreshLists();
  }

  // ---------- Drag-to-reorder (playlist tabs and playlist rows) ----------
  function makeReorderable(el, container, key, onMove) {
    el.draggable = true;
    el.addEventListener('dragstart', (e) => {
      el.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', key);
    });
    el.addEventListener('dragend', () => {
      el.classList.remove('dragging');
      container.querySelectorAll('.drag-over').forEach((x) => x.classList.remove('drag-over'));
    });
    el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drag-over'); });
    el.addEventListener('dragleave', () => el.classList.remove('drag-over'));
    el.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation(); // keep the window-level file-drop handler out of it
      el.classList.remove('drag-over');
      onMove(e.dataTransfer.getData('text/plain'), key);
    });
  }

  // ---------- Playlist tabs ----------
  function renderPlaylistTabs() {
    playlistTabsEl.innerHTML = '';
    playlistTabsEl.appendChild(buildTab(LIBRARY_ID, '전체 곡', false));
    state.playlists.forEach((pl) => playlistTabsEl.appendChild(buildTab(pl.id, pl.name, true)));

    const add = document.createElement('button');
    add.className = 'pl-tab add-tab';
    add.textContent = '+';
    add.title = '새 재생목록';
    add.addEventListener('click', () => beginTabRename(createPlaylist('새 재생목록').id));
    playlistTabsEl.appendChild(add);
  }

  // `userList` tabs can be renamed (double-click), deleted, and reordered;
  // "전체 곡" can't.
  function buildTab(id, name, userList) {
    const tab = document.createElement('button');
    tab.className = 'pl-tab' + (state.activePlaylistId === id ? ' active' : '');
    tab.dataset.id = id;
    const label = document.createElement('span');
    label.className = 'pl-tab-name';
    label.textContent = name;
    tab.appendChild(label);
    tab.addEventListener('click', () => switchPlaylist(id));
    if (!userList) return tab;

    tab.addEventListener('dblclick', (e) => { e.stopPropagation(); beginTabRename(id); });
    const del = document.createElement('span');
    del.className = 'pl-tab-del';
    del.textContent = '✕';
    del.title = '재생목록 삭제';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      const pl = findPlaylist(id);
      if (pl && (pl.paths.length === 0 || confirm(`재생목록 "${pl.name}"을(를) 삭제할까요? (곡은 라이브러리에 남습니다)`))) {
        deletePlaylist(id);
      }
    });
    tab.appendChild(del);
    makeReorderable(tab, playlistTabsEl, id, movePlaylistTab);
    return tab;
  }

  // Swaps a tab for an inline text input (Electron has no prompt()).
  function beginTabRename(id) {
    const pl = findPlaylist(id);
    const tab = playlistTabsEl.querySelector(`.pl-tab[data-id="${CSS.escape(id)}"]`);
    if (!pl || !tab) return;
    const input = document.createElement('input');
    input.className = 'pl-tab-edit';
    input.value = pl.name;
    tab.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
      else if (e.key === 'Escape') { done = true; renderPlaylistTabs(); }
    });
    input.addEventListener('blur', () => {
      if (done) return;
      done = true;
      renamePlaylist(id, input.value);
    });
  }

  // ---------- "Add to playlist" popup ----------
  let openMenu = null;
  function closeRowMenu() {
    if (openMenu) { openMenu.remove(); openMenu = null; }
    document.querySelectorAll('.playlist li.menu-open').forEach((li) => li.classList.remove('menu-open'));
  }

  // `li` is highlighted while the menu is open (null for the selection bar).
  function openAddToPlaylistMenu(anchorEl, li, paths) {
    closeRowMenu();
    if (li) li.classList.add('menu-open');
    const menu = document.createElement('div');
    menu.className = 'row-menu';
    const addButton = (text, onClick, className) => {
      const b = document.createElement('button');
      b.textContent = text;
      if (className) b.className = className;
      b.addEventListener('click', onClick);
      menu.appendChild(b);
    };

    state.playlists.forEach((pl) => {
      const allIn = paths.every((p) => pl.paths.includes(p));
      addButton(allIn ? `✓ ${pl.name}` : pl.name, () => { addPathsToPlaylist(paths, pl.id); closeRowMenu(); });
    });
    if (state.playlists.length) {
      const sep = document.createElement('div');
      sep.className = 'row-menu-sep';
      menu.appendChild(sep);
    }
    addButton('+ 새 재생목록', () => {
      const pl = createPlaylist('새 재생목록');
      closeRowMenu();
      addPathsToPlaylist(paths, pl.id);
      beginTabRename(pl.id);
    }, 'row-menu-new');

    document.body.appendChild(menu);
    const r = anchorEl.getBoundingClientRect();
    menu.style.left = Math.min(r.left, window.innerWidth - menu.offsetWidth - 8) + 'px';
    menu.style.top = Math.min(r.bottom + 4, window.innerHeight - menu.offsetHeight - 8) + 'px';
    openMenu = menu;
  }
  document.addEventListener('click', (e) => {
    if (openMenu && !openMenu.contains(e.target)) closeRowMenu();
  });

  // ---------- Search (§4.16) + multi-select (§4.21) ----------
  // A view filter only: it never changes state.tracks or what next/prev do.
  function trackMatchesQuery(track, q) {
    const meta = track.meta || {};
    return [track.name, meta.title, meta.artist, meta.album].filter(Boolean).join(' ').toLowerCase().includes(q);
  }

  function getVisibleTracks() {
    const q = state.filterQuery.trim().toLowerCase();
    return q ? state.tracks.filter((t) => trackMatchesQuery(t, q)) : state.tracks;
  }

  function setFilter(query) {
    state.filterQuery = query;
    if (searchInput.value !== query) searchInput.value = query; // don't disturb the caret while typing
    searchClear.hidden = !query;
    renderPlaylist();
  }

  // Ctrl-click toggles a row, Shift-click selects a range from the last
  // touched row; a plain click still just plays the track.
  const selectedPaths = new Set();
  let lastSelectedPath = null;

  function resetSelection() {
    selectedPaths.clear();
    lastSelectedPath = null;
  }

  function toggleSelection(path) {
    if (!selectedPaths.delete(path)) selectedPaths.add(path);
    lastSelectedPath = path;
    renderPlaylist();
  }

  function selectRange(fromPath, toPath) {
    const visible = getVisibleTracks();
    const a = visible.findIndex((t) => t.path === fromPath);
    const b = visible.findIndex((t) => t.path === toPath);
    if (a === -1 || b === -1) {
      toggleSelection(toPath);
      return;
    }
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) selectedPaths.add(visible[i].path);
    lastSelectedPath = toPath;
    renderPlaylist();
  }

  function updateSelectionBar() {
    selectionBarEl.hidden = selectedPaths.size === 0;
    if (selectedPaths.size) $('selectionCount').textContent = `${selectedPaths.size}곡 선택됨`;
  }

  // ---------- Playlist rows ----------
  function renderPlaylist() {
    const pl = activePlaylist();
    listTitleEl.textContent = pl ? pl.name : '전체 곡';
    btnClearList.textContent = pl ? '목록 비우기' : '전체 삭제';

    const visible = getVisibleTracks();
    const filtered = !!state.filterQuery.trim();
    trackCountEl.textContent = filtered ? `${visible.length} / ${state.tracks.length}곡` : `${state.tracks.length}곡`;
    updateSelectionBar();

    playlistEl.innerHTML = '';
    // Reordering a filtered view would be confusing (rows adjacent on screen
    // aren't adjacent underneath), so drag is only on for an unfiltered playlist.
    const reorderable = !!pl && !filtered;
    visible.forEach((track) => playlistEl.appendChild(buildTrackRow(track, pl, reorderable)));
  }

  function rowButton(className, text, title, onClick) {
    const btn = document.createElement('span');
    btn.className = `row-btn ${className}`;
    btn.textContent = text;
    btn.title = title;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick(btn);
    });
    return btn;
  }

  function buildTrackRow(track, pl, reorderable) {
    const i = state.tracks.indexOf(track); // real index — playback doesn't know about the filter
    const li = document.createElement('li');
    li.classList.toggle('active', i === state.currentIndex);
    li.classList.toggle('selected', selectedPaths.has(track.path));
    li.dataset.path = track.path;

    const idx = document.createElement('span');
    idx.className = 'idx';
    idx.textContent = String(i + 1);

    const text = document.createElement('span');
    text.className = 'track-text';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = displayTitle(track);
    name.title = track.path;
    text.appendChild(name);
    const subtitle = displaySubtitle(track);
    if (subtitle) {
      const artist = document.createElement('span');
      artist.className = 'artist';
      artist.textContent = subtitle;
      text.appendChild(artist);
    }

    const dur = document.createElement('span');
    dur.className = 'dur';
    dur.textContent = track.durationSec ? fmtTime(track.durationSec) : '';

    li.append(idx, text, dur, rowButton('edit', '✎', '태그 편집', () => tagEditor.open(track)));
    if (!pl) {
      // library view: file into a playlist — the whole selection if this row is part of it
      li.appendChild(rowButton('add', '＋', '재생목록에 추가', (btn) => {
        const paths = selectedPaths.has(track.path) ? [...selectedPaths] : [track.path];
        openAddToPlaylistMenu(btn, li, paths);
      }));
    }
    li.appendChild(rowButton('remove', '✕', pl ? '이 재생목록에서 제거' : '라이브러리에서 삭제', () => removeTrack(i)));

    li.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey) {
        toggleSelection(track.path);
      } else if (e.shiftKey && lastSelectedPath) {
        selectRange(lastSelectedPath, track.path);
      } else {
        resetSelection();
        loadTrack(i, true);
      }
    });
    if (reorderable) makeReorderable(li, playlistEl, track.path, moveTrackInPlaylist);
    return li;
  }

  // ---------- Playback ----------
  // `fromHistory` marks a shuffle "previous" step (so it isn't re-recorded).
  function loadTrack(index, autoplay, { fromHistory = false } = {}) {
    if (index < 0 || index >= state.tracks.length) return;
    // A fade-out in progress belongs to this load only when playNext() set
    // crossfadeHandoff; any manual track change should snap volume back.
    if (crossfadeState !== 'idle' && !crossfadeHandoff) cancelCrossfade();
    crossfadeHandoff = false;

    const track = state.tracks[index];
    const previousPath = state.currentPath;
    state.currentIndex = index;
    state.currentPath = track.path;
    shuffle.trackStarted(track.path, previousPath, { fromHistory });
    mediaEl.src = toFileUrl(track.path);

    updateNowPlaying(track);
    updateCoverVisibility(true);
    loadArtForTrack(track); // also backfills track.meta if it wasn't read yet
    renderPlaylist();
    lyrics.reset();
    lyrics.load(track, { durationSec: mediaEl.duration });

    initAudioGraph();
    if (graph.ctx.state === 'suspended') graph.ctx.resume();
    if (autoplay) mediaEl.play().catch(() => {});
    broadcastState();
    scheduleSave();
  }

  function stopAndClearStage() {
    mediaEl.pause();
    mediaEl.removeAttribute('src');
    state.currentPath = null;
    state.currentIndex = -1;
    trackTitle.textContent = '재생할 파일을 선택하세요';
    trackTitle.removeAttribute('title');
    trackSub.textContent = ' ';
    updateCoverVisibility(true);
    clearAlbumArt();
    lyrics.reset();
    setPlayIcon(false);
    if (mediaSession) mediaSession.playbackState = 'none';
    broadcastState();
  }

  function togglePlay() {
    // Nothing loaded yet — start the active list.
    if (!mediaEl.currentSrc && !mediaEl.src) {
      if (state.tracks.length) loadTrack(Math.max(state.currentIndex, 0), true);
      return;
    }
    if (graph.ctx && graph.ctx.state === 'suspended') graph.ctx.resume();
    if (mediaEl.paused) {
      mediaEl.play().catch(() => {});
    } else {
      userInitiatedPause = true;
      mediaEl.pause();
    }
  }

  // Index of the track "next" should play, or -1 to stop (end of the list,
  // or of the shuffle cycle, with repeat off).
  function pickNextIndex() {
    const n = state.tracks.length;
    if (n === 0) return -1;
    if (state.shuffle) {
      const path = shuffle.peekNext(state.tracks.map((t) => t.path), state.currentPath, state.repeatMode === 'all');
      return path ? state.tracks.findIndex((t) => t.path === path) : -1;
    }
    const idx = state.currentIndex + 1;
    if (idx < n) return idx;
    return state.repeatMode === 'all' ? 0 : -1;
  }

  // `auto` = the track ended on its own (vs. the next button / a media key).
  function playNext(auto) {
    if (state.tracks.length === 0) return;
    if (auto && state.repeatMode === 'one') {
      mediaEl.currentTime = 0;
      mediaEl.play().catch(() => {});
      return;
    }
    const next = pickNextIndex();
    if (next === -1) {
      mediaEl.pause();
      setPlayIcon(false);
      cancelCrossfade();
      return;
    }
    // Mid fade-out, this load is the continuation of it: don't snap the
    // volume back, fade the new track in instead.
    const continuingCrossfade = crossfadeState === 'fading-out';
    crossfadeHandoff = continuingCrossfade;
    loadTrack(next, true);
    if (continuingCrossfade) startCrossfadeIn();
  }

  function restartTrack() {
    mediaEl.currentTime = 0;
    cancelCrossfade(); // a fade-out scheduled for the old position no longer applies
  }

  // Past 3 s "previous" restarts the track, like most players. Otherwise it
  // goes to the track before — in shuffle, the one that actually played before.
  function playPrev() {
    if (state.tracks.length === 0) return;
    if (mediaEl.currentTime > 3) {
      restartTrack();
      return;
    }
    if (state.shuffle) {
      const path = shuffle.popPrevious(state.tracks.map((t) => t.path));
      const idx = path ? state.tracks.findIndex((t) => t.path === path) : -1;
      if (idx >= 0) loadTrack(idx, true, { fromHistory: true });
      else restartTrack();
      return;
    }
    const prev = state.currentIndex - 1;
    if (prev >= 0) loadTrack(prev, true);
    else loadTrack(state.repeatMode === 'all' ? state.tracks.length - 1 : 0, true);
  }

  function setShuffle(on) {
    state.shuffle = on;
    btnShuffle.classList.toggle('active', on);
    shuffle.reset(state.currentPath);
  }

  const REPEAT_ORDER = ['off', 'all', 'one'];
  const REPEAT_TITLES = { off: '반복 없음', all: '전체 반복', one: '한 곡 반복' };
  function setRepeatMode(mode) {
    state.repeatMode = REPEAT_TITLES[mode] ? mode : 'off';
    btnRepeat.classList.toggle('active', state.repeatMode !== 'off');
    btnRepeat.classList.toggle('repeat-one', state.repeatMode === 'one');
    btnRepeat.title = REPEAT_TITLES[state.repeatMode];
  }

  function setVolume(volume) {
    mediaEl.volume = volume;
    volumeBar.value = String(Math.round(volume * 100));
    updateRangeFill(volumeBar);
  }

  // ---------- Overlay sync ----------
  function broadcastState() {
    const cur = currentTrack();
    api.sendPlayerState({
      title: cur ? displayTitle(cur) : '',
      artist: (cur && cur.meta && cur.meta.artist) || '',
      playing: !mediaEl.paused && !!cur,
      index: state.currentIndex,
      total: state.tracks.length,
      volume: mediaEl.volume,
      currentTime: mediaEl.currentTime || 0,
      duration: mediaEl.duration || 0,
      eq: { bands: eqBandValues(), reverb: Number(reverbSlider.value) }
    });
  }

  // From the overlay, the tray menu and the taskbar thumbnail buttons.
  const REMOTE_COMMANDS = {
    'toggle-play': togglePlay,
    next: () => playNext(false),
    prev: playPrev,
    volume: (cmd) => { setVolume(cmd.value); scheduleSave(); },
    seek: (cmd) => { if (mediaEl.duration) mediaEl.currentTime = cmd.fraction * mediaEl.duration; },
    'eq-band': (cmd) => { applyEqBand(cmd.index, cmd.value); clearPreset(); scheduleSave(); },
    'eq-reverb': (cmd) => { applyReverb(cmd.value); clearPreset(); scheduleSave(); }
  };
  api.onRemoteCommand((cmd) => {
    const handler = REMOTE_COMMANDS[cmd && cmd.type];
    if (handler) handler(cmd);
  });

  api.onOverlayClosed(() => btnOverlay.classList.remove('active'));
  btnOverlay.addEventListener('click', async () => {
    const isOpen = await api.toggleOverlay();
    btnOverlay.classList.toggle('active', isOpen);
    if (isOpen) broadcastState();
  });

  // ---------- Persisted settings ----------
  // readyToSave stays false until restoreSettings() has applied the saved
  // file — otherwise the empty startup state would be saved over it first.
  let readyToSave = false;
  let saveTimer = null;

  function gatherSettings() {
    return {
      library: state.library,
      playlists: state.playlists,
      activePlaylistId: state.activePlaylistId,
      currentPath: state.currentPath,
      repeatMode: state.repeatMode,
      shuffle: state.shuffle,
      eqEnabled: state.eqEnabled,
      waveformEnabled: state.waveformEnabled,
      lyricsEnabled: state.lyricsEnabled,
      currentPreset: state.currentPreset,
      trayOnClose: state.trayOnClose,
      introEnabled: state.introEnabled,
      autoUpdateCheck: state.autoUpdateCheck,
      overlayMode: state.overlayMode,
      reverbSpace: state.reverbSpace,
      crossfadeEnabled: state.crossfadeEnabled,
      volume: mediaEl.volume,
      eq: { bands: eqBandValues(), reverb: Number(reverbSlider.value) }
    };
  }

  function scheduleSave() {
    if (!readyToSave) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => api.saveSettings(gatherSettings()), 400);
  }

  window.addEventListener('beforeunload', () => {
    if (!readyToSave) return;
    clearTimeout(saveTimer);
    api.saveSettings(gatherSettings());
  });

  function restorePlaybackSettings(data) {
    if (data.eq) {
      if (Array.isArray(data.eq.bands)) data.eq.bands.forEach((value, i) => applyEqBand(i, value ?? 0));
      applyReverb(data.eq.reverb ?? 0);
    }
    if (typeof data.currentPreset === 'string' && EQ_PRESETS[data.currentPreset]) state.currentPreset = data.currentPreset;
    updatePresetButtons();
    if (typeof data.eqEnabled === 'boolean') setEqEnabled(data.eqEnabled);
    setReverbSpace(REVERB_SPACES[data.reverbSpace] ? data.reverbSpace : DEFAULT_REVERB_SPACE);
    setCrossfadeEnabled(data.crossfadeEnabled === true);
    if (data.repeatMode) setRepeatMode(data.repeatMode);
    if (typeof data.shuffle === 'boolean') setShuffle(data.shuffle);
    if (typeof data.volume === 'number') setVolume(data.volume);
  }

  function restoreAppSettings(data) {
    setWaveformEnabled(typeof data.waveformEnabled === 'boolean' ? data.waveformEnabled : true);
    setLyricsEnabled(data.lyricsEnabled === true);
    SIMPLE_TOGGLES.forEach(([btn, key]) => {
      state[key] = data[key] !== false;
      setToggleUI(btn, state[key]);
    });
    setOverlayMode(data.overlayMode === 'bar' ? 'bar' : 'floating');
  }

  // main.js has already migrated old saves and pruned missing files.
  function restoreLibrary(data) {
    if (!Array.isArray(data.library)) return;
    state.library = data.library;
    state.playlists = Array.isArray(data.playlists)
      ? data.playlists.filter((p) => p && typeof p.id === 'string').map((p) => ({
        id: p.id, name: String(p.name || '재생목록'), paths: Array.isArray(p.paths) ? p.paths.slice() : []
      }))
      : [];
    const activeOk = data.activePlaylistId === LIBRARY_ID || state.playlists.some((p) => p.id === data.activePlaylistId);
    state.activePlaylistId = activeOk ? data.activePlaylistId : LIBRARY_ID;
    state.currentPath = typeof data.currentPath === 'string' ? data.currentPath : null;

    state.library.forEach((t) => {
      if (!t.durationSec) probeDuration(t);
      queueMetaLoad(t);
    });
    rebuildActiveList();
    shuffle.reset(state.currentPath);
    if (state.currentIndex >= 0) loadTrack(state.currentIndex, false);
  }

  async function restoreSettings() {
    let data = null;
    try {
      data = await api.loadSettings();
    } catch {
      data = null;
    }
    if (data) {
      restorePlaybackSettings(data);
      restoreAppSettings(data);
      restoreLibrary(data);
    }
    renderPlaylistTabs();
    renderPlaylist();
    readyToSave = true;
  }

  // ---------- 설정 page ----------
  // These three only persist a flag that the main process reads itself.
  const SIMPLE_TOGGLES = [
    [$('toggleTray'), 'trayOnClose'],
    [$('toggleIntro'), 'introEnabled'],
    [$('toggleAutoUpdate'), 'autoUpdateCheck']
  ];
  SIMPLE_TOGGLES.forEach(([btn, key]) => {
    btn.addEventListener('click', () => {
      state[key] = !state[key];
      setToggleUI(btn, state[key]);
      scheduleSave();
    });
  });

  // Takes effect the next time the overlay opens.
  function setOverlayMode(mode) {
    state.overlayMode = mode;
    overlayModeSwitch.querySelectorAll('.segmented-btn').forEach((btn) => btn.classList.toggle('on', btn.dataset.mode === mode));
  }
  overlayModeSwitch.querySelectorAll('.segmented-btn').forEach((btn) => {
    btn.addEventListener('click', () => { setOverlayMode(btn.dataset.mode); scheduleSave(); });
  });

  toggleCrossfade.addEventListener('click', () => { setCrossfadeEnabled(!state.crossfadeEnabled); scheduleSave(); });
  toggleWave.addEventListener('click', toggleWaveformByUser);
  toggleLyrics.addEventListener('click', () => setLyricsEnabled(!state.lyricsEnabled));
  initUpdatePanel(api);

  // ---------- Controls ----------
  $('btnAddFiles').addEventListener('click', () => addFromPicker(api.openFilesDialog));
  $('btnAddFolder').addEventListener('click', () => addFromPicker(api.openFolderDialog));
  btnClearList.addEventListener('click', clearPlaylist);

  searchInput.addEventListener('input', () => setFilter(searchInput.value));
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && searchInput.value) {
      e.stopPropagation();
      setFilter('');
    }
  });
  searchClear.addEventListener('click', () => {
    setFilter('');
    searchInput.focus();
  });

  $('btnClearSelection').addEventListener('click', () => {
    resetSelection();
    renderPlaylist();
  });
  btnAddSelectionToPlaylist.addEventListener('click', (e) => {
    e.stopPropagation(); // the document-level click-outside handler would close the menu we're opening
    if (selectedPaths.size) openAddToPlaylistMenu(btnAddSelectionToPlaylist, null, [...selectedPaths]);
  });

  btnPlay.addEventListener('click', togglePlay);
  $('btnNext').addEventListener('click', () => playNext(false));
  $('btnPrev').addEventListener('click', playPrev);
  btnRepeat.addEventListener('click', () => {
    setRepeatMode(REPEAT_ORDER[(REPEAT_ORDER.indexOf(state.repeatMode) + 1) % REPEAT_ORDER.length]);
    scheduleSave();
  });
  btnShuffle.addEventListener('click', () => { setShuffle(!state.shuffle); scheduleSave(); });
  btnEqToggle.addEventListener('click', () => { setEqEnabled(!state.eqEnabled); scheduleSave(); });
  btnWaveToggle.addEventListener('click', toggleWaveformByUser);
  btnLyricsToggle.addEventListener('click', () => setLyricsEnabled(!state.lyricsEnabled));

  spacePickerEl.querySelectorAll('.space-btn').forEach((btn) => {
    btn.addEventListener('click', () => setReverbSpace(btn.dataset.space));
  });
  document.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyPreset(btn.dataset.preset);
      scheduleSave();
      broadcastState();
    });
  });
  eqSliderEls.forEach((slider, i) => {
    slider.addEventListener('input', () => {
      applyEqBand(i, slider.value);
      clearPreset();
      scheduleSave();
      broadcastState();
    });
  });
  reverbSlider.addEventListener('input', () => {
    applyReverb(reverbSlider.value);
    clearPreset();
    scheduleSave();
    broadcastState();
  });

  seekBar.addEventListener('input', () => {
    state.seeking = true;
    updateRangeFill(seekBar);
  });
  seekBar.addEventListener('change', () => {
    cancelCrossfade(); // seeking away from the tail mid-fade shouldn't leave volume ducked
    if (mediaEl.duration) mediaEl.currentTime = (Number(seekBar.value) / 1000) * mediaEl.duration;
    state.seeking = false;
  });
  volumeBar.addEventListener('input', () => {
    setVolume(Number(volumeBar.value) / 100);
    broadcastState();
    scheduleSave();
  });

  // ---------- Media element events ----------
  mediaEl.addEventListener('play', () => {
    setPlayIcon(true);
    broadcastState();
    startWaveform();
    if (mediaSession) mediaSession.playbackState = 'playing';
    updateMediaSessionPosition();
  });
  mediaEl.addEventListener('pause', () => {
    setPlayIcon(false);
    broadcastState();
    waveform.stop();
    if (mediaSession) mediaSession.playbackState = 'paused';
    updateMediaSessionPosition();
    // The gain ramp runs on the AudioContext clock and keeps going while
    // paused, so a user pause cancels it (resuming could come back silent).
    // The `pause` fired at a track's natural end must NOT cancel the fade-in
    // already scheduled for the next track.
    if (userInitiatedPause) {
      cancelCrossfade();
      userInitiatedPause = false;
    }
  });
  mediaEl.addEventListener('ended', () => playNext(true));
  mediaEl.addEventListener('loadedmetadata', () => {
    $('durTime').textContent = fmtTime(mediaEl.duration);
    updateCoverVisibility(false);
    updateMediaSessionPosition();
  });
  mediaEl.addEventListener('seeked', updateMediaSessionPosition);

  // timeupdate fires several times a second; the overlay only needs a state
  // push every 500 ms (the audio level goes over its own faster channel).
  let lastStateBroadcast = 0;
  mediaEl.addEventListener('timeupdate', () => {
    if (state.seeking) return;
    $('curTime').textContent = fmtTime(mediaEl.currentTime);
    if (mediaEl.duration) {
      seekBar.value = String((mediaEl.currentTime / mediaEl.duration) * 1000);
      updateRangeFill(seekBar);
    }
    lyrics.syncToTime(mediaEl.currentTime);
    maybeStartCrossfadeOut();
    const now = Date.now();
    if (now - lastStateBroadcast > 500) {
      lastStateBroadcast = now;
      broadcastState();
    }
  });

  // ---------- Window-level input ----------
  // Dropped files and folders; folders are expanded in the main process.
  ['dragenter', 'dragover'].forEach((type) => {
    document.body.addEventListener(type, (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
  });
  document.body.addEventListener('drop', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const dropped = Array.from(e.dataTransfer.files || []).map((f) => f.path).filter(Boolean);
    if (dropped.length) addFromPicker(() => api.expandPaths(dropped));
  });

  window.addEventListener('resize', () => {
    if (pages.main.classList.contains('active') && !coverArt.classList.contains('hidden')) waveform.resize();
  });

  const SEEK_STEP_SECONDS = 5;
  window.addEventListener('keydown', (e) => {
    if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
    if (e.code === 'Space') {
      e.preventDefault();
      togglePlay();
    } else if (e.code === 'ArrowRight') {
      mediaEl.currentTime = Math.min(mediaEl.duration || 0, mediaEl.currentTime + SEEK_STEP_SECONDS);
    } else if (e.code === 'ArrowLeft') {
      mediaEl.currentTime = Math.max(0, mediaEl.currentTime - SEEK_STEP_SECONDS);
    }
  });

  // ---------- Init ----------
  setPlayIcon(false);
  setVolume(0.8);
  [seekBar, reverbSlider].forEach(updateRangeFill);
  setRepeatMode('off');
  setEqEnabled(state.eqEnabled); // the markup doesn't carry the "on" style on a first launch
  updateCoverVisibility(true);
  bindMediaSessionActions();
  renderPlaylistTabs();
  restoreSettings();
})();
