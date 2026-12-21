// The stage waveform (§4.9): a persistent horizontal wave drawn from the
// analyser's time-domain data. Each of POINTS buckets holds an envelope that
// jumps up instantly on a loud sample but decays slowly, so peaks linger and
// the shape reads as a smooth, sustained wave instead of a flicker.
(function (root) {
  const POINTS = 48;
  const DECAY = 0.93; // per frame

  const DEFAULT_PALETTE = {
    top: 'rgba(210, 206, 253, 0.6)',
    bottom: 'rgba(145, 132, 217, 0.05)',
    glow: 'rgba(145, 132, 217, 0.5)'
  };

  const lighten = (c, amt) => ({ r: c.r + (255 - c.r) * amt, g: c.g + (255 - c.g) * amt, b: c.b + (255 - c.b) * amt });

  // Smooth curve through `points` via quadratic curves through midpoints.
  function tracePath(ctx, points) {
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length - 1; i++) {
      const midX = (points[i].x + points[i + 1].x) / 2;
      const midY = (points[i].y + points[i + 1].y) / 2;
      ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
    }
    const last = points[points.length - 1];
    ctx.lineTo(last.x, last.y);
  }

  // `container` is the stage cover element the canvas sits in (hidden while
  // an mp4 shows its own picture). `getAnalyser()` may return null until the
  // audio graph exists. `onFrame(level)` gets the overall 0..1 level every
  // animation frame, even when nothing is drawn (the overlay's pulsing dot).
  function createWaveform({ canvas, container, noteEl, getAnalyser, onFrame }) {
    const ctx = canvas.getContext('2d');
    let envelope = new Array(POINTS).fill(0);
    let palette = DEFAULT_PALETTE;
    let rafId = null;
    let freqData = null;
    let timeData = null;

    function resize() {
      const rect = container.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function overallLevel(analyser) {
      freqData ||= new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(freqData);
      let sum = 0;
      for (let i = 0; i < freqData.length; i++) sum += freqData[i];
      return sum / freqData.length / 255;
    }

    function updateEnvelope(analyser) {
      timeData ||= new Uint8Array(analyser.fftSize);
      analyser.getByteTimeDomainData(timeData);
      const bucket = timeData.length / POINTS;
      for (let i = 0; i < POINTS; i++) {
        let peak = 0;
        for (let j = Math.floor(i * bucket); j < Math.floor((i + 1) * bucket); j++) {
          peak = Math.max(peak, Math.abs(timeData[j] - 128) / 128);
        }
        envelope[i] = Math.max(peak, envelope[i] * DECAY);
      }
    }

    // One curve rising from the bottom edge, filled down to the baseline,
    // with a bright stroke along just the top.
    function draw(w, h) {
      const stepX = w / (POINTS - 1);
      const points = envelope.map((v, i) => ({ x: i * stepX, y: h - v * h * 0.85 }));

      ctx.clearRect(0, 0, w, h);
      ctx.beginPath();
      tracePath(ctx, points);
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();

      const gradient = ctx.createLinearGradient(0, 0, 0, h);
      gradient.addColorStop(0, palette.top);
      gradient.addColorStop(1, palette.bottom);
      ctx.fillStyle = gradient;
      ctx.shadowColor = palette.glow;
      ctx.shadowBlur = 16;
      ctx.fill();

      ctx.shadowBlur = 0;
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = 'rgba(233, 233, 237, 0.5)';
      ctx.beginPath();
      tracePath(ctx, points);
      ctx.stroke();
    }

    function tick() {
      rafId = requestAnimationFrame(tick);
      const analyser = getAnalyser();
      if (!analyser) return;
      onFrame(overallLevel(analyser));

      if (container.classList.contains('hidden')) return;
      const { width, height } = container.getBoundingClientRect();
      if (!width || !height) return; // also covers the 홈 page not being active
      updateEnvelope(analyser);
      draw(width, height);
    }

    function start() {
      if (rafId) return;
      envelope = new Array(POINTS).fill(0);
      resize();
      if (noteEl) noteEl.classList.add('faded');
      rafId = requestAnimationFrame(tick);
    }

    function stop() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (noteEl) noteEl.classList.remove('faded');
    }

    // Album-art tint ({r,g,b}) or null for the static purple.
    function setThemeColor(rgb) {
      if (!rgb) {
        palette = DEFAULT_PALETTE;
        return;
      }
      const light = lighten(rgb, 0.35);
      palette = {
        top: `rgba(${light.r}, ${light.g}, ${light.b}, 0.6)`,
        bottom: `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.05)`,
        glow: `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.5)`
      };
    }

    return { start, stop, resize, setThemeColor };
  }

  root.UllimUI = Object.assign(root.UllimUI || {}, { createWaveform });
})(self);
