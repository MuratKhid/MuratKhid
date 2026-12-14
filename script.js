/* Mobile menu toggle */
(function() {
  const burger = document.getElementById('navBurger');
  const menu = document.getElementById('mobileMenu');
  if (!burger || !menu) return;

  function setOpen(open) {
    burger.classList.toggle('is-open', open);
    menu.classList.toggle('is-open', open);
    burger.setAttribute('aria-expanded', String(open));
    menu.setAttribute('aria-hidden', String(!open));
  }

  burger.addEventListener('click', () => setOpen(!menu.classList.contains('is-open')));
  menu.querySelectorAll('a').forEach(a => a.addEventListener('click', () => setOpen(false)));
})();

/* Rail: vertical scroll progress along the rail's right edge */
(function() {
  const fill = document.getElementById('railProgress');
  if (!fill) return;
  let ticking = false;
  function update() {
    const total = document.documentElement.scrollHeight - window.innerHeight;
    const p = total > 0 ? Math.min(1, window.scrollY / total) : 0;
    fill.style.height = (p * 100) + '%';
    ticking = false;
  }
  window.addEventListener('scroll', () => {
    if (!ticking) { window.requestAnimationFrame(update); ticking = true; }
  }, { passive: true });
  window.addEventListener('resize', update);
  update();
})();

/* Rail: highlight the section currently in view */
(function() {
  const links = document.querySelectorAll('.rail__link[href^="#"]');
  if (!links.length || !('IntersectionObserver' in window)) return;

  const byId = {};
  links.forEach(a => { byId[a.getAttribute('href').slice(1)] = a; });
  const sections = Object.keys(byId)
    .map(id => document.getElementById(id))
    .filter(Boolean);
  if (!sections.length) return;

  function setActive(id) {
    links.forEach(a => a.classList.toggle('is-active', a.getAttribute('href') === '#' + id));
  }

  const obs = new IntersectionObserver(entries => {
    // pick the visible section nearest the top of the viewport
    const visible = entries.filter(e => e.isIntersecting)
      .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
    if (visible.length) setActive(visible[0].target.id);
  }, { rootMargin: '-20% 0px -55% 0px' });

  sections.forEach(s => obs.observe(s));
})();

/* ── Hero: flow past a cylinder — the cylinder is the cursor ──────────────
   Uniform stream + doublet (classical potential flow) plus a von Kármán
   street of vortices shed into the wake. Continuous streamlines — smoke
   streams in a wind tunnel — are traced through the combined field each
   frame and colored by local speed (blue = slow, red = fast), with faint
   drifting pulses of ink to show direction.                               */
