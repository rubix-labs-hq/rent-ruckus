(function (root) {
  'use strict';

  // Canvas-drawn icon set for Rent Ruckus. Every icon is authored in a 64 x 64
  // design box centred on the origin, so draw() only translates and scales.
  const PI = Math.PI;
  const TAU = PI * 2;
  const INK = '#1c1220';
  const PAPER = '#f3e2bc';
  const CREAM = '#fff6dc';
  const WHITE = '#ffffff';
  const RED = '#e23d28';
  const MAROON = '#9f1d14';
  const PINK = '#ff8ac4';
  const GOLD = '#ffd23f';
  const AMBER = '#ffb703';
  const ORANGE = '#e98732';
  const GREEN = '#2f9e44';
  const MINT = '#49d17d';
  const TEAL = '#35ad99';
  const BLUE = '#3d7eff';
  const SKY = '#7ec8ff';
  const ICE = '#dff4ff';
  const PURPLE = '#c86bff';
  const PLUM = '#4b2a6b';
  const STEEL = '#d9dde2';
  const IRON = '#8d96a3';
  const SLATE = '#4d4460';
  const WOOD = '#6b3f22';
  const KRAFT = '#c9862a';
  const BREAD = '#e9b872';
  const SKIN = '#ffd2a8';
  const CLEAR = 'rgba(0,0,0,0)';

  let g = null; // context of the icon being drawn
  let LW = 3;   // outline width of the icon being drawn, in design units
  let SM = false; // a HUD glyph at 22px or under: heavy line, no fine detail

  // ---- Drawing primitives -------------------------------------------------

  function paint(c, lw) {
    g.fillStyle = c;
    g.fill();
    g.lineWidth = lw || LW;
    g.strokeStyle = INK;
    g.stroke();
  }

  // Builds a path from a flat list. Bare number pairs are line points; 'M',
  // 'Q' and 'C' switch to move, quadratic and cubic segments.
  function trace(d, close) {
    g.beginPath();
    let i = 0;
    while (i < d.length) {
      const c = typeof d[i] === 'string' ? d[i++] : (i ? 'L' : 'M');
      if (c === 'M') g.moveTo(d[i++], d[i++]);
      else if (c === 'Q') g.quadraticCurveTo(d[i++], d[i++], d[i++], d[i++]);
      else if (c === 'C') g.bezierCurveTo(d[i++], d[i++], d[i++], d[i++], d[i++], d[i++]);
      else g.lineTo(d[i++], d[i++]);
    }
    if (close) g.closePath();
  }

  function shape(d, c, lw) { trace(d, true); paint(c, lw); }

  // Detail line inside a filled shape (no ink edge of its own).
  function mark(d, c, lw) {
    trace(d);
    g.strokeStyle = c || INK;
    g.lineWidth = lw || LW * 0.8;
    g.stroke();
  }

  // Strokes the current path as a coloured line with an ink edge, so it reads
  // on both the paper and the dark backgrounds.
  function edged(c, lw, edge) {
    g.lineWidth = lw + (edge || LW) * 2;
    g.strokeStyle = INK;
    g.stroke();
    g.lineWidth = lw;
    g.strokeStyle = c;
    g.stroke();
  }

  function tube(d, c, lw, edge) { trace(d); edged(c, lw, edge); }
  function thin(d, c) { tube(d, c, 2.5, LW * 0.5); }
  function bow(x, y, r, a0, a1, c, lw, edge) { g.beginPath(); g.arc(x, y, r, a0, a1); edged(c, lw, edge); }

  function rr(x, y, w, h, r) {
    const q = Math.max(0, Math.min(r, w / 2, h / 2));
    g.beginPath();
    g.moveTo(x + q, y);
    g.arcTo(x + w, y, x + w, y + h, q);
    g.arcTo(x + w, y + h, x, y + h, q);
    g.arcTo(x, y + h, x, y, q);
    g.arcTo(x, y, x + w, y, q);
    g.closePath();
  }

  function box(x, y, w, h, r, c, lw) { rr(x, y, w, h, r); paint(c, lw); }
  function disc(x, y, r, c, lw) { g.beginPath(); g.arc(x, y, r, 0, TAU); paint(c, lw); }
  function dot(x, y, r, c) { g.beginPath(); g.arc(x, y, r, 0, TAU); g.fillStyle = c; g.fill(); }
  function oval(x, y, rx, ry, c, lw) { g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, TAU); paint(c, lw); }

  function glint(x, y, r, a0, a1, lw) {
    g.beginPath();
    g.arc(x, y, r, a0, a1);
    g.strokeStyle = WHITE;
    g.lineWidth = lw || 2.5;
    g.stroke();
  }

  // Runs fn in a moved, turned and scaled frame. The outline width is divided
  // by the scale so it stays the same thickness on screen.
  function at(x, y, a, s, fn) {
    const lw = LW;
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.scale(s, s);
    LW = lw / s;
    fn();
    g.restore();
    LW = lw;
  }

  function both(fn) { fn(); g.save(); g.scale(-1, 1); fn(); g.restore(); }

  // ---- Shared parts -------------------------------------------------------

  function star(x, y, ro, ri, n, c, rot) {
    const d = [];
    for (let i = 0; i < n * 2; i++) {
      const a = (rot || 0) - PI / 2 + i * PI / n;
      const r = i % 2 ? ri : ro;
      d.push(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    shape(d, c);
  }

  function gear(x, y, r, n, c) {
    const d = [];
    const w = TAU / n * 0.3;
    for (let i = 0; i < n; i++) {
      const a = i * TAU / n;
      for (const p of [[-w, 0.72], [-w * 0.6, 1], [w * 0.6, 1], [w, 0.72]]) d.push(x + Math.cos(a + p[0]) * r * p[1], y + Math.sin(a + p[0]) * r * p[1]);
    }
    shape(d, c);
    dot(x, y, r * 0.28, SLATE);
  }

  function bolt(x, y, s, c) {
    at(x, y, 0, s, function () { shape([-0.05, -1, 0.45, -1, 0.1, -0.2, 0.55, -0.2, -0.35, 1, -0.1, 0.15, -0.55, 0.15], c); });
  }

  function drop(x, y, s, c, a) {
    at(x, y, a, s, function () {
      shape(['M', 0, -1, 'C', 0.1, -0.5, 0.72, -0.1, 0.72, 0.35, 'C', 0.72, 0.95, -0.72, 0.95, -0.72, 0.35, 'C', -0.72, -0.1, -0.1, -0.5, 0, -1], c);
      mark(['M', -0.38, 0.38, 'Q', -0.4, 0.1, -0.2, -0.1], WHITE, 0.16);
    });
  }

  function heart(x, y, s, c) {
    at(x, y, 0, s, function () {
      shape(['M', 0, -0.45, 'C', -0.2, -0.95, -1, -0.9, -1, -0.3, 'C', -1, 0.25, -0.35, 0.55, 0, 0.9, 'C', 0.35, 0.55, 1, 0.25, 1, -0.3, 'C', 1, -0.9, 0.2, -0.95, 0, -0.45], c);
      mark(['M', -0.7, -0.25, 'Q', -0.68, -0.58, -0.42, -0.6], WHITE, 0.14);
    });
  }

  function flame(x, y, s, c, core) {
    const d = ['M', 0.1, -1, 'C', 0.2, -0.45, 0.85, -0.2, 0.75, 0.4, 'C', 0.68, 0.92, -0.68, 0.92, -0.75, 0.4,
      'C', -0.8, 0.05, -0.5, -0.1, -0.45, -0.45, 'C', -0.25, -0.2, -0.05, -0.5, 0.1, -1];
    at(x, y, 0, s, function () {
      shape(d, c);
      at(0, 0.3, 0, 0.5, function () { shape(d, core, LW * 0.5); });
    });
  }

  function coin(x, y, r) {
    disc(x, y, r, GOLD);
    dot(x, y, r * 0.5, AMBER);
    glint(x, y, r * 0.72, 3.4, 4.4, r * 0.2);
  }

  // The hole is an ink dot, not a cut-out, so the ring keeps a wide fill at 24 px.
  function washer(x, y, r, c) {
    disc(x, y, r, c);
    dot(x, y, r * 0.36, INK);
    glint(x, y, r * 0.68, 3.5, 4.5, 2);
  }

  // Sound arcs opening toward angle a.
  function waves(x, y, a, radii, c, lw) {
    for (const r of radii) bow(x, y, r, a - 0.55, a + 0.55, c, lw || 2.5, LW * 0.5);
  }

  // n arrows chasing each other round a circle. edge 0 leaves them unoutlined.
  function cycle(x, y, r, c, lw, n, edge) {
    for (let pass = edge ? 0 : 1; pass < 2; pass++) {
      const col = pass ? c : INK;
      for (let i = 0; i < n; i++) {
        const a0 = i * TAU / n - 1.9;
        const a1 = a0 + TAU / n - 1.3;
        const px = x + Math.cos(a1) * r, py = y + Math.sin(a1) * r;
        const nx = Math.cos(a1) * lw * 1.5, ny = Math.sin(a1) * lw * 1.5;
        g.beginPath();
        g.arc(x, y, r, a0, a1);
        g.strokeStyle = col;
        g.lineWidth = lw + (pass ? 0 : edge * 2);
        g.stroke();
        trace([px + nx, py + ny, px - nx, py - ny, px - ny * 1.6, py + nx * 1.6], true);
        g.fillStyle = col;
        g.fill();
        if (!pass) { g.lineWidth = edge * 2; g.stroke(); }
      }
    }
  }

  function plus(x, y, r) {
    disc(x, y, r, GREEN);
    mark([x - r * 0.52, y, x + r * 0.52, y], WHITE, r * 0.4);
    mark([x, y - r * 0.52, x, y + r * 0.52], WHITE, r * 0.4);
  }

  function qmark(x, y, s, c) {
    at(x, y, 0, s, function () {
      mark(['M', -0.5, -0.5, 'C', -0.5, -1.25, 0.6, -1.25, 0.6, -0.5, 'C', 0.6, 0, 0, -0.05, 0, 0.4], c, 0.36);
      dot(0, 0.95, 0.24, c);
    });
  }

  function buddy(x, y, r, c) {
    disc(x, y, r, c);
    dot(x - r * 0.36, y - r * 0.15, r * 0.15, INK);
    dot(x + r * 0.36, y - r * 0.15, r * 0.15, INK);
    g.beginPath();
    g.arc(x, y + r * 0.08, r * 0.48, 0.45, PI - 0.45);
    g.strokeStyle = INK;
    g.lineWidth = r * 0.16;
    g.stroke();
  }

  function crest(s) {
    return ['M', 0, -s, 'Q', s * 0.45, -s * 0.74, s * 0.82, -s * 0.72, 'L', s * 0.82, -s * 0.05,
      'C', s * 0.82, s * 0.5, s * 0.35, s * 0.8, 0, s, 'C', -s * 0.35, s * 0.8, -s * 0.82, s * 0.5, -s * 0.82, -s * 0.05,
      'L', -s * 0.82, -s * 0.72, 'Q', -s * 0.45, -s * 0.74, 0, -s];
  }

  function flask(x, y, s, corked) {
    at(x, y, 0, s, function () {
      box(-6, -19, 12, 14, 2, ICE);
      disc(0, 8, 18, ICE);
      g.beginPath();
      g.arc(0, 8, 18, -0.15, PI + 0.15);
      g.closePath();
      paint(ORANGE);
      box(-8.5, -22, 17, 5.5, 2.5, ICE);
      if (corked) box(-5.5, -30, 11, 9, 2.5, KRAFT);
      glint(0, 8, 12.5, 3.5, 4.3, 3);
    });
  }

  function mallet(x, y, a, s, c) {
    at(x, y, a, s, function () {
      box(-3.5, -8, 7, 36, 3, WOOD);
      box(-17, -22, 34, 18, 4, c);
      mark([-10, -22, -10, -4]);
      mark([10, -22, 10, -4]);
      mark([-6, -17, 5, -17], WHITE, 2.5);
    });
  }

  function boot(x, y, s) {
    at(x, y, 0, s, function () {
      shape(['M', -14, -22, 'L', 3, -22, 'L', 3, -4, 'Q', 21, -3, 23, 10, 'L', 23, 16, 'L', -14, 16], ORANGE);
      shape(['M', 11, -3, 'Q', 21, -1, 23, 10, 'L', 23, 16, 'L', 11, 16], WOOD);
      box(-17, 14, 43, 8, 3, SLATE);
      box(-16, -27, 21, 8, 3, PAPER);
      mark([-3, -13, 3, -13], PAPER);
      mark([-3, -7, 3, -7], PAPER);
    });
  }

  function cabinet(x, y, w, h, n) {
    const dh = (h - 3) / n;
    box(x, y, w, h, 3, IRON);
    for (let i = 0; i < n; i++) {
      const top = y + 3 + i * dh;
      box(x + 3, top, w - 6, dh - 3, 1.5, STEEL, LW * 0.6);
      mark([x + w / 2 - 3, top + (dh - 3) / 2, x + w / 2 + 3, top + (dh - 3) / 2]);
    }
  }

  function bricks(w, h, rows) {
    const bh = h / rows;
    const x0 = -w / 2, y0 = -h / 2;
    box(x0, y0, w, h, 3, RED);
    g.fillStyle = ORANGE;
    for (let r = 0; r < rows; r++) g.fillRect(r % 2 ? 0 : -w / 6, y0 + r * bh, w / 3, bh);
    for (let r = 0; r < rows; r++) {
      const y = y0 + r * bh;
      if (r) mark([x0, y, x0 + w, y]);
      for (const c of (r % 2 ? [-w / 3, 0, w / 3] : [-w / 6, w / 6])) mark([c, y, c, y + bh]);
    }
    box(x0, y0, w, h, 3, CLEAR);
  }

  function crate(eyes) {
    box(-23, -9, 46, 33, 3, KRAFT);
    both(function () { shape([23, -9, 29, -21, 9, -23, 1, -9], BREAD); });
    box(-12, 3, 24, 10, 4, WOOD);
    if (eyes) { dot(-5, 8, 2.8, WHITE); dot(5, 8, 2.8, WHITE); }
  }

  function bell(x, y, s, a) {
    at(x, y, a, s, function () {
      box(-4, -28, 8, 16, 3, WOOD);
      disc(0, 20, 5, AMBER);
      shape(['M', -6, -15, 'C', -17, -11, -12, 4, -21, 12, 'L', 21, 12, 'C', 12, 4, 17, -11, 6, -15], GOLD);
      box(-23, 10, 46, 7, 3.5, AMBER);
      mark(['M', -8, -8, 'Q', -11, -2, -12, 4], WHITE, 2.5);
    });
  }

  function raffle(x, y, s) {
    at(x, y, -0.2, s, function () {
      g.beginPath();
      g.moveTo(-27, -16);
      g.lineTo(27, -16);
      g.arc(27, 0, 5, -PI / 2, PI / 2, true);
      g.lineTo(27, 16);
      g.lineTo(-27, 16);
      g.arc(-27, 0, 5, PI / 2, -PI / 2, true);
      g.closePath();
      paint(GOLD);
      for (const yy of [-10, 0, 10]) mark([-14, yy - 2, -14, yy + 2]);
      cycle(7, 0, 8, INK, 3, 2, 0);
    });
  }

  function chevron(x, c) { shape([x - 10, -23, x + 3, -23, x + 20, 0, x + 3, 23, x - 10, 23, x + 7, 0], c); }

  // White goose head and neck in profile, beak open to the right.
  function goose(x, y, s, beak) {
    at(x, y, 0, s, function () {
      shape(['M', -22, 30, 'L', -22, -6, 'C', -22, -22, -10, -29, 1, -29, 'C', 11, -29, 17, -22, 17, -15,
        'C', 17, -7, 10, -2, 1, -2, 'L', -7, -2, 'L', -7, 30], WHITE);
      at(14, -13, 0, beak, function () {
        shape([-2, -9, 19, -6, 0, -1], ORANGE);
        shape([-3, 1, 15, 7, -5, 8], ORANGE);
      });
      dot(3, -19, 3, INK);
    });
  }

  function fallback() {
    box(-24, -24, 48, 48, 8, PAPER);
    qmark(0, 0, 13, INK);
  }

  // ---- Icons --------------------------------------------------------------

  const ICONS = {
    // Toys
    tears: function () {
      drop(-17, 13, 14.5, SKY, -0.5);
      drop(17, 13, 14.5, SKY, 0.5);
      drop(0, -9, 19, ICE, 0);
    },
    hammer: function () {
      thin(['M', -28, 8, 'Q', -29, -14, -13, -27], GOLD);
      mallet(-1, 4, 0.75, 1.15, STEEL);
    },
    boots: function () {
      thin([-28, -13, -15, -13], SKY);
      thin([-24, -1, -15, -1], SKY);
      thin([-28, 11, -15, 11], SKY);
      boot(4, 3, 1);
    },
    shells: function () {
      bow(0, 4, 21, 0, TAU, SKY, 2, LW * 0.5);
      for (let i = 0; i < 3; i++) washer(Math.sin(i * TAU / 3) * 20, 4 - Math.cos(i * TAU / 3) * 21, 10.5, STEEL);
    },
    leech: function () {
      box(-25, 11, 50, 12, 5, BREAD);
      shape([-25, 6, 25, 6, 25, 10, 14, 10, 9, 17, 4, 10, -25, 10], GOLD);
      box(-23, 1, 46, 6, 2, PINK);
      box(-27, -5, 54, 7, 3.5, MINT);
      box(-25, -17, 50, 14, 7, BREAD);
      heart(16, -15, 10, RED);
    },
    magnet: function () {
      at(-8, -8, -PI / 4, 1.05, function () {
        g.beginPath();
        g.arc(0, 0, 18, PI, 0);
        g.lineTo(18, 16);
        g.lineTo(7, 16);
        g.arc(0, 0, 7, 0, PI, true);
        g.lineTo(-7, 16);
        g.lineTo(-18, 16);
        g.closePath();
        paint(RED);
        box(-18, 8, 11, 9, 1.5, STEEL);
        box(7, 8, 11, 9, 1.5, STEEL);
        glint(0, 0, 13, 3.6, 4.6, 2.5);
      });
      bow(19, 19, 14.5, 3.45, 4.4, SKY, 2, LW * 0.5);
      coin(19, 19, 8.5);
    },
    burn: function () {
      tube(['M', 0, 27, 'Q', -3, 16, 0, 6], GREEN, 3, LW * 0.6);
      shape(['M', -1, 22, 'Q', -16, 23, -19, 10, 'Q', -6, 10, -1, 22], MINT);
      shape(['M', 1, 18, 'Q', 14, 17, 18, 6, 'Q', 5, 5, 1, 18], MINT);
      flame(0, -8, 21, ORANGE, GOLD);
    },
    chain: function () {
      at(-10, 2, -0.35, 1.08, function () {
        tube(['M', 0, 12, 'Q', 0, 22, -8, 21], SLATE, 3, LW * 0.6);
        box(-8, -27, 5.5, 14, 1.5, STEEL);
        box(2.5, -27, 5.5, 14, 1.5, STEEL);
        box(-13, -15, 26, 22, 6, CREAM);
        box(-6, 5, 12, 8, 2, SLATE);
      });
      bolt(16, 1, 25, GOLD);
    },
    dash: function () {
      shape([-11, -20, -28, -14, -16, -8, -29, 0, -16, 8, -28, 14, -11, 20, 5, 0], RED);
      shape([-3, -24, 10, -24, 29, 0, 10, 24, -3, 24, 15, 0], GOLD);
    },
    flask: function () { flask(0, 2, 1, true); },
    shield: function () {
      shape(crest(28), BLUE);
      at(0, -1, 0, 1, function () { shape(crest(20), SKY, LW * 0.6); });
      cycle(0, -2, 9, WHITE, 3.5, 1, 1.5);
    },
    walls: function () { bricks(54, 42, 3); },
    honk: function () {
      goose(-11, -1, 0.85, 1);
      waves(12, -13, -0.1, [10, 16], GOLD);
    },
    shout: function () {
      at(-3, 1, -0.25, 1, function () {
        box(-12, 4, 7, 17, 2, SLATE);
        shape([-20, -7, 6, -21, 6, 21, -20, 7], RED);
        box(-25, -8, 7, 16, 2, PAPER);
        box(4, -24, 7, 48, 3.5, PAPER);
        thin([16, -12, 24, -17], GOLD);
        thin([17, 0, 27, 0], GOLD);
        thin([16, 12, 24, 17], GOLD);
      });
    },
    bowl: function () {
      disc(0, 0, 27, BLUE);
      glint(0, 0, 20, 2.6, 3.7, 3.5);
      dot(3, -13, 4.2, INK);
      dot(15, -7, 4.2, INK);
      dot(7, 1, 4.6, INK);
    },
    bomb: function () {
      tube(['M', 8, -13, 'Q', 12, -24, 20, -20], KRAFT, 3, LW * 0.6);
      at(8, -12, 0.6, 1, function () { box(-6, -6, 12, 9, 2, STEEL); });
      disc(-4, 7, 21, SLATE);
      glint(-4, 7, 15, 3.3, 4.2, 3.5);
      star(20, -20, 8, 3.6, 8, GOLD);
      dot(20, -20, 2.2, RED);
    },
    furniture: function () {
      thin([-12, -28, -12, -12], SKY);
      thin([-22, -20, -22, -2], SKY);
      thin([10, -28, 10, -23], SKY);
      at(3, 3, 0.4, 1, function () { cabinet(-14, -21, 28, 42, 3); });
    },
    pal: function () {
      both(function () { shape([-14, 8, -20, 29, -11, 24, -3, 29, -1, 10], RED); });
      disc(0, -5, 24, BLUE);
      buddy(0, -5, 16.5, GOLD);
    },
    box: function () { crate(true); },
    golden: function () {
      at(-3, -3, -0.2, 1, function () {
        shape(['M', -16, -13, 'L', 2, -13, 'L', 5, -3, 'Q', -5, -3, -8, 5, 'L', -13, 22, 'Q', -20, 28, -27, 22,
          'Q', -22, 8, -20, -2, 'Q', -20, -9, -16, -13], KRAFT);
        mark(['M', -13, -4, 'Q', -15, 6, -19, 15], WOOD, 2.5);
        bow(0, 1, 6, 0.2, 2.5, GOLD, 2, 1.5);
        shape([-12, -17, -17, -27, -9, -24, -5, -17], STEEL);
        box(-12, -17, 40, 9, 3, GOLD);
        box(24, -19, 6, 13, 2.5, AMBER);
        mark([4, -17, 4, -8]);
        mark([-6, -14.5, 0, -14.5], WHITE, 2);
        disc(-22, 22, 5, GOLD);
      });
    },
    glory: function () {
      box(-15, -29, 20, 24, 2, PAPER);
      mark([-10, -23, 0, -23]);
      mark([-10, -17, -3, -17]);
      box(-25, -11, 38, 38, 4, TEAL);
      mark([-18, -10, 8, -10], INK, 3);
      disc(-6, 9, 11, CREAM);
      mark([-6, 2, -6, 9, -1, 12], INK, 2.5);
      coin(17, 18, 10);
    },
    flush: function () {
      for (let i = 0; i < 5; i++) {
        at(0, 35, (i - 2) * 0.19, 1, function () {
          box(-8, -58, 16, 42, 3, WHITE);
          if (i % 2) dot(0, -47, 3.4, SLATE);
          else shape([0, -52, 3.8, -47, 0, -42, -3.8, -47], RED, 1.5);
        });
      }
    },
    gunship: function () {
      both(function () {
        shape(['M', 14, 1, 'Q', 19, -19, 29, -21, 'Q', 30, -14, 27, -11, 'Q', 30, -8, 27, -4, 'Q', 29, 0, 25, 3, 'Q', 21, 7, 14, 7], CREAM);
      });
      bow(0, -5, 6.5, PI, TAU, SLATE, 3);
      box(-18, -5, 36, 26, 4, KRAFT);
      mark([-18, 5, 18, 5]);
      box(-4, 1, 8, 8, 2, GOLD, 2);
    },
    scrap: function () {
      bow(0, 3, 27, 2.0, 2.7, SKY, 2.5, LW * 0.5);
      gear(-15, -14, 12, 8, STEEL);
      at(15, -15, 0.7, 1, function () { box(-4.5, -13, 9, 22, 2, ORANGE); });
      disc(0, 3, 21, IRON);
      glint(0, 3, 15, 3.4, 4.2, 3);
      at(-3, -1, -0.25, 1, function () { box(-7, -5, 15, 11, 1.5, STEEL, 2); dot(-4, 0.5, 1.4, INK); dot(5, 0.5, 1.4, INK); });
      star(13, 13, 9, 7.8, 3, GOLD, 0.3);
      dot(13, 13, 3, SLATE);
      mark([-10, 14, -3, 18], SLATE, 3);
    },
    chaos: function () {
      at(-2, 0, -0.08, 1, function () {
        box(-20, -27, 40, 54, 2, PAPER);
        mark([-12, -20, 12, -20], WOOD, 4);
        box(-12, -14, 24, 24, 2, CREAM, 2);
        dot(0, -5, 5.5, SLATE);
        g.beginPath();
        g.arc(0, 9, 9, PI, 0);
        g.closePath();
        g.fillStyle = SLATE;
        g.fill();
        mark([-12, 16, 4, 16], WOOD, 3);
        mark([-12, 22, -2, 22], WOOD, 3);
      });
      star(15, 17, 11, 5, 5, GOLD, -0.2);
    },
    mercy: function () {
      at(-2, 0, -0.65, 1.2, function () {
        box(2, -3.5, 26, 7, 2, GOLD);
        box(15, 2, 5, 9, 1.5, GOLD);
        box(23, 2, 5, 7, 1.5, GOLD);
        at(-9, 0, 0.65, 1, function () { heart(0, 0, 14, RED); dot(0, -1, 3.2, PLUM); });
      });
    },
    ice: function () {
      shape(['M', 0, -20, 'Q', -24, -12, -27, 26, 'Q', -12, 4, 16, 0], AMBER);
      star(11, -10, 17, 9, 8, ORANGE, 0.2);
      disc(11, -10, 5, GOLD, 2);
    },
    crit: function () {
      star(18, 8, 12, 5.5, 8, GOLD);
      tube([-19, 21, 8, 7, -8, -17], SKIN, 11);
      tube([-19, 21, -8, 15.5], BLUE, 12);
      disc(-8, -19, 8.5, SKIN);
    },
    thorns: function () {
      shape([-24, 4, 24, 4, 30, 27, -30, 27], KRAFT);
      mark([-25, 21.5, 25, 21.5], WOOD, 3);
      for (let i = -2; i < 3; i++) {
        const x = i * 10.5, top = i % 2 ? -18 : -26;
        shape([x - 5.5, 14, x, top, x + 5.5, 14], STEEL);
        mark([x - 1.5, 6, x, top + 9], WHITE, 1.5);
      }
    },
    regen: function () {
      thin(['M', -9, -11, 'Q', -15, -16, -9, -20, 'Q', -3, -24, -9, -28], WHITE);
      thin(['M', 4, -13, 'Q', -1, -17, 4, -21, 'Q', 8, -24, 5, -27], WHITE);
      bow(16, 6, 7, -1.4, 1.4, CREAM, 4);
      shape(['M', -22, -6, 'L', 18, -6, 'Q', 18, 18, 5, 20, 'L', -9, 20, 'Q', -22, 18, -22, -6], CREAM);
      oval(-2, -6, 20, 5, ORANGE);
      mark(['M', -19, 5, 'Q', -2, 10, 15, 5], MINT, 3);
      box(-28, 20, 52, 6, 3, MINT);
    },
    greed: function () {
      box(-28, 2, 56, 24, 3, WOOD);
      box(-22, 7, 44, 14, 3, INK);
      coin(-11, 15, 6.5);
      coin(14, 14, 6.5);
      coin(2, 16, 6.5);
      at(-24, 4, -0.5, 1, function () {
        box(0, -6, 48, 11, 2, KRAFT);
        mark([7, -0.5, 38, -0.5], WOOD, 2);
        dot(43, -0.5, 1.8, INK);
      });
      star(21, -7, 7, 2.6, 4, GOLD);
    },

    // Evolutions
    brim: function () {
      shape([-12, -3, 16, -30, 30, -16, 3, 12], PURPLE);
      mark([-2, 2, 22, -22], WHITE, 5);
      at(-9, 12, -0.2, 1, function () {
        box(-19, -12.5, 38, 25, 3, RED);
        shape([-18, -11.5, 0, 3.5, 18, -11.5], MAROON);
        disc(0, 3.5, 5, GOLD);
      });
    },
    redshell: function () {
      bow(0, 0, 20, 0, TAU, PURPLE, 3, LW * 0.5);
      for (let i = 0; i < 6; i++) washer(Math.sin(i * PI / 3) * 20, -Math.cos(i * PI / 3) * 20, 9.5, ORANGE);
      star(0, 0, 10, 4.2, 4, PURPLE);
    },
    quake: function () {
      star(1, 14, 15, 8, 10, GOLD, 0.2);
      thin([-12, 19, -19, 17, -22, 24, -28, 23], PURPLE);
      thin([13, 16, 20, 20, 23, 14, 28, 16], PURPLE);
      thin([1, 22, -2, 26, 3, 29], PURPLE);
      mallet(-4, -6, 2.9, 0.85, RED);
    },
    friction: function () {
      thin([-28, 22, 26, 22], PURPLE);
      flame(-21, 6, 12, PURPLE, GOLD);
      flame(-9, 0, 16, ORANGE, GOLD);
      boot(9, -1, 0.78);
    },
    lineclear: function () {
      for (const x of [-28, -9, 10]) cabinet(x, -19, 18, 40, 3);
      tube([-26, 1, 14, 1], PURPLE, 5);
      shape([13, -10, 29, 1, 13, 12], PURPLE);
      mark([-25, 1, 15, 1], WHITE, 2);
    },
    dex: function () {
      at(0, 0, -0.1, 1, function () {
        box(-28, -19, 56, 38, 5, PURPLE);
        mark([-20, -11, 20, -11], PLUM, 5);
        buddy(-17, 5, 7.5, GOLD);
        buddy(0, 5, 7.5, MINT);
        buddy(17, 5, 7.5, SKY);
      });
    },
    crier: function () {
      for (let i = 0; i < 6; i++) bow(0, 1, 27, i * PI / 3 - 0.28, i * PI / 3 + 0.28, PURPLE, 3, LW * 0.5);
      bell(0, 2, 0.74, 0.5);
    },
    deposit: function () {
      star(0, 0, 29, 19, 12, ORANGE);
      coin(-21, -18, 7);
      coin(22, -14, 7);
      coin(-18, 21, 7);
      coin(20, 20, 7);
      shape(crest(19), PURPLE);
      at(0, -1, 0, 1, function () { shape(crest(12), '#e6bfff', LW * 0.6); });
    },

    // Shop wares
    soup: function () {
      thin(['M', -11, -12, 'Q', -16, -17, -11, -21, 'Q', -6, -24, -10, -28], WHITE);
      box(-10, 19, 20, 8, 2, MAROON);
      shape(['M', -27, -4, 'L', 27, -4, 'C', 27, 14, 14, 24, 0, 24, 'C', -14, 24, -27, 14, -27, -4], RED);
      mark(['M', -22, 7, 'Q', 0, 17, 22, 7], PAPER, 3);
      oval(0, -4, 27, 7, ORANGE);
      dot(-11, -4, 2.6, GOLD);
      dot(-2, -2, 2.2, MINT);
      tube([9, -5, 22, -24], STEEL, 3.5, LW * 0.6);
    },
    sip: function () {
      flask(0, 8.5, 0.8, false);
      drop(0, -21, 9.5, ORANGE, 0);
    },
    heart: function () {
      bow(0, -13, 10, PI, TAU, SLATE, 3.5);
      box(-28, -13, 56, 38, 6, TEAL);
      mark([-28, -2, 28, -2]);
      heart(0, 8, 14, RED);
    },
    toy: function () {
      box(-26, -12, 52, 40, 3, KRAFT);
      tube([0, -11, 0, 27], RED, 4, 1);
      tube([-25, 8, 25, 8], RED, 4, 1);
      box(-26, -12, 52, 40, 3, CLEAR);
      both(function () { shape(['M', 0, -12, 'Q', 7, -32, 21, -25, 'Q', 18, -13, 0, -12], RED); });
      disc(0, -13, 4, RED);
      disc(0, 8, 12, CREAM);
      qmark(0, 8, 7, INK);
    },
    reroll: function () { raffle(0, 0, 1); },
    juice: function () {
      at(0, 0, 0.18, 1, function () {
        shape(['M', -5, -24, 'L', 5, -24, 'L', 5, -14, 'Q', 14, -10, 14, -2, 'L', 14, 23, 'Q', 14, 27, 10, 27,
          'L', -10, 27, 'Q', -14, 27, -14, 23, 'L', -14, -2, 'Q', -14, -10, -5, -14], MINT);
        g.fillStyle = CREAM;
        g.fillRect(-12.5, -1, 25, 19);
        mark([-14, -1, 14, -1]);
        mark([-14, 18, 14, 18]);
        at(0, 8.5, 0, 1, function () { LW = 2; bolt(0, 0, 8, GOLD); });
        box(-6.5, -29, 13, 7, 2, RED);
      });
    },
    bribe: function () {
      at(0, 1, -0.1, 1.1, function () {
        bell(4, -8, 0.66, 0.3);
        box(-25, -6, 50, 30, 3, PAPER);
        mark([-24, -5, 0, 11, 24, -5]);
      });
    },
    whetstone: function () {
      at(-3, 6, -0.3, 1, function () {
        shape([-24, -4, -16, -13, 26, -13, 18, -4], STEEL);
        shape([18, -4, 26, -13, 26, 1, 18, 10], SLATE);
        box(-24, -4, 42, 14, 2, IRON);
        g.fillStyle = ORANGE;
        g.fillRect(-22.5, 3, 39, 5.5);
        mark([-24, 3, 18, 3]);
      });
      star(13, -16, 11, 3.8, 4, GOLD);
      dot(26, -6, 2, GOLD);
      dot(0, -24, 2, GOLD);
    },

    // Abilities
    'act-bonk': function () {
      shape(['M', -18, -22, 'Q', 22, -34, 29, 8, 'L', 19, 10, 'Q', 16, -17, -18, -22], GOLD);
      tube(['M', -22, 23, 'L', -6, 7, 'Q', 2, -1, 8, 7], STEEL, 8);
    },
    'act-dash': function () {
      at(1, 0, 0, 1.1, function () { chevron(-15, AMBER); chevron(5, GOLD); });
    },
    'act-flask': function () { flask(0, 2, 0.95, true); },
    'act-wall': function () { bricks(52, 36, 2); },
    'act-box': function () { crate(false); },
    'act-honk': function () {
      goose(-12, 1, 0.8, 1.3);
      waves(4, -9, 0, [15, 23], GOLD, 3.5);
    },
    'act-inhale': function () {
      const d = [];
      for (let i = 0; i <= 40; i++) {
        const a = i / 40 * TAU * 1.6 + 0.4;
        const r = 4 + i * 0.6;
        d.push(3 + Math.cos(a) * r, 1 + Math.sin(a) * r);
      }
      tube(d, SKY, 5.5, 2.5);
    },
    'act-kart': function () {
      box(-23, -25, 9, 20, 3, GOLD);
      tube([10, -6, 4, -20], STEEL, 3.5, 2);
      shape(['M', -28, 7, 'L', -24, -11, 'L', -3, -11, 'L', 3, -4, 'L', 19, -4, 'Q', 29, -3, 29, 7, 'L', 29, 11, 'L', -28, 11], RED);
      for (const x of [-15, 16]) { disc(x, 12, 10.5, SLATE); dot(x, 12, 4.5, STEEL); }
    },
    'act-limit': function () {
      star(0, 0, 29, 17, 8, RED);
      star(0, 0, 19, 10, 8, GOLD, PI / 8);
      dot(0, 0, 4.5, WHITE);
    },

    // Workshop deeds
    'deed-hp': function () { heart(-3, -2, 25, RED); plus(17, 17, 10.5); },
    'deed-flask': function () { flask(-6, 1, 0.92, true); plus(15, 17, 10.5); },
    'deed-reroll': function () { raffle(-3, -5, 0.9); plus(17, 17, 10.5); },
    'deed-bells': function () {
      coin(0, -23, 6);
      box(-17, -10, 34, 38, 8, ICE);
      coin(-6, 20, 6.5);
      coin(7, 19, 6.5);
      coin(0, 10, 6.5);
      box(-19, -15, 38, 7, 3, STEEL);
      mark([-11, -3, -11, 6], WHITE, 2.5);
    },
    'deed-xp': function () {
      box(-29, -2, 58, 28, 3, BLUE);
      both(function () {
        shape(['M', 0, -2, 'Q', 12, -10, 26, -5, 'L', 26, 20, 'Q', 12, 15, 0, 23], CREAM);
        mark(['M', 6, 3, 'Q', 14, -1, 21, 1]);
        mark(['M', 6, 10, 'Q', 14, 6, 21, 8]);
      });
      star(0, -16, 12, 4.4, 4, GOLD);
    },
    'deed-dmg': function () {
      at(1.5, -0.5, 0, 1.13, function () {
        box(-11, 13, 22, 13, 3, RED);
        box(-19, -13, 38, 30, 9, SKIN);
        for (let i = 0; i < 4; i++) box(-19 + i * 9.5, -25, 9.5, 17, 4, SKIN);
        box(-22, -3, 27, 12, 6, SKIN);
      });
    },
    'deed-magnet': function () {
      tube([-15, 15, 6, -6], STEEL, 5);
      at(-18, 18, -PI / 4, 1, function () { box(-9, -6, 18, 12, 4, RED); });
      tube(['M', 6, -6, 'Q', 1, -19, 11, -25], STEEL, 4.5);
      tube(['M', 6, -6, 'Q', 20, -1, 25, -11], STEEL, 4.5);
      disc(6, -6, 4.5, SLATE);
      coin(19, -19, 6.5);
    },
    'deed-head': function () {
      tube([-18, 26, -18, -22], STEEL, 3.5);
      disc(-18, -24, 3.5, GOLD);
      box(-27, 24, 18, 5, 2, SLATE);
      shape(['M', -16, -20, 'Q', -4, -27, 6, -20, 'Q', 16, -13, 28, -19, 'L', 28, 4, 'Q', 16, 10, 6, 3, 'Q', -4, -4, -16, 3], GREEN);
      mark([-8, -15, -1, -9, -8, -3], WHITE, 3.5);
      mark([5, -11, 12, -5, 5, 1], WHITE, 3.5);
    },
    'deed-revive': function () {
      bow(0, -13, 9, PI, TAU, SLATE, 3.5);
      box(-28, -13, 56, 39, 6, RED);
      shape([-5, -6, 5, -6, 5, 1, 12, 1, 12, 11, 5, 11, 5, 18, -5, 18, -5, 11, -12, 11, -12, 1, -5, 1], WHITE, 2);
    },

    // UI glyphs
    'ui-bell': function () {
      if (!SM) { bell(3, 2, 1.1, 0.3); return; }
      at(1, 1, 0.24, 1, function () {
        disc(0, -24, 4.5, AMBER);
        disc(0, 19, 7, ORANGE);
        shape(['M', -7, -22, 'C', -22, -19, -14, 1, -26, 12, 'Q', -27, 16, -22, 16, 'L', 22, 16, 'Q', 27, 16, 26, 12,
          'C', 14, 1, 22, -19, 7, -22], GOLD);
        mark(['M', -9, -11, 'Q', -12, -4, -14, 3], WHITE, 4);
      });
    },
    'ui-receipt': function () {
      if (SM) {
        at(0, 0, 0.08, 1, function () {
          shape([-17, -27, 17, -27, 17, 20, 11.3, 27, 5.7, 20, 0, 27, -5.7, 20, -11.3, 27, -17, 20], WHITE);
          mark([-8, -15, 8, -15], INK, 4.5);
          mark([-8, -5, 2, -5], INK, 4.5);
          mark([-8, 7, 8, 7], RED, 5.5);
        });
        return;
      }
      at(0, 1, 0.08, 1, function () {
        shape([-15, -22, 15, -22, 15, 24, 10, 28, 5, 24, 0, 28, -5, 24, -10, 28, -15, 24], CREAM);
        box(-19, -29, 38, 10, 5, PAPER);
        mark([-9, -12, 9, -12]);
        mark([-9, -5, 4, -5]);
        mark([-9, 2, 9, 2]);
        mark([-9, 12, 1, 12], RED, 3.5);
      });
    },
    'ui-heart': function () {
      if (!SM) { heart(0, 1, 28, RED); return; }
      at(0, 2, 0, 27, function () {
        shape(['M', 0, -0.36, 'C', -0.2, -1, -1, -0.95, -1, -0.3, 'C', -1, 0.3, -0.35, 0.58, 0, 0.94,
          'C', 0.35, 0.58, 1, 0.3, 1, -0.3, 'C', 1, -0.95, 0.2, -1, 0, -0.36], RED);
        mark(['M', -0.62, -0.2, 'Q', -0.62, -0.5, -0.38, -0.54], WHITE, 0.18);
      });
    },
    'ui-star': function () {
      if (SM) { star(0, 3, 29, 15.5, 5, GOLD); return; }
      star(0, 3, 30, 13, 5, GOLD);
      mark([-9, -3, -5, -11], WHITE, 2.5);
    },
    'ui-lock': function () {
      at(0, -1, 0, 1.13, function () {
        tube(['M', -11, 2, 'L', -11, -10, 'C', -11, -25, 11, -25, 11, -10, 'L', 11, 2], STEEL, 5);
        box(-19, -2, 38, 28, 6, GOLD);
        dot(0, 9, 4.2, INK);
        mark([0, 10, 0, 18], INK, 3.5);
      });
    },
    'ui-trophy': function () {
      if (SM) {
        both(function () { tube(['M', 15, -20, 'Q', 27, -20, 26, -11, 'Q', 25, -3, 13, -2], GOLD, 3.5, LW * 0.8); });
        box(-4.5, 4, 9, 14, 1, AMBER);
        shape(['M', -17, -27, 'L', 17, -27, 'L', 17, -14, 'C', 17, 0, 8, 8, 0, 8, 'C', -8, 8, -17, 0, -17, -14], GOLD);
        box(-15, 17, 30, 10, 3, ORANGE);
        mark([-9, -19, -9, -10], WHITE, 4);
        return;
      }
      both(function () { tube(['M', 14, -21, 'Q', 27, -21, 26, -11, 'Q', 25, -3, 12, -2], GOLD, 3); });
      box(-3.5, 4, 7, 13, 1, AMBER);
      shape(['M', -16, -27, 'L', 16, -27, 'L', 16, -14, 'C', 16, 0, 8, 7, 0, 7, 'C', -8, 7, -16, 0, -16, -14], GOLD);
      box(-13, 16, 26, 11, 3, WOOD);
      mark([-10, -21, -10, -10], WHITE, 2.5);
    },
    'ui-skull': function () {
      if (SM) {
        box(-13, 6, 26, 21, 5, WHITE);
        oval(0, -6, 26.5, 21.5, WHITE);
        g.fillStyle = INK;
        g.beginPath(); g.ellipse(-11, -4, 7.5, 8.5, 0, 0, TAU); g.fill();
        g.beginPath(); g.ellipse(11, -4, 7.5, 8.5, 0, 0, TAU); g.fill();
        trace([0, 6, -4, 13, 4, 13], true);
        g.fill();
        mark([0, 19, 0, 26], INK, 3.5);
        return;
      }
      box(-13, 8, 26, 20, 5, CREAM);
      oval(0, -5, 27.5, 22.5, CREAM);
      g.fillStyle = INK;
      g.beginPath(); g.ellipse(-11, -3, 7, 8, 0, 0, TAU); g.fill();
      g.beginPath(); g.ellipse(11, -3, 7, 8, 0, 0, TAU); g.fill();
      trace([0, 7, -3.5, 13, 3.5, 13], true);
      g.fill();
      mark([-4.5, 20, -4.5, 27]);
      mark([4.5, 20, 4.5, 27]);
    },
    'ui-clock': function () {
      if (SM) {
        disc(0, 0, 27, BLUE);
        dot(0, 0, 18.5, WHITE);
        mark([0, -12, 0, 1, 9, 6], INK, 5);
        return;
      }
      disc(0, 0, 28, BLUE);
      disc(0, 0, 20.5, CREAM, 2.5);
      mark([0, -13, 0, 0, 9, 5], INK, 3.5);
      for (let i = 0; i < 4; i++) dot(Math.sin(i * PI / 2) * 16, -Math.cos(i * PI / 2) * 16, 1.6, INK);
    },
    'ui-note': function () {
      if (SM) {
        shape([-19, -27, 6, -27, 19, -14, 19, 27, -19, 27], WHITE);
        shape([6, -27, 6, -14, 19, -14], PAPER, LW * 0.7);
        mark([-10, -9, 0, -9], INK, 4.5);
        mark([-10, 2, 5, 2], INK, 4.5);
        disc(9, 15, 9, RED);
        return;
      }
      shape([-19, -28, 9, -28, 19, -18, 19, 28, -19, 28], PAPER);
      shape([9, -28, 9, -18, 19, -18], CREAM);
      mark([-12, -16, 2, -16], INK, 3.5);
      mark([-12, -7, 12, -7]);
      mark([-12, 0, 12, 0]);
      mark([-12, 7, -1, 7]);
      star(9, 17, 11, 8.5, 12, RED);
      dot(9, 17, 3.5, MAROON);
    }
  };

  const BOLD = { brim: 1, redshell: 1, quake: 1, friction: 1, lineclear: 1, dex: 1, crier: 1, deposit: 1 };
  const ids = Object.keys(ICONS);

  function has(id) { return typeof id === 'string' && Object.prototype.hasOwnProperty.call(ICONS, id); }

  // size is in canvas pixels. css is the size on screen, when it differs.
  function draw(ctx, id, x, y, size, css) {
    const known = has(id);
    const shown = css || size;
    ctx.save();
    try {
      g = ctx;
      // HUD glyphs at 22px or under switch to a bold cut with a line that
      // stays near 1.3px on screen. Ability icons sit on small buttons, so
      // they get the next heaviest line.
      SM = known && id.indexOf('ui-') === 0 && shown <= 22;
      LW = !known ? 3 : SM ? Math.min(5.6, 92 / shown) : id.indexOf('act-') === 0 ? 4.5 : BOLD[id] ? 3.5 : 3;
      ctx.translate(x, y);
      ctx.scale(size * 0.88 / 64, size * 0.88 / 64);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.setLineDash([]);
      ctx.shadowColor = CLEAR;
      (known ? ICONS[id] : fallback)();
    } finally {
      ctx.restore();
      ctx.beginPath();
      g = null;
      SM = false;
    }
  }

  function toCanvas(id, cssSize, dpr) {
    const ratio = dpr || Math.min(2, window.devicePixelRatio || 1);
    const px = Math.max(1, Math.round(cssSize * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = px;
    canvas.height = px;
    canvas.style.width = cssSize + 'px';
    canvas.style.height = cssSize + 'px';
    canvas.setAttribute('aria-hidden', 'true');
    draw(canvas.getContext('2d'), id, px / 2, px / 2, px, cssSize);
    return canvas;
  }

  root.BonkIcons = { draw: draw, has: has, ids: ids, toCanvas: toCanvas };
})(typeof self !== 'undefined' ? self : this);
