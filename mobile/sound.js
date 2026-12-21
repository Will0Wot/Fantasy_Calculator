/* The phone app's sound: a 90s arcade basketball game's, made in the phone with Web Audio (tradecalc/mobile.py
   builds it in; see docs/design.md, "Sound"). Nothing is recorded or downloaded: every swish, clank, buzzer,
   crowd and tune here is a few oscillators and some filtered hiss, written for this app.

     effects  the court (court.js calls window.tcSfx: every dribble, basket, clank, whistle and the final
              buzzer, over a crowd that murmurs while a game plays), the Shop, recaps, trades and the menus
     music    two tunes of the app's own, off until Menu > Sound turns them on: "Tip-off" everywhere and
              "Pro shop" in the Shop (quieter under a game or a recap)
     test     Menu > Sound test plays every sound, like an old cartridge's options screen

   Browsers allow sound only after a tap, so nothing plays before the first one. The speaker in the top bar
   switches everything off (kept on this phone as "tc.sound"). The app's sound mixes with the phone's own
   music, and an iPhone on silent stays silent. */
(() => {
  "use strict";
  const AC = window.AudioContext || window.webkitAudioContext;
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const KEY = "tc.sound";
  const MUSIC = 0.45;                      // the tunes, under the effects

  // ------------------------------------------------------------------------------------------ settings
  const prefs = { on: true, music: false };
  try {
    const p = JSON.parse(localStorage.getItem(KEY));
    if (p && typeof p === "object") { prefs.on = p.on !== false; prefs.music = p.music === true; }
  } catch (e) { /* the defaults */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch (e) { /* private mode: fine */ } };

  // ------------------------------------------------------------------------------------------ notes
  const SEMI = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  function hz(n) {                         // "F#5" -> 739.99 Hz; numbers are hertz already
    if (typeof n === "number") return n;
    const m = /^([A-G])([#b]?)(\d)$/.exec(n);
    if (!m) return 440;
    return 440 * Math.pow(2, (SEMI[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0) + (+m[3] + 1) * 12 - 69) / 12);
  }
  function notes(bar) {                    // "C6:2 -:1 E6:1" -> [[0, "C6", 2], [3, "E6", 1]] with .steps = 4
    const out = [];
    let at = 0;
    for (const tok of bar.trim().split(/\s+/)) {
      const [n, k] = tok.split(":"), len = +k || 1;
      if (n !== "-") out.push([at, n, len]);
      at += len;
    }
    out.steps = at;
    return out;
  }

  // ------------------------------------------------------------------------------------------ the rig
  // One per audio context (the phone's, or an offline one for the checks): the hiss, the pulse waves of an
  // old console's sound chip, and the buses everything plays into.
  function rig(c, dest) {
    const R = { c, waves: {}, voices: [], seek: 0 };
    const n = Math.round(c.sampleRate * 2), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
    let s = 0x2545f491;                    // the same hiss every time
    for (let i = 0; i < n; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; d[i] = (s >>> 0) / 2147483648 - 1; }
    R.noise = buf;
    for (const [k, duty] of [["p12", 0.125], ["p25", 0.25], ["p50", 0.5]]) {
      const re = new Float32Array(40), im = new Float32Array(40);
      for (let h = 1; h < 40; h++) re[h] = Math.sin(h * Math.PI * duty) / h;
      R.waves[k] = c.createPeriodicWave(re, im);
    }
    R.fx = c.createGain(); R.mus = c.createGain(); R.crowd = c.createGain();
    R.mus.gain.value = MUSIC; R.crowd.gain.value = 0;
    R.fx.connect(dest); R.mus.connect(dest); R.crowd.connect(R.fx);
    return R;
  }

  // ------------------------------------------------------------------------------------------ instruments
  function shape(p, t, d, v, a, r, hold) { // 0 -> v in a seconds, then held to d and let go over r, or a fall to silence by d
    const A = a === undefined ? 0.004 : a, V = Math.max(0.0002, v), D = Math.max(A + 0.005, d);
    p.setValueAtTime(0, t);
    p.linearRampToValueAtTime(V, t + A);
    if (hold) { p.setValueAtTime(V, t + D); p.linearRampToValueAtTime(0, t + D + (r || 0.03)); return D + (r || 0.03); }
    p.exponentialRampToValueAtTime(0.0001, t + D);
    return D;
  }
  function lfo(R, param, rate, depth, t, d) {
    const o = R.c.createOscillator(), g = R.c.createGain();
    o.frequency.value = rate; g.gain.value = depth;
    o.connect(g); g.connect(param);
    o.start(t); o.stop(t + d);
  }
  function trem(R, out, rate, depth, t, d) {   // a gain that wobbles between 1 - 2 x depth and 1
    const g = R.c.createGain();
    g.gain.value = 1 - depth;
    lfo(R, g.gain, rate, depth, t, d);
    g.connect(out);
    return g;
  }
  function filter(R, type, f, q) {
    const b = R.c.createBiquadFilter();
    b.type = type; b.frequency.value = f; b.Q.value = q === undefined ? (type === "bandpass" ? 1 : 0.7) : q;
    return b;
  }
  // A note: {t, d, f, to?, glide?, path?: [[dt, f]...], wave: p12|p25|p50 or type, v, a?, r?, hold?, vib?: [rate, cents], lp?|bp?, q?}
  function tone(R, out, o) {
    const c = R.c, osc = c.createOscillator(), g = c.createGain(), t = o.t;
    if (o.wave) osc.setPeriodicWave(R.waves[o.wave]); else osc.type = o.type || "sine";
    osc.frequency.setValueAtTime(hz(o.f), t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(hz(o.to), t + (o.glide || o.d));
    if (o.path) for (const [dt, f] of o.path) osc.frequency.linearRampToValueAtTime(hz(f), t + dt);
    if (o.vib) lfo(R, osc.detune, o.vib[0], o.vib[1], t, o.d + 0.3);
    const len = shape(g.gain, t, o.d, o.v, o.a, o.r, o.hold);
    let src = osc;
    if (o.lp || o.bp) { const b = filter(R, o.lp ? "lowpass" : "bandpass", o.lp || o.bp, o.q); osc.connect(b); src = b; }
    src.connect(g); g.connect(out);
    osc.start(t); osc.stop(t + len + 0.02);
  }
  // Filtered hiss: {t, d, f, to?, glide?, path?, type: bandpass|lowpass|highpass, q?, v, a?, r?, hold?}
  function hiss(R, out, o) {
    const c = R.c, src = c.createBufferSource(), b = filter(R, o.type || "bandpass", o.f, o.q), g = c.createGain(), t = o.t;
    src.buffer = R.noise; src.loop = true;
    b.frequency.setValueAtTime(o.f, t);
    if (o.to) b.frequency.exponentialRampToValueAtTime(o.to, t + (o.glide || o.d));
    if (o.path) for (const [dt, f] of o.path) b.frequency.linearRampToValueAtTime(f, t + dt);
    const len = shape(g.gain, t, o.d, o.v, o.a, o.r, o.hold);
    src.connect(b); b.connect(g); g.connect(out);
    R.seek = (R.seek + 0.377) % 1.6;      // a different stretch of hiss each time
    src.start(t, R.seek); src.stop(t + len + 0.02);
  }
  const DRAWBARS = [[1, 1], [2, 0.7], [3, 0.45], [4, 0.3], [6, 0.18], [8, 0.1]];
  function inst(R, out, kind, t, n, d, v) { // a note on one of the tunes' instruments
    if (kind === "organ") { for (const [m, g] of DRAWBARS) tone(R, out, { t, d, f: hz(n) * m, v: v * g, a: 0.006, hold: true, r: 0.05 }); return; }
    if (kind === "bass") {                 // the console's triangle, with a little square on top so phone speakers carry it
      tone(R, out, { t, d, f: n, type: "triangle", v, hold: true, r: 0.03 });
      tone(R, out, { t, d, f: n, wave: "p50", v: v * 0.35, hold: true, r: 0.03, lp: 700 });
      return;
    }
    tone(R, out, Object.assign({ t, d, f: n, v, hold: true, r: 0.025 }, kind.charAt(0) === "p" ? { wave: kind } : { type: kind }));
  }
  function seq(R, out, t, s, kind, v, bar, gate) {   // a phrase, s seconds a step: "C6:1 D6:1 -:1 G6:4"
    const list = notes(bar);
    for (const [at, n, len] of list) inst(R, out, kind, t + at * s, n, len * s * (gate || 0.9), v);
    return list.steps * s;
  }
  function drum(R, out, kind, t, v) {
    const k = v === undefined ? 1 : v;
    if (kind === "kick") tone(R, out, { t, d: 0.14, f: 150, to: 45, glide: 0.1, v: 0.42 * k, a: 0.001 });
    else if (kind === "snare") {
      hiss(R, out, { t, d: 0.13, f: 1900, q: 0.7, v: 0.32 * k, a: 0.001 });
      tone(R, out, { t, d: 0.06, f: 190, to: 150, type: "triangle", v: 0.18 * k, a: 0.001 });
    } else if (kind === "hat") hiss(R, out, { t, d: 0.035, type: "highpass", f: 7000, v: 0.1 * k, a: 0.001 });
    else if (kind === "open") hiss(R, out, { t, d: 0.18, type: "highpass", f: 6500, v: 0.08 * k, a: 0.001 });
    else if (kind === "crash") hiss(R, out, { t, d: 1.0, type: "highpass", f: 4200, v: 0.14 * k, a: 0.002 });
  }
  function crowdFx(R, out, t, d, v) {      // a few thousand fans: hiss in two bands, fluttering, and some whoops
    const fl = trem(R, out, 7, 0.16, t, d + 0.5);
    hiss(R, fl, { t, d, f: 1100, q: 0.6, v, a: Math.min(0.15, d / 4) });
    hiss(R, fl, { t, d: d * 0.85, f: 2600, q: 1, v: v * 0.5, a: 0.18 });
    for (let i = 0; i < 3; i++) {
      const f = 300 + Math.random() * 220, s = t + 0.05 + Math.random() * 0.2;
      tone(R, fl, { t: s, d: d * 0.7, f, path: [[0.25, f * 1.3], [d * 0.7, f * 1.1]], type: "sawtooth", v: v * 0.06, a: 0.08,
                    bp: 950, q: 2.5, vib: [5 + i, 25] });
    }
  }

  // ------------------------------------------------------------------------------------------ the sounds
  // Each one schedules itself at time t into `out` (and gives its length); gap: the least time between two.
  const FX = {};
  const def = (name, gap, fn) => { FX[name] = { gap, fn }; };
  const TABS = ["C6", "D6", "E6", "G6", "A6", "C7", "D7"], POPS = ["G5", "A5", "C6", "D6", "E6", "G6"];

  // the court
  def("bounce", 0.06, (R, t, o, out) => {        // the ball on the hardwood
    const v = o.v || 1, p = 0.94 + Math.random() * 0.12;
    tone(R, out, { t, d: 0.11, f: 190 * p, to: 70, glide: 0.08, v: 0.38 * v, a: 0.002 });
    tone(R, out, { t, d: 0.06, f: 400 * p, to: 160, glide: 0.05, type: "triangle", v: 0.16 * v, a: 0.002 });
    hiss(R, out, { t, d: 0.025, type: "lowpass", f: 1100, v: 0.24 * v, a: 0.001 });
    return 0.15;
  });
  def("swish", 0.08, (R, t, o, out) => {         // nothing but net
    const v = o.v || 1;
    hiss(R, out, { t, d: 0.32, f: 5200, to: 1500, glide: 0.28, q: 0.8, v: 0.68 * v, a: 0.025 });
    hiss(R, out, { t: t + 0.012, d: 0.07, type: "highpass", f: 6500, v: 0.18 * v, a: 0.002 });
    tone(R, out, { t, d: 0.05, f: 1300, to: 520, v: 0.04 * v });
    return 0.4;
  });
  def("clank", 0.1, (R, t, o, out) => {          // off the rim, and a rattle
    const hit = (s, v) => {
      for (const [f, type, g, d] of [[420, "square", 0.07, 0.42], [1130, "triangle", 0.12, 0.3], [1720, "triangle", 0.08, 0.2], [2650, "sine", 0.06, 0.14]])
        tone(R, out, { t: s, d, f, to: f * 0.985, type, v: g * v, a: 0.001 });
      hiss(R, out, { t: s, d: 0.035, f: 2600, q: 2.5, v: 0.3 * v, a: 0.001 });
    };
    hit(t, 1); hit(t + 0.075, 0.38);
    return 0.6;
  });
  def("glass", 0.08, (R, t, o, out) => {         // a layup off the backboard
    tone(R, out, { t, d: 0.08, f: 330, to: 250, type: "triangle", v: 0.3, a: 0.001 });
    hiss(R, out, { t, d: 0.035, f: 1900, q: 1.4, v: 0.22, a: 0.001 });
    return 0.12;
  });
  def("slam", 0.2, (R, t, o, out) => {           // the whole hoop shakes
    tone(R, out, { t, d: 0.3, f: 150, to: 42, glide: 0.18, v: 0.48, a: 0.002 });
    tone(R, out, { t, d: 0.35, f: 95, type: "triangle", v: 0.18, a: 0.002 });
    hiss(R, out, { t, d: 0.09, type: "lowpass", f: 1800, v: 0.38, a: 0.001 });
    const rattle = trem(R, out, 32, 0.45, t, 0.55);
    tone(R, rattle, { t, d: 0.42, f: 380, to: 360, wave: "p50", v: 0.07, a: 0.002 });
    tone(R, rattle, { t, d: 0.3, f: 1150, to: 1120, type: "triangle", v: 0.07, a: 0.002 });
    FX.swish.fn(R, t + 0.04, { v: 0.6 }, out);
    return 0.6;
  });
  def("three", 0.3, (R, t, o, out) => {          // the bonus jingle for a three
    ["E6", "G#6", "B6", "E7"].forEach((n, i) => tone(R, out, { t: t + i * 0.055, d: 0.09, f: n, wave: "p25", v: 0.1, a: 0.002 }));
    return 0.35;
  });
  def("squeak", 0.15, (R, t, o, out) => {        // sneakers on the hardwood
    const sq = (s, f0, f1, f2, d, v) => tone(R, out, { t: s, d, f: f0, path: [[0.035, f1], [d, f2]], wave: "p50", v, a: 0.004, bp: 2800, q: 5, vib: [45, 60] });
    sq(t, 2300, 3100, 2550, 0.12, 0.2);
    sq(t + 0.15, 2600, 3300, 2900, 0.07, 0.15);
    return 0.3;
  });
  def("whistle", 0.4, (R, t, o, out) => {        // the referee
    const d = o.d || 0.42, tr = trem(R, out, 27, 0.28, t, d + 0.1);
    tone(R, tr, { t, d, f: 2870, v: 0.08, a: 0.012, hold: true, r: 0.05, vib: [27, 35] });
    tone(R, tr, { t, d, f: 2935, v: 0.055, a: 0.012, hold: true, r: 0.05, vib: [27, 35] });
    hiss(R, out, { t, d, f: 3000, q: 3, v: 0.04, a: 0.02, hold: true, r: 0.05 });
    return d + 0.15;
  });
  def("slap", 0.15, (R, t, o, out) => {          // a block: hand meets ball
    hiss(R, out, { t, d: 0.05, type: "highpass", f: 1400, v: 0.36, a: 0.001 });
    tone(R, out, { t, d: 0.12, f: 240, to: 90, v: 0.3, a: 0.001 });
    return 0.2;
  });
  def("catch", 0.1, (R, t, o, out) => {          // a rebound into two hands
    tone(R, out, { t, d: 0.08, f: 170, to: 95, v: 0.35, a: 0.001 });
    hiss(R, out, { t, d: 0.03, type: "lowpass", f: 1300, v: 0.25, a: 0.001 });
    return 0.12;
  });
  def("whoosh", 0.12, (R, t, o, out) => {        // something fast goes by
    const d = o.d || 0.28;
    hiss(R, out, { t, d, f: 400, path: [[d * 0.45, 2400], [d, 500]], q: 1.4, v: 0.3 * (o.v || 1), a: d * 0.4 });
    return d + 0.05;
  });
  def("buzzer", 1, (R, t, o, out) => {           // the end of the game
    const d = o.d || 1.1, lp = filter(R, "lowpass", 2400);
    lp.connect(out);
    for (const [f, type, v] of [[233, "sawtooth", 0.085], [236.5, "sawtooth", 0.075], [116.5, "square", 0.05]])
      tone(R, lp, { t, d, f, type, v, a: 0.008, hold: true, r: 0.06 });
    return d + 0.1;
  });
  def("day", 0.3, (R, t, o, out) => {            // the scoreboard: a new day of the week
    tone(R, out, { t, d: 0.07, f: "C6", wave: "p50", v: 0.06, a: 0.002, hold: true, r: 0.01 });
    tone(R, out, { t: t + 0.12, d: 0.1, f: "G6", wave: "p50", v: 0.06, a: 0.002, hold: true, r: 0.01 });
    return 0.3;
  });
  def("adjust", 0.3, (R, t, o, out) => {         // ESPN changed a stat: the computer thinks
    ["A5", "E5", "A5"].forEach((n, i) => tone(R, out, { t: t + i * 0.07, d: 0.05, f: n, wave: "p25", v: 0.06, hold: true, r: 0.01 }));
    return 0.3;
  });
  def("organ", 4, (R, t, o, out) => {            // the arena organ, for a new lead
    const lez = trem(R, out, 6.2, 0.12, t, 1.7), s = 0.105;
    let at = 0;
    for (const [n, k] of [["C5", 1], ["Eb5", 1], ["F5", 1], ["F#5", 1], ["G5", 3], ["Bb5", 1], ["C6", 4]]) {
      inst(R, lez, "organ", t + at * s, n, k * s * 0.85, 0.045);
      at += k;
    }
    return 1.6;
  });

  // the crowd
  def("cheer", 0.3, (R, t, o, out) => { const d = o.d || 1.3; crowdFx(R, out, t, d, 0.4 * (o.v || 1)); return d + 0.5; });
  def("roar", 0.4, (R, t, o, out) => {
    crowdFx(R, out, t, 2.2, 0.55 * (o.v || 1));
    hiss(R, out, { t, d: 2, f: 500, q: 0.8, v: 0.25 * (o.v || 1), a: 0.15 });
    return 2.6;
  });
  def("aww", 0.5, (R, t, o, out) => {            // so close
    const fl = trem(R, out, 5, 0.15, t, 1.4);
    hiss(R, fl, { t, d: 1.0, f: 950, to: 420, q: 1.6, v: 0.5, a: 0.1 });
    for (const f of [190, 228, 262]) tone(R, fl, { t, d: 0.95, f, to: f * 0.84, glide: 0.9, type: "sawtooth", v: 0.025, a: 0.12, lp: 700 });
    return 1.3;
  });
  def("ooh", 0.5, (R, t, o, out) => {            // a turnover: the crowd can't believe it
    const fl = trem(R, out, 5, 0.15, t, 1);
    hiss(R, fl, { t, d: 0.75, f: 520, path: [[0.25, 850], [0.75, 480]], q: 1.6, v: 0.5, a: 0.1 });
    for (const f of [210, 250]) tone(R, fl, { t, d: 0.7, f, path: [[0.25, f * 1.2], [0.7, f * 0.9]], type: "sawtooth", v: 0.025, a: 0.1, lp: 800 });
    return 0.9;
  });

  // heat
  def("fire", 1, (R, t, o, out) => {             // on fire
    hiss(R, out, { t, d: 0.7, type: "lowpass", f: 300, to: 2600, glide: 0.35, v: 0.4, a: 0.2 });
    tone(R, out, { t, d: 0.8, f: 70, v: 0.2, a: 0.08 });
    for (let i = 0; i < 14; i++) hiss(R, out, { t: t + 0.05 + Math.random() * 0.85, d: 0.012, type: "highpass", f: 2800, v: 0.15 + Math.random() * 0.2, a: 0.001 });
    ["C5", "E5", "G5", "C6", "E6", "G6"].forEach((n, i) => tone(R, out, { t: t + 0.08 + i * 0.04, d: 0.08, f: n, wave: "p25", v: 0.05 }));
    return 1;
  });
  def("embers", 1, (R, t, o, out) => {           // a hot hand
    hiss(R, out, { t, d: 0.5, type: "lowpass", f: 400, to: 1400, v: 0.2, a: 0.15 });
    for (let i = 0; i < 9; i++) hiss(R, out, { t: t + Math.random() * 0.7, d: 0.01, type: "highpass", f: 3000, v: 0.15 + Math.random() * 0.15, a: 0.001 });
    return 0.8;
  });
  def("rain", 1, (R, t, o, out) => {             // under a cloud
    const d = o.d || 1.6;
    hiss(R, out, { t, d, type: "highpass", f: 4200, v: 0.07, a: 0.25, hold: true, r: 0.4 });
    for (let i = 0; i < 24; i++) hiss(R, out, { t: t + Math.random() * d, d: 0.012, f: 2500 + Math.random() * 3500, q: 4, v: 0.15 + Math.random() * 0.2, a: 0.001 });
    return d + 0.45;
  });
  def("thunder", 2, (R, t, o, out) => {          // a slump
    hiss(R, out, { t, d: 0.18, type: "highpass", f: 900, v: 0.3, a: 0.002 });
    const rum = trem(R, out, 3.3, 0.3, t, 2.4);
    hiss(R, rum, { t: t + 0.04, d: 2.1, type: "lowpass", f: 260, to: 90, v: 0.55, a: 0.05 });
    FX.rain.fn(R, t + 0.2, { d: 1.8 }, out);
    return 2.4;
  });

  // coins and the shop
  def("coin", 0.04, (R, t, o, out) => {
    const up = Math.pow(2, (o.step || 0) / 12);
    tone(R, out, { t, d: 0.05, f: hz("D6") * up, wave: "p25", v: 0.09, a: 0.002, hold: true, r: 0.005 });
    tone(R, out, { t: t + 0.055, d: 0.22, f: hz("A6") * up, wave: "p25", v: 0.09, a: 0.002 });
    return 0.3;
  });
  def("coins", 0.3, (R, t, o, out) => {          // coins pouring in
    const n = Math.max(1, Math.min(8, o.n || 5));
    for (let i = 0; i < n; i++) FX.coin.fn(R, t + i * 0.075, { step: i * 2 }, out);
    return n * 0.075 + 0.3;
  });
  def("buy", 0.4, (R, t, o, out) => {            // the register, the coins fly, it's yours
    hiss(R, out, { t, d: 0.06, f: 3600, q: 1.8, v: 0.45, a: 0.001 });
    for (const [m, v, d] of [[1, 0.12, 0.8], [2.76, 0.05, 0.45], [5.4, 0.03, 0.25]]) tone(R, out, { t: t + 0.05, d, f: 2093 * m, v, a: 0.002 });
    ["G6", "A6", "B6", "D7", "E7", "G7"].forEach((n, i) => tone(R, out, { t: t + 0.16 + i * 0.05, d: 0.07, f: n, wave: "p12", v: 0.05 }));
    for (const n of ["C6", "E6", "G6"]) tone(R, out, { t: t + 0.5, d: 0.3, f: n, wave: "p25", v: 0.035 });
    return 0.9;
  });
  def("confirm", 0.1, (R, t, o, out) => {        // tap again to buy
    tone(R, out, { t, d: 0.05, f: "E6", wave: "p25", v: 0.06, hold: true, r: 0.01 });
    tone(R, out, { t: t + 0.07, d: 0.09, f: "A6", wave: "p25", v: 0.06 });
    return 0.2;
  });
  def("nope", 0.2, (R, t, o, out) => {
    tone(R, out, { t, d: 0.08, f: 196, wave: "p50", v: 0.07, hold: true, r: 0.01, lp: 1800 });
    tone(R, out, { t: t + 0.1, d: 0.15, f: 147, wave: "p50", v: 0.07, hold: true, r: 0.02, lp: 1800 });
    return 0.3;
  });
  def("equip", 0.08, (R, t, o, out) => {         // on it goes
    hiss(R, out, { t, d: 0.13, f: 1200, to: 5200, q: 1.3, v: 0.22, a: 0.05 });
    tone(R, out, { t: t + 0.06, d: 0.08, f: "C6", to: "G6", glide: 0.05, wave: "p25", v: 0.06 });
    return 0.2;
  });
  def("dice", 0.3, (R, t, o, out) => {           // Dress up's shuffle: dice rattle in a cup, land, ding
    [0, 0.05, 0.11, 0.16, 0.24].forEach((at, i) => hiss(R, out, { t: t + at, d: 0.03, f: 2400 + i * 450, q: 4, v: 0.32, a: 0.001 }));
    tone(R, out, { t: t + 0.32, d: 0.06, f: "E6", wave: "p25", v: 0.06, hold: true, r: 0.01 });
    tone(R, out, { t: t + 0.39, d: 0.22, f: "B6", wave: "p25", v: 0.06 });
    return 0.66;
  });
  def("snap", 0.3, (R, t, o, out) => {           // a share card is ready: a camera's shutter, click-clack, and a blip
    hiss(R, out, { t, d: 0.025, f: 3800, q: 1.2, v: 0.34, a: 0.001 });
    hiss(R, out, { t: t + 0.07, d: 0.04, f: 1700, q: 1.6, v: 0.26, a: 0.001 });
    tone(R, out, { t: t + 0.14, d: 0.1, f: "A6", wave: "p25", v: 0.05 });
    return 0.3;
  });
  def("unequip", 0.08, (R, t, o, out) => {       // and off
    hiss(R, out, { t, d: 0.12, f: 5000, to: 1100, q: 1.3, v: 0.18, a: 0.03 });
    tone(R, out, { t: t + 0.04, d: 0.08, f: "G5", to: "C5", glide: 0.06, wave: "p25", v: 0.05 });
    return 0.2;
  });

  // the menus
  def("tap", 0.03, (R, t, o, out) => { tone(R, out, { t, d: 0.03, f: "G6", wave: "p12", v: 0.06 }); return 0.05; });
  def("tick", 0.03, (R, t, o, out) => { tone(R, out, { t, d: 0.04, f: o.up === false ? "D6" : "E6", wave: "p25", v: 0.055 }); return 0.06; });
  def("tab", 0.04, (R, t, o, out) => {           // a tab crackles with electricity
    tone(R, out, { t, d: 0.05, f: 2400, to: 700, glide: 0.05, wave: "p50", v: 0.035 });
    hiss(R, out, { t, d: 0.03, type: "highpass", f: 3500, v: 0.08 });
    tone(R, out, { t: t + 0.03, d: 0.07, f: TABS[(o.i || 0) % TABS.length], wave: "p25", v: 0.06 });
    return 0.12;
  });
  def("open", 0.1, (R, t, o, out) => {
    hiss(R, out, { t, d: 0.15, f: 700, to: 2600, q: 1.2, v: 0.18, a: 0.06 });
    tone(R, out, { t, d: 0.1, f: "G4", to: "G5", wave: "p50", v: 0.03, lp: 2200 });
    return 0.2;
  });
  def("close", 0.1, (R, t, o, out) => {
    hiss(R, out, { t, d: 0.13, f: 2600, to: 700, q: 1.2, v: 0.15, a: 0.03 });
    tone(R, out, { t, d: 0.09, f: "G5", to: "G4", wave: "p50", v: 0.028, lp: 2200 });
    return 0.2;
  });
  def("skip", 0.2, (R, t, o, out) => {           // fast forward
    tone(R, trem(R, out, 38, 0.5, t, 0.3), { t, d: 0.2, f: 300, to: 2400, wave: "p12", v: 0.07, a: 0.005 });
    return 0.25;
  });
  def("rewind", 0.2, (R, t, o, out) => {
    tone(R, trem(R, out, 38, 0.5, t, 0.35), { t, d: 0.24, f: 2400, to: 300, wave: "p12", v: 0.07, a: 0.005 });
    return 0.3;
  });
  def("on", 0.3, (R, t, o, out) => { seq(R, out, t, 0.045, "p25", 0.06, "C5:1 E5:1 G5:1 C6:3"); return 0.4; });
  def("notice", 0.5, (R, t, o, out) => {
    tone(R, out, { t, d: 0.25, f: "E6", v: 0.07 });
    tone(R, out, { t: t + 0.12, d: 0.35, f: "A6", v: 0.07 });
    return 0.5;
  });

  // recaps and trades
  def("jingle", 0.5, (R, t, o, out) => {         // the recap's title card
    const s = 0.085;
    seq(R, out, t, s, "p25", 0.06, "G5:1 C6:1 E6:1 D6:1 G6:4");
    seq(R, out, t, s, "bass", 0.15, "C3:2 G2:2 C3:4");
    [0, 2].forEach((k) => drum(R, out, "hat", t + k * s, 0.8));
    drum(R, out, "kick", t + 4 * s); drum(R, out, "snare", t + 4 * s, 0.7);
    return 8 * s + 0.2;
  });
  def("tally", 0.3, (R, t, o, out) => {          // the scoreboard counts up (fast, then slower, like the numbers)
    const d = o.d || 1.1, K = 14;
    for (let k = 1; k <= K; k++) tone(R, out, { t: t + d * (1 - Math.pow(1 - k / K, 1 / 3)), d: 0.025, f: 1100 + 1200 * (k / K), wave: "p12", v: 0.04 });
    return d + 0.05;
  });
  def("stamp", 0.2, (R, t, o, out) => {          // WIN / LOSS lands on the page
    tone(R, out, { t, d: 0.2, f: 125, to: 48, glide: 0.15, v: 0.4, a: 0.001 });
    hiss(R, out, { t, d: 0.06, type: "lowpass", f: 2200, v: 0.35, a: 0.001 });
    return 0.25;
  });
  def("pop", 0.05, (R, t, o, out) => {
    tone(R, out, { t, d: 0.07, f: POPS[(o.i || 0) % POPS.length], wave: "p25", v: 0.06 });
    hiss(R, out, { t, d: 0.015, type: "highpass", f: 4000, v: 0.08 });
    return 0.1;
  });
  def("mvp", 0.3, (R, t, o, out) => {
    ["C7", "G6", "E7", "C7", "G7"].forEach((n, i) => tone(R, out, { t: t + i * 0.045, d: 0.09, f: n, wave: "p12", v: 0.06 }));
    tone(R, out, { t: t + 0.05, d: 0.6, f: "E7", v: 0.04 });
    return 0.7;
  });
  def("win", 1, (R, t, o, out) => {              // the victory fanfare
    const s = 0.075;
    seq(R, out, t, s, "p25", 0.07, "C6:1 D6:1 E6:1 G6:2 -:1 E6:1 G6:1 C7:8");
    seq(R, out, t, s, "p12", 0.04, "G5:1 A5:1 C6:1 E6:2 -:1 C6:1 E6:1 G6:8");
    seq(R, out, t, s, "bass", 0.15, "C3:2 E3:2 G3:2 C3:2 C3:8");
    for (let i = 0; i < 4; i++) drum(R, out, "snare", t + i * s, 0.5 + i * 0.12);
    drum(R, out, "kick", t + 4 * s); drum(R, out, "kick", t + 8 * s); drum(R, out, "crash", t + 8 * s);
    return 16 * s + 0.8;
  });
  def("loss", 1, (R, t, o, out) => {             // down it goes
    const s = 0.1;
    seq(R, out, t, s, "p50", 0.045, "G4:3 F#4:3 F4:3", 0.85);
    tone(R, out, { t: t + 9 * s, d: 1.0, f: "E4", to: "Eb4", glide: 1.0, wave: "p50", v: 0.045, a: 0.01, hold: true, r: 0.15, vib: [5.5, 30], lp: 2400 });
    seq(R, out, t, s, "bass", 0.12, "C3:3 B2:3 Bb2:3 A2:10");
    return 9 * s + 1.2;
  });
  def("tie", 1, (R, t, o, out) => {
    const s = 0.1;
    seq(R, out, t, s, "p25", 0.055, "E5:2 B4:2 E5:4");
    seq(R, out, t, s, "bass", 0.12, "E3:2 B2:2 E3:4");
    return 8 * s + 0.2;
  });
  def("warble", 0.5, (R, t, o, out) => {         // two players' cards cross in the air
    const d = o.d || 1.1, w = trem(R, out, 11, 0.35, t, d + 0.1);
    tone(R, w, { t, d, f: "C5", to: "C6", glide: d, wave: "p25", v: 0.06, a: 0.05, hold: true, r: 0.06 });
    tone(R, w, { t, d, f: "C6", to: "C5", glide: d, wave: "p12", v: 0.055, a: 0.05, hold: true, r: 0.06 });
    FX.whoosh.fn(R, t + d / 2 - 0.14, { d: 0.28, v: 0.8 }, out);
    return d + 0.15;
  });
  def("sparkle", 0.3, (R, t, o, out) => {
    hiss(R, out, { t, d: 0.45, type: "highpass", f: 5200, v: 0.15, a: 0.004 });
    ["C7", "E7", "G7", "D7", "A7", "C8", "G7", "E7"].forEach((n, i) => tone(R, out, { t: t + i * 0.04, d: 0.12, f: n, v: 0.04 }));
    return 0.6;
  });
  def("stinger", 0.5, (R, t, o, out) => {        // "TRADE!" on the scoreboard
    const s = 0.065;
    seq(R, out, t, s, "p25", 0.065, "G5:1 C6:1 E6:1 G6:6");
    seq(R, out, t, s, "p12", 0.035, "E5:1 G5:1 C6:1 E6:6");
    drum(R, out, "crash", t + 3 * s, 0.6);
    return 9 * s + 0.6;
  });
  def("boing", 0.1, (R, t, o, out) => { tone(R, out, { t, d: 0.14, f: 260, to: 620, glide: 0.12, wave: "p50", v: 0.065, lp: 2000 }); return 0.18; });
  def("trade", 1, (R, t, o, out) => {            // the trade at center court, in time with its animation (app.css .m-trade)
    FX.whoosh.fn(R, t, { d: 0.42, v: 0.7 }, out);                          // both players run in
    FX.pop.fn(R, t + 0.45, { i: 2 }, out); FX.pop.fn(R, t + 0.5, { i: 4 }, out);   // their cards pop up
    FX.warble.fn(R, t + 0.85, { d: 1.1 }, out);                             // and cross
    FX.sparkle.fn(R, t + 1.4, {}, out);
    FX.stinger.fn(R, t + 1.45, {}, out);
    FX.boing.fn(R, t + 2.05, {}, out); FX.boing.fn(R, t + 2.45, {}, out);   // a jump for joy, twice
    crowdFx(R, out, t + 2.05, 1.1, 0.25);
    return 3.4;
  });

  // levels and achievements
  def("levelup", 1, (R, t, o, out) => {          // LEVEL UP: a run up two octaves, a held chord, a crash and a sparkle
    const s = 0.055;
    seq(R, out, t, s, "p25", 0.065, "C5:1 E5:1 G5:1 C6:1 E6:1 G6:1 C7:10");
    seq(R, out, t + 6 * s, s, "p12", 0.035, "G6:10");
    seq(R, out, t, s, "bass", 0.14, "C3:2 G3:2 C4:2 C3:10");
    drum(R, out, "kick", t + 6 * s);
    drum(R, out, "crash", t + 6 * s, 0.8);
    FX.sparkle.fn(R, t + 6 * s + 0.1, {}, out);
    return 16 * s + 0.9;
  });
  def("unlock", 0.5, (R, t, o, out) => {         // an achievement: a bright two-note chime and a sparkle
    tone(R, out, { t, d: 0.16, f: "B5", wave: "p25", v: 0.065 });
    tone(R, out, { t: t + 0.1, d: 0.45, f: "E6", wave: "p25", v: 0.07, vib: [6, 15] });
    tone(R, out, { t: t + 0.1, d: 0.5, f: "E7", v: 0.035 });
    FX.sparkle.fn(R, t + 0.14, {}, out);
    return 0.7;
  });

  // ------------------------------------------------------------------------------------------ the tunes
  // Two of the app's own: 16 steps a bar, 8 bars a loop. A part is "note:steps" ("-" rests), bars split by "|".
  function song(bpm, parts, drums, dv) {
    const S = { dt: 60 / bpm / 4, len: 0, at: [], bad: [] };
    const add = (i, ev) => { (S.at[i] || (S.at[i] = [])).push(ev); };
    for (const [kind, v, gate, text] of parts) {
      let at = 0;
      text.split("|").forEach((bar, b) => {
        const list = notes(bar);
        if (list.steps !== 16) S.bad.push(kind + " bar " + (b + 1) + ": " + list.steps + " steps");
        for (const [s, n, len] of list) add(at + s, [kind, n, len, v, gate]);
        at += 16;
      });
      S.len = Math.max(S.len, at);
    }
    for (const [kind, bars] of Object.entries(drums)) {
      bars.forEach((pat, b) => {
        if (pat.length !== 16) S.bad.push(kind + " bar " + (b + 1));
        for (let s = 0; s < pat.length; s++) if (pat[s] === "x") add(b * 16 + s, ["drum", kind, 1, dv, 1]);
      });
      if (bars.length * 16 !== S.len) S.bad.push(kind + ": " + bars.length + " bars");
    }
    for (let i = 0; i < S.len; i++) S.at[i] = S.at[i] || [];
    return S;
  }
  const rep = (n, x) => Array(n).fill(x);
  const SONGS = {
    // "Tip-off": E minor funk, Em7 to A7 and back, a turn through Cmaj7 and B7 at the end
    theme: song(112, [
      ["p25", 0.06, 0.8,
       "B4:3 D5:3 E5:2 -:2 G5:2 F#5:2 E5:2 | D5:2 E5:6 -:4 B4:2 D5:2 | E5:3 G5:3 A5:2 B5:2 A5:2 G5:2 E5:2 | F#5:4 E5:2 C#5:2 D5:4 -:4 |" +
       "B5:3 A5:3 G5:2 -:2 E5:2 G5:2 A5:2 | B5:2 A5:6 -:4 G5:2 A5:2 | B5:3 G5:3 E5:2 G5:2 B5:2 C6:2 B5:2 | A5:4 F#5:2 D#5:2 F#5:4 B4:4"],
      ["p12", 0.025, 0.95, "-:16 | -:16 | -:16 | -:16 | G4:8 B4:8 | C#5:8 E5:8 | E4:8 G4:8 | D#4:8 F#4:8"],
      ["bass", 0.16, 0.8,
       "E2:2 -:1 E3:1 -:1 E2:1 -:1 D3:1 E3:2 -:1 B2:1 -:1 D3:1 E3:2 | A2:2 -:1 A3:1 -:1 A2:1 -:1 G3:1 A3:2 -:1 E3:1 G3:1 -:1 F#3:1 D3:1 |" +
       "E2:2 -:1 E3:1 -:1 E2:1 -:1 D3:1 E3:2 -:1 B2:1 -:1 D3:1 E3:2 | A2:2 -:1 A3:1 -:1 A2:1 -:1 G3:1 A3:2 -:1 E3:1 G3:1 -:1 F#3:1 D3:1 |" +
       "E2:2 -:1 E3:1 -:1 E2:1 -:1 D3:1 E3:2 -:1 B2:1 -:1 D3:1 E3:2 | A2:2 -:1 A3:1 -:1 A2:1 -:1 G3:1 A3:2 -:1 E3:1 G3:1 -:1 F#3:1 D3:1 |" +
       "C3:2 -:1 C3:1 -:1 C3:1 -:1 B2:1 C3:2 -:1 G2:1 -:1 B2:1 C3:2 | D3:2 -:1 D3:1 -:1 D3:1 -:1 C3:1 B2:2 -:1 F#2:1 A2:1 -:1 B2:1 D#3:1"],
    ], {
      kick: rep(7, "x.....x...x.....").concat(["x.....x.x......."]),
      snare: ["....x.......x...", "....x.......x..x", "....x.......x...", "....x.......x..x",
              "....x.......x...", "....x.......x..x", "....x.......x...", "....x.......xxxx"],
      hat: ["x.x.x.x.x.x.x.x.", "x.x.x.x.x.x.x...", "x.x.x.x.x.x.x.x.", "x.x.x.x.x.x.x...",
            "x.x.x.x.x.x.x.x.", "x.x.x.x.x.x.x...", "x.x.x.x.x.x.x.x.", "x.x.x.x.x.x....."],
      open: rep(4, "................|..............x.").join("|").split("|"),
    }, 0.85),
    // "Pro shop": a walk through F major, easy does it
    shop: song(100, [
      ["p25", 0.055, 0.7,
       "A5:2 C6:2 A5:2 F5:2 G5:2 A5:2 C6:4 | Bb5:2 A5:2 G5:2 F5:2 D5:4 F5:4 | E5:2 G5:2 Bb5:2 A5:2 G5:4 E5:2 C5:2 | F5:6 -:2 A4:2 C5:2 F5:2 A5:2 |" +
       "A5:4 F5:2 D5:2 F5:2 A5:2 D6:4 | Bb5:4 G5:2 D5:2 G5:2 Bb5:2 A5:2 G5:2 | E5:2 G5:2 C6:4 Bb5:2 G5:2 E5:4 | F5:8 -:4 C5:2 E5:2"],
      ["p12", 0.03, 0.5, ["A4", "D5", "Bb4", "A4", "F4", "Bb4", "E4", "A4"].map((n) => "-:2 " + n + ":1 -:3 " + n + ":1 -:3 " + n + ":1 -:3 " + n + ":1 -:1").join(" | ")],
      ["bass", 0.15, 0.75,
       "F2:3 -:1 A2:3 -:1 C3:3 -:1 A2:3 -:1 | Bb2:3 -:1 D3:3 -:1 F3:3 -:1 D3:3 -:1 | C3:3 -:1 E3:3 -:1 G3:3 -:1 Bb2:3 -:1 | F2:3 -:1 A2:3 -:1 C3:3 -:1 E3:3 -:1 |" +
       "D3:3 -:1 F3:3 -:1 A3:3 -:1 F3:3 -:1 | G2:3 -:1 Bb2:3 -:1 D3:3 -:1 Bb2:3 -:1 | C3:3 -:1 E3:3 -:1 G3:3 -:1 E3:3 -:1 | F2:3 -:1 C3:3 -:1 F2:3 -:1 -:4"],
    ], {
      kick: rep(8, "x.......x......."),
      snare: rep(7, "....x.......x...").concat(["....x.....x.x.x."]),
      hat: rep(8, "x.x.x.x.x.x.x.x."),
    }, 0.6),
  };
  function events(R, out, S, i, t) {        // what tune S plays at its step i, at time t
    for (const [kind, n, len, v, gate] of S.at[i]) {
      if (kind === "drum") drum(R, out, n, t, v);
      else inst(R, out, kind, t, n, len * S.dt * gate, v);
    }
  }

  // ------------------------------------------------------------------------------------------ the phone's audio
  let c = null, X = null, resuming = null, bed = null, bedTimer = 0, mus = null;
  const want = { track: null, crowd: false, show: false, preview: null };
  const last = {}, pend = [], recent = [];

  function boot() {                         // made on the first tap (browsers allow sound only after one)
    if (c) return true;
    if (!AC) return false;
    try { c = new AC({ latencyHint: "interactive" }); } catch (e) { try { c = new AC(); } catch (e2) { c = null; return false; } }
    try { if (navigator.audioSession) navigator.audioSession.type = "ambient"; } catch (e) { /* older phones */ }
    const master = c.createGain(), comp = c.createDynamicsCompressor();
    master.gain.value = 0.9;
    comp.threshold.value = -14; comp.knee.value = 8; comp.ratio.value = 4; comp.attack.value = 0.002; comp.release.value = 0.2;
    master.connect(comp); comp.connect(c.destination);
    X = rig(c, master);
    return true;
  }

  function wake() {                         // every tap: open the audio (or reopen it after the phone paused it)
    if (!prefs.on || !boot()) return;
    if (!X.primed) {                        // older iPhones open their audio on a sound started inside a tap
      X.primed = true;
      const s = c.createBufferSource();
      s.buffer = c.createBuffer(1, 1, 22050); s.connect(c.destination); s.start(0);
      if (c.state === "running") apply();   // opened at once: the music (if it's on) and the crowd can start
    }
    if (c.state === "running" || resuming) return;
    resuming = c.resume().then(() => {
      resuming = null;
      const now = Date.now();
      pend.splice(0).forEach(([n, o, at]) => { if (now - at < 700) play(n, o); });
      apply();
    }, () => { resuming = null; });
  }
  ["pointerup", "touchend", "click", "keydown"].forEach((ev) => document.addEventListener(ev, wake, { capture: true, passive: true }));
  document.addEventListener("visibilitychange", () => {
    if (!c) return;
    if (document.hidden) { musicOff(); syncCrowd(); c.suspend().catch(() => {}); }
    else if (prefs.on) c.resume().then(apply, () => { /* the next tap */ });
  });

  function voice(R, name, t, o, bus) {      // one sound into its own gain (so a show's sounds can be cut short)
    const vo = R.c.createGain();
    let tail = vo;
    if (typeof o.x === "number" && R.c.createStereoPanner) {    // from the hoop it happened at
      const p = R.c.createStereoPanner();
      p.pan.value = Math.max(-0.5, Math.min(0.5, (o.x - 160) / 320));
      vo.connect(p); tail = p;
    }
    tail.connect(bus);
    const dur = FX[name].fn(R, t, o, vo) || 1;
    R.voices = R.voices.filter((v) => v.end > R.c.currentTime);
    R.voices.push({ vo, end: t + dur + 0.1, group: o.group || "" });
  }

  function play(name, o) {                  // a sound now, or o.at seconds from now; false when it can't
    o = o || {};
    if (!prefs.on || !FX[name] || !c) return false;
    if (c.state !== "running") {            // the first tap is still opening the audio: straight after
      if (resuming && pend.length < 8) pend.push([name, o, Date.now()]);
      return false;
    }
    const at = c.currentTime + 0.01 + (o.at || 0);
    if (last[name] !== undefined && Math.abs(at - last[name]) < FX[name].gap) return false;
    last[name] = at;
    recent.push(name);
    if (recent.length > 40) recent.shift();
    voice(X, name, at, o, X.fx);
    return true;
  }

  function stop(group) {                    // cut sounds short: a group's ("show": a recap or trade), or all
    if (!X) return;
    const now = c.currentTime;
    X.voices = X.voices.filter((v) => {
      if (v.end <= now) return false;
      if (group && v.group !== group) return true;
      v.vo.gain.cancelScheduledValues(now);
      v.vo.gain.setTargetAtTime(0, now, 0.03);
      return false;
    });
  }

  function apply() {                        // the settings and what's on screen, heard
    if (!c) return;
    if (!prefs.on) {
      stop(); musicOff(); syncCrowd();
      if (c.state === "running") c.suspend().catch(() => {});
      return;
    }
    syncCrowd(); syncMusic();
  }

  // the crowd's murmur under a game (court.js says when one is playing)
  const crowdLive = () => !!(c && want.crowd && !want.show && prefs.on && !document.hidden && c.state === "running");
  function murmur(R) {                      // three bands of hiss, each swelling on its own
    const nodes = [];
    for (const [f, q, v, rate] of [[650, 0.7, 0.06, 0.23], [1400, 0.9, 0.035, 0.31], [2900, 1.2, 0.015, 0.47]]) {
      const s = R.c.createBufferSource(), b = filter(R, "bandpass", f, q), g = R.c.createGain();
      const l = R.c.createOscillator(), lg = R.c.createGain();
      s.buffer = R.noise; s.loop = true; g.gain.value = v; l.frequency.value = rate; lg.gain.value = v * 0.45;
      s.connect(b); b.connect(g); g.connect(R.crowd); l.connect(lg); lg.connect(g.gain);
      s.start(R.c.currentTime, Math.random() * 1.9); l.start(R.c.currentTime);
      nodes.push(s, l);
    }
    return { stop: () => nodes.forEach((n) => { try { n.stop(); } catch (e) { /* stopped already */ } }) };
  }
  function syncCrowd() {
    if (!X) return;
    const on = crowdLive(), g = X.crowd.gain, now = c.currentTime;
    if (on && !bed) bed = murmur(X);
    g.cancelScheduledValues(now);
    g.setTargetAtTime(on ? 1 : 0, now, on ? 0.5 : 0.3);
    clearTimeout(bedTimer);
    if (!on && bed) bedTimer = setTimeout(() => { if (bed && !crowdLive()) { bed.stop(); bed = null; } }, 2500);
  }
  function crowd(on) { want.crowd = !!on; syncCrowd(); syncMusic(); }

  // the tunes: notes go out a little ahead of time, a few at a time
  function syncMusic() {
    if (!X) return;
    const track = want.preview || (prefs.music ? want.track : null);
    if (!track || !SONGS[track] || !prefs.on || document.hidden || c.state !== "running") { musicOff(); return; }
    if (!mus || mus.name !== track) musicOn(track);
    const lvl = want.preview ? 1 : want.show ? 0.3 : want.crowd ? 0.45 : 1;
    X.mus.gain.cancelScheduledValues(c.currentTime);
    X.mus.gain.setTargetAtTime(MUSIC * lvl, c.currentTime, 0.3);
  }
  function musicOn(name) {
    musicOff();
    const out = c.createGain();
    out.gain.value = 0; out.gain.setTargetAtTime(1, c.currentTime, 0.15); out.connect(X.mus);
    mus = { name, S: SONGS[name], out, step: 0, next: c.currentTime + 0.1, timer: setInterval(pump, 30) };
    pump();
  }
  function pump() {
    if (!mus || !c || c.state !== "running") return;
    const now = c.currentTime;
    if (mus.next < now - 0.25) mus.next = now + 0.05;             // the phone slept: carry on from here
    while (mus.next < now + 0.2) {
      events(X, mus.out, mus.S, mus.step, mus.next);
      mus.next += mus.S.dt;
      mus.step = (mus.step + 1) % mus.S.len;
    }
  }
  function musicOff() {
    if (!mus) return;
    clearInterval(mus.timer);
    const o = mus.out;
    mus = null;
    if (c) { o.gain.cancelScheduledValues(c.currentTime); o.gain.setTargetAtTime(0, c.currentTime, 0.08); }
    setTimeout(() => { try { o.disconnect(); } catch (e) { /* gone */ } }, 1000);
  }

  // ------------------------------------------------------------------------------------------ the court
  // court.js (shared with the website, where nothing is listening) calls window.tcSfx(event, info).
  function scored(o) {                      // a possession's result
    const x = typeof o.x === "number" ? o.x : 160, k = o.kind, big = o.pts >= 30;
    if (k === "dunk") { play("slam", { x }); play("roar", { at: 0.1 }); }
    else if (k === "three") { play("swish", { x }); play("three", { at: 0.08 }); play(big ? "roar" : "cheer", { at: 0.12 }); }
    else if (k === "layup") { play("glass", { x }); play("swish", { x, at: 0.03, v: 0.8 }); play("cheer", { at: 0.12, v: 0.7 }); }
    else if (k === "freethrow") { play("swish", { x, v: 0.7 }); play("cheer", { at: 0.12, v: 0.5, d: 0.9 }); }
    else if (k === "brick") play("aww");
    else if (k === "turnover") { play("squeak", { x }); play("ooh", { at: 0.1 }); }
    else if (k === "steal") { play("squeak", { x }); play("whoosh", { at: 0.05 }); play("cheer", { at: 0.15, v: 0.7 }); }
    else if (k === "block") { play("slap", { x }); play("roar", { at: 0.08, v: 0.8 }); }
    else if (k === "board") { play("catch", { x }); play("cheer", { at: 0.1, v: 0.5 }); }
    else if (k === "adjust") play("adjust");
    else if (o.pts > 0) { play("swish", { x }); play(big ? "roar" : "cheer", { at: 0.12, v: big ? 1 : 0.8 }); }   // jumpers, putbacks, assists
    if (o.lit) play("fire", { at: 0.35 });                         // three straight: on fire
    if (o.lead) play("organ", { at: 0.6 });                        // a new lead
  }
  const COURT = {
    play: scored,
    bounce: (o) => play("bounce", { x: o.x, v: o.v }),
    clank: (o) => play("clank", { x: o.x }),
    tip: () => play("whistle"),
    day: () => play("day"),
    final: () => { play("buzzer"); play("roar", { at: 1.05, v: 0.8 }); },
    replay: () => play("rewind"),
    skip: () => play("skip"),
  };
  function court(name, o) {
    o = o || {};
    if (name === "crowd") { crowd(o.on); return; }
    if (want.show || !COURT[name]) return;                        // a recap is playing over the court
    COURT[name](o);
  }

  // ------------------------------------------------------------------------------------------ the sound test
  const TESTS = [
    ["Tip-off theme", "theme"], ["Pro shop theme", "shop"],
    ["Dribble", () => [0, 0.34, 0.68].forEach((at) => play("bounce", { at, v: 0.8 }))],
    ["Swish", () => scored({ kind: "jumper", pts: 12 })], ["Layup", () => scored({ kind: "layup", pts: 10 })],
    ["Three", () => scored({ kind: "three", pts: 18 })], ["Slam dunk", () => scored({ kind: "dunk", pts: 20 })],
    ["Free throw", () => scored({ kind: "freethrow", pts: 4 })],
    ["Clank", () => { play("clank"); play("aww", { at: 0.4 }); }], ["Rejected", () => scored({ kind: "block", pts: 6 })],
    ["Steal", () => scored({ kind: "steal", pts: 5 })], ["Sneakers", () => play("squeak")], ["Whistle", () => play("whistle")],
    ["Buzzer", () => play("buzzer")], ["Crowd", () => play("roar")], ["Organ", () => play("organ")],
    ["On fire", () => play("fire")], ["Rain cloud", () => play("rain")], ["Storm", () => play("thunder")],
    ["Coin", () => play("coin")], ["Cha-ching", () => play("buy")], ["Try it on", () => play("equip")], ["Shuffle", () => play("dice")], ["Snapshot", () => play("snap")],
    ["Recap", () => play("jingle")], ["Win", () => play("win")], ["Loss", () => play("loss")], ["Tie", () => play("tie")],
    ["Trade", () => play("trade")], ["Level up", () => play("levelup")], ["Achievement", () => play("unlock")],
  ];

  // ------------------------------------------------------------------------------------------ the checks
  // A sound (or a tune, or the murmur) played into an offline context: its loudest moment, its loudness and
  // how long it rings. The tests and the browser checks use it; the app never does.
  async function check(name, secs) {
    if (!OAC) return null;
    const sr = 22050, len = Math.ceil(sr * (secs || 3)), oc = new OAC(1, len, sr), R = rig(oc, oc.destination);
    if (SONGS[name]) {
      const S = SONGS[name], out = oc.createGain();
      out.connect(R.mus);
      for (let i = 0, t = 0.01; t < (secs || 3) - 0.2; i++, t += S.dt) events(R, out, S, i % S.len, t);
    } else if (name === "murmur") { R.crowd.gain.value = 1; murmur(R); }
    else if (FX[name]) voice(R, name, 0.01, {}, R.fx);
    else return null;
    const d = (await oc.startRendering()).getChannelData(0);
    let peak = 0, sum = 0, lastLoud = 0, nan = false;
    for (let i = 0; i < d.length; i++) {
      const a = Math.abs(d[i]);
      if (a !== a) nan = true;
      if (a > peak) peak = a;
      sum += d[i] * d[i];
      if (a > 0.002) lastLoud = i;
    }
    return { name, peak: +peak.toFixed(3), rms: +Math.sqrt(sum / Math.max(1, lastLoud)).toFixed(4), secs: +(lastLoud / sr).toFixed(2), nan };
  }

  // ------------------------------------------------------------------------------------------ for the app
  window.TCSound = {
    supported: !!AC,
    play,
    stop,
    music(track) { want.track = track || null; syncMusic(); },
    show(on) { want.show = !!on; stop("show"); syncCrowd(); syncMusic(); },   // a recap or trade over the page
    prefs: () => ({ on: prefs.on, music: prefs.music }),
    set(k, v) {
      if (k !== "on" && k !== "music") return;
      prefs[k] = !!v;
      save();
      if (k === "on" && prefs.on) { wake(); play("on"); }
      apply();
    },
    tests: TESTS.map((x) => x[0]),
    test(i) {                               // a sound test entry; a tune plays until it's pressed again
      const e = TESTS[i];
      if (!e || !prefs.on) return false;
      if (typeof e[1] === "string") { want.preview = want.preview === e[1] ? null : e[1]; syncMusic(); return want.preview === e[1]; }
      want.preview = null; syncMusic();
      e[1]();
      return false;
    },
    preview(track) { want.preview = track || null; syncMusic(); },
    state: () => (c ? c.state : "off"),
    track: () => (mus ? mus.name : null),     // the tune playing now
    recent,
    fx: Object.keys(FX),
    court: Object.keys(COURT).concat(["crowd"]),
    songs: Object.fromEntries(Object.entries(SONGS).map(([k, S]) => [k, { steps: S.len, secs: +(S.len * S.dt).toFixed(2), bad: S.bad }])),
    check,
  };
  window.tcSfx = court;
})();
