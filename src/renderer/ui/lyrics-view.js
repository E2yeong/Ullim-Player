// Lyrics panel over the stage (§4.13): fetches via window.api.fetchLyrics
// (the lookup itself runs in the main process), parses LRC, and highlights /
// scrolls the active line as playback moves.
(function (root) {
  const { parseLRC, activeLineIndex } = root.UllimLib;

  function createLyricsView({ viewEl, scrollEl, fetchLyrics }) {
    let enabled = false;
    let lines = [];            // [{time, text}], synced lyrics only
    let activeIndex = -1;
    let loadedPath = null;     // track the panel currently reflects, so a track change re-fetches
    let requestToken = 0;      // bumped on every fetch so a slow stale response can't clobber a newer one
    let resolved = false;      // a fetch produced actual lyrics (synced or plain)

    function showMessage(text) {
      scrollEl.innerHTML = '';
      activeIndex = -1;
      const empty = document.createElement('div');
      empty.className = 'lyrics-empty';
      empty.textContent = text;
      scrollEl.appendChild(empty);
    }

    // One div per line; the per-frame highlight only toggles .active on these.
    function renderSynced() {
      scrollEl.innerHTML = '';
      activeIndex = -1;
      for (const line of lines) {
        const div = document.createElement('div');
        div.className = 'lyrics-line';
        div.textContent = line.text;
        scrollEl.appendChild(div);
      }
    }

    // Untimed lyrics: one static block, no highlight/scroll.
    function renderPlain(text) {
      scrollEl.innerHTML = '';
      activeIndex = -1;
      const block = document.createElement('div');
      block.className = 'lyrics-plain';
      block.textContent = text;
      scrollEl.appendChild(block);
    }

    async function fetchFor(track, durationSec) {
      const token = ++requestToken;
      lines = [];
      showMessage('가사를 불러오는 중...');
      let result = null;
      try {
        result = await fetchLyrics({
          path: track.path,
          name: track.name,
          artist: (track.meta && track.meta.artist) || undefined,
          title: (track.meta && track.meta.title) || undefined,
          durationSec: track.durationSec || durationSec || 0
        });
      } catch {
        result = null;
      }
      if (token !== requestToken) return; // a newer track/fetch has started since

      lines = result && result.synced && result.lrc ? parseLRC(result.lrc) : [];
      if (lines.length) {
        renderSynced();
        resolved = true;
      } else if (result && result.plain) {
        renderPlain(result.plain);
        resolved = true;
      } else {
        showMessage('가사를 찾을 수 없어요');
        resolved = false;
      }
    }

    // Loads lyrics for `track`, but only while the panel is visible — tracks
    // are never looked up over the network just because they played while
    // lyrics were off. `force` re-fetches the same track.
    function load(track, { force = false, durationSec = 0 } = {}) {
      if (!enabled || !track) return;
      if (!force && loadedPath === track.path) return;
      loadedPath = track.path;
      fetchFor(track, durationSec);
    }

    // Real tags arrived after a filename-only attempt that found nothing.
    function retryWithTags(track, durationSec) {
      if (!resolved) load(track, { force: true, durationSec });
    }

    // Forget the current track (a new one is going on stage, or the stage was cleared).
    function reset() {
      lines = [];
      activeIndex = -1;
      loadedPath = null;
      resolved = false;
      requestToken++; // invalidate any in-flight fetch for the old track
      if (enabled) showMessage('가사를 찾을 수 없어요');
    }

    function setEnabled(on, currentTrack, durationSec) {
      enabled = on;
      viewEl.classList.toggle('hidden', !on);
      if (on) load(currentTrack, { durationSec });
    }

    // Called on every timeupdate; only touches the DOM when the line changes.
    function syncToTime(t) {
      if (!enabled || !lines.length) return;
      const idx = activeLineIndex(lines, t);
      if (idx === activeIndex) return;
      activeIndex = idx;
      const children = scrollEl.children;
      for (let i = 0; i < children.length; i++) children[i].classList.toggle('active', i === idx);
      if (idx >= 0 && children[idx]) children[idx].scrollIntoView({ block: 'center', behavior: 'smooth' });
    }

    return { load, retryWithTags, reset, setEnabled, syncToTime };
  }

  root.UllimUI = Object.assign(root.UllimUI || {}, { createLyricsView });
})(self);