(function() {
  const canvas = document.getElementById('flowCanvas');
  if (!canvas) return;
  const reduceMQ = window.matchMedia('(prefers-reduced-motion: reduce)');

  const ctx = canvas.getContext('2d');
  const hero = canvas.parentElement;

  let W = 0, H = 0, DPR = 1;
  let streams = [];
  let running = true;
  let visible = true;

  // cylinder (cursor) state — eased toward pointer target
  let cx = 0, cy = 0;         // current
  let tx = 0, ty = 0;         // target
  let R = 60;                 // cylinder radius
  let hasPointer = false;
  let driftT = Math.random() * 100;

  // theme colors, refreshed on theme change
  let inkRGB = '22, 24, 29';
  let accentRGB = '29, 67, 204';

  function readTheme() {
    const s = getComputedStyle(document.documentElement);
    inkRGB    = s.getPropertyValue('--line-rgb').trim()   || inkRGB;
    accentRGB = s.getPropertyValue('--accent-rgb').trim() || accentRGB;
  }

  function resize() {
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = hero.clientWidth;
    H = hero.clientHeight;
    canvas.width = W * DPR;
    canvas.height = H * DPR;
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    R = Math.max(42, Math.min(W, H) * 0.085);
    if (!hasPointer) { cx = tx = W * 0.62; cy = ty = H * 0.42; }
    seed();
  }

  function seed() {
    // one smoke stream every ~30px of inlet height; phase and width are
    // derived from the index so a resize doesn't make the pulses jump
    const n = Math.max(12, Math.round(H / 30));
    streams = [];
    for (let i = 0; i < n; i++) {
      streams.push({
        f: (i + 0.5) / n,                              // inlet height, fraction of H
        phase: (i * 137.508) % 48,                     // de-syncs the pulses
        w: 0.8 + 0.4 * Math.abs(Math.sin(i * 2.399)),  // slight thickness variation
        pts: []                                        // last traced polyline
      });
    }
  }

  /* ── velocity field: uniform stream + doublet + shed vortices ─────────── */
  const U = 42;    // free-stream speed (field units)
  const VIS = 2.2; // field units → px/s on screen

  // Kármán street: vortices shed alternately from the shoulders, advected
  // by the flow, cores spreading (rc² grows linearly, as Lamb–Oseen) and
  // circulation decaying as they travel downstream
  const vortices = [];
  let shedT = 0, shedSide = 1;   // +1 = bottom shoulder, -1 = top
  const SHED_PERIOD = 1.5;

  function shed() {
    const rc = R * 0.5;
    vortices.push({
      x: cx + R * 0.65,
      y: cy + shedSide * R * (0.7 + Math.random() * 0.25),
      // top-shed vortices spin clockwise on screen, bottom counter-clockwise;
      // magnitude sets peak swirl ≈ 1.2·U at r = rc, jittered for irregularity
      gamma: -shedSide * 2.4 * U * rc * (0.85 + Math.random() * 0.3),
      rc2: rc * rc,
      age: 0,
      g: 0,               // effective (faded-in) strength, set each tick
      cut2: 12 * rc * rc  // influence radius ≈ 3.5·rc, keeps the far field steady
    });
    if (vortices.length > 14) vortices.shift();
  }

  // twin recirculation bubble behind the body, modeled as Föppl's classical
  // standing vortex pair: two counter-rotating eddies plus their opposite-
  // sign images at the inverse points R²/z̄, which keep the cylinder surface
  // a streamline (without images the eddy flow pierces the body). Entries
  // 0,1 = top/bottom eddies; 2,3 = their images. They follow the cylinder
  // and fade while it moves fast, when the shed street takes over visually.
  const standing = [
    { x: 0, y: 0, g: 0, rc: 1, rc2: 1, cut2: 1 },
    { x: 0, y: 0, g: 0, rc: 1, rc2: 1, cut2: 1 },
    { x: 0, y: 0, g: 0, rc: 1, rc2: 1, cut2: 1 },
    { x: 0, y: 0, g: 0, rc: 1, rc2: 1, cut2: 1 }
  ];
  let eddyFade = 1;
  function updateStanding(dt, cylSpeed) {
    eddyFade += ((cylSpeed > 25 ? 0.3 : 1) - eddyFade) * Math.min(1, dt * 2);
    const rc = R * 0.55, rc2 = rc * rc;
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const vo = standing[i];
      const im = standing[i + 2];
      const exr = R * 1.6, eyr = side * R * 0.7;
      vo.x = cx + exr;
      vo.y = cy + eyr;
      vo.rc = rc;
      vo.rc2 = rc2;
      vo.cut2 = 12 * rc2;
      // top eddy circulates clockwise on screen, bottom counter-clockwise,
      // so bubble fluid near the centerline flows back toward the body
      vo.g = -side * 2.6 * U * rc * eddyFade;
      const d2 = exr * exr + eyr * eyr;
      im.x = cx + R * R * exr / d2;
      im.y = cy + R * R * eyr / d2;
      im.rc = rc * 0.5;
      im.rc2 = rc2 * 0.25;
      im.cut2 = 12 * rc2 * 0.25;
      im.g = -vo.g;
    }
  }

  const V = [0, 0]; // vel() output, reused to avoid per-call allocations
  function vel(x, y) {
    let u, v;
    if (fnoField) {
      // base flow bilinearly sampled from the Fourier Neural Operator's
      // predicted 64×64 field, using the normalization scale the field
      // was computed under (not the current one)
      const s = 64 * fnoScale;
      const fx = Math.max(0, Math.min(63.999, x * s));
      const fy = Math.max(0, Math.min(63.999, y * s));
      const j0 = fx | 0, i0 = fy | 0;
      const dj = j0 < 63 ? 1 : 0, di = i0 < 63 ? 64 : 0;
      const ax = fx - j0, ay = fy - i0;
      const g = fnoField, t = i0 * 64 + j0, o = 4096;
      u = U * ((g[t] * (1 - ax) + g[t + dj] * ax) * (1 - ay) +
               (g[t + di] * (1 - ax) + g[t + di + dj] * ax) * ay);
      v = U * ((g[o + t] * (1 - ax) + g[o + t + dj] * ax) * (1 - ay) +
               (g[o + t + di] * (1 - ax) + g[o + t + di + dj] * ax) * ay);
    } else {
      const dx = x - cx, dy = y - cy;
      const r2 = dx * dx + dy * dy;
      if (r2 < 1) { V[0] = 0; V[1] = 0; return; }
      const R2 = R * R;
      const f = R2 / (r2 * r2);
      u = U * (1 - f * (dx * dx - dy * dy));
      v = U * (-f * 2 * dx * dy);
    }
    // finite cores: v_theta = g·r / (r² + rc²), with a smooth far-field
    // cutoff so vortices only stir the wake — upstream and outer streams
    // stay wind-tunnel steady instead of swaying with every shed vortex
    for (let i = 0; i < vortices.length; i++) {
      const vo = vortices[i];
      const ax = x - vo.x, ay = y - vo.y;
      const d2 = ax * ax + ay * ay;
      const c = vo.g * vo.cut2 / ((vo.cut2 + d2) * (d2 + vo.rc2));
      u -= ay * c;
      v += ax * c;
    }
    for (let i = 0; i < standing.length; i++) {
      const vo = standing[i];
      const ax = x - vo.x, ay = y - vo.y;
      const d2 = ax * ax + ay * ay;
      const c = vo.g * vo.cut2 / ((vo.cut2 + d2) * (d2 + vo.rc2));
      u -= ay * c;
      v += ax * c;
    }
    V[0] = u; V[1] = v;
  }

  function moveVortices(dt, cylSpeed) {
    // vortices are shed only while the cylinder is actually moving — a
    // stationary model settles to the steady flow pattern instead of
    // churning forever, and its wake washes out within a few seconds
    const moving = cylSpeed > 12;
    if (moving) {
      shedT += dt;
      if (shedT > SHED_PERIOD) { shedT = 0; shedSide = -shedSide; shed(); }
    }
    for (let i = vortices.length - 1; i >= 0; i--) {
      const vo = vortices[i];
      vel(vo.x, vo.y);               // self-term vanishes at its own center
      let au = V[0], av = V[1];
      // the doublet is near-singular inside the cylinder — cap advection
      // speed so a vortex brushed by the cursor is never slingshotted
      const sp = Math.sqrt(au * au + av * av), cap = U * 2.5;
      if (sp > cap) { au *= cap / sp; av *= cap / sp; }
      vo.x += au * VIS * dt;
      vo.y += av * VIS * dt;
      vo.age += dt;
      vo.rc2 += 260 * dt;            // viscous core growth
      vo.gamma *= Math.exp(-dt / (moving ? 6 : 2.5)); // decay — faster at rest
      vo.g = vo.gamma * Math.min(1, vo.age / 0.6); // fade in — no field pops
      vo.cut2 = 12 * vo.rc2;
      const weak = Math.abs(vo.gamma) / (2 * Math.sqrt(vo.rc2)) < U * 0.06;
      if (vo.x > W + 120 || vo.x < -150 || vo.y < -150 || vo.y > H + 150 || weak) {
        vortices.splice(i, 1);
      }
    }
  }

  /* march a streamline from the left inlet across the sheet (RK2, unit
     speed, smaller steps near the cylinder so lines hug the surface) */
  const STALL = U * 0.008;
  function trace(x0, y0, pts, spd, cap) {
    let x = x0, y = y0;
    pts.length = 0;
    spd.length = 0;
    const sdx = x - cx, sdy = y - cy;
    if (sdx * sdx + sdy * sdy < R * R * 1.05) return; // seed blocked by model
    vel(x, y);
    pts.push(x, y);
    spd.push(Math.sqrt(V[0] * V[0] + V[1] * V[1]));
    let xMax = x, stall = 0;
    const maxSteps = cap || Math.ceil((W + 160) / 1.5);
    for (let i = 0; i < maxSteps; i++) {
      const ddx = x - cx, ddy = y - cy;
      const gap = Math.sqrt(ddx * ddx + ddy * ddy) - R;
      const h = Math.max(1.25, Math.min(4, 1.25 + gap * 0.22));

      vel(x, y);
      let u = V[0], v = V[1];
      let s = Math.sqrt(u * u + v * v);
      if (s < STALL) break;                       // stagnation — stream stalls
      vel(x + (u / s) * h * 0.5, y + (v / s) * h * 0.5);
      u = V[0]; v = V[1];
      s = Math.sqrt(u * u + v * v);
      if (s < STALL) break;
      x += (u / s) * h;
      y += (v / s) * h;

      // the body surface is itself a streamline: a point pushed inside
      // (numerical noise near stagnation) is projected back onto a thin
      // slip shell so the line wraps the cylinder instead of vanishing
      const dx = x - cx, dy = y - cy;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < R + 1.5) {
        const p = (R + 1.5) / Math.max(d, 1e-6);
        x = cx + dx * p;
        y = cy + dy * p;
      }
      pts.push(x, y);
      spd.push(s);
      if (x > xMax) { xMax = x; stall = 0; }
      // entrained by a vortex: keep wrapping long enough that the line
      // ends deep inside its own spiral, never as a visible loose end
      else if (++stall > 320) break;
      if (x > W + 24 || y < -80 || y > H + 80) break;
    }
  }

  /* solenoidal bubble field for orbit tracing: analytic base + standing
     eddies without the far-field cutoff. The neural field's ~2% noise makes
     integrated orbits spiral instead of closing, so the loops are traced
     through the exact divergence-free model instead — visually identical. */
  function velBubble(x, y) {
    const dx = x - cx, dy = y - cy;
    const r2 = dx * dx + dy * dy;
    if (r2 < 1) { V[0] = 0; V[1] = 0; return; }
    const R2 = R * R;
    const f = R2 / (r2 * r2);
    let u = U * (1 - f * (dx * dx - dy * dy));
    let v = U * (-f * 2 * dx * dy);
    for (let i = 0; i < standing.length; i++) {
      const vo = standing[i];
      const ax = x - vo.x, ay = y - vo.y;
      const c = vo.g / (ax * ax + ay * ay + vo.rc2);
      u -= ay * c;
      v += ax * c;
    }
    V[0] = u; V[1] = v;
  }

  /* closed-orbit tracer for the standing eddies: a loop is drawn only if
     the trajectory genuinely returns to its seed — an open arc ending
     mid-fluid would read as a floating line, so those are discarded */
  function traceOrbit(x0, y0, pts, spd) {
    let x = x0, y = y0;
    pts.length = 0;
    spd.length = 0;
    const sdx = x - cx, sdy = y - cy;
    if (sdx * sdx + sdy * sdy < R * R * 1.05) return;
    velBubble(x, y);
    pts.push(x, y);
    spd.push(Math.sqrt(V[0] * V[0] + V[1] * V[1]));
    for (let i = 0; i < 260; i++) {
      const ddx = x - cx, ddy = y - cy;
      const gap = Math.sqrt(ddx * ddx + ddy * ddy) - R;
      const h = Math.max(1.25, Math.min(4, 1.25 + gap * 0.22));

      velBubble(x, y);
      let u = V[0], v = V[1];
      let s = Math.sqrt(u * u + v * v);
      if (s < STALL) break;
      velBubble(x + (u / s) * h * 0.5, y + (v / s) * h * 0.5);
      u = V[0]; v = V[1];
      s = Math.sqrt(u * u + v * v);
      if (s < STALL) break;
      x += (u / s) * h;
      y += (v / s) * h;

      const bdx = x - cx, bdy = y - cy;
      if (bdx * bdx + bdy * bdy < R * R * 1.01) break;
      pts.push(x, y);
      spd.push(s);
      const rx = x - x0, ry = y - y0;
      if (i > 16 && rx * rx + ry * ry < 64) { // back at the seed — seal it
        pts.push(x0, y0);
        spd.push(s);
        return;
      }
    }
    pts.length = 0; // never closed — draw nothing
    spd.length = 0;
  }

  /* CFD-style speed colormap over t = |v|/U: stagnation blue → free-stream
     teal → accelerated flanks and vortex cores in yellow/red */
  const CMAP = [
    [0.0, 41, 98, 218],
    [0.55, 36, 146, 205],
    [1.0, 26, 166, 122],
    [1.5, 196, 176, 44],
    [1.9, 232, 122, 32],
    [2.3, 226, 52, 44]
  ];
  const NBUCKET = 26, TMAX = 2.3;
  const bucketColor = [];
  const buckets = [];
  for (let k = 0; k < NBUCKET; k++) {
    const t = (k / (NBUCKET - 1)) * TMAX;
    let a = CMAP[0], b = CMAP[CMAP.length - 1];
    for (let j = 0; j < CMAP.length - 1; j++) {
      if (t >= CMAP[j][0] && t <= CMAP[j + 1][0]) { a = CMAP[j]; b = CMAP[j + 1]; break; }
    }
    const m = b[0] === a[0] ? 0 : (t - a[0]) / (b[0] - a[0]);
    bucketColor.push('rgba(' +
      Math.round(a[1] + (b[1] - a[1]) * m) + ', ' +
      Math.round(a[2] + (b[2] - a[2]) * m) + ', ' +
      Math.round(a[3] + (b[3] - a[3]) * m) + ', 0.5)');
    buckets.push([]);
  }

  /* ── the base flow is predicted live by a Fourier Neural Operator — a
     PhysicalAI experiment. fno/train_fno.py trains it, fno.js executes it
     in a Web Worker; until the weights arrive (or if they can't) the
     analytic solution stands in seamlessly. ──────────────────────────── */
  let fnoField = null, fnoErr = 0;
  let fnoA = -1, fnoB = -1, fnoR = -1, fnoLastReq = 0, fnoLogged = false;
  let fnoScale = 1, fnoReqS = 1; // px→[0,1] scale: in-flight and field's own
  let figErrStr = '';
  const fig = document.querySelector('.hero__fig');

  function updateFig() {
    if (!fig || !fnoField) return;
    const e = (fnoErr * 100).toFixed(1);
    if (e === figErrStr) return; // avoid DOM churn at prediction rate
    figErrStr = e;
    fig.innerHTML = '<strong>Fig. 001</strong> — flow past a cylinder, predicted live by a ' +
      'neural network (within ' + e + '% of the exact solution)<br />' +
      '<strong>PhysicalAI</strong> · the cylinder is your cursor';
  }

  function maybeRequestFNO(now) {
    const F = window.FNOFlow;
    if (!F || !F.ready || F.pending) return;
    const s = 1 / Math.max(W, H);
    const a = cx * s, b = cy * s, r = R * s;
    if (fnoField && Math.abs(a - fnoA) + Math.abs(b - fnoB) + Math.abs(r - fnoR) < 0.0035) return;
    if (now - fnoLastReq < 90) return;
    fnoLastReq = now;
    fnoReqS = s;
    F.predict(a, b, r);
  }

  function onFNOField(res) {
    fnoField = res.field;
    fnoErr = res.err;
    fnoA = res.a; fnoB = res.b; fnoR = res.r;
    fnoScale = fnoReqS;
    if (!fnoLogged) {
      fnoLogged = true;
      console.log('[FNO · PhysicalAI] inference: ' + res.ms.toFixed(1) +
        ' ms in a worker · 56k params · 64×64 grid · rel. L2 vs analytic ' +
        (res.err * 100).toFixed(1) + '%');
    }
    updateFig();
  }

  function initFNO(attempt) {
    window.FNOFlow.init('fno/', err => {
      if (!err) return;
      if (attempt < 2) setTimeout(() => initFNO(attempt + 1), 8000);
      else console.warn('[FNO] operator weights unavailable — using the analytic flow', err);
    }, onFNOField);
  }

  function loadFNO() {
    if (window.FNOFlow) { initFNO(1); return; }
    const tag = document.createElement('script');
    tag.src = 'fno.js';
    tag.onload = () => initFNO(1);
    tag.onerror = () => console.warn('[FNO] fno.js failed to load — using the analytic flow');
    document.head.appendChild(tag);
  }

  console.log('%c⌁ PhysicalAI — the hero flow is predicted live by a 56k-param Fourier ' +
    'Neural Operator (see fno/train_fno.py) running in a Web Worker.',
    'font-family: monospace; color: #1d43cc;');

  const DASH = [14, 34];  // ink pulse length, gap — period must match phase mod
  const spdTmp = [];
  let dashT = 0;

  // closed streamlines nested inside the twin eddies — inlet streams can't
  // cross a recirculation bubble's separatrix, so the swirls need their
  // own loops (drawn only when they genuinely close)
  const EDDY_LINES = [];
  [-1, 1].forEach(side => [0.15, 0.3, 0.45, 0.6].forEach(k => {
    EDDY_LINES.push({
      side, k,
      phase: (EDDY_LINES.length * 137.508) % 48,
      w: 0.9,
      pts: []
    });
  }));

  // the stagnation streamline pair — seeded at the inlet just off the
  // cylinder's centerline height, it splits at the nose, hugs the body,
  // wraps the bubble as its separatrix and continues downstream after
  // reattachment: the line that connects the eddies to the rest of the flow
  const SURF_LINES = [
    { side: -1, phase: 11, w: 1.05, pts: [] },
    { side: 1, phase: 29, w: 1.05, pts: [] }
  ];

  function binSegments(pts, spd) {
    for (let i = 2; i < pts.length; i += 2) {
      let k = ((spd[i >> 1] / U) / TMAX * (NBUCKET - 1)) | 0;
      if (k >= NBUCKET) k = NBUCKET - 1;
      buckets[k].push(pts[i - 2], pts[i - 1], pts[i], pts[i + 1]);
    }
  }

  function strokeDashed(pts, w, phase) {
    if (pts.length < 4) return;
    ctx.beginPath();
    ctx.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    ctx.lineWidth = w;
    ctx.lineDashOffset = -(dashT + phase);
    ctx.stroke();
  }

  let last = performance.now();
  let rafPending = false;
  function frame(now) {
    if (!running) { rafPending = false; return; }
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;

    if (!visible || document.hidden) { requestAnimationFrame(frame); return; }

    // drift the cylinder very gently when the pointer hasn't arrived (touch
    // devices) — a wind-tunnel model mostly holds still
    if (!hasPointer) {
      driftT += dt * 0.2;
      tx = W * (0.55 + 0.15 * Math.sin(driftT));
      ty = H * (0.45 + 0.10 * Math.sin(driftT * 1.7 + 1.3));
    }
    const pcx = cx, pcy = cy;
    cx += (tx - cx) * 0.07;
    cy += (ty - cy) * 0.07;
    const cylSpeed = dt > 0 ? Math.hypot(cx - pcx, cy - pcy) / dt : 0;

    moveVortices(dt, cylSpeed);
    updateStanding(dt, cylSpeed);
    maybeRequestFNO(now);
    dashT += dt * 60; // pulse drift speed, px/s

    ctx.clearRect(0, 0, W, H);

    // trace all streams, binning each segment by its local speed
    for (const b of buckets) b.length = 0;
    for (const st of streams) {
      trace(-24, st.f * H, st.pts, spdTmp);
      binSegments(st.pts, spdTmp);
    }
    for (const el of EDDY_LINES) {
      const vo = standing[el.side < 0 ? 0 : 1];
      traceOrbit(vo.x + el.k * R, vo.y, el.pts, spdTmp);
      binSegments(el.pts, spdTmp);
    }
    for (const sl of SURF_LINES) {
      trace(-24, cy + sl.side * R * 0.06, sl.pts, spdTmp);
      binSegments(sl.pts, spdTmp);
    }

    // colored filaments — one stroke per speed band
    ctx.setLineDash([]);
    ctx.lineWidth = 1.15;
    for (let k = 0; k < NBUCKET; k++) {
      const b = buckets[k];
      if (!b.length) continue;
      ctx.beginPath();
      for (let j = 0; j < b.length; j += 4) {
        ctx.moveTo(b[j], b[j + 1]);
        ctx.lineTo(b[j + 2], b[j + 3]);
      }
      ctx.strokeStyle = bucketColor[k];
      ctx.stroke();
    }

    // faint ink pulses drifting along each stream and around the eddies
    ctx.setLineDash(DASH);
    ctx.strokeStyle = `rgba(${inkRGB}, 0.18)`;
    for (const st of streams) strokeDashed(st.pts, st.w, st.phase);
    for (const el of EDDY_LINES) strokeDashed(el.pts, el.w, el.phase);
    for (const sl of SURF_LINES) strokeDashed(sl.pts, sl.w, sl.phase);
    ctx.setLineDash([]);

    // the cylinder — dashed circle + crosshair, drawn crisp each frame
    ctx.save();
    ctx.strokeStyle = `rgba(${accentRGB}, 0.85)`;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    const ch = 7;
    ctx.beginPath();
    ctx.moveTo(cx - ch, cy); ctx.lineTo(cx + ch, cy);
    ctx.moveTo(cx, cy - ch); ctx.lineTo(cx, cy + ch);
    ctx.stroke();
    // radius annotation
    ctx.font = '9px "JetBrains Mono", monospace';
    ctx.fillStyle = `rgba(${accentRGB}, 0.9)`;
    ctx.fillText('R = ' + Math.round(R) + ' mm', cx + R * 0.74, cy - R * 0.74);
    ctx.restore();

    requestAnimationFrame(frame);
  }

  // pointer tracking (mouse anywhere over the page maps into hero coords)
  window.addEventListener('mousemove', e => {
    const rect = hero.getBoundingClientRect();
    if (e.clientY >= rect.top - 200 && e.clientY <= rect.bottom + 200) {
      hasPointer = true;
      tx = e.clientX - rect.left;
      ty = e.clientY - rect.top;
    }
  }, { passive: true });

  hero.addEventListener('touchmove', e => {
    const rect = hero.getBoundingClientRect();
    const t = e.touches[0];
    if (!t) return;
    hasPointer = true;
    tx = t.clientX - rect.left;
    ty = t.clientY - rect.top;
    // release the "pointer" again after touch ends so drift resumes
    clearTimeout(hero._flowTO);
    hero._flowTO = setTimeout(() => { hasPointer = false; }, 2500);
  }, { passive: true });

  // pause when hero is offscreen (batched records arrive oldest-first —
  // only the newest reflects the current state)
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(entries => {
      visible = entries[entries.length - 1].isIntersecting;
    }, { threshold: 0.02 }).observe(hero);
  }

  window.addEventListener('resize', resize);

  // respect prefers-reduced-motion, including toggles mid-session
  let booted = false;
  function boot() {
    if (booted) return;
    booted = true;
    readTheme();
    resize();
    loadFNO();
    rafPending = true;
    requestAnimationFrame(t => { last = t; frame(t); });
  }
  if (reduceMQ.addEventListener) {
    reduceMQ.addEventListener('change', e => {
      running = !e.matches;
      if (!e.matches && !booted) { boot(); return; }
      if (!e.matches && !rafPending) {
        rafPending = true;
        last = performance.now();
        requestAnimationFrame(frame);
      }
    });
  }
  if (!reduceMQ.matches) boot();
})();

