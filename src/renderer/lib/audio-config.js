// EQ bands/presets and reverb spaces (impulse-response synthesis).
// See lib/util.js for the module wrapper.
(function (root, factory) {
  const lib = factory();
  if (typeof module === 'object' && module.exports) module.exports = lib;
  else root.UllimLib = Object.assign(root.UllimLib || {}, lib);
})(typeof self !== 'undefined' ? self : this, () => {
  // ---------- 8-band graphic EQ ----------
  const EQ_BANDS = [
    { freq: 60, type: 'lowshelf', label: '60' },
    { freq: 150, type: 'peaking', label: '150' },
    { freq: 400, type: 'peaking', label: '400' },
    { freq: 1000, type: 'peaking', label: '1K' },
    { freq: 2500, type: 'peaking', label: '2.5K' },
    { freq: 6000, type: 'peaking', label: '6K' },
    { freq: 12000, type: 'peaking', label: '12K' },
    { freq: 16000, type: 'highshelf', label: '16K' }
  ];
  const EQ_RANGE_DB = 36; // each band goes -36 .. +36 dB

  // Band order matches EQ_BANDS. `reverb` is the wet % (0-100).
  const EQ_PRESETS = {
    flat: { bands: [0, 0, 0, 0, 0, 0, 0, 0], reverb: 0 },
    bassBoost: { bands: [26, 18, 5, 0, 0, 0, 0, 0], reverb: 10 },
    vocal: { bands: [-8, -4, -2, 4, 8, 5, 1, 0], reverb: 12 },
    hall: { bands: [2, 0, 0, 0, 0, 3, 5, 4], reverb: 90 }
  };

  // Wet gain is reverb%/100 (linear), so the dB readout is 20·log10 of that.
  function reverbLabel(percent) {
    const wet = Number(percent) / 100;
    const db = wet > 0 ? (20 * Math.log10(wet)).toFixed(1) + ' dB' : '−∞ dB';
    return `${percent} % (${db})`;
  }

  // ---------- Reverb "spaces" ----------
  // No recorded/licensed IR samples are bundled — instead each space shapes a
  // synthesized impulse with the two things that actually read as "a real
  // place" to the ear, which a plain noise-decay curve doesn't capture:
  //  - discrete early reflections: a sparse handful of distinct echoes in the
  //    first tens-to-hundreds of ms. Their count/spacing is most of what makes
  //    a "room" sound small and a "cathedral" cavernous.
  //  - frequency-dependent decay: real spaces lose highs faster than lows as
  //    the tail decays. Modeled as a one-pole lowpass whose coefficient grows
  //    across the buffer, so the tail darkens progressively.
  const REVERB_SPACES = {
    room: { label: 'Room', seconds: 0.8, decay: 3.4, erCount: 14, erSpanMs: 45, erDecay: 0.75, darken: 0.35 },
    hall: { label: 'Hall', seconds: 1.8, decay: 2.6, erCount: 10, erSpanMs: 70, erDecay: 0.7, darken: 0.5 },
    // A plate is dense and bright from the first ms (a vibrating metal plate,
    // not a room) — no discrete taps.
    plate: { label: 'Plate', seconds: 1.4, decay: 2.2, erCount: 0, erSpanMs: 0, erDecay: 0, darken: 0.2 },
    cathedral: { label: 'Cathedral', seconds: 3.2, decay: 2.0, erCount: 7, erSpanMs: 120, erDecay: 0.65, darken: 0.6 }
  };
  const DEFAULT_REVERB_SPACE = 'hall';

  // Fills `channels` Float32Arrays (one per channel, `rate` Hz) with the IR.
  function synthesizeImpulse(channels, rate, spaceKey, random = Math.random) {
    const space = REVERB_SPACES[spaceKey] || REVERB_SPACES[DEFAULT_REVERB_SPACE];
    for (const data of channels) {
      const length = data.length;

      // diffuse tail: decaying noise, progressively darkened
      let smoothed = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const noise = (random() * 2 - 1) * Math.pow(1 - t, space.decay);
        const smoothing = t * space.darken;
        smoothed = smoothed * smoothing + noise * (1 - smoothing);
        data[i] = smoothed;
      }

      // sparse early reflections on top, each a little quieter and later than
      // the last, with jitter so left/right don't get identical timing
      for (let r = 0; r < space.erCount; r++) {
        const frac = (r + 1) / (space.erCount + 1);
        const jitter = (random() - 0.5) * (0.4 / space.erCount);
        const posSec = Math.max(0, Math.min(space.seconds, (frac + jitter) * (space.erSpanMs / 1000)));
        const idx = Math.min(length - 1, Math.floor(posSec * rate));
        const amp = Math.pow(space.erDecay, r) * (0.6 + random() * 0.4);
        data[idx] += amp * (random() < 0.5 ? -1 : 1);
      }
    }
  }

  // Web Audio wrapper: a stereo AudioBuffer for a ConvolverNode.
  function buildImpulseResponse(ctx, spaceKey) {
    const space = REVERB_SPACES[spaceKey] || REVERB_SPACES[DEFAULT_REVERB_SPACE];
    const length = Math.max(1, Math.floor(ctx.sampleRate * space.seconds));
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    synthesizeImpulse([buffer.getChannelData(0), buffer.getChannelData(1)], ctx.sampleRate, spaceKey);
    return buffer;
  }

  return { EQ_BANDS, EQ_RANGE_DB, EQ_PRESETS, reverbLabel, REVERB_SPACES, DEFAULT_REVERB_SPACE, synthesizeImpulse, buildImpulseResponse };
});
