/* The Matchup tab's live court (ui/livecourt.py builds the card, playbyplay.py the plays).

   The week's head-to-head played as a game of basketball on a 320 x 180 canvas. Every possession is one
   player's game or, while NBA games are on, his new points since the app last looked; his fantasy points are
   the basket, so the score on the board is the matchup's real score.

   House rules for this file:
   - Streamlit's sanitizer drops a script that has "<" followed by a letter, a digit, "_", "/" or "!", so every
     comparison is written with spaces ("a < b") and no string holds markup. A test checks this.
   - What a court shows comes from its data-court attribute (JSON). Text reaches the page only through
     textContent.
   - The script runs again whenever Streamlit redraws the card (new live points): window.__tcCourts remembers
     what each court has already shown, so a redraw plays only the new possessions. */
(() => {
  "use strict";
  const SPR = __SPRITES__;
  const W = 320, H = 180;
  const INK = SPR.ink;
  const FLOOR = 86, FAR = 92, NEAR = 176, MID = 134;   // floor top; far and near sidelines; the hoops' depth
  const LANE = 143, BACK = 121, FRONT = 162;          // where players run: the ball's lane, behind it, in front
  const BL = 8, BR = 312;                              // baselines
  const RIM = [26, 294], RIM_Y = 80;                   // rim centres (left, right) and their height on screen
  const DIR = [1, -1];                                 // team 0 attacks the right hoop, team 1 the left one
  const LED_Y = 71, LED_H = 13, AMBER = "#ffb000";
  const D3 = 86, DJ = 52, DFT = 43, DTOP = 106;        // distances from the rim: three, jumper, line, top of key
  const REG = window.__tcCourts || (window.__tcCourts = {});
  const REDUCE = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const WORD = { dunk: "SLAM DUNK", three: "THREE", jumper: "SWISH", layup: "LAYUP", putback: "PUTBACK",
                 freethrow: "FREE THROW", brick: "CLANK", turnover: "TURNOVER", block: "REJECTED", steal: "STEAL",
                 board: "REBOUND", dime: "ASSIST", adjust: "STAT CHANGE" };
  const sfx = (name, o) => {                           // the phone app's sound (mobile/sound.js); nothing listens on the website
    const f = window.tcSfx;
    if (typeof f === "function") { try { f(name, o || {}); } catch (e) { /* a sound is never worth a broken court */ } }
  };

  // ------------------------------------------------------------------------------------------ helpers
  const lerp = (a, b, p) => a + (b - a) * p;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const ease = (p) => p * p * (3 - 2 * p);
  const fmt = (v) => { const r = Math.round(v * 10) / 10; return Number.isInteger(r) ? String(r) : r.toFixed(1); };
  const signed = (v) => (v >= 0 ? "+" : "-") + fmt(Math.abs(v));
  function hash(n) {
    let x = Math.imul(n | 0, 0x9e3779b1);
    x ^= x >>> 15; x = Math.imul(x, 0x85ebca6b); x ^= x >>> 13;
    return x >>> 0;
  }
  function rgb(c) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(c).trim());
    if (!m) return [128, 128, 128];
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function mix(a, b, t) {
    const x = rgb(a), y = rgb(b);
    return "rgb(" + x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(",") + ")";
  }
  function canvas(w, h) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, w); c.height = Math.max(1, h);
    const g = c.getContext("2d");
    g.imageSmoothingEnabled = false;
    return [c, g];
  }
  function sideColors() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n, d) => (cs.getPropertyValue(n) || "").trim() || d;
    return [[v("--tc-p1", "#f2a600"), v("--tc-p1d", "#b97f00")], [v("--tc-p2", "#ee7fac"), v("--tc-p2d", "#c25c88")]];
  }
  function plotEllipse(g, cx, cy, rx, ry, a0, a1, dash) {
    const seen = new Set(), n = Math.ceil(Math.max(rx, ry) * 8);
    for (let i = 0; i <= n; i++) {
      const a = lerp(a0, a1, i / n), x = Math.round(cx + rx * Math.cos(a)), y = Math.round(cy + ry * Math.sin(a));
      const k = x + "," + y;
      if (seen.has(k)) continue;
      seen.add(k);
      if (dash && (seen.size % 4) > 1) continue;
      g.fillRect(x, y, 1, 1);
    }
  }

  // ------------------------------------------------------------------------------------------ the pixel font
  const textCache = new Map();
  const clean = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
  function textW(s) {
    let w = 0;
    for (const ch of s) { const g = SPR.glyphs[ch]; w += (g ? g[0].length : 3) + 1; }
    return Math.max(0, w - 1);
  }
  function textImg(str, color, outline) {
    const s = clean(str), key = s + "|" + color + "|" + (outline || "");
    let c = textCache.get(key);
    if (c) return c;
    if (textCache.size > 400) textCache.clear();
    const pad = outline ? 1 : 0;
    const made = canvas(textW(s) + pad * 2, 7 + pad * 2), g = made[1];
    c = made[0];
    const plot = (col, ox, oy) => {
      g.fillStyle = col;
      let x = pad;
      for (const ch of s) {
        const gl = SPR.glyphs[ch];
        if (!gl) { x += 4; continue; }
        for (let r = 0; r < gl.length; r++) {
          for (let q = 0; q < gl[r].length; q++) if (gl[r][q] === "#") g.fillRect(x + q + ox, pad + r + oy, 1, 1);
        }
        x += gl[0].length + 1;
      }
    };
    if (outline) for (const [ox, oy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]]) plot(outline, ox, oy);
    plot(color, 0, 0);
    textCache.set(key, c);
    return c;
  }
  function text(g, s, x, y, color, scale, outline, align) {
    const c = textImg(s, color, outline), w = c.width * scale;
    let left = align === "center" ? x - w / 2 : align === "right" ? x - w : x;
    if (align === "center") left = clamp(left, 1, W - w - 1);
    g.drawImage(c, Math.round(left), Math.round(y), w, c.height * scale);
  }

  // ------------------------------------------------------------------------------------------ the players
  function mixHex(a, b, k) {                     // two #rrggbb colours mixed, k of the way to b (a beard's stubble)
    const c = (h, i) => parseInt(h.slice(1 + 2 * i, 3 + 2 * i), 16) || 0;
    return "#" + [0, 1, 2].map((i) => Math.round(c(a, i) * (1 - k) + c(b, i) * k).toString(16).padStart(2, "0")).join("");
  }
  function overlay(g, layer) {
    if (!layer) return;
    for (const k in layer) {
      const y = +k, row = layer[k];
      for (let x = 0; x < row.length; x++) if (row[x] !== ".") g[y][x] = row[x];
    }
  }
  function grid(look, arms, legs, face) {
    const g = SPR.base.map((r) => r.split(""));
    overlay(g, SPR.legs[legs]);
    overlay(g, SPR.hair[look[0]]);
    overlay(g, SPR.faces[face]);
    if (look[5]) overlay(g, SPR.beards[look[5]]);              // a beard from the phone app's Locker
    if (look[3]) overlay(g, SPR.shades);
    overlay(g, SPR.arms[arms]);
    const num = String(look[4] || ""), xs = SPR.numx[String(num.length)];
    if (xs) {
      for (let i = 0; i < num.length; i++) {
        const d = SPR.digits[num[i]];
        if (!d) continue;
        d.split("/").forEach((row, dy) => {
          for (let dx = 0; dx < row.length; dx++) if (row[dx] === "#") g[16 + dy][xs[i] + dx] = "T";
        });
      }
    }
    return g;
  }

  // ------------------------------------------------------------------------------------------ the court
  const toPlay = (p) => ({ id: p[0], day: p[1], team: p[2], who: p[3], no: p[4], pts: +p[5] || 0, line: p[6],
                           kind: p[7], live: !!p[8] });

  class Court {
    constructor(root) {
      this.root = root;
      const D = (this.data = JSON.parse(root.getAttribute("data-court") || "null"));
      if (!D || !Array.isArray(D.plays)) throw new Error("no court data");
      this.plays = D.plays.map(toPlay);
      this.days = D.days || [];
      this.cv = root.querySelector("canvas");
      this.g = this.cv.getContext("2d");
      this.g.imageSmoothingEnabled = false;
      this.ptsEl = [root.querySelector("[data-s='0']"), root.querySelector("[data-s='1']")];
      this.dayEl = root.querySelector(".tc-lc-day");
      this.tickEl = root.querySelector(".tc-lc-ticker");
      this.sprites = new Map();
      this.col = sideColors();
      this.colKey = JSON.stringify(this.col);
      this.wall = 0;        // real time on screen (ms)
      this.st = 0;          // game time (ms): runs faster in a replay
      this.build();
      this.act = [0, 1, 2, 3].map((i) => ({ team: i >> 1, look: (D.teams[i >> 1].looks[i & 1] || [0, 0, 0, 0, ""]).slice(),
                                            x: 160, y: LANE, z: 0, how: "stand", pose: null, face: "ready",
                                            facing: DIR[i >> 1], moving: false }));
      this.resetScene();
      this.mem = REG[D.key] || (REG[D.key] = { done: [] });
      let k = 0;
      while (k < this.plays.length && k < this.mem.done.length && this.mem.done[k] === this.plays[k].id) k++;
      if (k > 0 || REDUCE) this.applyInstant(REDUCE ? this.plays.length : k);
      this.items = this.buildItems(this.cursor);
      this.running = !REDUCE;
      this.controls();
      if (REDUCE) { this.advance(60000); this.draw(); }
      this.loop();
    }

    // ---------------------------------------------------------------------- set-up
    build() {
      this.ballImg = SPR.ball.map((rows) => {
        const [c, g] = canvas(rows[0].length, rows.length);
        rows.forEach((row, y) => { for (let x = 0; x < row.length; x++) { const col = SPR.colors[row[x]]; if (col) { g.fillStyle = col; g.fillRect(x, y, 1, 1); } } });
        return c;
      });
      this.fireImg = SPR.fire.map((rows) => {
        const [c, g] = canvas(rows[0].length * 2, rows.length * 2);
        rows.forEach((row, y) => { for (let x = 0; x < row.length; x++) { const col = SPR.fireColors[row[x]]; if (col) { g.fillStyle = col; g.fillRect(x * 2, y * 2, 2, 2); } } });
        return c;
      });
      this.fans = [];
      [12, 25, 38, 51].forEach((y, r) => {
        for (let x = (r % 2) * 5 - 3; x < W; x += 10) {
          const h = hash(x * 131 + r * 977 + 7);
          this.fans.push({ x, y, side: x + 3 < W / 2 ? 0 : 1, fan: h % 10 < 7, dark: (h >>> 4) % 3 === 0,
                           skin: SPR.skins[(h >>> 6) % SPR.skins.length][0],
                           hair: SPR.hairColors[(h >>> 9) % SPR.hairColors.length], phase: (h >>> 12) % 19,
                           grey: ["#4b4470", "#6d6596", "#3a3358"][(h >>> 15) % 3] });
        }
      });
      this.arena = this.buildArena();
      this.floor = this.buildFloor();
      const [lc, lg] = canvas(W, LED_H);
      lg.fillStyle = "#0d0b14"; lg.fillRect(0, 0, W, LED_H);
      lg.fillStyle = "#2a1d07";
      for (let y = 3; y < 10; y++) for (let x = (y % 2); x < W; x += 2) lg.fillRect(x, y, 1, 1);
      lg.fillStyle = "#3d3466"; lg.fillRect(0, 0, W, 1); lg.fillRect(0, LED_H - 1, W, 1);
      this.ledBg = lc;
    }

    buildArena() {
      const [c, g] = canvas(W, FLOOR);
      const steps = ["#0b0718", "#100b21", "#150f2a", "#1a1333", "#1f173c", "#241b45"];
      steps.forEach((col, i) => { g.fillStyle = col; g.fillRect(0, i * 11, W, 11); });
      g.fillStyle = "#2b2545"; g.fillRect(0, 2, W, 2);
      for (let x = 7; x < W; x += 21) {
        g.fillStyle = "rgba(255, 243, 176, .08)"; g.fillRect(x - 4, 5, 11, 7);
        g.fillStyle = "#fff3b0"; g.fillRect(x, 4, 3, 2);
      }
      g.fillStyle = "#120d24"; g.fillRect(0, 63, W, 8);
      g.fillStyle = "#3d3466"; g.fillRect(0, 63, W, 1);
      return c;
    }

    buildFloor() {
      const [c, g] = canvas(W, H);
      const wood = "#d8a066", c0 = this.col[0][0], c1 = this.col[1][0];
      for (let y = FLOOR; y < H; y++) {
        g.fillStyle = Math.floor((y - FLOOR) / 3) % 2 ? "#d39b5f" : "#dca76b";
        g.fillRect(0, y, W, 1);
      }
      g.fillStyle = "#bd844c";
      for (let s = 0; FLOOR + s * 3 < H; s++) for (let x = (s * 37) % 47; x < W; x += 47) g.fillRect(x, FLOOR + s * 3, 1, 3);
      g.fillStyle = "rgba(40, 20, 10, .18)"; g.fillRect(0, FLOOR, W, 8);
      g.fillStyle = "rgba(90, 40, 20, .30)";
      g.fillRect(0, FLOOR, W, FAR - FLOOR); g.fillRect(0, NEAR + 1, W, H - NEAR - 1);
      g.fillRect(0, FAR, BL, NEAR - FAR + 1); g.fillRect(BR + 1, FAR, W - BR - 1, NEAR - FAR + 1);
      // the keys in each team's colour: team 0 defends the left one
      g.fillStyle = mix(wood, c0, 0.55); g.fillRect(BL + 1, MID - 12, 60, 25);
      g.fillStyle = mix(wood, c1, 0.55); g.fillRect(BR - 60, MID - 12, 60, 25);
      for (let y = -9; y <= 9; y++) {             // centre circle, half each
        const half = Math.round(18 * Math.sqrt(1 - (y / 10) * (y / 10)));
        g.fillStyle = mix(wood, c0, 0.35); g.fillRect(160 - half, MID + y, half, 1);
        g.fillStyle = mix(wood, c1, 0.35); g.fillRect(161, MID + y, half, 1);
      }
      g.fillStyle = "#f4efe1";
      g.fillRect(BL, FAR, BR - BL + 1, 1); g.fillRect(BL, NEAR, BR - BL + 1, 1);
      g.fillRect(BL, FAR, 1, NEAR - FAR + 1); g.fillRect(BR, FAR, 1, NEAR - FAR + 1);
      g.fillRect(160, FAR, 1, NEAR - FAR + 1);
      plotEllipse(g, 160, MID, 19, 10, 0, Math.PI * 2);
      for (const side of [0, 1]) {
        const m = (x) => (side === 0 ? x : W - x), cx = RIM[side];
        const kx = Math.min(m(BL), m(BL + 61));
        g.fillRect(kx, MID - 13, 62, 1); g.fillRect(kx, MID + 13, 62, 1); g.fillRect(m(BL + 61), MID - 13, 1, 27);
        plotEllipse(g, m(BL + 61), MID, 19, 10, side === 0 ? -Math.PI / 2 : Math.PI / 2, side === 0 ? Math.PI / 2 : Math.PI * 1.5);
        plotEllipse(g, m(BL + 61), MID, 19, 10, side === 0 ? Math.PI / 2 : -Math.PI / 2, side === 0 ? Math.PI * 1.5 : Math.PI / 2, true);
        const a = Math.asin(37 / 40), xe = Math.round(77 * Math.cos(a));
        const x0 = side === 0 ? BL : cx - xe, x1 = side === 0 ? cx + xe : BR;
        g.fillRect(x0, MID - 37, x1 - x0 + 1, 1); g.fillRect(x0, MID + 37, x1 - x0 + 1, 1);
        if (side === 0) plotEllipse(g, cx, MID, 77, 40, -a, a); else plotEllipse(g, cx, MID, 77, 40, Math.PI - a, Math.PI + a);
        if (side === 0) plotEllipse(g, cx, MID, 13, 7, -Math.PI / 2, Math.PI / 2); else plotEllipse(g, cx, MID, 13, 7, Math.PI / 2, Math.PI * 1.5);
      }
      for (const side of [0, 1]) this.hoopFrame(g, side);
      return c;
    }

    hoopFrame(g, side) {      // the stanchion, its arm and the backboard (seen edge on)
      const box = (x, y, w, h, col) => { g.fillStyle = col; g.fillRect(side === 0 ? x : W - x - w, y, w, h); };
      box(0, MID - 13, 10, 17, INK);
      box(0, MID - 12, 9, 15, "#2b2545");
      box(1, MID - 11, 7, 2, "#4a4278");
      box(3, 59, 4, MID - 72, INK);
      box(4, 60, 2, MID - 73, "#9aa0b4");
      box(4, 60, 1, MID - 73, "#c9cede");
      box(4, 58, 11, 4, INK);
      box(5, 59, 10, 2, "#9aa0b4");
      box(13, 52, 6, 33, INK);
      box(14, 53, 4, 31, "#f4efe1");
      box(15, 70, 2, 8, "#e8362c");
      box(18, RIM_Y - 1, 1, 3, "#b84a10");
    }

    resetScene() {
      this.sc = [0, 0];
      this.runs = [0, 0];
      this.fire = [false, false];
      this.cursor = 0;
      this.recent = [];
      this.steps = []; this.step = null; this.tweens = []; this.timers = [];
      this.floaters = []; this.pops = []; this.banner = null; this.trail = [];
      this.netT = [-9999, -9999]; this.rimT = [-9999, -9999]; this.clankT = [-9999, -9999];
      this.cheer = null; this.flashT = -9999; this.shake = 0;
      this.idling = false; this.idleMode = ""; this.mode = "replay";
      this.led = { base: this.scoreLine(), flash: "", flashT: -9999, s0: 0, for: "" };
      this.ledAlt = 0;
      this.hudDay = "";
      this.ball = { x: 160, y: MID - 30, fy: MID, mode: "air", owner: null };
      const f = this.formation();
      for (const [a, x, y] of f) { a.x = x; a.y = y; a.z = 0; a.pose = null; a.face = "ready"; a.how = "stand"; a.moving = false; }
      for (let i = 0; i < 4; i++) this.act[i].look = (this.data.teams[i >> 1].looks[i & 1] || this.act[i].look).slice();
      this.paintScore(0); this.paintScore(1);
      this.renderTicker();
      this.dayLabel(null);
    }

    formation() {        // the centre circle, as for a jump ball
      return [[this.act[0], 152, MID + 3], [this.act[1], 118, BACK + 2], [this.act[2], 168, MID + 3], [this.act[3], 202, BACK + 2]];
    }

    controls() {
      const ctl = this.root.querySelector(".tc-lc-ctl");
      if (!ctl) return;
      ctl.classList.remove("tc-lc-off");
      const on = (act, fn) => { const b = ctl.querySelector("[data-act='" + act + "']"); if (b) b.addEventListener("click", fn); };
      on("replay", () => { sfx("replay"); this.replay(); });
      on("skip", () => { sfx("skip"); this.skip(); });
    }

    // ---------------------------------------------------------------------- the queue
    buildItems(from) {
      const out = [];
      let prev = from > 0 ? this.plays[from - 1].day : 0;
      for (let i = from; i < this.plays.length; i++) {
        const p = this.plays[i];
        if (p.day !== prev) { out.push({ intro: true, day: p.day, first: prev === 0, live: p.live }); prev = p.day; }
        out.push({ play: p });
      }
      const n = out.filter((x) => x.play && !x.play.live).length;
      this.replaySpeed = clamp(n / 9, 1.5, 3);
      return out;
    }

    applyInstant(n) {
      for (let i = this.cursor; i < n; i++) {
        const p = this.plays[i];
        this.sc[p.team] = Math.round((this.sc[p.team] + p.pts) * 100) / 100;
        this.streak(p);
        if (/^\d{1,2}$/.test(String(p.no || ""))) this.act[p.team * 2].look[4] = String(p.no);
        this.recent.unshift(p);
      }
      this.recent.length = Math.min(this.recent.length, 3);
      this.cursor = Math.max(this.cursor, n);
      this.mem.done = this.plays.slice(0, this.cursor).map((p) => p.id);
      this.paintScore(0); this.paintScore(1);
      this.renderTicker();
      this.led.base = this.scoreLine();
    }

    streak(p) {          // three scores in a row without an answer: on fire, until the other team scores
      if (p.pts <= 0) return false;
      const t = p.team;
      this.runs[t] += 1; this.runs[1 - t] = 0;
      this.fire[1 - t] = false;
      if (this.runs[t] >= 3 && !this.fire[t]) { this.fire[t] = true; return true; }
      return false;
    }

    // The phone app hands a court its newer data instead of drawing a new card: the scene carries on and only
    // the possessions that are new join the queue. False when the data isn't a continuation of what this court
    // has (another matchup, or plays that changed): the caller then draws a new card.
    feed(D) {
      if (!D || !Array.isArray(D.plays) || D.key !== this.data.key || D.plays.length < this.plays.length) return false;
      if (this.plays.some((p, i) => p.id !== D.plays[i][0])) return false;
      const old = this.data, from = this.plays.length;
      this.data = D;
      this.days = D.days || this.days;
      if (D.plays.length > from) {
        this.plays.push(...D.plays.slice(from).map(toPlay));
        if (REDUCE) { this.applyInstant(this.plays.length); this.draw(); }
        else {
          const speed = this.items.length ? this.replaySpeed : null;
          this.items.push(...this.buildItems(from));
          if (speed) this.replaySpeed = speed;
          this.running = true;
        }
      } else if (this.idling && (old.more !== D.more || old.status !== D.status || old.dayNow !== D.dayNow)) {
        this.idling = false;          // the next frame picks the right way to wait (dribble, rest, final)
      }
      this.led.base = this.scoreLine();
      if (this.idling) this.dayLabel(D.dayNow || null);
      return true;
    }

    replay() {
      this.resetScene();
      this.mem.done = [];
      this.items = this.buildItems(0);
      this.running = true;
    }

    skip() {
      this.steps = []; this.step = null; this.tweens = []; this.timers = [];
      this.loud = true;                  // a skip to a final week still ends on the buzzer
      this.applyInstant(this.plays.length);
      this.items = [];
      for (const a of this.act) { a.pose = null; a.z = 0; a.face = "ready"; a.moving = false; }
      this.idling = false;
      if (REDUCE) { this.advance(60000); this.draw(); this.running = false; }
    }

    // ---------------------------------------------------------------------- the clock
    loop() {
      this.last = performance.now();
      this.visible = true;
      if ("IntersectionObserver" in window) {
        this.io = new IntersectionObserver((es) => { for (const e of es) this.visible = e.isIntersecting; });
        this.io.observe(this.cv);
      }
      const tick = (now) => {
        if (!this.root.isConnected) { if (this.io) this.io.disconnect(); this.hum(false); return; }
        const dt = Math.min(50, Math.max(0, now - this.last));
        this.last = now;
        if (now - (this.colAt || 0) > 1000) { this.colAt = now; if (this.checkColors() && !this.running) this.draw(); }
        if (this.running && this.visible && !document.hidden) {
          this.wall += dt;
          const waiting = this.items.filter((x) => x.play).length;
          const sp = this.idling ? 1 : this.mode === "live" ? Math.min(2.5, 1 + Math.max(0, waiting - 2) * 0.3) : this.replaySpeed;
          this.advance(dt * sp);
          this.draw();
          if (REDUCE && this.idling && !this.steps.length && !this.step) this.running = false;
        }
        this.hum(this.running && this.visible && !document.hidden && !this.idling);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }

    hum(on) {          // the crowd murmurs while a game plays on screen
      if (on !== !!this.humming) { this.humming = on; sfx("crowd", { on }); }
    }

    advance(ms) {
      let left = ms, guard = 0;
      while (left > 0 && guard++ < 400) {
        if (!this.step) {
          if (!this.steps.length && !this.next()) { this.st += left; this.runTweens(); this.idleTick(); return; }
          this.step = this.steps.shift();
          this.step.t = 0;
          if (this.step.start) this.step.start();
        }
        const s = this.step, use = Math.min(left, s.d - s.t);
        s.t += use; left -= use; this.st += use;
        this.runTweens();
        if (s.tick) s.tick(s.d > 0 ? s.t / s.d : 1);
        if (s.t >= s.d) { if (s.end) s.end(); this.step = null; }
      }
    }

    next() {            // the next possession (or day) into steps; false when there's nothing left but idling
      const it = this.items.shift();
      if (!it) {
        if (this.idling) return false;
        this.enterIdle();
        return this.steps.length > 0;
      }
      this.idling = false;
      if (it.intro) { this.mode = it.live ? "live" : "replay"; this.steps = this.dayIntro(it); }
      else { this.mode = it.play.live ? "live" : "replay"; this.steps = this.possession(it.play); }
      return true;
    }

    tw(a, to, d, delay) { this.tweens.push({ a, to, d: Math.max(1, d), t0: this.st + (delay || 0), from: null }); }
    later(ms, fn) { this.timers.push({ at: this.st + ms, fn }); }
    runTweens() {
      if (this.timers.length) {
        const due = this.timers.filter((t) => t.at <= this.st);
        this.timers = this.timers.filter((t) => t.at > this.st);
        due.forEach((t) => t.fn());
      }
      this.tweens = this.tweens.filter((w) => {
        if (this.st < w.t0) return true;
        if (!w.from) { w.from = {}; for (const k in w.to) w.from[k] = w.a[k]; }
        const p = clamp((this.st - w.t0) / w.d, 0, 1), e = ease(p);
        for (const k in w.to) w.a[k] = lerp(w.from[k], w.to[k], e);
        return p < 1;
      });
    }

    // ---------------------------------------------------------------------- steps
    call(fn) { return { d: 0, start: fn }; }
    wait(d) { return { d }; }
    roles(t) {
      return { t, o: this.act[t * 2], o2: this.act[t * 2 + 1], d: this.act[(1 - t) * 2], d2: this.act[(1 - t) * 2 + 1],
               hx: RIM[1 - t], dir: DIR[t], side: 1 - t };
    }
    spot(R, dist) { return R.hx - R.dir * dist; }

    move(d, list, extra) {   // list: [actor, x, y, how]; how: "drib" (has the ball), "run", "guard", "stand"
      let from = [];
      return {
        d,
        start: () => {
          from = list.map(([a]) => [a.x, a.y]);
          for (const [a, x, y, how] of list) {
            a.how = how || "run";
            a.moving = Math.abs(x - a.x) + Math.abs(y - a.y) > 2;
            if (a.how !== "guard" && Math.abs(x - a.x) > 1) a.facing = x > a.x ? 1 : -1;
            if (a.how === "drib") { this.ball.owner = a; this.ball.mode = "drib"; }
          }
          if (extra && extra.start) extra.start();
        },
        tick: (p) => {
          const e = ease(p);
          list.forEach(([a, x, y], i) => { a.x = lerp(from[i][0], x, e); a.y = lerp(from[i][1], y, e); });
          if (extra && extra.tick) extra.tick(p);
        },
        end: () => { for (const [a] of list) a.moving = false; if (extra && extra.end) extra.end(); },
      };
    }

    bring(R, h, other) {     // the ball handler brings it up; everyone finds a spot
      const x = this.spot(R, DTOP), d = clamp(Math.hypot(h.x - x, h.y - LANE) / 0.11, 420, 1500);
      return this.move(d, [[h, x, LANE, "drib"], [R.d, x + R.dir * 20, LANE + 2, "guard"],
                           [other, other === R.o ? this.spot(R, 16) : this.spot(R, 66), other === R.o ? LANE - 10 : BACK, "run"],
                           [R.d2, other === R.o ? this.spot(R, 10) : this.spot(R, 52), other === R.o ? LANE - 14 : BACK + 6, "guard"]]);
    }

    rise(a, d, z, to) {      // up for the shot: arms up, the ball over his head
      return { d, start: () => {
        a.pose = ["up", "jump"]; a.moving = false; a.how = "stand";
        this.ball.owner = a; this.ball.mode = "hold";
        this.tw(a, to ? { z, x: to[0], y: to[1] } : { z }, d);
      } };
    }

    flight(to, h, d, onStart) {   // the ball in the air to [x, y, floor y] with an arc of height h
      let x0, y0, f0;
      return {
        d,
        start: () => {
          const b = this.ball, s = b.owner;
          if (s && b.mode === "hold") {
            const land = Math.min(300, d * 0.6);
            this.tw(s, { z: 0 }, land);
            this.later(land, () => { s.pose = null; });
          }
          if (s) b.last = s;
          b.owner = null; b.mode = "air"; x0 = b.x; y0 = b.y; f0 = b.fy;
          if (onStart) onStart();
        },
        tick: (p) => {
          const b = this.ball;
          b.x = lerp(x0, to[0], p); b.y = lerp(y0, to[1], p) - h * 4 * p * (1 - p); b.fy = lerp(f0, to[2], p);
        },
      };
    }

    contest(a, delay) {      // the defender goes up late
      this.later(delay, () => {
        a.pose = ["up", "jump"];
        this.tw(a, { z: 7 }, 150);
        this.tw(a, { z: 0 }, 180, 150);
        this.later(340, () => { a.pose = null; a.z = 0; });
      });
    }

    swish(R, play, word) {
      return {
        d: 260,
        start: () => { this.netT[R.side] = this.wall; this.scored(play, word, R.hx, RIM_Y - 14); },
        tick: (p) => { const b = this.ball; b.mode = "air"; b.x = R.hx; b.y = lerp(RIM_Y - 3, RIM_Y + 13, p); b.fy = MID; },
      };
    }

    clank(R) {
      this.clankT[R.side] = this.wall;
      this.pops.push({ s: "CLANK!", x: R.hx - R.dir * 14, y: RIM_Y - 34, t0: this.wall, scale: 1 });
      sfx("clank", { x: R.hx });
    }

    celebrate(R, a, d) {     // the scorer jumps for joy while the ball bounces under the basket
      let y0, x0, was = 0;
      return {
        d: d || 700,
        start: () => { a.face = "grin"; R.d.face = "sad"; a.how = "stand"; x0 = this.ball.x; y0 = this.ball.y; this.ball.owner = null; this.ball.mode = "air"; was = 0; },
        tick: (p) => {
          a.z = Math.abs(Math.sin(p * Math.PI * 2)) * 6;
          a.pose = ["v", a.z > 1 ? "jump" : "stand"];
          const b = this.ball, fl = MID - 4;
          b.x = lerp(x0, R.hx - R.dir * 14, p); b.fy = MID;
          if (p < 0.25) b.y = lerp(y0, fl, (p / 0.25) * (p / 0.25));
          else { const q = (p - 0.25) / 0.75; b.y = fl - Math.abs(Math.sin(q * Math.PI * 2)) * 13 * (1 - q); }
          if (was < 0.25 && p >= 0.25) sfx("bounce", { x: b.x, v: 0.45 });          // down from the net, and once more
          else if (was < 0.625 && p >= 0.625) sfx("bounce", { x: b.x, v: 0.22 });
          was = p;
        },
        end: () => { a.z = 0; a.pose = null; a.face = "ready"; R.d.face = "ready"; },
      };
    }

    possession(p) {
      const t = p.team, R = this.roles(t), S = [], k = p.kind;
      S.push(this.call(() => {
        if (/^\d{1,2}$/.test(String(p.no || ""))) R.o.look[4] = String(p.no);
        for (const a of this.act) { a.pose = null; a.z = 0; a.face = "ready"; }
        this.led.base = (p.no ? "#" + p.no + " " : "") + p.who;
        this.dayLabel(p.day);
      }));
      if (k === "adjust") {
        S.push(this.wait(350));
        S.push({ d: 900, start: () => this.scored(p, WORD.adjust, 160, 100) });
        return S;
      }
      if (k === "block" || k === "steal" || k === "board") return S.concat(this.defense(p));
      const putback = k === "putback";
      S.push(this.bring(R, putback ? R.o2 : R.o, putback ? R.o : R.o2));
      const swishAt = (word, d) => [this.swish(R, p, word), this.celebrate(R, R.o, d)];
      if (k === "three") {
        const x = this.spot(R, D3);
        S.push(this.move(380, [[R.o, x, LANE, "drib"], [R.d, x + R.dir * 18, LANE + 2, "guard"]]));
        S.push(this.rise(R.o, 220, 10));
        S.push(this.flight([R.hx, RIM_Y - 3, MID], 48, 920, () => this.contest(R.d, 140)));
        S.push(...swishAt(p.pts >= 30 ? "FROM DOWNTOWN" : WORD.three));
      } else if (k === "dunk") {
        const x = this.spot(R, 46);
        S.push(this.move(540, [[R.o, x, LANE - 2, "drib"], [R.d, x + R.dir * 12, LANE + 4, "guard"]]));
        S.push({ d: 380, start: () => {
          R.o.pose = ["up", "tuck"]; R.o.face = "wow"; R.o.how = "stand";
          this.ball.owner = R.o; this.ball.mode = "hold";
          this.tw(R.o, { z: 24, x: this.spot(R, 5), y: MID + 1 }, 380);
        } });
        S.push({ d: 130, start: () => { this.ball.owner = null; this.ball.mode = "air"; },
                 tick: (q) => { const b = this.ball; b.x = R.hx; b.y = lerp(RIM_Y - 10, RIM_Y + 4, q); b.fy = MID; } });
        S.push({ d: 420, start: () => {
          this.netT[R.side] = this.wall; this.rimT[R.side] = this.wall; this.shake = 4; this.flashT = this.wall;
          R.o.z = 21;
          this.pops.push({ s: "SLAM!", x: R.hx - R.dir * 84, y: 26, t0: this.wall, scale: 3, shake: true });
          this.scored(p, WORD.dunk, R.hx, RIM_Y - 16);
        }, tick: (q) => { const b = this.ball; b.y = lerp(RIM_Y + 4, RIM_Y + 14, Math.min(1, q * 2)); } });
        S.push({ d: 260, start: () => { R.o.pose = ["up", "jump"]; this.tw(R.o, { z: 0 }, 260); } });
        S.push(this.celebrate(R, R.o, 760));
      } else if (k === "layup") {
        const x = this.spot(R, 24);
        S.push(this.move(600, [[R.o, x, LANE - 3, "drib"], [R.d, x + R.dir * 8, LANE + 5, "guard"]]));
        S.push(this.rise(R.o, 300, 15, [this.spot(R, 10), MID + 2]));
        S.push(this.flight([R.hx, RIM_Y - 3, MID], 8, 260));
        S.push(...swishAt(WORD.layup, 600));
      } else if (k === "putback") {
        const x = this.spot(R, DJ + 6);
        S.push(this.move(420, [[R.o2, x, LANE, "drib"], [R.d2, x + R.dir * 14, LANE + 3, "guard"],
                               [R.o, this.spot(R, 14), LANE - 10, "run"], [R.d, this.spot(R, 8), LANE - 6, "guard"]]));
        S.push(this.rise(R.o2, 200, 9));
        S.push(this.flight([R.hx - R.dir * 6, RIM_Y - 2, MID], 26, 600));
        let bx, by;
        S.push({ d: 340, start: () => {
          this.clank(R); bx = this.ball.x; by = this.ball.y;
          R.o.pose = ["up", "jump"]; R.o.how = "stand";
          this.tw(R.o, { z: 17, x: this.spot(R, 10), y: MID + 2 }, 340);
        }, tick: (q) => { const b = this.ball; b.x = lerp(bx, R.hx - R.dir * 9, q); b.y = lerp(by, RIM_Y - 14, q) - 12 * 4 * q * (1 - q); b.fy = MID; } });
        S.push(this.flight([R.hx, RIM_Y - 3, MID], 4, 180, () => { this.tw(R.o, { z: 0 }, 260); this.later(260, () => { R.o.pose = null; }); }));
        S.push(...swishAt(WORD.putback, 600));
      } else if (k === "freethrow") {
        const x = this.spot(R, DFT);
        S.push(this.move(520, [[R.o, x, LANE, "drib"], [R.d, this.spot(R, 24), BACK + 4, "run"],
                               [R.o2, this.spot(R, 30), FRONT - 6, "run"], [R.d2, this.spot(R, 20), FRONT - 4, "run"]]));
        S.push({ d: 520, start: () => { R.d.how = R.o2.how = R.d2.how = "stand"; R.o.facing = R.dir;
                                         this.pops.push({ s: "AT THE LINE", x: x - R.dir * 30, y: 30, t0: this.wall, scale: 2 }); } });
        S.push({ d: 170, start: () => { R.o.pose = ["up", "stand"]; R.o.how = "stand"; this.ball.owner = R.o; this.ball.mode = "hold"; } });
        S.push(this.flight([R.hx, RIM_Y - 3, MID], 22, 620));
        S.push(...swishAt(WORD.freethrow, 520));
      } else if (k === "brick") {
        const x = this.spot(R, DJ + 4);
        S.push(this.move(480, [[R.o, x, LANE, "drib"], [R.d, x + R.dir * 15, LANE + 2, "guard"]]));
        S.push(this.rise(R.o, 200, 8));
        S.push(this.flight([R.hx - R.dir * 6, RIM_Y - 2, MID], 26, 620, () => this.contest(R.d, 120)));
        let bx, by, was = 0;
        S.push({ d: 640, start: () => { this.clank(R); bx = this.ball.x; by = this.ball.y; was = 0; R.o.face = "sad"; this.scored(p, WORD.brick, R.hx - R.dir * 6, RIM_Y - 14); },
                 tick: (q) => { const b = this.ball, tx = this.spot(R, 46);
                   b.x = lerp(bx, tx, q); b.fy = lerp(MID, LANE, q);
                   b.y = q < 0.6 ? lerp(by, LANE - 4, q / 0.6) - 30 * 4 * (q / 0.6) * (1 - q / 0.6)
                                 : LANE - 4 - Math.abs(Math.sin(((q - 0.6) / 0.4) * Math.PI)) * 8;
                   if (was < 0.6 && q >= 0.6) sfx("bounce", { x: b.x, v: 0.4 });
                   was = q; } });
        S.push(this.move(380, [[R.d, this.spot(R, 46), LANE, "run"]], { end: () => { this.ball.owner = R.d; this.ball.mode = "drib"; R.d.how = "drib"; R.d.facing = -R.dir; } }));
        S.push({ d: 420, end: () => { R.o.face = "ready"; } });
      } else if (k === "turnover") {
        const x = this.spot(R, DTOP - 30);
        S.push(this.move(360, [[R.o, x, LANE, "drib"], [R.d, x + R.dir * 14, LANE + 2, "guard"]]));
        S.push({ d: 220, start: () => { R.d.pose = ["out", "run1"]; this.tw(R.d, { x: R.o.x + R.dir * 3, y: LANE + 1 }, 220); } });
        S.push({ d: 0, start: () => {
          this.ball.owner = R.d; this.ball.mode = "drib"; R.d.how = "drib"; R.d.pose = null; R.d.facing = -R.dir;
          R.o.how = "stand"; R.o.face = "sad";
          this.pops.push({ s: "STOLEN!", x: R.o.x + R.dir * 40, y: 30, t0: this.wall, scale: 2 });
          this.scored(p, WORD.turnover, R.o.x, LANE - 46);
        } });
        S.push(this.move(700, [[R.d, this.spot(R, DTOP + 70), LANE, "drib"], [R.o, this.spot(R, DTOP + 40), LANE + 3, "run"]]));
        S.push(this.call(() => { R.o.face = "ready"; }));
      } else if (k === "dime") {
        const x = this.spot(R, 40);
        S.push(this.move(600, [[R.o, x, LANE + 6, "drib"], [R.d, x + R.dir * 10, LANE + 8, "guard"],
                               [R.o2, this.spot(R, 22), LANE - 12, "run"], [R.d2, this.spot(R, 32), LANE - 10, "guard"]]));
        let bx, by;
        S.push({ d: 260, start: () => { const b = this.ball; b.owner = null; b.mode = "air"; bx = b.x; by = b.y; R.o.how = "stand"; R.o.pose = ["out", "stand"]; },
                 tick: (q) => { const b = this.ball; b.x = lerp(bx, R.o2.x + R.dir * 6, q); b.y = lerp(by, R.o2.y - 20, q) - 6 * 4 * q * (1 - q); b.fy = lerp(LANE + 6, R.o2.y, q); },
                 end: () => { R.o.pose = null; this.ball.owner = R.o2; this.ball.mode = "hold"; } });
        S.push(this.rise(R.o2, 260, 15, [this.spot(R, 9), MID + 2]));
        S.push(this.flight([R.hx, RIM_Y - 3, MID], 6, 240));
        S.push(...swishAt(WORD.dime, 640));
      } else {        // jumper
        const x = this.spot(R, DJ);
        S.push(this.move(520, [[R.o, x, LANE, "drib"], [R.d, x + R.dir * 15, LANE + 2, "guard"]]));
        S.push(this.rise(R.o, 200, 9));
        S.push(this.flight([R.hx, RIM_Y - 3, MID], 28, 640, () => this.contest(R.d, 120)));
        S.push(...swishAt(WORD.jumper));
      }
      return S;
    }

    defense(p) {        // a block, a steal or a rebound: the other team has the ball, the play's player stops it
      const t = p.team, A = this.roles(1 - t), me = this.act[t * 2], S = [];
      S.push(this.bring(A, A.o, A.o2));
      if (p.kind === "steal") {
        const x = this.spot(A, DTOP - 26);
        S.push(this.move(320, [[A.o, x, LANE, "drib"], [me, x + A.dir * 12, LANE + 2, "guard"]]));
        S.push({ d: 200, start: () => { me.pose = ["out", "run1"]; this.tw(me, { x: A.o.x + A.dir * 3 }, 200); } });
        S.push({ d: 0, start: () => {
          this.ball.owner = me; this.ball.mode = "drib"; me.how = "drib"; me.pose = null; me.facing = DIR[t];
          A.o.how = "stand"; A.o.face = "sad";
          this.pops.push({ s: "STEAL!", x: me.x - A.dir * 40, y: 30, t0: this.wall, scale: 2 });
          this.scored(p, WORD.steal, me.x, LANE - 46);
        } });
        S.push(this.move(760, [[me, this.spot(A, DTOP + 84), LANE, "drib"], [A.o, this.spot(A, DTOP + 52), LANE + 3, "run"]]));
        S.push(this.call(() => { A.o.face = "ready"; }));
      } else if (p.kind === "block") {
        const x = this.spot(A, DJ - 12);
        S.push(this.move(460, [[A.o, x, LANE, "drib"], [me, x + A.dir * 12, LANE + 2, "guard"]]));
        S.push(this.rise(A.o, 200, 9));
        S.push({ d: 150, start: () => { me.pose = ["up", "jump"]; this.tw(me, { z: 16, x: x + A.dir * 6 }, 150); } });
        S.push(this.flight([this.spot(A, DTOP + 40), LANE + 12, LANE + 12], 30, 620, () => {
          this.shake = 2; A.o.face = "wow"; me.face = "grin";
          this.pops.push({ s: "REJECTED!", x: me.x - A.dir * 40, y: 30, t0: this.wall, scale: 2, shake: true });
          this.scored(p, WORD.block, me.x, LANE - 56);
          this.tw(me, { z: 0 }, 300);
          this.later(300, () => { me.pose = ["v", "stand"]; A.o.pose = null; A.o.z = 0; });
        }));
        S.push({ d: 420, end: () => { me.pose = null; me.face = "ready"; A.o.face = "ready"; } });
      } else {          // a rebound
        const x = this.spot(A, DJ + 2);
        S.push(this.move(420, [[A.o, x, LANE, "drib"], [me, this.spot(A, 16), LANE - 8, "run"]]));
        S.push(this.rise(A.o, 200, 8));
        S.push(this.flight([A.hx - A.dir * 6, RIM_Y - 2, MID], 26, 600));
        let bx, by;
        S.push({ d: 360, start: () => {
          this.clank(A); bx = this.ball.x; by = this.ball.y;
          me.pose = ["up", "jump"]; me.how = "stand";
          this.tw(me, { z: 14, x: this.spot(A, 14), y: MID + 2 }, 360);
        }, tick: (q) => { const b = this.ball; b.x = lerp(bx, this.spot(A, 14), q); b.y = lerp(by, me.y - me.z - 38, q) - 10 * 4 * q * (1 - q); b.fy = MID; } });
        S.push({ d: 0, start: () => {
          this.ball.owner = me; this.ball.mode = "hold"; me.face = "grin";
          this.pops.push({ s: "BOARD!", x: me.x - A.dir * 60, y: 30, t0: this.wall, scale: 2 });
          this.scored(p, WORD.board, me.x, RIM_Y - 22);
        } });
        S.push({ d: 300, start: () => this.tw(me, { z: 0 }, 260), end: () => { me.pose = null; me.face = "ready"; } });
        S.push(this.move(640, [[me, this.spot(A, DTOP + 30), LANE, "drib"]]));
      }
      return S;
    }

    dayIntro(it) {
      const S = [], label = this.days[it.day - 1] || "";
      S.push(this.call(() => {
        if (!it.first) sfx("day");
        this.dayLabel(it.day);
        this.led.base = "DAY " + it.day + " · " + label + (it.live ? " · TONIGHT" : "");
        for (const a of this.act) { a.pose = null; a.z = 0; a.face = "ready"; }
        this.ball.owner = null; this.ball.mode = "air";
        this.banner = { a: "DAY " + it.day, b: label + (it.live ? " · LIVE" : ""), t0: this.wall, d: 1500 };
      }));
      let bx, by;
      S.push(this.move(it.first ? 650 : 520, this.formation().map(([a, x, y]) => [a, x, y, "run"]), {
        start: () => { bx = this.ball.x; by = this.ball.y; },
        tick: (q) => { const b = this.ball; b.x = lerp(bx, 160, q); b.y = lerp(by, MID - 4, q); b.fy = MID; },
      }));
      if (it.first) {
        const a = this.act[0], b = this.act[2];
        S.push({ d: 1100, start: () => { a.pose = b.pose = ["down", "crouch"]; this.flashLed("TIP-OFF"); sfx("tip"); },
                 tick: (q) => {
                   const bl = this.ball; bl.x = 160; bl.fy = MID + 2;
                   bl.y = MID - 26 - Math.sin(Math.min(1, q * 1.25) * Math.PI) * 50;
                   const j = q > 0.4 && q < 0.85 ? Math.sin(((q - 0.4) / 0.45) * Math.PI) : 0;
                   a.z = b.z = j * 14; a.pose = b.pose = j > 0 ? ["up", "jump"] : ["down", "crouch"];
                 },
                 end: () => { a.pose = b.pose = null; a.z = b.z = 0; } });
      } else {
        S.push(this.wait(500));
      }
      return S;
    }

    // ---------------------------------------------------------------------- scoring
    scored(p, word, x, y) {
      const t = p.team, ahead = Math.sign(this.sc[0] - this.sc[1]);
      this.sc[t] = Math.round((this.sc[t] + p.pts) * 100) / 100;
      this.paintScore(t, true);
      this.floaters.push({ s: signed(p.pts), x, y, t0: this.wall, team: p.pts >= 0 ? t : -1 });
      if (p.pts > 0) this.cheer = { side: t, t0: this.wall };
      if (p.pts >= 40) this.flashT = this.wall;
      const lit = this.streak(p), after = Math.sign(this.sc[0] - this.sc[1]);
      this.loud = true;
      sfx("play", { kind: p.kind, pts: p.pts, team: t, x, lit, lead: ahead !== 0 && after === -ahead, live: p.live });
      this.flashLed(lit ? "ON FIRE" : word);
      this.led.base = (p.no ? "#" + p.no + " " : "") + p.who + " " + signed(p.pts) + (p.line ? " · " + p.line : "");
      this.recent.unshift(p);
      this.recent.length = Math.min(this.recent.length, 3);
      this.renderTicker();
      const i = this.plays.indexOf(p);
      if (i + 1 > this.cursor) this.cursor = i + 1;
      this.mem.done = this.plays.slice(0, this.cursor).map((q) => q.id);
    }

    flashLed(s) { if (s) { this.led.flash = s; this.led.flashT = this.wall; } }
    scoreLine() {
      const T = this.data.teams;
      return T[0].name + " " + fmt(this.sc ? this.sc[0] : 0) + " · " + T[1].name + " " + fmt(this.sc ? this.sc[1] : 0);
    }

    // ---------------------------------------------------------------------- between plays
    enterIdle() {
      this.idling = true; this.mode = "idle";
      const D = this.data, last = this.plays[this.cursor - 1];
      this.led.base = this.scoreLine();
      this.dayLabel(D.dayNow || null);
      this.banner = null;
      if (D.status === "final") {
        this.idleMode = "final";
        const win = this.sc[0] === this.sc[1] ? -1 : this.sc[0] > this.sc[1] ? 0 : 1;
        this.steps = [this.move(700, this.formation().map(([a, x, y]) => [a, x, y, "run"]), { end: () => {
          this.act[0].face = win === 0 ? "grin" : win === 1 ? "cry" : "ready";
          this.act[2].face = win === 1 ? "grin" : win === 0 ? "cry" : "ready";
          this.winner = win;
          if (this.loud) { this.loud = false; sfx("final", { win }); }     // only a week played (or skipped) to its end
        } })];
      } else if (this.cursor === 0) {
        this.idleMode = "tip";
        this.steps = [this.move(600, this.formation().map(([a, x, y]) => [a, x, y, "run"]))];
      } else if (D.more) {
        this.idleMode = "dribble";
        const t = last ? last.team : 0, R = this.roles(t), x = this.spot(R, DTOP);
        this.R = R; this.idleX = x;
        this.steps = [this.move(800, [[R.o, x, LANE, "drib"], [R.d, x + R.dir * 18, LANE + 2, "guard"],
                                      [R.o2, this.spot(R, 62), BACK, "run"], [R.d2, this.spot(R, 50), BACK + 6, "guard"]])];
      } else {
        this.idleMode = "rest";
        this.steps = [this.move(800, this.formation().map(([a, x, y]) => [a, x, y, "stand"]), {
          end: () => { this.ball.owner = null; this.ball.mode = "air"; this.ball.x = 160; this.ball.y = MID - 4; this.ball.fy = MID; },
        })];
      }
    }

    idleTick() {
      const w = this.wall, m = this.idleMode, D = this.data;
      if (m === "dribble" && this.R) {
        const R = this.R;
        R.o.how = "drib"; R.o.facing = R.dir; this.ball.owner = R.o; this.ball.mode = "drib";
        R.o.x = this.idleX + Math.sin(w / 700) * 4;
        R.d.how = "guard"; R.d.x = this.idleX + R.dir * 18 + Math.sin(w / 700 + 0.6) * 3;
        R.d.moving = Math.abs(Math.cos(w / 700 + 0.6)) > 0.5;
      } else if (m === "tip") {
        const a = this.act[0], b = this.act[2], q = (w % 2600) / 2600, bl = this.ball;
        bl.owner = null; bl.mode = "air"; bl.x = 160; bl.fy = MID + 2;
        bl.y = MID - 26 - (q < 0.6 ? Math.sin((q / 0.6) * Math.PI) * 46 : 0);
        const j = q > 0.22 && q < 0.5 ? Math.sin(((q - 0.22) / 0.28) * Math.PI) : 0;
        a.z = b.z = j * 12;
        a.pose = b.pose = j > 0 ? ["up", "jump"] : q > 0.08 && q < 0.22 ? ["down", "crouch"] : null;
      } else if (m === "final" && this.winner !== undefined && this.winner >= 0) {
        const a = this.act[this.winner * 2];
        a.z = Math.abs(Math.sin(w / 260)) * 6;
        a.pose = ["v", a.z > 1 ? "jump" : "stand"];
      }
      if (w - (this.ledT || 0) > 6000) {
        this.ledT = w; this.ledAlt = 1 - this.ledAlt;
        this.led.base = this.ledAlt && D.tonight ? D.tonight : this.scoreLine();
      }
    }

    // ---------------------------------------------------------------------- the page around the canvas
    paintScore(t, flash) {
      const el = this.ptsEl && this.ptsEl[t];
      if (!el) return;
      el.textContent = fmt(this.sc[t]);
      if (flash && !REDUCE) { el.classList.remove("tc-lc-flash"); void el.offsetWidth; el.classList.add("tc-lc-flash"); }
    }

    renderTicker() {
      const ol = this.tickEl;
      if (!ol) return;
      while (ol.firstChild) ol.removeChild(ol.firstChild);
      for (const p of this.recent) {
        const li = document.createElement("li");
        li.className = p.team === 0 ? "tc-f1" : "tc-f2";
        const sw = document.createElement("i"); sw.className = "tc-lc-sw"; li.appendChild(sw);
        const day = document.createElement("b"); day.textContent = String(this.days[p.day - 1] || "").split(" ")[0]; li.appendChild(day);
        const who = document.createElement("span");
        who.textContent = p.who + (p.no ? " #" + p.no : "") + (p.line ? " · " + p.line : "");
        li.appendChild(who);
        const pts = document.createElement("span"); pts.className = "tc-lc-plus"; pts.textContent = signed(p.pts); li.appendChild(pts);
        ol.appendChild(li);
      }
    }

    dayLabel(day) {
      const D = this.data;
      let s;
      if (D.status === "pregame") s = "TIP-OFF";
      else if (day) s = "DAY " + day + " OF " + this.days.length;
      else s = D.status === "final" ? "FINAL" : "DAY " + (D.dayNow || 1) + " OF " + this.days.length;
      if (this.dayEl && this.dayEl.textContent !== s) this.dayEl.textContent = s;
      this.hudDay = day && !this.idling ? String(this.days[day - 1] || "") : "";
    }

    checkColors() {
      const c = sideColors(), k = JSON.stringify(c);
      if (k === this.colKey) return false;
      this.col = c; this.colKey = k; this.sprites.clear(); this.floor = this.buildFloor();
      return true;
    }

    // ---------------------------------------------------------------------- drawing
    sprite(a, arms, legs) {
      const key = a.look.join(",") + "|" + a.team + "|" + arms + "|" + legs + "|" + a.face;
      let c = this.sprites.get(key);
      if (c) return c;
      if (this.sprites.size > 600) this.sprites.clear();
      const g = grid(a.look, arms, legs, a.face), side = this.col[a.team];
      const sk = Array.isArray(a.look[1]) ? a.look[1] : SPR.skins[a.look[1]] || SPR.skins[0];   // a skin from the phone app's shop, or a tone
      const hc = a.look[2], hair = typeof hc === "string" && hc.charAt(0) === "#" ? hc : SPR.hairColors[hc];   // a colour from the phone app's shop, or one of the sprites'
      const pal = { K: INK, W: "#ffffff", B: "#5aaeff", s: sk[0], d: sk[1], h: hair || INK, A: "#ffffff", b: mixHex(hair || INK, sk[0], 0.55),
                    J: side[0], j: side[1], T: INK, E: "#f4efe1", e: side[1] };
      const made = canvas(20, 35), x2 = made[1];
      c = made[0];
      for (let y = 0; y < g.length; y++) for (let x = 0; x < g[y].length; x++) { const col = pal[g[y][x]]; if (col) { x2.fillStyle = col; x2.fillRect(x, y, 1, 1); } }
      this.sprites.set(key, c);
      return c;
    }

    pose(a) {
      if (a.pose) return a.pose;
      const step = Math.floor(this.wall / 110) % 2;
      const legs = a.z > 0.5 ? "jump" : a.how === "guard" ? "crouch" : a.moving ? (step ? "run1" : "run2") : "stand";
      const arms = a.how === "drib" ? (a.facing > 0 ? "dribR" : "dribL") : a.how === "guard" ? "out" : "down";
      return [arms, legs];
    }

    updateBall() {
      const b = this.ball, a = b.owner;
      if (!a) return;
      if (b.mode === "drib") {
        const side = a.facing > 0 ? 1 : -1, hand = a.y - a.z - 12, fl = a.y - 4, q = (this.wall % 340) / 340;
        b.x = a.x + side * 8; b.y = lerp(hand, fl, Math.abs(Math.sin(q * Math.PI))); b.fy = a.y;
        if (q >= 0.5 && this.bq < 0.5 && this.running && !this.idling) sfx("bounce", { x: b.x, v: 0.5 });   // the dribble (not while waiting)
        this.bq = q;
      } else if (b.mode === "hold") {
        b.x = a.x; b.y = a.y - a.z - 37; b.fy = a.y;
      }
    }

    draw() {
      const g = this.g, w = this.wall;
      this.updateBall();
      let sx = 0, sy = 0;
      if (this.shake > 0.3 && !REDUCE) {
        sx = Math.round((Math.random() * 2 - 1) * this.shake); sy = Math.round((Math.random() * 2 - 1) * this.shake);
        this.shake *= 0.85;
      } else this.shake = 0;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.fillStyle = "#0b0718"; g.fillRect(0, 0, W, H);
      g.setTransform(1, 0, 0, 1, sx, sy);
      g.drawImage(this.arena, 0, 0);
      this.drawCrowd(g, w);
      this.drawLed(g, w);
      g.drawImage(this.floor, 0, 0);
      this.drawShadows(g);
      const b = this.ball;
      const things = this.act.map((a) => ({ y: a.y, f: () => this.drawActor(g, a) }));
      things.push({ y: b.owner ? b.owner.y + 0.5 : b.fy - 0.5, f: () => this.drawBall(g) });
      for (const side of [0, 1]) {
        things.push({ y: MID - 1, f: () => this.drawRimBack(g, side) });
        things.push({ y: MID, f: () => this.drawRimFront(g, side) });
      }
      things.sort((p, q) => p.y - q.y).forEach((t) => t.f());
      this.drawFx(g, w);
      g.setTransform(1, 0, 0, 1, 0, 0);
      this.drawHud(g, w);
    }

    drawCrowd(g, w) {
      const cheer = this.cheer && w - this.cheer.t0 < 1200 ? this.cheer.side : -1;
      for (const f of this.fans) {
        const up = f.side === cheer && f.fan;
        const bob = up ? -1 - Math.round(Math.abs(Math.sin((w + f.phase * 37) / 85)) * 3)
                       : (Math.floor(w / 230) + f.phase) % 19 === 0 ? -1 : 0;
        const y = f.y + bob;
        g.fillStyle = f.fan ? this.col[f.side][f.dark ? 1 : 0] : f.grey;
        g.fillRect(f.x, y + 4, 6, 8);
        g.fillStyle = f.skin; g.fillRect(f.x + 1, y, 4, 4);
        g.fillStyle = f.hair; g.fillRect(f.x + 1, y, 4, 1);
        if (up) { g.fillStyle = f.skin; g.fillRect(f.x - 1, y - 2, 1, 5); g.fillRect(f.x + 6, y - 2, 1, 5); }
      }
      if (w - this.flashT < 800 && !REDUCE) {
        g.fillStyle = "#ffffff";
        for (let i = 0; i < 4; i++) if (Math.random() < 0.6) g.fillRect(Math.floor(Math.random() * W), 10 + Math.floor(Math.random() * 50), 2, 2);
      }
    }

    drawLed(g, w) {
      g.drawImage(this.ledBg, 0, LED_Y);
      const L = this.led, flashing = L.flash && w - L.flashT < 1300;
      if (flashing && !REDUCE && Math.floor((w - L.flashT) / 150) % 2) return;
      const s = flashing ? L.flash : L.base, img = textImg(s, AMBER), y = LED_Y + 3;
      if (img.width <= W - 10 || REDUCE) { g.drawImage(img, Math.max(5, Math.round((W - img.width) / 2)), y); return; }
      if (L.for !== s) { L.for = s; L.s0 = w; }
      const off = ((w - L.s0) * 0.035) % (W + img.width + 30);
      g.drawImage(img, Math.round(W - off), y);
    }

    drawShadows(g) {
      g.fillStyle = "rgba(30, 14, 24, .38)";
      for (const a of this.act) {
        const r = Math.round(clamp(7 - a.z / 5, 3, 7));
        g.fillRect(Math.round(a.x - r), Math.round(a.y - 1), r * 2, 2);
        g.fillRect(Math.round(a.x - r + 2), Math.round(a.y - 2), r * 2 - 4, 1);
      }
      const b = this.ball, hgt = Math.max(0, b.fy - 4 - b.y), r = Math.round(clamp(4 - hgt / 14, 1, 4));
      g.fillRect(Math.round(b.x - r), Math.round(b.fy - 1), r * 2, 2);
    }

    drawActor(g, a) {
      const [arms, legs] = this.pose(a);
      const bob = a.moving && a.z === 0 && Math.floor(this.wall / 110) % 2 ? -1 : 0;
      const top = Math.round(a.y - a.z - 35 + bob), left = Math.round(a.x - 10);
      if (this.fire[a.team] && a === this.act[a.team * 2]) {
        g.drawImage(this.fireImg[Math.floor(this.wall / 90) % this.fireImg.length], left - 4, top + 1);
      }
      g.drawImage(this.sprite(a, arms, legs), left, top);
    }

    drawBall(g) {
      const b = this.ball;
      const spin = b.mode !== "hold" && (b.mode === "drib" || b.y + 4 < b.fy) ? Math.floor(this.wall / 80) % 2 : 0;
      const hot = b.mode === "air" && !this.idling && b.last && this.fire[b.last.team] && b.y + 6 < b.fy;
      if (hot && !REDUCE) {
        this.trail.push([b.x, b.y]);
        if (this.trail.length > 7) this.trail.shift();
        this.trail.forEach(([x, y], i) => { g.fillStyle = i % 2 ? "#ffd23f" : "#ff8a1f"; g.fillRect(Math.round(x - 1), Math.round(y - 1), 3, 3); });
      } else this.trail.length = 0;
      g.drawImage(this.ballImg[spin], Math.round(b.x - 4), Math.round(b.y - 4));
    }

    rimDrop(side) { return this.wall - this.rimT[side] < 430 ? 2 : this.wall - this.clankT[side] < 260 ? (Math.floor(this.wall / 50) % 2) : 0; }

    drawRimBack(g, side) {
      const x = RIM[side], y = RIM_Y + this.rimDrop(side);
      g.fillStyle = INK; g.fillRect(x - 8, y - 3, 16, 1); g.fillRect(x - 9, y - 2, 1, 2); g.fillRect(x + 8, y - 2, 1, 2);
      g.fillStyle = "#b84a10"; g.fillRect(x - 8, y - 2, 16, 1); g.fillRect(x - 8, y - 1, 1, 1); g.fillRect(x + 7, y - 1, 1, 1);
    }

    drawRimFront(g, side) {
      const x = RIM[side], y = RIM_Y + this.rimDrop(side), age = this.wall - this.netT[side];
      const swing = age < 520 && !REDUCE ? Math.sin(age / 45) * (1 - age / 520) * 2.2 : 0;
      const len = age < 320 ? 12 + Math.round(3 * (1 - age / 320)) : 12;
      for (let r = 0; r < len; r++) {
        const half = Math.round(lerp(7, 4, r / len)), off = Math.round(swing * (r / len)), yy = y + 2 + r;
        if (r % 3 === 2) { g.fillStyle = "#c9c2ad"; g.fillRect(x - half + off, yy, half * 2 + 1, 1); continue; }
        g.fillStyle = "#f4efe1";
        for (let q = -half + (r % 2); q <= half; q += 3) g.fillRect(x + q + off, yy, 1, 1);
      }
      g.fillStyle = INK; g.fillRect(x - 9, y, 18, 2); g.fillRect(x - 8, y + 2, 16, 1);
      g.fillStyle = "#ff6a1a"; g.fillRect(x - 8, y, 16, 2);
      g.fillStyle = "#ffb26b"; g.fillRect(x - 6, y, 5, 1);
    }

    drawFx(g, w) {
      this.floaters = this.floaters.filter((f) => w - f.t0 < 1300);
      for (const f of this.floaters) {
        const p = (w - f.t0) / 1300;
        if (p > 0.8 && Math.floor(w / 70) % 2) continue;
        const col = f.team === 0 ? this.col[0][0] : f.team === 1 ? this.col[1][0] : "#ff5a6a";
        text(g, f.s, f.x, f.y - 24 * Math.sqrt(p), col, 2, INK, "center");
      }
      this.pops = this.pops.filter((p) => w - p.t0 < 950);
      for (const p of this.pops) {
        const j = p.shake && !REDUCE ? Math.round(Math.random() * 2 - 1) : 0;
        text(g, p.s, p.x + j, p.y + j, "#ffffff", p.scale, INK, "center");
      }
      if (this.banner && w - this.banner.t0 < this.banner.d) {     // over the crowd, clear of the jump ball
        const wipe = REDUCE ? 1 : Math.min(1, (w - this.banner.t0) / 160), y = 22, bw = Math.round(W * wipe);
        g.fillStyle = "rgba(13, 11, 20, .84)"; g.fillRect(0, y, bw, 32);
        g.fillStyle = AMBER; g.fillRect(0, y, bw, 1); g.fillRect(W - bw, y + 31, bw, 1);
        if (wipe >= 1) {
          text(g, this.banner.a, 160, y + 3, AMBER, 2, null, "center");
          text(g, this.banner.b, 160, y + 21, "#f3efe0", 1, null, "center");
        }
      }
    }

    drawHud(g, w) {
      const tag = (s, x, col, align) => {
        const img = textImg(s, col), left = align === "right" ? x - img.width - 6 : x;
        g.fillStyle = "rgba(11, 7, 24, .82)"; g.fillRect(left, 2, img.width + 6, 11);
        g.drawImage(img, left + 3, 4);
      };
      if (!this.idling && this.mode === "replay") tag("▶▶ REPLAY", 2, "#f3efe0");
      else if (this.mode === "live" || (this.idling && this.data.onAir)) tag((Math.floor(w / 600) % 2 || REDUCE ? "● " : "  ") + "LIVE", 2, "#ff4d5e");
      if (this.hudDay) tag(this.hudDay, W - 2, AMBER, "right");
    }
  }

  function mount(root) {
    if (root.getAttribute("data-tc-ready")) return root.__court || null;
    root.setAttribute("data-tc-ready", "1");
    try { root.__court = new Court(root); } catch (e) { if (window.console) console.warn("court:", e); }
    return root.__court || null;
  }
  window.tcCourt = { mount };          // the phone app draws its cards itself, then mounts them
  document.querySelectorAll(".tc-lc:not([data-tc-ready])").forEach(mount);
})();