/* Animated stat counters */
(function() {
  const nums = document.querySelectorAll('.stat__num[data-count]');
  if (!nums.length || !('IntersectionObserver' in window)) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function animate(el) {
    const target = parseInt(el.dataset.count, 10);
    if (reduce) { el.textContent = target; return; }
    const dur = 1400;
    const start = performance.now();
    (function tick(now) {
      const p = Math.min(1, (now - start) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(eased * target);
      if (p < 1) requestAnimationFrame(tick);
    })(start);
  }

  const obs = new IntersectionObserver(entries => {
    entries.forEach(e => {
      if (e.isIntersecting) { animate(e.target); obs.unobserve(e.target); }
    });
  }, { threshold: 0.5 });
  nums.forEach(el => obs.observe(el));
})();

/* Reveal-on-scroll for section content */
(function() {
  if (!('IntersectionObserver' in window)) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) return;
  const items = document.querySelectorAll(
    '.research__item, .prow, .resume__card, .stat, .publication, .about__figure, .about__card, .tblock, .m2__fig, .m2__card, .m2__phys, .m2__sheet, .rk__find'
  );
  items.forEach(el => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(18px)';
    el.style.transition = 'opacity 0.7s ease, transform 0.7s ease';
  });
  const obs = new IntersectionObserver((entries) => {
    entries.forEach(e => {
      if (e.isIntersecting) {
        e.target.style.opacity = '1';
        e.target.style.transform = 'translateY(0)';
        obs.unobserve(e.target);
      }
    });
  }, { threshold: 0.1 });
  items.forEach(el => obs.observe(el));
})();

/* ── M2Physics · Fig. 007 — a chiplet package on a board, in 3-D ─────────
   An illustration only. Temperature is a plain 2-D conduction sketch over
   the board's footprint, −∇·(k∇T) + hT = q; the bending is a Poisson sketch
   driven by it, −∇²w = T with w = 0 at the board edge. Both relax a few SOR
   sweeps per frame, and the layer stack is drawn with WebGL in the hero's
   colour map. It is a picture for the reader, not M2Physics.             */
(function() {
  const canvas = document.getElementById('m2Canvas');
  if (!canvas) return;
  const gl = canvas.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: false }) ||
             canvas.getContext('experimental-webgl');
  function noGL() {
    canvas.hidden = true;
    const m = document.getElementById('m2NoGL');
    if (m) m.hidden = false;
  }
  if (!gl) { noGL(); return; }
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ── geometry: world units, z up, heights exaggerated ──
  const BOARD = [-1.4, -1.16, 1.4, 1.16];
  const SUBS  = [-1.0, -0.8, 1.0, 0.8];
  const INTP  = [-0.72, -0.5, 0.72, 0.5];
  const DIES  = [[-0.64, -0.42, 0.08, 0.42], [0.16, -0.42, 0.64, 0.42]];
  const HOT   = [[-0.34, 0.12], [0.4, -0.16]];
  const MATS  = [[0.24, 0.44, 0.33], [0.58, 0.49, 0.32], [0.66, 0.68, 0.72],
                 [0.27, 0.29, 0.35], [0.27, 0.29, 0.35], [0.80, 0.81, 0.83]];
  const LAYERS = [
    { r: BOARD,   z0: 0.00, z1: 0.09, m: 0 },
    { r: SUBS,    z0: 0.15, z1: 0.24, m: 1 },
    { r: INTP,    z0: 0.26, z1: 0.30, m: 2 },
    { r: DIES[0], z0: 0.31, z1: 0.43, m: 3 },
    { r: DIES[1], z0: 0.31, z1: 0.43, m: 4 }
  ];
  const NAMES = ['Board', 'Substrate', 'Interposer', 'Die 1', 'Die 2'];
  const inR = (r, x, y) => x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3];

  // ── field grid over the board footprint (square cells) ──
  const NX = 140, NY = 116, NN = NX * NY;
  const DX = (BOARD[2] - BOARD[0]) / NX;
  const T = new Float32Array(NN), Q = new Float32Array(NN), Wf = new Float32Array(NN);
  const GX = new Float32Array(NN), GY = new Float32Array(NN);
  const KE = new Float32Array(NN), KS = new Float32Array(NN), DIAG = new Float32Array(NN);
  const region = new Uint8Array(NN);
  const KR = [1.5, 2.5, 4, 9, 9], HR = [0.008, 0.014, 0.02, 0.06, 0.06];
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const x = BOARD[0] + (i + 0.5) * DX, y = BOARD[1] + (j + 0.5) * DX;
    let rg = 0;
    if (inR(SUBS, x, y)) rg = 1;
    if (inR(INTP, x, y)) rg = 2;
    if (inR(DIES[0], x, y)) rg = 3; else if (inR(DIES[1], x, y)) rg = 4;
    region[j * NX + i] = rg;
  }
  const harm = (a, b) => 2 * a * b / (a + b);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const n = j * NX + i, k = KR[region[n]];
    KE[n] = i < NX - 1 ? harm(k, KR[region[n + 1]]) : 0;
    KS[n] = j < NY - 1 ? harm(k, KR[region[n + NX]]) : 0;
  }
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const n = j * NX + i;
    DIAG[n] = KE[n] + KS[n] + (i > 0 ? KE[n - 1] : 0) + (j > 0 ? KS[n - NX] : 0) + HR[region[n]];
  }

  // each die: 55 % of its power spread evenly, 45 % in a Gaussian hotspot
  const P = [90, 35], SIG = 0.07 / DX;
  function buildSource() {
    Q.fill(0);
    for (let d = 0; d < 2; d++) {
      const rg = d + 3;
      const cx = (HOT[d][0] - BOARD[0]) / DX, cy = (HOT[d][1] - BOARD[1]) / DX;
      let cells = 0, wsum = 0;
      for (let n = 0; n < NN; n++) {
        if (region[n] !== rg) continue;
        const i = n % NX, j = (n - i) / NX, dx = i + 0.5 - cx, dy = j + 0.5 - cy;
        GX[n] = Math.exp(-(dx * dx + dy * dy) / (2 * SIG * SIG));   // scratch
        cells++; wsum += GX[n];
      }
      const uni = 0.55 * P[d] / cells, gs = 0.45 * P[d] / wsum;
      for (let n = 0; n < NN; n++) if (region[n] === rg) Q[n] += uni + gs * GX[n];
    }
  }

  function sweepHeat(iters) {
    for (let it = 0; it < iters; it++) for (let c = 0; c < 2; c++) for (let j = 0; j < NY; j++) {
      for (let i = (j + c) & 1; i < NX; i += 2) {
        const n = j * NX + i;
        let s = Q[n];
        if (i < NX - 1) s += KE[n] * T[n + 1];
        if (i > 0) s += KE[n - 1] * T[n - 1];
        if (j < NY - 1) s += KS[n] * T[n + NX];
        if (j > 0) s += KS[n - NX] * T[n - NX];
        T[n] += 1.85 * (s / DIAG[n] - T[n]);
      }
    }
  }

  function sweepBend(iters) {   // −∇²w = T, w = 0 outside the board
    const h2 = DX * DX;
    for (let it = 0; it < iters; it++) for (let c = 0; c < 2; c++) for (let j = 0; j < NY; j++) {
      for (let i = (j + c) & 1; i < NX; i += 2) {
        const n = j * NX + i;
        let s = T[n] * h2;
        if (i < NX - 1) s += Wf[n + 1];
        if (i > 0) s += Wf[n - 1];
        if (j < NY - 1) s += Wf[n + NX];
        if (j > 0) s += Wf[n - NX];
        Wf[n] += 1.94 * (s / 4 - Wf[n]);
      }
    }
  }

  // ── mesh: per vertex x, y, base z, kind (0 top, 1 side), side normal, material ──
  const desc = [];
  function vtx(x, y, z, kind, nx, ny, m) { desc.push(x, y, z, kind, nx, ny, m); }
  function quad(a, b, c, d) { [a, b, c, a, c, d].forEach(q => vtx.apply(null, q)); }
  LAYERS.forEach(L => {
    const [x0, y0, x1, y1] = L.r, m = L.m;
    const nx = Math.max(2, Math.ceil((x1 - x0) / 0.05)), ny = Math.max(2, Math.ceil((y1 - y0) / 0.05));
    const X = i => x0 + (x1 - x0) * i / nx, Y = j => y0 + (y1 - y0) * j / ny;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      quad([X(i), Y(j), L.z1, 0, 0, 0, m], [X(i + 1), Y(j), L.z1, 0, 0, 0, m],
           [X(i + 1), Y(j + 1), L.z1, 0, 0, 0, m], [X(i), Y(j + 1), L.z1, 0, 0, 0, m]);
    }
    const wall = (xa, ya, xb, yb, nX, nY) =>
      quad([xa, ya, L.z0, 1, nX, nY, m], [xb, yb, L.z0, 1, nX, nY, m],
           [xb, yb, L.z1, 1, nX, nY, m], [xa, ya, L.z1, 1, nX, nY, m]);
    for (let i = 0; i < nx; i++) { wall(X(i), y0, X(i + 1), y0, 0, -1); wall(X(i), y1, X(i + 1), y1, 0, 1); }
    for (let j = 0; j < ny; j++) { wall(x0, Y(j), x0, Y(j + 1), -1, 0); wall(x1, Y(j), x1, Y(j + 1), 1, 0); }
  });
  // 400 solder joints between substrate and board, as octagonal columns
  for (let bj = 0; bj < 20; bj++) for (let bi = 0; bi < 20; bi++) {
    const cx = -0.9 + 1.8 * bi / 19, cy = -0.72 + 1.44 * bj / 19, r = 0.026;
    for (let k = 0; k < 8; k++) {
      const a0 = k * Math.PI / 4, a1 = (k + 1) * Math.PI / 4, am = (a0 + a1) / 2;
      const p0 = [cx + r * Math.cos(a0), cy + r * Math.sin(a0)], p1 = [cx + r * Math.cos(a1), cy + r * Math.sin(a1)];
      const nX = Math.cos(am), nY = Math.sin(am);
      quad([p0[0], p0[1], 0.09, 1, nX, nY, 5], [p1[0], p1[1], 0.09, 1, nX, nY, 5],
           [p1[0], p1[1], 0.15, 1, nX, nY, 5], [p0[0], p0[1], 0.15, 1, nX, nY, 5]);
    }
  }
  const NV = desc.length / 7;
  const D = new Float32Array(desc);
  desc.length = 0;
  // bilinear sample position of every vertex on the field grid
  const SI = new Int32Array(NV), SFX = new Float32Array(NV), SFY = new Float32Array(NV);
  for (let v = 0; v < NV; v++) {
    const gx = Math.max(0, Math.min(NX - 1.001, (D[v * 7] - BOARD[0]) / DX - 0.5));
    const gy = Math.max(0, Math.min(NY - 1.001, (D[v * 7 + 1] - BOARD[1]) / DX - 0.5));
    const i0 = Math.floor(gx), j0 = Math.floor(gy);
    SI[v] = j0 * NX + i0; SFX[v] = gx - i0; SFY[v] = gy - j0;
  }
  const POS = new Float32Array(NV * 3), NOR = new Float32Array(NV * 3), COL = new Float32Array(NV * 3);

  // colour map shared with the hero (Fig. 001)
  const CMAP = [[0, 41, 98, 218], [0.239, 36, 146, 205], [0.435, 26, 166, 122],
                [0.652, 196, 176, 44], [0.826, 232, 122, 32], [1, 226, 52, 44]];
  const LUT = new Float32Array(256 * 3);
  for (let q = 0; q < 256; q++) {
    const t = q / 255;
    let a = CMAP[0], b = CMAP[CMAP.length - 1];
    for (let m = 0; m < CMAP.length - 1; m++) {
      if (t >= CMAP[m][0] && t <= CMAP[m + 1][0]) { a = CMAP[m]; b = CMAP[m + 1]; break; }
    }
    const f = b[0] === a[0] ? 0 : (t - a[0]) / (b[0] - a[0]);
    for (let ch = 0; ch < 3; ch++) LUT[q * 3 + ch] = (a[ch + 1] + (b[ch + 1] - a[ch + 1]) * f) / 255;
  }

  const TMAXK = 60, WTARGET = 0.28, WCOLOR = 0.4;
  let SCALE = 1, WS = 1, ready = false, mode = 'temp';
  const peakEl = document.getElementById('m2Peak'), whereEl = document.getElementById('m2Where');

  function calibrate() {
    buildSource();
    sweepHeat(600);
    let t0 = 0;
    for (let n = 0; n < NN; n++) if (T[n] > t0) t0 = T[n];
    SCALE = 52 / t0;
    sweepBend(1200);
    let w0 = 0;
    for (let n = 0; n < NN; n++) if (Wf[n] > w0) w0 = Wf[n];
    WS = WTARGET / w0;
    ready = true;
  }

  function samp(F, v) {
    const n = SI[v], fx = SFX[v], fy = SFY[v];
    return (F[n] * (1 - fx) + F[n + 1] * fx) * (1 - fy) + (F[n + NX] * (1 - fx) + F[n + NX + 1] * fx) * fy;
  }

  function rebuild() {
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
      const n = j * NX + i;
      const ip = i < NX - 1 ? n + 1 : n, im = i > 0 ? n - 1 : n;
      const jp = j < NY - 1 ? n + NX : n, jm = j > 0 ? n - NX : n;
      GX[n] = (Wf[ip] - Wf[im]) / (DX * (ip - im || 1));
      GY[n] = (Wf[jp] - Wf[jm]) / (DX * ((jp - jm) / NX || 1));
    }
    const def = mode === 'geo' ? 0 : WS;
    let pk = 0, pn = 0;
    for (let n = 0; n < NN; n++) if (T[n] > pk) { pk = T[n]; pn = n; }
    for (let v = 0; v < NV; v++) {
      const o = v * 7, kind = D[o + 3], m = D[o + 6];
      const w = samp(Wf, v);
      POS[v * 3] = D[o]; POS[v * 3 + 1] = D[o + 1]; POS[v * 3 + 2] = D[o + 2] + w * def;
      if (kind === 0) {
        const nx = -samp(GX, v) * def, ny = -samp(GY, v) * def, l = Math.hypot(nx, ny, 1);
        NOR[v * 3] = nx / l; NOR[v * 3 + 1] = ny / l; NOR[v * 3 + 2] = 1 / l;
      } else {
        NOR[v * 3] = D[o + 4]; NOR[v * 3 + 1] = D[o + 5]; NOR[v * 3 + 2] = 0;
      }
      let q = -1;
      if (mode === 'temp') q = Math.round(samp(T, v) * SCALE / TMAXK * 255);
      else if (mode === 'warp') q = Math.round(w * WS / WCOLOR * 255);
      if (q < 0 && mode === 'geo') {
        COL[v * 3] = MATS[m][0]; COL[v * 3 + 1] = MATS[m][1]; COL[v * 3 + 2] = MATS[m][2];
      } else {
        q = Math.max(0, Math.min(255, q)) * 3;
        COL[v * 3] = LUT[q]; COL[v * 3 + 1] = LUT[q + 1]; COL[v * 3 + 2] = LUT[q + 2];
      }
    }
    upload();
    if (peakEl) peakEl.textContent = (pk * SCALE).toFixed(1) + ' K';
    if (whereEl) whereEl.textContent = NAMES[region[pn]];
  }

  // ── WebGL ──
  const VS = 'attribute vec3 p; attribute vec3 n; attribute vec3 c; uniform mat4 mvp;' +
    'varying vec3 vc; varying vec3 vn;' +
    'void main() { gl_Position = mvp * vec4(p, 1.0); vc = c; vn = n; }';
  const FS = 'precision mediump float; varying vec3 vc; varying vec3 vn;' +
    'void main() { vec3 l = normalize(vec3(0.35, -0.55, 0.8)); vec3 nn = normalize(vn);' +
    ' float d = max(dot(nn, l), 0.0); float f = 0.5 + 0.5 * max(dot(nn, normalize(vec3(-0.6, 0.4, 0.3))), 0.0);' +
    ' gl_FragColor = vec4(vc * (0.42 + 0.5 * d + 0.12 * f), 1.0); }';
  function shader(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  }
  const vs = shader(gl.VERTEX_SHADER, VS), fs = shader(gl.FRAGMENT_SHADER, FS);
  const prog = gl.createProgram();
  if (!vs || !fs) { noGL(); return; }
  gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { noGL(); return; }
  gl.useProgram(prog);
  const uMVP = gl.getUniformLocation(prog, 'mvp');
  const bufs = [['p', POS], ['n', NOR], ['c', COL]].map(([name, arr]) => {
    const b = gl.createBuffer(), loc = gl.getAttribLocation(prog, name);
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, arr.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
    return [b, arr];
  });
  function upload() {
    bufs.forEach(([b, arr]) => { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferSubData(gl.ARRAY_BUFFER, 0, arr); });
  }
  gl.enable(gl.DEPTH_TEST);
  gl.clearColor(0, 0, 0, 0);

  // column-major 4×4 helpers
  function persp(fov, asp, nr, fr) {
    const f = 1 / Math.tan(fov / 2), r = 1 / (nr - fr);
    return [f / asp, 0, 0, 0, 0, f, 0, 0, 0, 0, (fr + nr) * r, -1, 0, 0, 2 * fr * nr * r, 0];
  }
  function lookAt(e, t, u) {
    let z = [e[0] - t[0], e[1] - t[1], e[2] - t[2]], l = Math.hypot(z[0], z[1], z[2]);
    z = z.map(a => a / l);
    let x = [u[1] * z[2] - u[2] * z[1], u[2] * z[0] - u[0] * z[2], u[0] * z[1] - u[1] * z[0]];
    l = Math.hypot(x[0], x[1], x[2]); x = x.map(a => a / l);
    const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
    const d = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -d(x, e), -d(y, e), -d(z, e), 1];
  }
  function mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
    return o;
  }

  let yaw = -2.2, pitch = 0.5, W = 0, H = 0;
  function resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
    kick();
  }
  function render() {
    if (!W || !H) return;
    const dist = 3.85, t = [0, 0, 0.18];
    const eye = [t[0] + dist * Math.cos(pitch) * Math.cos(yaw), t[1] + dist * Math.cos(pitch) * Math.sin(yaw),
                 t[2] + dist * Math.sin(pitch)];
    gl.uniformMatrix4fv(uMVP, false, mul(persp(0.62, W / H, 0.1, 50), lookAt(eye, t, [0, 0, 1])));
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, NV);
  }

  // ── interaction ──
  let dragging = false, touched = false, lx = 0, ly = 0, dirty = true, settle = 0, visible = false, raf = 0;
  canvas.addEventListener('pointerdown', e => {
    dragging = true; touched = true; lx = e.clientX; ly = e.clientY;
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add('is-dragging');
  });
  canvas.addEventListener('pointermove', e => {
    if (!dragging) return;
    yaw -= (e.clientX - lx) * 0.008;
    pitch = Math.max(0.12, Math.min(1.4, pitch + (e.clientY - ly) * 0.006));
    lx = e.clientX; ly = e.clientY;
    kick();
  });
  function release() { dragging = false; canvas.classList.remove('is-dragging'); }
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);

  [['m2P1', 'm2P1v', 0], ['m2P2', 'm2P2v', 1]].forEach(([id, vid, d]) => {
    const input = document.getElementById(id), out = document.getElementById(vid);
    if (!input) return;
    P[d] = +input.value;
    input.addEventListener('input', () => {
      P[d] = +input.value;
      if (out) out.textContent = input.value + ' W';
      dirty = true; kick();
    });
  });

  const MODE_TEXT = { geo: 'Geometry', temp: 'Temperature rise', warp: 'Deformation, exaggerated' };
  const modeEl = document.getElementById('m2Mode');
  const cbTop = document.getElementById('m2CbTop'), cbBot = document.getElementById('m2CbBot');
  const cbar = cbTop ? cbTop.parentNode : null;
  document.querySelectorAll('.m2__view').forEach(btn => {
    btn.setAttribute('aria-pressed', btn.classList.contains('is-on') ? 'true' : 'false');
    btn.addEventListener('click', () => {
      mode = btn.dataset.view;
      document.querySelectorAll('.m2__view').forEach(b => {
        b.classList.toggle('is-on', b === btn);
        b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
      });
      if (modeEl) modeEl.textContent = MODE_TEXT[mode];
      if (cbar) cbar.style.visibility = mode === 'geo' ? 'hidden' : 'visible';
      if (cbTop) cbTop.textContent = mode === 'warp' ? 'max' : TMAXK + ' K';
      if (cbBot) cbBot.textContent = mode === 'warp' ? '0' : '0 K';
      if (ready) rebuild();
      kick();
    });
  });

  const spinning = () => !touched && !reduce;
  function frame() {
    raf = 0;
    if (!visible) return;
    if (!ready) { calibrate(); rebuild(); }
    if (dirty) { buildSource(); dirty = false; settle = 40; }
    if (settle > 0) { sweepHeat(10); sweepBend(30); settle--; rebuild(); }
    if (spinning()) yaw += 0.0025;
    render();
    if (settle > 0 || spinning()) raf = requestAnimationFrame(frame);
  }
  function kick() { if (!raf && visible) raf = requestAnimationFrame(frame); }

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(entries => {
      visible = entries[0].isIntersecting;
      if (visible) kick();
    }, { rootMargin: '120px 0px' }).observe(canvas);
  } else {
    visible = true;
  }
  window.addEventListener('resize', resize);
  resize();
})();

/* ── Rocket · Fig. 008 — the simulated re-entry, whole ship ──────────────
   Draws results exported from the simulation (starship/): the ship with
   flaps, hinge covers and engine bells; its tile-surface and steel
   temperatures every 20 s; the hull-section stress every 5 s; and a
   per-second flight timeline (attitude, dynamic pressure, deceleration,
   flip, landing burn, splashdown). The ship pitches along that timeline,
   airflow streaks scale with dynamic pressure, and hot surfaces glow.    */
(function() {
  const canvas = document.getElementById('rkCanvas');
  if (!canvas) return;
  const $ = id => document.getElementById(id);
  const msg = $('rkMsg');
  const gl = canvas.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: false });
  function fail(text) {
    canvas.hidden = true;
    if (msg) { msg.hidden = false; msg.textContent = text; }
  }
  const NOGL = 'This 3-D view needs WebGL, which this browser has turned off.';
  if (!gl) { fail(NOGL); return; }
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const deriv = gl.getExtension('OES_standard_derivatives');

  // colour map shared with the hero (Fig. 001)
  const CMAP = [[0, 41, 98, 218], [0.239, 36, 146, 205], [0.435, 26, 166, 122],
                [0.652, 196, 176, 44], [0.826, 232, 122, 32], [1, 226, 52, 44]];
  const LUT = new Float32Array(256 * 3);
  for (let q = 0; q < 256; q++) {
    const t = q / 255;
    let a = CMAP[0], b = CMAP[CMAP.length - 1];
    for (let m = 0; m < CMAP.length - 1; m++) {
      if (t >= CMAP[m][0] && t <= CMAP[m + 1][0]) { a = CMAP[m]; b = CMAP[m + 1]; break; }
    }
    const f = b[0] === a[0] ? 0 : (t - a[0]) / (b[0] - a[0]);
    for (let ch = 0; ch < 3; ch++) LUT[q * 3 + ch] = (a[ch + 1] + (b[ch + 1] - a[ch + 1]) * f) / 255;
  }
  // incandescence: dull red from ~750 K to yellow-white near 2000 K (surface data scale 250–1950 K)
  const GT = [700, 850, 1000, 1150, 1300, 1450, 1650, 2000];
  const GC = [[60, 0, 0], [150, 20, 0], [215, 55, 5], [250, 105, 20], [255, 150, 50], [255, 190, 100],
              [255, 220, 160], [255, 240, 215]];
  const GLOW = new Float32Array(256 * 3);
  for (let q = 0; q < 256; q++) {
    const T = 250 + q / 255 * 1700;
    let k = 0;
    while (k < GT.length - 2 && T > GT[k + 1]) k++;
    const f = Math.max(0, Math.min(1, (T - GT[k]) / (GT[k + 1] - GT[k])));
    const w = Math.pow(Math.max(0, Math.min(1, (T - 720) / 1180)), 0.9);
    for (let ch = 0; ch < 3; ch++) GLOW[q * 3 + ch] = (GC[k][ch] + (GC[k + 1][ch] - GC[k][ch]) * f) / 255 * w;
  }
  // steel view: the data's 250–1050 K bytes re-mapped onto a 260–500 K colour scale
  const STEEL_LO = 260, STEEL_HI = 500;
  const STEELMAP = new Uint8Array(256);
  for (let q = 0; q < 256; q++) {
    const T = 250 + q / 255 * 800;
    STEELMAP[q] = Math.max(0, Math.min(255, Math.round((T - STEEL_LO) / (STEEL_HI - STEEL_LO) * 255)));
  }
  const STRESS_MAX = 160;

  // ── ship shader ──
  const VS =
    'attribute vec3 p; attribute vec3 n; attribute vec3 c; attribute float info;' +
    'uniform mat4 vp; uniform mat3 rot; uniform vec3 off;' +
    'varying vec3 vc; varying vec3 vn; varying vec3 vnm; varying vec3 vw; varying vec3 vm; varying float vi;' +
    'void main() { vec3 w = rot * p + off; gl_Position = vp * vec4(w, 1.0);' +
    ' vc = c; vn = rot * n; vnm = n; vw = w; vm = p; vi = info; }';
  const FS = (deriv ? '#extension GL_OES_standard_derivatives : enable\n' : '#define fwidth(x) (0.02)\n') + `
    precision highp float;
    uniform vec3 eye; uniform float ext; uniform vec3 vdir; uniform float sheath;
    varying vec3 vc; varying vec3 vn; varying vec3 vnm; varying vec3 vw; varying vec3 vm; varying float vi;
    const float CELL = 0.2944;                 /* hexagonal tiles, 0.17 m circumradius */
    float hash(vec2 q) { return fract(sin(dot(q, vec2(12.9898, 78.233))) * 43758.5453); }
    float hexEdge(vec2 m, out vec2 id) {       /* metres to the nearest tile edge */
      vec2 uv = m / CELL, r = vec2(1.0, 1.7320508), h = r * 0.5;
      vec2 a = mod(uv, r) - h, b = mod(uv - h, r) - h;
      vec2 g = dot(a, a) < dot(b, b) ? a : b;
      id = uv - g;
      vec2 q = abs(g);
      return (0.5 - max(dot(q, normalize(r)), q.x)) * CELL;
    }
    void main() {
      float info = floor(vi + 0.5);
      float kind = mod(info, 8.0), vt = floor(info / 8.0);
      vec3 N = normalize(vn), Nm = normalize(vnm), V = normalize(eye - vw);
      if (dot(N, V) < 0.0) { N = -N; Nm = -Nm; }
      float zs = vm.x + 26.0, rr = length(vm.yz), psi = atan(vm.y, -vm.z);
      bool tile = false; float gap = 0.0, seam = 0.0, tone = 0.0;
      vec2 id;
      if (kind < 0.5) {
        float e = hexEdge(vec2(psi * rr, zs), id);
        tile = abs(id.x * CELL / max(rr, 0.4)) <= 1.745 && zs > 0.3;
        if (tile) {
          float fw = fwidth(e), fade = 1.0 - smoothstep(0.012, 0.045, fw);
          gap = mix(0.09, 1.0 - smoothstep(0.007, 0.007 + fw, e), fade);
          tone = hash(id) * fade + 0.5 * (1.0 - fade);
        } else {
          float ring = 1.83, dz = abs(fract(zs / ring + 0.5) - 0.5) * ring;
          float off = mod(floor(zs / ring), 2.0) * 1.0472;
          float dv = abs(mod(psi - off + 1.0472, 2.0944) - 1.0472) * rr;
          float d = min(dz, dv), fw = fwidth(d);
          seam = (1.0 - smoothstep(0.011, 0.011 + fw, d)) * (1.0 - smoothstep(0.03, 0.09, fw));
        }
      } else if (kind < 2.5 && vt > 0.5) {
        tile = true;
        float e = hexEdge(abs(Nm.z) > 0.6 ? vm.xy : vm.xz, id);
        float fw = fwidth(e), fade = 1.0 - smoothstep(0.012, 0.045, fw);
        gap = mix(0.09, 1.0 - smoothstep(0.007, 0.007 + fw, e), fade);
        tone = hash(id) * fade + 0.5 * (1.0 - fade);
      }
      vec3 L1 = normalize(vec3(0.35, -0.45, 0.82)), L2 = normalize(vec3(-0.5, 0.6, -0.45));
      float d1 = max(dot(N, L1), 0.0), d2 = max(dot(N, L2), 0.0);
      float sp = max(dot(N, normalize(L1 + V)), 0.0);
      float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
      vec3 col;
      if (ext > 0.5) {
        if (tile) {
          vec3 base = mix(vec3(0.085 + 0.045 * tone), vec3(0.36, 0.36, 0.37), gap * 0.75);
          col = base * (0.55 + 0.95 * d1 + 0.45 * d2) + 0.08 * pow(sp, 18.0) + vec3(0.16, 0.17, 0.19) * rim;
          col += vc * (1.0 - 0.45 * gap);
        } else if (kind > 4.5) {
          col = vec3(0.055, 0.05, 0.048) * (0.6 + 0.5 * d1);
        } else if (kind > 2.5 && kind < 3.5) {
          col = vec3(0.16, 0.16, 0.17) * (0.45 + 0.6 * d1 + 0.3 * d2);
        } else {
          vec3 st = kind > 3.5 ? vec3(0.36, 0.35, 0.34) : vec3(0.66, 0.68, 0.71);
          float sky = clamp(reflect(-V, N).z * 0.5 + 0.5, 0.0, 1.0);
          vec3 env = mix(vec3(0.10, 0.11, 0.13), vec3(0.80, 0.82, 0.86), smoothstep(0.35, 0.85, sky));
          col = st * (0.10 + 0.48 * d1 + 0.12 * d2) + st * env * 0.42 + vec3(0.9) * pow(sp, 80.0) * 0.5;
          col *= 1.0 - 0.38 * seam;
          col += vec3(0.12, 0.13, 0.15) * rim + vc;
        }
        /* plasma sheath on the faces meeting the flow */
        float face = max(dot(Nm, vdir), 0.0);
        col += sheath * vec3(1.0, 0.42, 0.30) * pow(face, 1.6) * (0.35 + 0.9 * rim);
      } else {
        float lit = 0.45 + 0.5 * d1 + 0.15 * d2;
        col = vc * lit + 0.05 * pow(sp, 40.0);
        if (tile) col *= 1.0 - 0.32 * gap - 0.05 * tone;
        else col *= 1.0 - 0.28 * seam;
        if (kind > 4.5) col *= 0.35;
      }
      gl_FragColor = vec4(col, 1.0);
    }`;
  // ── effects shader: airflow streaks, engine plume, sea surface ──
  const VS2 = 'attribute vec3 p; attribute vec4 c; uniform mat4 vp; varying vec4 vc;' +
    'void main() { gl_Position = vp * vec4(p, 1.0); vc = c; }';
  const FS2 = 'precision mediump float; varying vec4 vc; void main() { gl_FragColor = vc; }';

  function program(vsrc, fsrc) {
    const mk = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    };
    const v = mk(gl.VERTEX_SHADER, vsrc), f = mk(gl.FRAGMENT_SHADER, fsrc);
    if (!v || !f) return null;
    const pr = gl.createProgram();
    gl.attachShader(pr, v); gl.attachShader(pr, f); gl.linkProgram(pr);
    return gl.getProgramParameter(pr, gl.LINK_STATUS) ? pr : null;
  }
  const prog = program(VS, FS), fx = program(VS2, FS2);
  if (!prog || !fx) { fail(NOGL); return; }
  const U = {};
  ['vp', 'rot', 'off', 'eye', 'ext', 'vdir', 'sheath'].forEach(k => { U[k] = gl.getUniformLocation(prog, k); });
  const uVP2 = gl.getUniformLocation(fx, 'vp');
  const fxP = gl.getAttribLocation(fx, 'p'), fxC = gl.getAttribLocation(fx, 'c');
  gl.enable(gl.DEPTH_TEST);
  gl.clearColor(0, 0, 0, 0);

  // column-major 4×4 helpers
  function persp(fov, asp, nr, fr) {
    const f = 1 / Math.tan(fov / 2), r = 1 / (nr - fr);
    return [f / asp, 0, 0, 0, 0, f, 0, 0, 0, 0, (fr + nr) * r, -1, 0, 0, 2 * fr * nr * r, 0];
  }
  function lookAt(e, t, u) {
    let z = [e[0] - t[0], e[1] - t[1], e[2] - t[2]], l = Math.hypot(z[0], z[1], z[2]);
    z = z.map(a => a / l);
    let x = [u[1] * z[2] - u[2] * z[1], u[2] * z[0] - u[0] * z[2], u[0] * z[1] - u[1] * z[0]];
    l = Math.hypot(x[0], x[1], x[2]); x = x.map(a => a / l);
    const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
    const d = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    return { m: [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -d(x, e), -d(y, e), -d(z, e), 1], x, y };
  }
  function mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
    return o;
  }

  // ── state ──
  let meta = null, fl = null, nv = 0, ntri = 0, nn = 0, nf = 0;
  let REF = null, WT = null, SURF = null, STEEL = null, VM = null, COL = null, NODEQ = null, colBuf = null;
  let VPSI = null, VBAR = null, shipBufs = null, ib = null;
  let ready = false, loading = false;
  let tSim = 230, mode = 'ext', playing = false, userPaused = false;
  const HOME = { yaw: -1.78, pitch: -0.16, dist: 92 };
  let yaw = HOME.yaw, pitch = HOME.pitch, dist = HOME.dist, pan = [0, 0, 0], W = 0, H = 0, camX = [1, 0, 0], camY = [0, 0, 1];
  let ROT = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]), OFF = [0, 0, 0], VDIR = [0, 0, 0], VDIR_W = [-1, 0, 0];
  let flowK = 0, heatK = 0, sheathK = 0, plumeK = 0, sea = false, center = [0, 0, 0], bias = 0;

  const slider = $('rkT'), playBtn = $('rkPlay');

  function load() {
    if (loading) return;
    loading = true;
    const get = (u, kind) => fetch('starship/' + u).then(r => { if (!r.ok) throw r.status; return kind === 'json' ? r.json() : r.arrayBuffer(); });
    Promise.all([get('ship.json', 'json'), get('ship.bin'), get('flight.json', 'json'), get('stress.bin')])
      .then(([m, buf, f, sbuf]) => {
        meta = m; fl = f; nv = m.nv; ntri = m.ntri; nn = m.nn; nf = m.nf;
        const o = m.offsets;
        const pos = new Float32Array(buf, o.pos, nv * 3);
        const nor = new Int8Array(buf, o.nor, nv * 4);
        const info = new Uint8Array(buf, o.info, nv);
        REF = new Uint16Array(buf, o.ref, nv * 3);
        WT = new Uint8Array(buf, o.w, nv * 3);
        const tri = new Uint16Array(buf, o.tri, ntri * 3);
        SURF = new Uint8Array(buf, o.surface, nf * nn);
        STEEL = new Uint8Array(buf, o.steel, nf * nn);
        VM = new Uint8Array(sbuf);
        COL = new Float32Array(nv * 3);
        NODEQ = new Float32Array(nn);
        // hull-section stress lives on the barrel: angle index and barrel flag per vertex
        const np = f.stress.n_psi;
        VPSI = new Uint8Array(nv); VBAR = new Uint8Array(nv);
        for (let v = 0; v < nv; v++) {
          const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
          let ps = Math.atan2(y, -z); if (ps < 0) ps += 2 * Math.PI;
          VPSI[v] = Math.round(ps / (2 * Math.PI) * np) % np;
          const zs = x + 26;
          VBAR[v] = (info[v] & 7) === 0 && zs > 0.3 && zs < 34 ? 1 : 0;
        }
        const attr = (name, arr, size, type, norm, stride, usage) => {
          const b = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, b);
          gl.bufferData(gl.ARRAY_BUFFER, arr, usage || gl.STATIC_DRAW);
          return { b, loc: gl.getAttribLocation(prog, name), size, type, norm, stride };
        };
        shipBufs = [attr('p', pos, 3, gl.FLOAT, false, 0), attr('n', nor, 3, gl.BYTE, true, 4),
                    attr('info', info, 1, gl.UNSIGNED_BYTE, false, 0), attr('c', COL, 3, gl.FLOAT, false, 0, gl.DYNAMIC_DRAW)];
        colBuf = shipBufs[3].b;
        ib = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, tri, gl.STATIC_DRAW);
        if (slider) slider.max = String(f.n - 1);
        ready = true;
        if (msg) msg.hidden = true;
        update();
        if (!reduce && !userPaused) setPlaying(true);
        kick();
      }).catch(() => fail('The simulation data could not be loaded.'));
  }

  // ── flight state at tSim ──
  function at(arr, t) {
    const i = Math.max(0, Math.min(arr.length - 2, Math.floor(t))), w = Math.max(0, Math.min(1, t - i));
    const a = arr[i], b = arr[i + 1];
    if (a === null || b === null) return a === null ? b : a;
    return a * (1 - w) + b * w;
  }
  const PHASES = ['Entry, belly first', 'Subsonic fall', 'Flip and landing burn', 'Splashdown', 'Afloat'];

  function flight() {
    const th = at(fl.theta_deg, tSim) * Math.PI / 180, ga = at(fl.gamma_deg, tSim) * Math.PI / 180;
    const c = Math.cos(th), s = Math.sin(th);
    // model -> world: turn to move left, then pitch the nose up by theta
    ROT = new Float32Array([-c, 0, s, 0, -1, 0, s, 0, c]);
    const ph = fl.phase[Math.min(fl.n - 1, Math.round(tSim))];
    if (ph >= 3) {                                  // tip over about the base, which sits at the sea surface
      const base = [-26 * -c, 0, -26 * s];
      OFF = [-base[0], 0, -2.4 - base[2]];
    } else {
      OFF = [0, 0, 0];
    }
    center = OFF.slice();
    // frame the engines and plume while the ship stands on its burn
    bias = ph === 2 ? -17 * Math.min(1, (tSim - fl.events.flip) / 4) : 0;
    VDIR_W = [-Math.cos(ga), 0, Math.sin(ga)];       // direction of travel
    // the same direction in model coordinates (ROT is orthogonal: inverse = transpose)
    VDIR = [ROT[0] * VDIR_W[0] + ROT[1] * VDIR_W[1] + ROT[2] * VDIR_W[2],
            ROT[3] * VDIR_W[0] + ROT[4] * VDIR_W[1] + ROT[5] * VDIR_W[2],
            ROT[6] * VDIR_W[0] + ROT[7] * VDIR_W[1] + ROT[8] * VDIR_W[2]];
    const q = at(fl.qdyn_kPa, tSim) || 0, hf = at(fl.flux_kW_m2, tSim) || 0, flow = at(fl.flow, tSim) || 0;
    flowK = flow * Math.min(1, 0.06 + 0.94 * Math.sqrt(q / 5.7));
    heatK = Math.min(1, hf / 228);
    sheathK = Math.pow(heatK, 1.3) * 0.75;
    plumeK = ph === 2 ? Math.max(0, at(fl.decel_g, tSim) / 2.5) : 0;
    sea = ph >= 3;
    return ph;
  }

  function fmt(v, unit, n) { return v === null || v === undefined || Number.isNaN(v) ? '—' : (n === undefined ? v : v.toFixed(n)) + unit; }

  function update() {
    if (!ready) return;
    const ph = flight();
    // temperature fields every 20 s, stress every 5 s: linear in time
    const ft = meta.t, k0 = Math.max(0, Math.min(nf - 2, Math.floor(tSim / (ft[1] - ft[0])))), w = Math.max(0, Math.min(1, (tSim - ft[k0]) / (ft[k0 + 1] - ft[k0])));
    const st = fl.stress.t, j0 = Math.max(0, Math.min(st.length - 2, Math.floor(tSim / (st[1] - st[0])))), ws = Math.max(0, Math.min(1, (tSim - st[j0]) / (st[j0 + 1] - st[j0])));
    if (mode === 'stress') {
      const np = fl.stress.n_psi, a0 = j0 * np, a1 = (j0 + 1) * np;
      for (let v = 0, j = 0; v < nv; v++, j += 3) {
        if (VBAR[v]) {
          const q = Math.round(VM[a0 + VPSI[v]] * (1 - ws) + VM[a1 + VPSI[v]] * ws) * 3;
          COL[j] = LUT[q]; COL[j + 1] = LUT[q + 1]; COL[j + 2] = LUT[q + 2];
        } else {
          COL[j] = COL[j + 1] = COL[j + 2] = 0.5;
        }
      }
    } else {
      const F = mode === 'steel' ? STEEL : SURF, a0 = k0 * nn, a1 = (k0 + 1) * nn;
      for (let i = 0; i < nn; i++) NODEQ[i] = F[a0 + i] * (1 - w) + F[a1 + i] * w;
      const TAB = mode === 'ext' ? GLOW : LUT;
      for (let v = 0, j = 0; v < nv; v++, j += 3) {
        let q = Math.round((NODEQ[REF[j]] * WT[j] + NODEQ[REF[j + 1]] * WT[j + 1] + NODEQ[REF[j + 2]] * WT[j + 2]) / 255);
        if (mode === 'steel') q = STEELMAP[q];
        q *= 3;
        COL[j] = TAB[q]; COL[j + 1] = TAB[q + 1]; COL[j + 2] = TAB[q + 2];
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, COL);

    // readouts
    const lerp = (arr, k, ww) => arr[k] * (1 - ww) + arr[k + 1] * ww;
    $('rkClock').textContent = 'T+ ' + Math.round(tSim) + ' s';
    $('rkPhase').textContent = PHASES[ph];
    const alt = at(fl.alt_km, tSim), spd = at(fl.speed_m_s, tSim), mach = at(fl.mach, tSim);
    $('rkAlt').textContent = alt > 0.05 ? (alt >= 10 ? alt.toFixed(1) : alt.toFixed(2)) + ' km' : 'sea level';
    $('rkSpd').textContent = spd >= 1000 ? (spd / 1000).toFixed(2) + ' km/s' + (mach ? ' · M' + Math.round(mach) : '') : Math.round(spd) + ' m/s';
    $('rkPitch').textContent = Math.round(at(fl.theta_deg, tSim)) + '°';
    $('rkQ').textContent = fmt(at(fl.qdyn_kPa, tSim), ' kPa', 1);
    $('rkG').textContent = fmt(at(fl.decel_g, tSim), ' g', 2);
    $('rkFlux').textContent = fmt(at(fl.flux_kW_m2, tSim), ' kW/m²', 0);
    $('rkTile').textContent = Math.round(lerp(meta.hot_tile_K, k0, w)) + ' K';
    $('rkSteel').textContent = Math.round(lerp(meta.steel_under_K, k0, w)) + ' K';
    $('rkBare').textContent = Math.round(lerp(meta.bare_steel_K, k0, w)) + ' K';
    $('rkVM').textContent = Math.round(lerp(fl.stress.peak_MPa, j0, ws)) + ' MPa';
    if (slider && !slider.matches(':active')) slider.value = String(Math.round(tSim));
  }

  // ── effects: airflow streaks (world frame), engine plume, sea ──
  const NP = 1500, BOX = 46, PART = new Float32Array(NP * 3);
  const rnd = (a, b) => a + Math.random() * (b - a);
  for (let i = 0; i < NP; i++) { PART[i * 3] = rnd(-BOX, BOX); PART[i * 3 + 1] = rnd(-19, 19); PART[i * 3 + 2] = rnd(-13, 13); }
  const NPL = 220, PLUME = new Float32Array(NPL * 4);
  for (let i = 0; i < NPL; i++) { PLUME[i * 4] = Math.random(); PLUME[i * 4 + 1] = Math.floor(Math.random() * 3); PLUME[i * 4 + 2] = rnd(-1, 1); PLUME[i * 4 + 3] = rnd(-1, 1); }
  const FXMAX = (NP + NPL) * 2 + 3 * 2 * 24 * 6 + 6;
  const FXP = new Float32Array(FXMAX * 3), FXC = new Float32Array(FXMAX * 4);
  const fxPB = gl.createBuffer(), fxCB = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, fxPB); gl.bufferData(gl.ARRAY_BUFFER, FXP.byteLength, gl.DYNAMIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, fxCB); gl.bufferData(gl.ARRAY_BUFFER, FXC.byteLength, gl.DYNAMIC_DRAW);

  function rotW(v) {                                 // model -> world (rotation and offset)
    return [ROT[0] * v[0] + ROT[3] * v[1] + ROT[6] * v[2] + OFF[0],
            ROT[1] * v[0] + ROT[4] * v[1] + ROT[7] * v[2] + OFF[1],
            ROT[2] * v[0] + ROT[5] * v[1] + ROT[8] * v[2] + OFF[2]];
  }
  function deflect(p, ax) {                          // push a point out of the shock envelope around the hull
    const s = Math.max(-26, Math.min(26, p[0] * ax[0] + p[1] * ax[1] + p[2] * ax[2]));
    const r = [p[0] - s * ax[0], p[1] - s * ax[1], p[2] - s * ax[2]];
    const d = Math.hypot(r[0], r[1], r[2]), Rs = 6.6;
    if (d >= Rs || d < 1e-6) return p;
    const k = Rs / d;
    return [s * ax[0] + r[0] * k, s * ax[1] + r[1] * k, s * ax[2] + r[2] * k];
  }

  function buildFx(dt) {
    let nl = 0;
    const put = (p, c) => {
      FXP[nl * 3] = p[0]; FXP[nl * 3 + 1] = p[1]; FXP[nl * 3 + 2] = p[2];
      FXC[nl * 4] = c[0]; FXC[nl * 4 + 1] = c[1]; FXC[nl * 4 + 2] = c[2]; FXC[nl * 4 + 3] = c[3];
      nl++;
    };
    if (flowK > 0.01) {
      const f = [-VDIR_W[0], -VDIR_W[1], -VDIR_W[2]];            // air relative to the ship
      const e1 = [-f[2], 0, f[0]], e2 = [0, 1, 0];
      const ax = [ROT[0], ROT[1], ROT[2]];                          // nose axis in world
      const spd = at(fl.speed_m_s, tSim) || 0;
      const vis = reduce ? 0 : 14 + 52 * Math.min(1, spd / 7500);
      const len = 4 + 16 * Math.min(1, spd / 7500);
      const cold = [0.80, 0.88, 1.0], hot = [1.0, 0.62, 0.42], hk = Math.pow(heatK, 0.7);
      const col = [cold[0] + (hot[0] - cold[0]) * hk, cold[1] + (hot[1] - cold[1]) * hk, cold[2] + (hot[2] - cold[2]) * hk];
      for (let i = 0; i < NP; i++) {
        let a = PART[i * 3] + vis * dt;
        if (a > BOX) { a = -BOX; PART[i * 3 + 1] = rnd(-19, 19); PART[i * 3 + 2] = rnd(-13, 13); }
        PART[i * 3] = a;
        const b = PART[i * 3 + 1], c2 = PART[i * 3 + 2];
        const P = [a * f[0] + b * e1[0] + c2 * e2[0] + center[0], a * f[1] + b * e1[1] + c2 * e2[1] + center[1], a * f[2] + b * e1[2] + c2 * e2[2] + center[2]];
        const Q = [P[0] - len * f[0], P[1] - len * f[1], P[2] - len * f[2]];
        const rel = p => [p[0] - center[0], p[1] - center[1], p[2] - center[2]];
        const dp = deflect(rel(P), ax), dq = deflect(rel(Q), ax);
        const edge = Math.min(1, (BOX - Math.abs(a)) / 10);
        const al = flowK * edge * 0.75;
        put([dp[0] + center[0], dp[1] + center[1], dp[2] + center[2]], [col[0], col[1], col[2], al]);
        put([dq[0] + center[0], dq[1] + center[1], dq[2] + center[2]], [col[0], col[1], col[2], 0]);
      }
    }
    if (plumeK > 0.01) {
      const ENG = [[90, 1.35], [210, 1.35], [330, 1.35]];
      const Lp = 16 * plumeK;
      for (let i = 0; i < NPL; i++) {
        let u = PLUME[i * 4] + (reduce ? 0 : dt * 2.2);
        if (u > 1) u -= 1;
        PLUME[i * 4] = u;
        const e = ENG[PLUME[i * 4 + 1]], an = e[0] * Math.PI / 180;
        const spread = 0.45 + 1.6 * u;
        const m = [-27.6 - u * Lp, e[1] * Math.cos(an) + PLUME[i * 4 + 2] * spread, e[1] * Math.sin(an) + PLUME[i * 4 + 3] * spread];
        const m2 = [m[0] - 1.2 - 2 * u, m[1], m[2]];
        const hot = [1.0, 0.75 - 0.35 * u, 0.45 - 0.35 * u, (1 - u) * 0.8 * plumeK];
        put(rotW(m), hot);
        put(rotW(m2), [hot[0], hot[1], hot[2], 0]);
      }
    }
    const nLines = nl;
    if (plumeK > 0.01) {                             // three glowing exhaust cones, outer sheath and bright core
      const SEG = 24, now = performance.now() / 1000;
      [[90, 1.35], [210, 1.35], [330, 1.35]].forEach((e, ei) => {
        const an = e[0] * Math.PI / 180, cy = e[1] * Math.cos(an), cz = e[1] * Math.sin(an);
        const flick = reduce ? 1 : 0.9 + 0.1 * Math.sin(now * 37 + ei * 2.1) * Math.sin(now * 23 + ei);
        [[0.62, 2.1, 15 * plumeK * flick, [1.0, 0.55, 0.22], 0.55], [0.40, 0.8, 7 * plumeK * flick, [1.0, 0.93, 0.80], 0.85]].forEach(layer => {
          const [r0, r1, L, cc, a0] = layer;
          for (let k = 0; k < SEG; k++) {
            const a1 = k / SEG * 2 * Math.PI, a2 = (k + 1) / SEG * 2 * Math.PI;
            const p0 = rotW([-27.55, cy + r0 * Math.cos(a1), cz + r0 * Math.sin(a1)]);
            const p1 = rotW([-27.55, cy + r0 * Math.cos(a2), cz + r0 * Math.sin(a2)]);
            const q0 = rotW([-27.55 - L, cy + r1 * Math.cos(a1), cz + r1 * Math.sin(a1)]);
            const q1 = rotW([-27.55 - L, cy + r1 * Math.cos(a2), cz + r1 * Math.sin(a2)]);
            const A = [cc[0], cc[1], cc[2], a0 * plumeK], B = [cc[0], cc[1] * 0.7, cc[2] * 0.5, 0];
            put(p0, A); put(p1, A); put(q1, B);
            put(p0, A); put(q1, B); put(q0, B);
          }
        });
      });
    }
    const nGlow = nl;
    if (sea) {
      const z = -2.4, S = 160, cx = center[0];
      const c = [0.16, 0.24, 0.30, 0.82];
      [[cx - S, -S], [cx + S, -S], [cx + S, S], [cx - S, -S], [cx + S, S], [cx - S, S]].forEach(q => put([q[0], q[1], z], c));
    }
    return { nLines, nGlow, nAll: nl };
  }

  function resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
    kick();
  }

  function render(dt) {
    if (!ready || !W || !H) return;
    const d = dist * Math.pow(Math.max(1, 2.4 / (W / H)), 0.85);   // keep the whole ship in narrow canvases
    const tg = [center[0] + pan[0], center[1] + pan[1], center[2] + pan[2] + bias];
    const pt = sea ? Math.max(pitch, 0.22) : pitch;                  // stay above the sea once it is there
    const eye = [tg[0] + d * Math.cos(pt) * Math.cos(yaw), tg[1] + d * Math.cos(pt) * Math.sin(yaw), tg[2] + d * Math.sin(pt)];
    const la = lookAt(eye, tg, [0, 0, 1]);
    camX = la.x; camY = la.y;
    const vp = mul(persp(0.62, W / H, Math.max(0.3, d * 0.02), d + 220), la.m);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // ship
    gl.useProgram(prog);
    shipBufs.forEach(a => {
      gl.bindBuffer(gl.ARRAY_BUFFER, a.b);
      gl.enableVertexAttribArray(a.loc);
      gl.vertexAttribPointer(a.loc, a.size, a.type, a.norm, a.stride, 0);
    });
    gl.uniformMatrix4fv(U.vp, false, vp);
    gl.uniformMatrix3fv(U.rot, false, ROT);
    gl.uniform3fv(U.off, OFF);
    gl.uniform3fv(U.eye, eye);
    gl.uniform1f(U.ext, mode === 'ext' ? 1 : 0);
    gl.uniform3fv(U.vdir, VDIR);
    gl.uniform1f(U.sheath, sheathK);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.drawElements(gl.TRIANGLES, ntri * 3, gl.UNSIGNED_SHORT, 0);
    shipBufs.forEach(a => gl.disableVertexAttribArray(a.loc));

    // effects
    const fxn = buildFx(dt);
    if (!fxn.nAll) return;
    gl.useProgram(fx);
    gl.uniformMatrix4fv(uVP2, false, vp);
    gl.bindBuffer(gl.ARRAY_BUFFER, fxPB); gl.bufferSubData(gl.ARRAY_BUFFER, 0, FXP.subarray(0, fxn.nAll * 3));
    gl.enableVertexAttribArray(fxP); gl.vertexAttribPointer(fxP, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, fxCB); gl.bufferSubData(gl.ARRAY_BUFFER, 0, FXC.subarray(0, fxn.nAll * 4));
    gl.enableVertexAttribArray(fxC); gl.vertexAttribPointer(fxC, 4, gl.FLOAT, false, 0, 0);
    gl.enable(gl.BLEND);
    gl.depthMask(false);
    if (fxn.nLines) {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.drawArrays(gl.LINES, 0, fxn.nLines);
    }
    if (fxn.nGlow > fxn.nLines) {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.drawArrays(gl.TRIANGLES, fxn.nLines, fxn.nGlow - fxn.nLines);
    }
    if (fxn.nAll > fxn.nGlow) {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArrays(gl.TRIANGLES, fxn.nGlow, fxn.nAll - fxn.nGlow);
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disableVertexAttribArray(fxP); gl.disableVertexAttribArray(fxC);
  }

  // ── interaction: drag rotates, shift- or right-drag pans, pinch / ctrl-wheel / buttons zoom ──
  let dragging = false, panning = false, lx = 0, ly = 0, visible = false, raf = 0, last = 0;
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('pointerdown', e => {
    dragging = true; panning = e.shiftKey || e.button === 2; lx = e.clientX; ly = e.clientY;
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add('is-dragging');
  });
  canvas.addEventListener('pointermove', e => {
    if (!dragging) return;
    const dx = e.clientX - lx, dy = e.clientY - ly;
    lx = e.clientX; ly = e.clientY;
    if (panning) {
      const s = dist * 0.0016;
      for (let i = 0; i < 3; i++) pan[i] += (-dx * camX[i] + dy * camY[i]) * s;
    } else {
      yaw -= dx * 0.008;
      pitch = Math.max(-1.35, Math.min(1.35, pitch + dy * 0.006));
    }
    kick();
  });
  function release() { dragging = false; canvas.classList.remove('is-dragging'); }
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  function zoom(f) { dist = Math.max(6, Math.min(160, dist * f)); kick(); }
  canvas.addEventListener('wheel', e => {
    if (!e.ctrlKey && !e.metaKey) return;          // plain wheel keeps scrolling the page; pinch zooms
    e.preventDefault();
    zoom(Math.exp(e.deltaY * 0.01));
  }, { passive: false });
  const zin = $('rkZoomIn'), zout = $('rkZoomOut'), zres = $('rkReset');
  if (zin) zin.addEventListener('click', () => zoom(0.7));
  if (zout) zout.addEventListener('click', () => zoom(1 / 0.7));
  if (zres) zres.addEventListener('click', () => {
    yaw = HOME.yaw; pitch = HOME.pitch; dist = HOME.dist; pan = [0, 0, 0]; kick();
  });

  function setPlaying(on) {
    playing = on;
    if (playBtn) {
      playBtn.textContent = on ? 'Pause' : 'Play';
      playBtn.setAttribute('aria-label', on ? 'Pause' : 'Play');
      playBtn.classList.toggle('is-on', on);
    }
    last = 0;
    kick();
  }
  if (playBtn) playBtn.addEventListener('click', () => {
    userPaused = playing;
    if (!playing && tSim >= 1499) tSim = 0;
    setPlaying(!playing);
  });
  if (slider) slider.addEventListener('input', () => {
    userPaused = true; setPlaying(false);
    tSim = +slider.value; update(); kick();
  });

  const MODE_TEXT = { ext: 'Exterior, glowing with heat', surface: 'Surface temperature', steel: 'Steel temperature',
                      stress: 'Hull stress (von Mises)' };
  const CBAR = { surface: ['1950 K', '250 K'], steel: [STEEL_HI + '+ K', STEEL_LO + ' K'], stress: [STRESS_MAX + ' MPa', '0 MPa'] };
  const cbTop = $('rkCbTop'), cbBot = $('rkCbBot'), cbar = cbTop ? cbTop.parentNode : null;
  const views = document.querySelectorAll('.rk__view');
  function setMode(m) {
    mode = m;
    views.forEach(b => {
      b.classList.toggle('is-on', b.dataset.view === m);
      b.setAttribute('aria-pressed', b.dataset.view === m ? 'true' : 'false');
    });
    $('rkMode').textContent = MODE_TEXT[m];
    if (cbar) cbar.style.visibility = m === 'ext' ? 'hidden' : 'visible';
    if (CBAR[m]) { cbTop.textContent = CBAR[m][0]; cbBot.textContent = CBAR[m][1]; }
    update(); kick();
  }
  views.forEach(btn => btn.addEventListener('click', () => setMode(btn.dataset.view)));
  setMode('ext');

  // playback: a minute of flight per second, slowed to 4 s per second through the flip and splashdown
  function rate(t) { return t > 928 && t < 975 ? 4 : 60; }
  function frame(now) {
    raf = 0;
    if (!visible) return;
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    if (playing && ready) {
      tSim += dt * rate(tSim);
      if (tSim > 1500) tSim = 0;
      update();
    }
    render(dt);
    const moving = !reduce && (flowK > 0.01 || plumeK > 0.01);
    if (playing || dragging || moving) raf = requestAnimationFrame(frame);
  }
  function kick() { if (!raf && visible) { raf = requestAnimationFrame(frame); } }

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(entries => {
      visible = entries[0].isIntersecting;
      if (visible) { load(); last = 0; kick(); }
    }, { rootMargin: '400px 0px' }).observe(canvas);
  } else {
    visible = true; load();
  }
  window.addEventListener('resize', resize);
  resize();
})();

/* Horizontal-scroll-on-vertical-scroll gallery
   Maps vertical scroll progress through the .hscroll section onto a
   horizontal translation of the .hscroll__track */
(function() {
  const section = document.querySelector('.hscroll');
  const track = document.getElementById('hscrollTrack');
  const prog = document.getElementById('hscrollProgress');
  if (!section || !track) return;

  const mql = window.matchMedia('(max-width: 720px)');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');

  let maxX = 0;
  let ticking = false;

  function getCurrentX() {
    const t = track.style.transform || '';
    const m = t.match(/translate3d\(\s*(-?\d+(?:\.\d+)?)/);
    return m ? -parseFloat(m[1]) : 0;
  }

  function measure() {
    const lastSlide = track.lastElementChild;
    if (!lastSlide) { maxX = 0; return; }
    const trackRect = track.getBoundingClientRect();
    const lastRect = lastSlide.getBoundingClientRect();
    const currentX = getCurrentX();
    const contentEnd = (lastRect.right - trackRect.left) + currentX;
    const trailingPad = parseFloat(getComputedStyle(track).paddingRight || 0);
    maxX = contentEnd - window.innerWidth + trailingPad;
    if (maxX < 0) maxX = 0;
  }

  function update() {
    if (mql.matches || reduce.matches) {
      track.style.transform = '';
      if (prog) prog.style.width = '0%';
      return;
    }
    const rect = section.getBoundingClientRect();
    const total = section.offsetHeight - window.innerHeight;
    let p = total > 0 ? (-rect.top) / total : 0;
    p = Math.max(0, Math.min(1, p));
    track.style.transform = `translate3d(${-p * maxX}px, 0, 0)`;
    if (prog) prog.style.width = (p * 100) + '%';
  }

  function onScroll() {
    if (!ticking) {
      window.requestAnimationFrame(() => { update(); ticking = false; });
      ticking = true;
    }
  }

  function refresh() { measure(); update(); }

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', refresh);
  window.addEventListener('load', refresh);

  track.querySelectorAll('img').forEach(img => {
    if (img.complete) return;
    img.addEventListener('load',  refresh);
    img.addEventListener('error', refresh);
  });

  setTimeout(refresh, 300);
  setTimeout(refresh, 1000);

  refresh();
})();
