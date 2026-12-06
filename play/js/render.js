(function (root) {
  'use strict';

  const Sim = function () { return root.BonkSim; };
  const TAU = Math.PI * 2;
  const INK = '#1c1220';
  const CREW = ['#e23d28', '#3d7eff', '#49d17d', '#ffd23f', '#c86bff', '#ff8ac4', '#ff9f1c', '#4cc9f0'];
  const trail = [];

  const opts = { lighting: true };
  function configure(o) { for (const k in o) opts[k] = o[k]; }

  // Render-only randomness. It never touches the sim's seeded stream.
  let rs = 20261116;
  function rnd() { rs = (Math.imul(rs, 1664525) + 1013904223) >>> 0; return rs / 4294967296; }

  let lastNow = 0;
  let clock = 0;
  let frame = 0;
  let nightK = 0;
  let hurtT = 0;
  let flashT = 0;
  let cineBars = 0;
  let stepT = 0;
  const camState = { run: null, x: 0, y: 0, zoom: 1, w: 0, h: 0 };

  function cameraTarget(run, viewW, viewH) {
    const portrait = viewH > viewW;
    const title = run.mode === 'title';
    let zoom;
    if (title) {
      // Cover the stage so a tall phone does not get letterbox bars.
      const span = 1680;
      zoom = Math.max(viewW / span, viewH / (span * 0.72));
      zoom = Math.max(0.28, Math.min(zoom, 1.15));
    } else {
      // Show enough island that the spawn ring (210 to 330 out) is mostly
      // on screen, without shrinking the hero to a speck on a phone.
      const short = Math.min(viewW, viewH);
      let span = clamp(short * 0.75, 420, 640);
      if (run.player.r > 28) span *= 1.3;
      if (portrait) span = run.player.r > 28 ? 780 : 600;
      zoom = clamp(short / span, portrait ? 0.5 : 0.7, 2);
    }
    const vw = viewW / zoom;
    const vh = viewH / zoom;
    let x;
    let y;
    if (title) {
      x = 1280 - vw * 0.64;
      y = 1180 - vh * 0.48;
    } else {
      let fx = run.player.x;
      let fy = run.player.y;
      if (run.cine && !run.reduced) {
        // Glance over at the boss while it is introduced.
        // The boss is framed above the name card, not behind it.
        const k = cineK(run);
        fx += (run.cine.x - fx) * k;
        fy += (run.cine.y - fy) * k + vh * 0.13 * k;
      }
      x = fx - vw * 0.5;
      y = fy - vh * (portrait ? 0.46 : 0.56);
    }
    const world = Sim().WORLD;
    if (vw < world) x = clamp(x, 0, world - vw);
    else x = (world - vw) / 2;
    if (vh < world) y = clamp(y, 0, world - vh);
    else y = (world - vh) / 2;
    return { x: x, y: y, zoom: zoom, vw: vw, vh: vh };
  }

  // The camera that was last drawn. Input code maps the pointer through this,
  // so aim always matches what is on screen.
  function cameraFor(run, viewW, viewH) {
    const cam = cameraTarget(run, viewW, viewH);
    if (camState.run === run && camState.w === viewW && camState.h === viewH) {
      cam.zoom = camState.zoom;
      cam.vw = viewW / cam.zoom;
      cam.vh = viewH / cam.zoom;
      cam.x = camState.x;
      cam.y = camState.y;
    }
    return cam;
  }

  function updateCamera(run, w, h, dt) {
    const t = cameraTarget(run, w, h);
    const same = camState.run === run && camState.w === w && camState.h === h;
    if (!same || run.reduced || dt <= 0 || dt > 0.09) {
      camState.x = t.x;
      camState.y = t.y;
      camState.zoom = t.zoom;
    } else {
      // Ease the view rather than bolting it to the hero.
      const kz = 1 - Math.exp(-dt * 5);
      const zoom = camState.zoom + (t.zoom - camState.zoom) * kz;
      const cx = camState.x + (w / camState.zoom) / 2;
      const cy = camState.y + (h / camState.zoom) / 2;
      const k = 1 - Math.exp(-dt * (run.mode === 'drop' ? 5 : 11));
      const nx = cx + (t.x + t.vw / 2 - cx) * k;
      const ny = cy + (t.y + t.vh / 2 - cy) * k;
      camState.zoom = Math.abs(zoom - t.zoom) < 0.002 ? t.zoom : zoom;
      camState.x = nx - (w / camState.zoom) / 2;
      camState.y = ny - (h / camState.zoom) / 2;
    }
    camState.run = run;
    camState.w = w;
    camState.h = h;
    return cameraFor(run, w, h);
  }

  function cineK(run) {
    const c = run.cine;
    if (!c) return 0;
    const u = 1 - c.t / c.max;
    return clamp(Math.min(u / 0.2, (1 - u) / 0.2), 0, 1);
  }

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  function hash(i, j) {
    let n = (i * 374761393 + j * 668265263) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return (n ^ (n >>> 16)) >>> 0;
  }

  function roundRect(ctx, x, y, w, h, r) {
    const rr = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function paint(ctx, fill) {
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = INK;
    ctx.stroke();
  }

  function draw(ctx, run, w, h, dpr) {
    const now = performance.now();
    let dt = lastNow ? (now - lastNow) / 1000 : 0.016;
    lastNow = now;
    if (!(dt > 0)) dt = 0;
    if (dt > 0.1) dt = 0.1;
    const frozen = run.mode === 'pause' || run.mode === 'levelup' || run.mode === 'shop';
    const fdt = frozen ? 0 : dt;
    clock += fdt;
    frame += 1;
    nightK = Sim().nightAt ? Sim().nightAt(run.time) : 0;
    const cam = updateCamera(run, w, h, dt);
    drainFx(run);
    const shake = run.reduced ? 0 : run.shake;
    const sx = shake ? Math.sin(now * 0.05) * shake * 0.45 : 0;
    const sy = shake ? Math.cos(now * 0.04) * shake * 0.45 : 0;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#1f6f8f';
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(sx, sy);
    ctx.scale(cam.zoom, cam.zoom);
    ctx.translate(-cam.x, -cam.y);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    drawTerrain(ctx, cam, dpr);
    drawGroundLife(ctx, cam);
    drawZones(ctx, run);
    drawProps(ctx, run);
    drawWalls(ctx, run);
    drawPickups(ctx, run);
    drawMeeting(ctx, run);
    drawSupply(ctx, run);
    drawTrain(ctx, run);
    if (run.mode === 'title' || run.mode === 'drop') drawBus(ctx, run);

    const actors = [];
    if (run.decoy && run.decoy.life > 0) actors.push({ y: run.decoy.y, kind: 'decoy', e: run.decoy });
    for (let i = 0; i < run.allies.length; i++) actors.push({ y: run.allies[i].y, kind: 'ally', e: run.allies[i] });
    for (let i = 0; i < run.enemies.length; i++) if (run.enemies[i].alive) actors.push({ y: run.enemies[i].y, kind: 'enemy', e: run.enemies[i] });
    actors.push({ y: run.player.y, kind: 'player', e: run.player });
    if (!run.player.riding) actors.push({ y: run.kart.y, kind: 'kart', e: run.kart });
    actors.sort(function (a, b) { return a.y - b.y; });
    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      if (a.kind === 'player') drawPlayer(ctx, run);
      else if (a.kind === 'enemy') drawEnemy(ctx, run, a.e);
      else if (a.kind === 'ally') drawAlly(ctx, a.e);
      else if (a.kind === 'decoy') drawBox(ctx, a.e.x, a.e.y, 0.85);
      else drawKart(ctx, a.e.x, a.e.y, a.e.angle || 0, false);
    }

    drawGoose(ctx, run);
    drawShells(ctx, run);
    drawProjectiles(ctx, run);
    footsteps(run, fdt);
    drawParts(ctx, fdt);
    drawWeather(ctx, run, cam, fdt);
    drawJuice(ctx, run);
    ctx.restore();

    drawLighting(ctx, run, cam, w, h, sx, sy);
    drawStorm(ctx, run, cam, w, h, sx, sy);
    drawScreenFx(ctx, run, w, h, dt);
    drawMinimap(ctx, run, w, h);
    if (!run.cine) drawArrows(ctx, run, cam, w, h);
    drawCine(ctx, run, w, h, dt);
    return cam;
  }

  // ---------- terrain ----------
  // The ground is static, so it is painted once into square tiles and reused.
  const CHUNK = 400;
  const chunks = new Map();

  function drawTerrain(ctx, cam, dpr) {
    const W = Sim().WORLD;
    const n = Math.ceil(W / CHUNK);
    const scale = clamp(Math.ceil(cam.zoom * dpr * 2) / 2, 0.5, 2);
    const i0 = clamp(Math.floor(cam.x / CHUNK), 0, n - 1);
    const i1 = clamp(Math.floor((cam.x + cam.vw) / CHUNK), 0, n - 1);
    const j0 = clamp(Math.floor(cam.y / CHUNK), 0, n - 1);
    const j1 = clamp(Math.floor((cam.y + cam.vh) / CHUNK), 0, n - 1);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const key = i + ',' + j;
        let c = chunks.get(key);
        if (!c || c.scale < scale) {
          c = bake(i, j, scale);
          chunks.set(key, c);
        }
        c.used = frame;
        ctx.drawImage(c.canvas, i * CHUNK, j * CHUNK, CHUNK + 0.6, CHUNK + 0.6);
      }
    }
    if (chunks.size > 26) {
      let oldKey = null;
      let old = Infinity;
      chunks.forEach(function (c, key) { if (c.used < old) { old = c.used; oldKey = key; } });
      if (oldKey !== null && old < frame) chunks.delete(oldKey);
    }
  }

  function bake(ci, cj, scale) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = Math.round(CHUNK * scale);
    const g = cv.getContext('2d');
    g.scale(scale, scale);
    g.translate(-ci * CHUNK, -cj * CHUNK);
    g.lineJoin = 'round';
    g.lineCap = 'round';
    paintGround(g, ci * CHUNK, cj * CHUNK, ci * CHUNK + CHUNK, cj * CHUNK + CHUNK);
    return { canvas: cv, scale: scale, used: frame };
  }

  function wob(t, seed) {
    return Math.sin(t * 0.021 + seed) * 14 + Math.sin(t * 0.057 + seed * 2.3) * 7;
  }

  // Each biome owns a corner. Its inner edges wander so nothing looks ruled.
  function regionPath(g, kind) {
    const W = Sim().WORLD;
    const o = 80;
    g.beginPath();
    if (kind === 'ice') {
      g.moveTo(-o, -o);
      for (let y = -o; y <= 860; y += 20) g.lineTo(860 + wob(y, 1), y);
      for (let x = 860; x >= -o; x -= 20) g.lineTo(x, 860 + wob(x, 2));
    } else if (kind === 'lava') {
      g.moveTo(W + o, -o);
      for (let y = -o; y <= 980; y += 20) g.lineTo(1500 + wob(y, 3), y);
      for (let x = 1500; x <= W + o; x += 20) g.lineTo(x, 980 + wob(x, 4));
    } else if (kind === 'marsh') {
      g.moveTo(-o, W + o);
      for (let y = W + o; y >= 1500; y -= 20) g.lineTo(900 + wob(y, 7), y);
      for (let x = 900; x >= -o; x -= 20) g.lineTo(x, 1500 + wob(x, 8));
    } else {
      g.moveTo(W + o, W + o);
      for (let y = W + o; y >= 1480; y -= 20) g.lineTo(1380 + wob(y, 5), y);
      for (let x = 1380; x <= W + o; x += 20) g.lineTo(x, 1480 + wob(x, 6));
    }
    g.closePath();
  }

  function pureBiome(x, y) {
    const S = Sim();
    const b = S.biomeAt(x, y);
    if (S.biomeAt(x - 30, y - 30) !== b || S.biomeAt(x + 30, y + 30) !== b ||
        S.biomeAt(x + 30, y - 30) !== b || S.biomeAt(x - 30, y + 30) !== b) return '';
    return b;
  }

  function paintGround(g, x0, y0, x1, y1) {
    const S = Sim();
    const W = S.WORLD;
    g.fillStyle = '#43a04f';
    g.fillRect(x0 - 2, y0 - 2, CHUNK + 4, CHUNK + 4);
    // Broad light and dark patches so the meadow is not one flat green.
    for (let j = Math.floor((y0 - 220) / 220); j * 220 < y1 + 220; j++) {
      for (let i = Math.floor((x0 - 220) / 220); i * 220 < x1 + 220; i++) {
        const hs = hash(i + 91, j - 37);
        const px = i * 220 + (hs % 220);
        const py = j * 220 + ((hs >> 8) % 220);
        g.beginPath();
        g.ellipse(px, py, 90 + (hs >> 4) % 90, 60 + (hs >> 12) % 60, ((hs >> 6) % 30) / 10, 0, TAU);
        g.fillStyle = (hs & 1) ? 'rgba(190,230,110,0.13)' : 'rgba(16,70,40,0.13)';
        g.fill();
      }
    }
    const regions = [
      ['ice', '#eafaff', '#cdeefb', x0 < 960 && y0 < 960],
      ['lava', '#5b2418', '#c9461d', x1 > 1400 && y0 < 1080],
      ['marsh', '#729456', '#508d87', x0 < 990 && y1 > 1410],
      ['village', '#b99a62', '#dcc08e', x1 > 1280 && y1 > 1380],
    ];
    for (let n = 0; n < regions.length; n++) {
      const r = regions[n];
      if (!r[3]) continue;
      regionPath(g, r[0]);
      g.strokeStyle = 'rgba(28,18,32,0.22)';
      g.lineWidth = 30;
      g.stroke();
      g.strokeStyle = r[1];
      g.lineWidth = 20;
      g.stroke();
      g.fillStyle = r[2];
      g.fill();
    }
    // Small ground details on a hashed grid.
    const cell = 40;
    for (let j = Math.floor((y0 - cell) / cell); j * cell < y1 + cell; j++) {
      for (let i = Math.floor((x0 - cell) / cell); i * cell < x1 + cell; i++) {
        const hs = hash(i, j);
        const x = i * cell + 6 + (hs % 28);
        const y = j * cell + 6 + ((hs >> 5) % 28);
        if (x < 6 || y < 6 || x > W - 6 || y > W - 6) continue;
        const b = pureBiome(x, y);
        if (b === 'grass') grassBit(g, x, y, hs);
        else if (b === 'ice') iceBit(g, x, y, hs);
        else if (b === 'lava') lavaBit(g, x, y, hs);
        else if (b === 'marsh') marshBit(g, x, y, hs);
        else if (b === 'village') villageBit(g, i * cell, j * cell, hs, j);
      }
    }
    for (const bed of S.REEDS) {
      if (bed.x + bed.r < x0 || bed.x - bed.r > x1 || bed.y + bed.r < y0 || bed.y - bed.r - 30 > y1) continue;
      paintReeds(g, bed);
    }
    paintRoute(g);
    paintPads(g);
    // Shoreline: sand, then a line of foam, then the sea.
    g.strokeStyle = '#ead9a6';
    g.lineWidth = 44;
    g.strokeRect(0, 0, W, W);
    g.strokeStyle = 'rgba(255,255,255,0.75)';
    g.lineWidth = 5;
    g.strokeRect(-6, -6, W + 12, W + 12);
    g.strokeStyle = 'rgba(28,18,32,0.25)';
    g.lineWidth = 2;
    g.strokeRect(22, 22, W - 44, W - 44);
  }

  function marshBit(g, x, y, hs) {
    if (hs % 9 === 0) {
      g.beginPath();
      g.moveTo(x, y);
      g.ellipse(x, y, 9 + hs % 5, 6, -0.25, 0.65, TAU);
      g.closePath();
      g.fillStyle = '#a4bc70';
      g.fill();
      g.lineWidth = 1.5;
      g.strokeStyle = '#386d59';
      g.stroke();
    } else if (hs % 3 === 0) {
      g.beginPath();
      g.moveTo(x - 12, y);
      g.quadraticCurveTo(x - 4, y + 4, x + 13, y - 1);
      g.strokeStyle = '#82b5a8';
      g.lineWidth = 2;
      g.stroke();
    }
  }

  function paintReeds(g, bed) {
    g.beginPath();
    g.arc(bed.x, bed.y, bed.r, 0, TAU);
    g.fillStyle = 'rgba(43,83,56,0.3)';
    g.fill();
    for (let i = 0; i < 44; i++) {
      const h = hash(bed.x, i);
      const radius = bed.r * Math.sqrt((i + 0.5) / 44);
      const x = bed.x + Math.cos(i * 2.4) * radius;
      const y = bed.y + Math.sin(i * 2.4) * radius;
      const tipX = x + h % 11 - 5, tipY = y - 11 - h % 15;
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x - 1, y - 8, tipX, tipY);
      g.strokeStyle = h % 2 ? '#bbbd75' : '#5a7348';
      g.lineWidth = 3;
      g.stroke();
      if (h % 3 === 0) {
        g.beginPath();
        g.ellipse(tipX, tipY, 2.5, 5.5, 0.13, 0, TAU);
        g.fillStyle = '#73533d';
        g.fill();
      }
    }
  }

  function grassBit(g, x, y, hs) {
    const k = hs % 23;
    if (k < 6) {
      g.strokeStyle = (hs & 64) ? 'rgba(18,84,36,0.7)' : 'rgba(120,200,90,0.75)';
      g.lineWidth = 2.2;
      g.beginPath();
      g.moveTo(x - 5, y + 6); g.lineTo(x - 7, y - 4);
      g.moveTo(x, y + 6); g.lineTo(x, y - 8);
      g.moveTo(x + 5, y + 6); g.lineTo(x + 8, y - 3);
      g.stroke();
    } else if (k === 6 || k === 7) {
      const cols = ['#fff7ea', '#ffd23f', '#ff8ac4', '#bfe3ff'];
      const col = cols[(hs >> 9) % 4];
      for (let n = 0; n < 5; n++) {
        const a = (n / 5) * TAU;
        g.beginPath();
        g.arc(x + Math.cos(a) * 3.4, y + Math.sin(a) * 3.4, 2.4, 0, TAU);
        g.fillStyle = col;
        g.fill();
      }
      g.beginPath();
      g.arc(x, y, 2, 0, TAU);
      g.fillStyle = '#e98732';
      g.fill();
    } else if (k === 8) {
      g.beginPath();
      g.ellipse(x, y, 7, 5, 0.3, 0, TAU);
      g.fillStyle = '#9aa3ad';
      g.fill();
      g.strokeStyle = 'rgba(28,18,32,0.55)';
      g.lineWidth = 1.6;
      g.stroke();
    } else if (k === 9) {
      g.beginPath();
      g.ellipse(x, y, 13, 8, 0, 0, TAU);
      g.fillStyle = 'rgba(20,90,44,0.35)';
      g.fill();
    }
  }

  function iceBit(g, x, y, hs) {
    const k = hs % 17;
    if (k < 4) {
      g.strokeStyle = 'rgba(120,180,214,0.8)';
      g.lineWidth = 1.8;
      g.beginPath();
      g.moveTo(x - 12, y - 4);
      g.lineTo(x - 2, y + 2);
      g.lineTo(x + 4, y - 6);
      g.moveTo(x - 2, y + 2);
      g.lineTo(x + 10, y + 9);
      g.stroke();
    } else if (k === 4 || k === 5) {
      g.beginPath();
      g.ellipse(x, y, 15, 8, 0, 0, TAU);
      g.fillStyle = 'rgba(120,170,205,0.4)';
      g.fill();
      g.beginPath();
      g.ellipse(x, y - 3, 14, 7, 0, 0, TAU);
      g.fillStyle = '#ffffff';
      g.fill();
    } else if (k === 6) {
      g.beginPath();
      g.ellipse(x, y, 16, 9, -0.3, 0, TAU);
      g.fillStyle = 'rgba(255,255,255,0.5)';
      g.fill();
    }
  }

  function lavaBit(g, x, y, hs) {
    const k = hs % 11;
    if (k < 3) {
      g.strokeStyle = '#ffb703';
      g.lineWidth = 3.5;
      g.beginPath();
      g.moveTo(x - 14, y - 8);
      g.quadraticCurveTo(x - 2, y - 12, x + 2, y + 2);
      g.quadraticCurveTo(x + 6, y + 12, x + 16, y + 8);
      g.stroke();
      g.strokeStyle = '#fff1a8';
      g.lineWidth = 1.2;
      g.stroke();
    } else if (k < 6) {
      g.beginPath();
      g.moveTo(x - 13, y - 5); g.lineTo(x - 2, y - 11); g.lineTo(x + 12, y - 4);
      g.lineTo(x + 9, y + 8); g.lineTo(x - 8, y + 10);
      g.closePath();
      g.fillStyle = '#7a2414';
      g.fill();
      g.strokeStyle = '#4a130c';
      g.lineWidth = 2;
      g.stroke();
    } else if (k === 6) {
      g.beginPath();
      g.arc(x, y, 6, 0, TAU);
      g.fillStyle = '#ff8a1f';
      g.fill();
      g.strokeStyle = '#ffd23f';
      g.lineWidth = 2;
      g.stroke();
    }
  }

  function villageBit(g, cx, cy, hs, row) {
    // Offset paving stones, a few missing.
    if (hs % 5 === 0) return;
    const off = (row & 1) ? 20 : 0;
    g.fillStyle = (hs & 16) ? 'rgba(120,84,40,0.16)' : 'rgba(255,246,214,0.22)';
    roundRect(g, cx + off + 3, cy + 4, 34, 14, 4);
    g.fill();
    if (hs % 7 === 1) {
      roundRect(g, cx + off + 8, cy + 23, 26, 13, 4);
      g.fill();
    }
  }

  function paintRoute(g) {
    g.beginPath();
    g.moveTo(1200, 1200);
    g.quadraticCurveTo(1420, 1380, 1560, 1620);
    g.quadraticCurveTo(1700, 1830, 1900, 1960);
    g.strokeStyle = 'rgba(28,18,32,0.3)';
    g.lineWidth = 46;
    g.stroke();
    g.strokeStyle = '#b8935a';
    g.lineWidth = 40;
    g.stroke();
    g.strokeStyle = '#d8b57c';
    g.lineWidth = 30;
    g.stroke();
    g.strokeStyle = 'rgba(255,246,214,0.5)';
    g.lineWidth = 3;
    g.setLineDash([3, 26]);
    g.stroke();
    g.setLineDash([]);
    g.beginPath();
    g.arc(1200, 1200, 80, 0, TAU);
    g.fillStyle = 'rgba(28,18,32,0.25)';
    g.fill();
    g.beginPath();
    g.arc(1200, 1196, 76, 0, TAU);
    g.fillStyle = '#efe0b6';
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = INK;
    g.stroke();
    g.beginPath();
    g.arc(1200, 1196, 60, 0, TAU);
    g.strokeStyle = '#e23d28';
    g.lineWidth = 5;
    g.setLineDash([14, 10]);
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = INK;
    g.font = '700 22px Impact, "Arial Black", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('DROP', 1200, 1198);
  }

  function paintPads(g) {
    const pads = Sim().LAVA_PADS;
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      g.beginPath();
      g.ellipse(p.x, p.y + 4, p.r + 8, p.r * 0.7 + 8, 0, 0, TAU);
      g.fillStyle = '#ffb703';
      g.fill();
      g.beginPath();
      g.ellipse(p.x, p.y, p.r, p.r * 0.7, 0, 0, TAU);
      g.fillStyle = '#3c3532';
      g.fill();
      g.lineWidth = 4;
      g.strokeStyle = INK;
      g.stroke();
      g.beginPath();
      g.ellipse(p.x - p.r * 0.08, p.y - p.r * 0.08, p.r * 0.62, p.r * 0.36, -0.2, 0, TAU);
      g.fillStyle = '#6d645e';
      g.fill();
      g.strokeStyle = '#2a211c';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(p.x - p.r * 0.4, p.y);
      g.lineTo(p.x - p.r * 0.05, p.y + p.r * 0.18);
      g.lineTo(p.x + p.r * 0.35, p.y - p.r * 0.05);
      g.stroke();
    }
  }

  // Cheap moving touches on top of the baked ground.
  function drawGroundLife(ctx, cam) {
    const S = Sim();
    const cell = 120;
    const i0 = Math.floor(cam.x / cell);
    const j0 = Math.floor(cam.y / cell);
    const i1 = Math.floor((cam.x + cam.vw) / cell);
    const j1 = Math.floor((cam.y + cam.vh) / cell);
    if ((i1 - i0) * (j1 - j0) > 400) return;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const hs = hash(i * 3 + 5, j * 3 - 11);
        const x = i * cell + (hs % cell);
        const y = j * cell + ((hs >> 7) % cell);
        if (x < 30 || y < 30 || x > S.WORLD - 30 || y > S.WORLD - 30) continue;
        const b = S.biomeAt(x, y);
        const ph = clock * 1.6 + (hs % 628) / 100;
        if (b === 'ice' && (hs & 3) === 0) {
          const a = Math.max(0, Math.sin(ph * 1.7));
          ctx.globalAlpha = a;
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.moveTo(x, y - 6); ctx.lineTo(x + 1.6, y - 1.6); ctx.lineTo(x + 6, y);
          ctx.lineTo(x + 1.6, y + 1.6); ctx.lineTo(x, y + 6); ctx.lineTo(x - 1.6, y + 1.6);
          ctx.lineTo(x - 6, y); ctx.lineTo(x - 1.6, y - 1.6);
          ctx.fill();
          ctx.globalAlpha = 1;
        } else if (b === 'lava' && (hs & 1) === 0 && !S.onLavaPad(x, y)) {
          const u = (ph * 0.35) % 1;
          ctx.globalAlpha = 1 - u;
          ctx.beginPath();
          ctx.arc(x, y, 3 + u * 9, 0, TAU);
          ctx.strokeStyle = '#ffd23f';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
      }
    }
  }

  // ---------- particles ----------
  const parts = [];
  const rings = [];
  const KCOL = {
    brickling: '#a573b8', boo: '#b7d8ed', slime: '#d69ad7', slimelet: '#d69ad7', crew: '#c5a878',
    powderkeg: '#dc8b51', bandit: '#6b4a2e', bean: '#c9a476', cop: '#3d5fa8', pest: '#fff7ea',
    wader: '#e6b851', sump: '#58aaa5', meter: '#aab4bf', bailiff: '#5b6080', boss1: '#a573b8', boss2: '#8f9bbd', boss3: '#a87ad3',
  };
  const PICKCOL = { xp: '#7ec8ff', bell: '#ffd23f', heart: '#ff5a6a', mushroom: '#35ad99', stain: '#c86bff' };

  function spark(x, y, ang, sp, life, size, color, shape, grav, drag) {
    if (parts.length > 460) return;
    parts.push({
      x: x, y: y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp,
      life: life, max: life, size: size, color: color,
      shape: shape || 0, g: grav || 0, drag: drag == null ? 3 : drag,
      rot: rnd() * TAU, vr: (rnd() - 0.5) * 12,
    });
  }

  function spray(x, y, n, sp, life, size, color, shape, grav, drag) {
    for (let i = 0; i < n; i++) {
      spark(x, y, rnd() * TAU, sp * (0.35 + rnd() * 0.85), life * (0.6 + rnd() * 0.7), size * (0.7 + rnd() * 0.6), color, shape, grav, drag);
    }
  }

  function ring(x, y, r0, r1, life, color, width) {
    if (rings.length > 60) return;
    rings.push({ x: x, y: y, r0: r0, r1: r1, life: life, max: life, color: color, w: width || 4 });
  }

  function drainFx(run) {
    const list = run.fx;
    if (!list || !list.length) return;
    const lite = !!run.reduced;
    for (let i = 0; i < list.length; i++) {
      const ev = list[i];
      const x = ev.x;
      const y = ev.y;
      switch (ev.k) {
        case 'perfectDodge':
          ring(x, y, 9, 64, 0.35, '#b5fff0', 4);
          if (!lite) flashT = Math.max(flashT, 0.1);
          break;
        case 'mend':
          ring(x, y, 12, ev.a, 0.45, '#e9a1e6', 2);
          break;
        case 'splash':
          ring(x, y, 12, ev.a, 0.3, '#b4f3e5', 5);
          for (let n = 0; n < (lite ? 4 : 12); n++) {
            spark(x, y, -Math.PI / 2 + (rnd() - 0.5) * 2, 140 + rnd() * 120,
              0.45, 5, '#b4f3e5', 0, 380);
          }
          break;
        case 'hit':
          spray(x, y, lite ? 1 : 3, 170, 0.22, 3.5, '#fff7ea', 0);
          break;
        case 'crit':
          spray(x, y, lite ? 3 : 9, 240, 0.32, 4.5, '#ffd23f', 0);
          ring(x, y, 6, 44, 0.24, '#ffd23f', 4);
          break;
        case 'kill': {
          const col = KCOL[ev.b] || '#fff1c9';
          spray(x, y, lite ? 3 : 7, 110, 0.5, (ev.a || 14) * 0.5, col, 1, 0, 5);
          spray(x, y, lite ? 2 : 5, 190, 0.32, 3, '#fff7ea', 0);
          ring(x, y, (ev.a || 14) * 0.6, (ev.a || 14) * 2.2, 0.22, col, 3);
          break;
        }
        case 'boom':
          ring(x, y, 12, ev.a || 110, 0.3, '#ffb703', 8);
          ring(x, y, 6, (ev.a || 110) * 0.7, 0.22, '#fff1a8', 4);
          spray(x, y, lite ? 6 : 16, 300, 0.5, 5, '#ff8a1f', 0, 240);
          spray(x, y, lite ? 3 : 8, 60, 0.9, 13, 'rgba(70,60,66,0.75)', 1, -60, 2);
          if (!lite) flashT = Math.max(flashT, 0.08);
          break;
        case 'spawn':
          spray(x, y, lite ? 2 : 6, 70, 0.45, 6, '#6b4a2e', 1, 0, 5);
          ring(x, y, 4, (ev.a || 16) * 1.6, 0.3, 'rgba(28,18,32,0.5)', 3);
          break;
        case 'level':
          ring(x, y, 10, 130, 0.5, '#ffd23f', 6);
          ring(x, y, 4, 80, 0.38, '#fff7ea', 3);
          spray(x, y - 10, lite ? 6 : 18, 220, 0.6, 4, '#ffd23f', 0, -80);
          break;
        case 'heal':
          for (let n = 0; n < 6; n++) spark(x + (rnd() - 0.5) * 30, y + (rnd() - 0.5) * 16, -Math.PI / 2, 50 + rnd() * 40, 0.7, 7, '#8dff9a', 2, 0, 1);
          ring(x, y, 8, 46, 0.3, '#8dff9a', 3);
          break;
        case 'dash':
          for (let n = 0; n < (lite ? 2 : 6); n++) spark(x, y + 12, (ev.a || 0) + Math.PI + (rnd() - 0.5) * 1.2, 60 + rnd() * 80, 0.4, 8, 'rgba(255,246,214,0.75)', 1, 0, 4);
          break;
        case 'land':
          ring(x, y + 10, 10, (ev.a || 60) * 1.6, 0.35, '#fff7ea', 5);
          spray(x, y + 12, lite ? 4 : 12, 150, 0.5, 9, 'rgba(255,246,214,0.8)', 1, 0, 4);
          break;
        case 'hurt':
          spray(x, y, lite ? 3 : 8, 200, 0.3, 4, '#ff5a6a', 0);
          hurtT = 0.4;
          break;
        case 'shield':
          spray(x, y, lite ? 4 : 12, 230, 0.45, 5, '#7fdcff', 3, 200);
          ring(x, y, 14, 70, 0.3, '#3db7e0', 4);
          break;
        case 'guard':
          for (let n = 0; n < 4; n++) spark(x, y, (ev.a || 0) + (rnd() - 0.5) * 1.6, 160 + rnd() * 80, 0.22, 3, '#fff7ea', 0);
          break;
        case 'pick':
          spray(x, y, 2, 70, 0.3, 3, PICKCOL[ev.b] || '#fff7ea', 0);
          break;
        case 'zone': {
          const mine = String(ev.b).indexOf('player') === 0;
          ring(x, y, (ev.a || 60) * 0.5, (ev.a || 60) * 1.08, 0.26, mine ? '#ffd23f' : '#ff6a4a', 5);
          if (!lite && (ev.a || 0) < 200) {
            for (let n = 0; n < 8; n++) {
              const a = rnd() * TAU;
              spark(x + Math.cos(a) * (ev.a || 60) * 0.8, y + Math.sin(a) * (ev.a || 60) * 0.8, a, 60, 0.45, 8, 'rgba(255,246,214,0.6)', 1, 0, 4);
            }
          }
          break;
        }
        case 'slam':
          ring(x, y, 20, ev.a || 150, 0.34, '#fff7ea', 8);
          spray(x, y, lite ? 6 : 18, 280, 0.6, 7, '#a573b8', 3, 420);
          break;
        case 'leap':
          spray(x, y + 20, lite ? 3 : 10, 140, 0.45, 10, 'rgba(255,246,214,0.75)', 1, 0, 4);
          break;
        case 'phase':
          ring(x, y, 20, 340, 0.6, '#fff7ea', 9);
          ring(x, y, 10, 240, 0.45, KCOL[ev.b] || '#c86bff', 6);
          spray(x, y, lite ? 8 : 26, 320, 0.7, 5, '#ffd23f', 0);
          if (!lite) flashT = Math.max(flashT, 0.22);
          break;
        case 'bossdie': {
          const cols = ['#ffd23f', '#ff5a6a', '#7ec8ff', '#8dff9a', '#c86bff', '#fff7ea'];
          for (let n = 0; n < (lite ? 12 : 54); n++) spark(x, y, rnd() * TAU, 120 + rnd() * 360, 0.9 + rnd() * 0.8, 6, cols[n % cols.length], 3, 260, 1.6);
          ring(x, y, 20, 420, 0.7, '#fff7ea', 10);
          ring(x, y, 10, 300, 0.55, '#ffd23f', 7);
          ring(x, y, 4, 180, 0.4, KCOL[ev.b] || '#c86bff', 5);
          if (!lite) flashT = Math.max(flashT, 0.35);
          break;
        }
        case 'evolve':
          ring(x, y, 10, 150, 0.5, '#c86bff', 6);
          spray(x, y, lite ? 6 : 20, 230, 0.6, 4.5, '#e2b3ff', 0, -60);
          break;
        case 'oneup':
          ring(x, y, 10, ev.a || 200, 0.5, '#49d17d', 7);
          spray(x, y, lite ? 6 : 20, 240, 0.6, 5, '#8dff9a', 0);
          break;
        case 'dead':
          ring(x, y, 10, 160, 0.6, '#e23d28', 6);
          spray(x, y, lite ? 6 : 18, 120, 0.9, 11, 'rgba(28,18,32,0.7)', 1, -40, 3);
          break;
        case 'crier':
          ring(x, y, 20, ev.a || 270, 0.36, '#ffd23f', 9);
          ring(x, y, 10, (ev.a || 270) * 0.7, 0.3, '#fff7ea', 4);
          break;
        case 'poof':
          spray(x, y, lite ? 3 : 7, 80, 0.5, 9, 'rgba(200,205,212,0.8)', 1, -30, 4);
          break;
        default:
          break;
      }
    }
    list.length = 0;
  }

  function footsteps(run, dt) {
    if (run.mode !== 'play' || run.reduced) return;
    const p = run.player;
    const sp = Math.hypot(p.vx, p.vy);
    if (sp < 150) return;
    stepT -= dt;
    if (stepT > 0) return;
    stepT = p.riding ? 0.05 : 0.15;
    const b = Sim().biomeAt(p.x, p.y);
    const col = b === 'ice' ? 'rgba(255,255,255,0.8)' : b === 'lava' ? 'rgba(255,170,60,0.75)' : b === 'village' ? 'rgba(236,214,170,0.75)' : 'rgba(210,240,170,0.6)';
    spark(p.x - (p.vx / sp) * 8, p.y + 14, Math.atan2(-p.vy, -p.vx) + (rnd() - 0.5), 30, 0.35, 6, col, 1, 0, 4);
  }

  function drawParts(ctx, dt) {
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i];
      r.life -= dt;
      if (r.life <= 0) { rings.splice(i, 1); continue; }
      const u = 1 - r.life / r.max;
      const e = 1 - (1 - u) * (1 - u);
      ctx.globalAlpha = 1 - u;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r0 + (r.r1 - r.r0) * e, 0, TAU);
      ctx.strokeStyle = r.color;
      ctx.lineWidth = r.w * (1 - u * 0.7);
      ctx.stroke();
    }
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life -= dt;
      if (p.life <= 0) { parts[i] = parts[parts.length - 1]; parts.pop(); continue; }
      const k = Math.exp(-p.drag * dt);
      p.vx *= k;
      p.vy = p.vy * k + p.g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      const u = p.life / p.max;
      ctx.fillStyle = p.color;
      if (p.shape === 1) {
        ctx.globalAlpha = Math.min(1, u * 1.6);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (0.5 + (1 - u) * 0.8), 0, TAU);
        ctx.fill();
      } else if (p.shape === 2) {
        ctx.globalAlpha = Math.min(1, u * 2);
        const s = p.size;
        ctx.fillRect(p.x - s / 2, p.y - s / 6, s, s / 3);
        ctx.fillRect(p.x - s / 6, p.y - s / 2, s / 3, s);
      } else {
        ctx.globalAlpha = Math.min(1, u * 2.2);
        const s = p.size * (p.shape === 3 ? 1 : 0.4 + u * 0.6);
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillRect(-s / 2, -s / 2, s, p.shape === 3 ? s * 0.55 : s);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
  }

  // ---------- weather ----------
  const motes = [];

  function drawWeather(ctx, run, cam, dt) {
    const want = run.reduced ? 10 : 34;
    while (motes.length < want) motes.push({ x: NaN, y: 0, vx: 0, vy: 0, kind: '', ph: rnd() * TAU, s: 1 });
    if (motes.length > want) motes.length = want;
    const S = Sim();
    for (let i = 0; i < motes.length; i++) {
      const m = motes[i];
      if (!(m.x > cam.x - 80 && m.x < cam.x + cam.vw + 80 && m.y > cam.y - 80 && m.y < cam.y + cam.vh + 80)) {
        m.x = cam.x + rnd() * cam.vw;
        m.y = cam.y + rnd() * cam.vh;
        const b = S.biomeAt(clamp(m.x, 0, S.WORLD), clamp(m.y, 0, S.WORLD));
        m.s = 0.6 + rnd() * 0.8;
        if (b === 'ice') { m.kind = 'snow'; m.vx = -14 - rnd() * 16; m.vy = 34 + rnd() * 30; }
        else if (b === 'lava') { m.kind = 'ember'; m.vx = (rnd() - 0.5) * 20; m.vy = -30 - rnd() * 34; }
        else if (nightK > 0.5) { m.kind = 'fly'; m.vx = (rnd() - 0.5) * 16; m.vy = (rnd() - 0.5) * 16; }
        else if (b === 'marsh' || b === 'village') { m.kind = 'dust'; m.vx = 10 + rnd() * 12; m.vy = -3 + rnd() * 6; }
        else { m.kind = 'leaf'; m.vx = 22 + rnd() * 24; m.vy = 10 + rnd() * 12; }
      }
      m.ph += dt * 2.4;
      m.x += (m.vx + Math.sin(m.ph) * 14) * dt;
      m.y += (m.vy + Math.cos(m.ph * 0.7) * 8) * dt;
      if (m.kind === 'snow') {
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(m.x, m.y, 2.2 * m.s, 0, TAU);
        ctx.fill();
      } else if (m.kind === 'ember') {
        ctx.globalAlpha = 0.6 + Math.sin(m.ph * 3) * 0.3;
        ctx.fillStyle = '#ffb703';
        ctx.fillRect(m.x - 1.5, m.y - 1.5, 3 * m.s, 3 * m.s);
      } else if (m.kind === 'fly') {
        ctx.globalAlpha = 0.5 + Math.sin(m.ph * 1.3) * 0.5;
        ctx.fillStyle = '#eaff7a';
        ctx.beginPath();
        ctx.arc(m.x, m.y, 2, 0, TAU);
        ctx.fill();
      } else if (m.kind === 'dust') {
        ctx.globalAlpha = 0.35;
        ctx.fillStyle = '#fff6d6';
        ctx.beginPath();
        ctx.arc(m.x, m.y, 2 * m.s, 0, TAU);
        ctx.fill();
      } else {
        ctx.globalAlpha = 0.8;
        ctx.fillStyle = (i & 1) ? '#b5dd62' : '#f0c94a';
        ctx.save();
        ctx.translate(m.x, m.y);
        ctx.rotate(m.ph);
        ctx.beginPath();
        ctx.ellipse(0, 0, 4.5 * m.s, 2 * m.s, 0, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
  }

  // ---------- light ----------
  let maskCv = null;
  let maskG = null;
  const glows = {};

  function glow(rgb) {
    let c = glows[rgb];
    if (c) return c;
    c = document.createElement('canvas');
    c.width = c.height = 96;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(48, 48, 0, 48, 48, 48);
    gr.addColorStop(0, 'rgba(' + rgb + ',1)');
    gr.addColorStop(0.35, 'rgba(' + rgb + ',0.5)');
    gr.addColorStop(1, 'rgba(' + rgb + ',0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 96, 96);
    glows[rgb] = c;
    return c;
  }

  const lights = [];
  function light(x, y, r, rgb, add, cut) {
    lights.push({ x: x, y: y, r: r, c: rgb, a: add, cut: cut == null ? 1 : cut });
  }

  function gatherLights(run, cam) {
    lights.length = 0;
    const S = Sim();
    const x0 = cam.x - 320;
    const y0 = cam.y - 320;
    const x1 = cam.x + cam.vw + 320;
    const y1 = cam.y + cam.vh + 320;
    function seen(x, y) { return x > x0 && x < x1 && y > y0 && y < y1; }
    const p = run.player;
    const flick = 1 + Math.sin(clock * 11) * 0.04 + Math.sin(clock * 23) * 0.03;
    if (run.mode !== 'title') light(p.x, p.y, 270, '255,236,200', 0, 1);
    // A boss walks on under its own spotlight.
    if (run.cine) light(run.cine.x, run.cine.y, 360, '255,232,196', 0.2, 1);
    for (let i = 0; i < run.props.length; i++) {
      const q = run.props[i];
      if (!seen(q.x, q.y)) continue;
      if (q.kind === 'bonfire') light(q.x, q.y - 6, 330 * flick, '255,170,70', 0.5, 1);
      else if (q.kind === 'merchant') light(q.x + 20, q.y - 12, 170 * flick, '255,196,90', 0.35, 0.9);
      else if (q.kind === 'house') light(q.x, q.y + 6, 200, '255,206,120', 0.22, 0.8);
      else if (q.kind === 'pipe') light(q.x, q.y, 110, '126,240,220', 0.3, 0.6);
      else if (q.kind === 'block' && !(q.cd > 0)) light(q.x, q.y, 90, '120,220,215', 0.18, 0.5);
    }
    for (let i = 0; i < S.LAVA_PADS.length; i++) {
      const q = S.LAVA_PADS[i];
      if (seen(q.x, q.y)) light(q.x, q.y, q.r * 3.2, '255,120,40', 0.3 + Math.sin(clock * 2 + i) * 0.06, 0.9);
    }
    // The lava field glows on its own.
    for (let gy = 120; gy < 980; gy += 260) {
      for (let gx = 1620; gx < S.WORLD; gx += 260) {
        if (seen(gx, gy)) light(gx, gy, 300, '255,110,40', 0.16, 0.75);
      }
    }
    for (let i = 0; i < run.enemies.length; i++) {
      const e = run.enemies[i];
      if (!e.alive || !seen(e.x, e.y)) continue;
      if (e.boss) light(e.x, e.y, 300, e.phase > 1 ? '255,90,90' : '200,120,255', 0.32, 0.9);
      else if (e.elite) light(e.x, e.y, 90, '255,210,63', 0.3, 0.5);
      else if (e.kind === 'meter') light(e.x, e.y - 14, e.windup > 0 ? 120 : 60, '255,210,63', e.windup > 0 ? 0.6 : 0.2, 0.5);
      else if (e.fuse > 0) light(e.x, e.y, 110, '214,255,74', 0.5, 0.6);
    }
    let n = 0;
    for (let i = 0; i < run.projectiles.length && n < 70; i++) {
      const s = run.projectiles[i];
      if (!s.alive || !seen(s.x, s.y)) continue;
      n++;
      if (s.team === 'player') light(s.x, s.y, 46, s.kind === 'gold' ? '255,210,63' : '255,240,210', 0.45, 0.5);
      else light(s.x, s.y, s.kind === 'notice' ? 80 : 54, s.kind === 'bell' || s.kind === 'coin' ? '255,210,63' : '255,90,70', 0.55, 0.5);
    }
    n = 0;
    for (let i = 0; i < run.pickups.length && n < 50; i++) {
      const q = run.pickups[i];
      if (!q.alive || !seen(q.x, q.y)) continue;
      n++;
      light(q.x, q.y, q.kind === 'stain' ? 90 : 30, q.kind === 'xp' ? '126,200,255' : q.kind === 'bell' ? '255,210,63' : q.kind === 'stain' ? '200,107,255' : '255,120,140', 0.35, 0.35);
    }
    for (let i = 0; i < run.zones.length; i++) {
      const z = run.zones[i];
      if (z.kind === 'flood' || !seen(z.x, z.y) || !z.r) continue;
      if (z.hit) light(z.x, z.y, z.r * 1.8, z.team === 'player' ? '255,220,120' : '255,120,60', 0.4, 0.8);
      else if (z.team === 'enemy') light(z.x, z.y, z.r * 1.4, '255,70,50', 0.14, 0.4);
    }
    for (let i = 0; i < run.beams.length; i++) {
      const b = run.beams[i];
      for (let k = 0; k <= 4; k++) light(b.x1 + (b.x2 - b.x1) * k / 4, b.y1 + (b.y2 - b.y1) * k / 4, 150, '255,80,80', 0.4, 0.8);
    }
    for (let i = 0; i < rings.length; i++) {
      const r = rings[i];
      if (r.r1 > 100 && seen(r.x, r.y)) light(r.x, r.y, r.r1 * 1.3, '255,230,170', 0.25 * (r.life / r.max), 0.8 * (r.life / r.max));
    }
    for (let i = 0; i < motes.length; i++) {
      const m = motes[i];
      if (m.kind === 'fly') light(m.x, m.y, 26, '234,255,122', 0.5, 0.25);
      else if (m.kind === 'ember') light(m.x, m.y, 20, '255,160,50', 0.4, 0.2);
    }
    if (run.goose) light(run.goose.x, run.goose.y, 70, '255,255,240', 0.2, 0.5);
    if (run.train && !(run.train.warn > 0)) light(run.train.x + 30, run.train.y, 220, '255,236,170', 0.4, 1);
    if (run.kart) light(run.kart.x, run.kart.y, 90, '120,170,255', 0.15, 0.5);
  }

  function drawLighting(ctx, run, cam, w, h, sx, sy) {
    if (!opts.lighting) return;
    gatherLights(run, cam);
    const dark = nightK * 0.7;
    const z = cam.zoom;
    if (dark > 0.01) {
      const mw = Math.max(2, Math.ceil(w / 3));
      const mh = Math.max(2, Math.ceil(h / 3));
      if (!maskCv) {
        maskCv = document.createElement('canvas');
        maskG = maskCv.getContext('2d');
      }
      if (maskCv.width !== mw || maskCv.height !== mh) {
        maskCv.width = mw;
        maskCv.height = mh;
      }
      const g = maskG;
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = 1;
      g.clearRect(0, 0, mw, mh);
      g.fillStyle = 'rgba(10,12,46,' + dark + ')';
      g.fillRect(0, 0, mw, mh);
      g.globalCompositeOperation = 'destination-out';
      const white = glow('255,255,255');
      for (let i = 0; i < lights.length; i++) {
        const l = lights[i];
        if (l.cut <= 0) continue;
        const r = (l.r * z) / 3;
        g.globalAlpha = Math.min(1, l.cut);
        g.drawImage(white, ((l.x - cam.x) * z + sx) / 3 - r, ((l.y - cam.y) * z + sy) / 3 - r, r * 2, r * 2);
      }
      g.globalAlpha = 1;
      ctx.drawImage(maskCv, 0, 0, w, h);
      // A brief warm wash while the sun is on the horizon.
      const dusk = Math.sin(Math.PI * nightK);
      if (dusk > 0.02) {
        ctx.fillStyle = 'rgba(255,120,50,' + (dusk * 0.13) + ')';
        ctx.fillRect(0, 0, w, h);
      }
    }
    ctx.globalCompositeOperation = 'lighter';
    const lift = 0.3 + nightK * 0.7;
    for (let i = 0; i < lights.length; i++) {
      const l = lights[i];
      if (l.a <= 0) continue;
      const r = l.r * z * 0.8;
      ctx.globalAlpha = Math.min(1, l.a * lift);
      ctx.drawImage(glow(l.c), (l.x - cam.x) * z + sx - r, (l.y - cam.y) * z + sy - r, r * 2, r * 2);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  function drawScreenFx(ctx, run, w, h, dt) {
    if (hurtT > 0) hurtT -= dt;
    if (flashT > 0) flashT -= dt;
    if (run.mode === 'title') return;
    const p = run.player;
    const low = p.hpMax > 0 ? p.hp / p.hpMax : 1;
    let red = hurtT > 0 ? hurtT * 1.1 : 0;
    if (low < 0.3 && run.mode === 'play') red = Math.max(red, (0.3 - low) * 1.4 + (run.reduced ? 0.08 : (Math.sin(clock * 6) + 1) * 0.06));
    const m = Math.max(w, h);
    const edge = ctx.createRadialGradient(w / 2, h / 2, m * 0.3, w / 2, h / 2, m * 0.75);
    edge.addColorStop(0, 'rgba(20,8,30,0)');
    edge.addColorStop(1, 'rgba(20,8,30,0.34)');
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, w, h);
    if (red > 0.01) {
      const g = ctx.createRadialGradient(w / 2, h / 2, m * 0.22, w / 2, h / 2, m * 0.68);
      g.addColorStop(0, 'rgba(226,40,40,0)');
      g.addColorStop(1, 'rgba(226,40,40,' + Math.min(0.6, red) + ')');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }
    if (flashT > 0 && !run.reduced) {
      ctx.fillStyle = 'rgba(255,250,235,' + Math.min(0.5, flashT * 1.6) + ')';
      ctx.fillRect(0, 0, w, h);
    }
  }

  // Boss introduction: cinema bars + illustrated "notice" plate with a landing rubber stamp.
  const BOSS_STAMPS = { boss1: 'CONDEMNED', boss2: 'AUDITED', boss3: 'EVICTION', sump: 'HIGH WATER' };
  function drawCine(ctx, run, w, h, dt) {
    const c = run.cine;
    cineBars += ((c ? 1 : 0) - cineBars) * Math.min(1, dt * 9);
    if (cineBars < 0.01) { cineBars = 0; return; }
    const bar = Math.round(h * 0.11 * cineBars);
    ctx.fillStyle = '#140b18';
    ctx.fillRect(0, 0, w, bar);
    ctx.fillRect(0, h - bar, w, bar);
    if (!c) return;
    const u = 1 - c.t / c.max;
    const inK = clamp(u / 0.2, 0, 1);
    const outK = clamp((1 - u) / 0.16, 0, 1);
    const a = Math.min(inK, outK);
    const ease = 1 - (1 - inK) * (1 - inK);
    const size = Math.round(clamp(w * 0.072, 28, 68));
    const cy = h * 0.72;
    const plateW = Math.min(w - 36, Math.max(320, size * 10.5));
    const plateH = size * 2.15;
    const px = (w - plateW) / 2;
    const py = cy - plateH / 2;
    const slide = run.reduced ? 0 : (1 - ease) * 34;

    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(0, slide);

    // Ink drop shadow behind notice plate.
    roundRect(ctx, px + 6, py + 7, plateW, plateH, 14);
    ctx.fillStyle = INK;
    ctx.fill();

    // Warm paper notice plate with torn top perforation.
    roundRect(ctx, px, py, plateW, plateH, 14);
    ctx.fillStyle = '#f6e7c3';
    ctx.fill();
    ctx.save();
    ctx.clip();
    // Subtle halftone corner dots.
    ctx.fillStyle = 'rgba(28,18,32,0.08)';
    for (let gx = px + 8; gx < px + plateW; gx += 12) {
      for (let gy = py + 8; gy < py + 32; gy += 10) {
        ctx.beginPath();
        ctx.arc(gx, gy, 1.3, 0, TAU);
        ctx.fill();
      }
    }
    // Red-hot accent header stripe.
    ctx.fillStyle = '#e23d28';
    ctx.fillRect(px, py, plateW * ease, 7);
    ctx.restore();
    roundRect(ctx, px, py, plateW, plateH, 14);
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Title kicker pill.
    const titleStr = String(c.title || 'OFFICIAL NOTICE').toUpperCase();
    ctx.font = '800 ' + Math.round(clamp(size * 0.24, 11, 16)) + 'px "Avenir Next", "Segoe UI", sans-serif';
    const kw = Math.min(plateW - 36, ctx.measureText(titleStr).width + 24);
    roundRect(ctx, w / 2 - kw / 2, py + 15, kw, 22, 999);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffd23f';
    ctx.fillText(titleStr, w / 2, py + 26);

    // Boss name with red-hot offset shadow.
    const nameStr = String(c.name || '').toUpperCase();
    ctx.font = '700 ' + size + 'px Impact, "Arial Narrow Bold", "Arial Black", sans-serif';
    ctx.lineJoin = 'round';
    ctx.fillStyle = '#e23d28';
    ctx.fillText(nameStr, w / 2 + 4, cy + size * 0.22 + 4);
    ctx.lineWidth = Math.max(3, size * 0.08);
    ctx.strokeStyle = '#f6e7c3';
    ctx.strokeText(nameStr, w / 2, cy + size * 0.22);
    ctx.fillStyle = INK;
    ctx.fillText(nameStr, w / 2, cy + size * 0.22);

    // Rotated rubber stamp slamming down at u >= 0.26.
    const stampU = clamp((u - 0.26) / 0.14, 0, 1);
    if (stampU > 0) {
      const stampText = BOSS_STAMPS[c.kind] || 'SERVED';
      const sc = run.reduced ? 1 : (1 + (1 - stampU) * (1 - stampU) * 1.35);
      ctx.save();
      ctx.globalAlpha = a * Math.min(1, stampU * 1.6);
      ctx.translate(px + plateW - Math.min(78, plateW * 0.18), py + 34);
      ctx.rotate(0.14);
      ctx.scale(sc, sc);
      ctx.font = '700 ' + Math.round(clamp(size * 0.3, 13, 20)) + 'px Impact, "Arial Black", sans-serif';
      const sw = ctx.measureText(stampText).width + 20;
      const sh = 28;
      roundRect(ctx, -sw / 2, -sh / 2, sw, sh, 6);
      ctx.fillStyle = 'rgba(246,231,195,0.85)';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#9f1d14';
      ctx.stroke();
      ctx.fillStyle = '#9f1d14';
      ctx.fillText(stampText, 0, 1);
      ctx.restore();
    }
    ctx.restore();
  }

  function drawProps(ctx, run) {
    for (let i = 0; i < run.props.length; i++) {
      const p = run.props[i];
      if (p.kind === 'tree') drawTree(ctx, p);
      else if (p.kind === 'house') drawHouse(ctx, p);
      else if (p.kind === 'block') drawBlock(ctx, p);
      else if (p.kind === 'pipe') drawPipe(ctx, p);
      else if (p.kind === 'bonfire') drawFire(ctx, run, p);
      else if (p.kind === 'sign') drawSign(ctx, p);
      else if (p.kind === 'merchant') drawMerchant(ctx, run, p);
    }
  }

  function drawMerchant(ctx, run, p) {
    const t = run.time || performance.now() / 1000;
    const near = run.nearShop && !run.shopLock;
    ctx.fillStyle = 'rgba(28,18,32,0.22)';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y + 18, 22, 7, 0, 0, TAU);
    ctx.fill();
    // Cloak, hood, and two bright eyes.
    ctx.beginPath();
    ctx.moveTo(p.x - 20, p.y + 18);
    ctx.quadraticCurveTo(p.x - 18, p.y - 20, p.x, p.y - 30);
    ctx.quadraticCurveTo(p.x + 18, p.y - 20, p.x + 20, p.y + 18);
    ctx.closePath();
    paint(ctx, '#4b2a6b');
    ctx.beginPath();
    ctx.ellipse(p.x, p.y - 14, 10, 11, 0, 0, TAU);
    ctx.fillStyle = '#140b18';
    ctx.fill();
    const glow = 0.7 + Math.sin(t * 3) * 0.3;
    ctx.fillStyle = 'rgba(255, 210, 63, ' + glow + ')';
    ctx.beginPath();
    ctx.arc(p.x - 4, p.y - 15, 2, 0, TAU);
    ctx.arc(p.x + 4, p.y - 15, 2, 0, TAU);
    ctx.fill();
    roundRect(ctx, p.x - 12, p.y - 2, 24, 14, 3);
    paint(ctx, '#6b3f22');
    ctx.fillStyle = '#ffd23f';
    ctx.fillRect(p.x - 7, p.y + 2, 4, 6);
    ctx.fillStyle = '#7ec8ff';
    ctx.fillRect(p.x + 3, p.y + 2, 4, 6);
    ctx.beginPath();
    ctx.moveTo(p.x + 20, p.y - 8);
    ctx.lineTo(p.x + 26, p.y + 18);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(p.x + 20, p.y - 12, 5, 0, TAU);
    paint(ctx, 'rgba(255, 183, 3, ' + (0.6 + glow * 0.4) + ')');
    const lift = near ? Math.sin(t * 6) * 3 : 0;
    roundRect(ctx, p.x - 64, p.y - 62 + lift, 128, 22, 6);
    paint(ctx, near ? '#ffd23f' : '#f3e2bc');
    ctx.fillStyle = INK;
    ctx.font = '700 11px "Avenir Next", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText("ODDS & ENDS", p.x, p.y - 51 + lift);
  }

  function drawTree(ctx, t) {
    ctx.fillStyle = 'rgba(28,18,32,0.18)';
    ctx.beginPath();
    ctx.ellipse(t.x, t.y + 8, t.r, t.r * 0.35, 0, 0, TAU);
    ctx.fill();
    roundRect(ctx, t.x - 6, t.y - 4, 12, 22, 3);
    ctx.fillStyle = '#6b3f22';
    paint(ctx, '#6b3f22');
    ctx.beginPath();
    ctx.arc(t.x, t.y - 10, t.r, 0, TAU);
    paint(ctx, '#2f9e44');
    ctx.beginPath();
    ctx.arc(t.x - 6, t.y - 16, t.r * 0.28, 0, TAU);
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fill();
  }

  function drawHouse(ctx, h) {
    ctx.fillStyle = 'rgba(28,18,32,0.18)';
    ctx.beginPath();
    ctx.ellipse(h.x, h.y + h.hh, h.hw * 0.9, 12, 0, 0, TAU);
    ctx.fill();
    roundRect(ctx, h.x - h.hw, h.y - h.hh + 18, h.hw * 2, h.hh * 2 - 8, 4);
    paint(ctx, '#f6e6c4');
    ctx.beginPath();
    ctx.moveTo(h.x - h.hw - 8, h.y - h.hh + 24);
    ctx.lineTo(h.x, h.y - h.hh - 16);
    ctx.lineTo(h.x + h.hw + 8, h.y - h.hh + 24);
    ctx.closePath();
    paint(ctx, '#e23d28');
    roundRect(ctx, h.x - 9, h.y + h.hh - 28, 18, 24, 2);
    ctx.fillStyle = '#5c331c';
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.stroke();    // Windows are lit once the sun goes.
    const lit = nightK > 0.3;
    for (let k = -1; k <= 1; k += 2) {
      roundRect(ctx, h.x + k * h.hw * 0.56 - 9, h.y - 4, 18, 16, 2);
      ctx.fillStyle = lit ? '#ffd86b' : '#bfe3ff';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(h.x + k * h.hw * 0.56, h.y - 4);
      ctx.lineTo(h.x + k * h.hw * 0.56, h.y + 12);
      ctx.stroke();
    }
    ctx.lineWidth = 3;
  }

  function drawBlock(ctx, b) {
    const hop = Math.sin(Math.min(1, b.bounce) * Math.PI) * 14;
    const x = b.x - b.hw;
    const y = b.y - b.hh - hop;
    roundRect(ctx, x, y, b.hw * 2, b.hh * 2, 6);
    paint(ctx, b.cd > 0 ? '#8f9298' : '#64b1b0');
    ctx.fillStyle = INK;
    ctx.font = '800 28px Impact, "Arial Black", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('+', b.x, b.y - hop + 2);
  }

  function drawPipe(ctx, p) {
    roundRect(ctx, p.x - 24, p.y - 18, 48, 48, 3); paint(ctx, '#bd774d');
    roundRect(ctx, p.x - 16, p.y - 11, 32, 28, 2); paint(ctx, '#3b2a45');
    ctx.fillStyle = '#7ef0dc'; ctx.font = 'bold 23px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('↔', p.x, p.y + 11);
    ctx.fillStyle = '#f3e2bc'; for (const x of [-20, 17]) for (const y of [-14, 23]) ctx.fillRect(p.x + x, p.y + y, 3, 3);
  }

  function drawFire(ctx, run, p) {
    const t = run.time;
    ctx.fillStyle = 'rgba(28,18,32,0.2)';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y + 16, 26, 8, 0, 0, TAU);
    ctx.fill();
    roundRect(ctx, p.x - 18, p.y + 2, 36, 10, 3);
    paint(ctx, '#6b3f22');
    for (let i = 0; i < 3; i++) {
      const fx = p.x + (i - 1) * 8;
      const fy = p.y - 6 - Math.abs(Math.sin(t * 7 + i)) * 10;
      ctx.beginPath();
      ctx.moveTo(fx, fy + 16);
      ctx.quadraticCurveTo(fx + 10, fy + 6, fx, fy);
      ctx.quadraticCurveTo(fx - 10, fy + 6, fx, fy + 16);
      paint(ctx, i === 1 ? '#ffd23f' : '#e23d28');
    }
    if (run.nearFire && run.channel > 0) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 40, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, run.channel / 1.05));
      ctx.strokeStyle = '#ffd23f';
      ctx.lineWidth = 5;
      ctx.stroke();
    }
  }

  function drawSign(ctx, p) {
    roundRect(ctx, p.x - 4, p.y, 8, 28, 2);
    paint(ctx, '#6b3f22');
    roundRect(ctx, p.x - 28, p.y - 26, 56, 28, 4);
    paint(ctx, '#f3e2bc');
    ctx.fillStyle = INK;
    ctx.font = '700 11px "Avenir Next", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('RENT DUE', p.x, p.y - 12);
  }

  function drawWalls(ctx, run) {
    for (let i = 0; i < run.walls.length; i++) {
      const w = run.walls[i];
      if (!w.alive) continue;
      roundRect(ctx, w.x - w.hw, w.y - w.hh, w.hw * 2, w.hh * 2, 4);
      paint(ctx, '#8a5a32');
      ctx.strokeStyle = 'rgba(28,18,32,0.4)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(w.x - w.hw, w.y);
      ctx.lineTo(w.x + w.hw, w.y);
      ctx.moveTo(w.x, w.y - w.hh);
      ctx.lineTo(w.x, w.y + w.hh);
      ctx.stroke();
    }
  }

  function drawPickups(ctx, run) {
    for (let i = 0; i < run.pickups.length; i++) {
      const p = run.pickups[i];
      if (!p.alive) continue;
      ctx.beginPath();
      if (p.kind === 'xp') {
        const by = p.y + Math.sin(run.time * 5 + i) * 1.5;
        ctx.moveTo(p.x, by - 7); ctx.lineTo(p.x + 5.5, by); ctx.lineTo(p.x, by + 7); ctx.lineTo(p.x - 5.5, by);
        ctx.closePath();
        paint(ctx, '#7ec8ff');
        ctx.fillStyle = 'rgba(255,255,255,0.8)';
        ctx.fillRect(p.x - 2, by - 3, 2, 3);
      } else if (p.kind === 'bell' && p.ring) {
        if (p.life < 1 && Math.floor(p.life * 12) % 2) continue;
        ctx.arc(p.x, p.y, 6, 0, TAU);
        ctx.strokeStyle = INK;
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.strokeStyle = '#ffd23f';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      } else if (p.kind === 'bell') {
        ctx.arc(p.x, p.y, 6, 0, TAU);
        paint(ctx, '#ffd23f');
      } else if (p.kind === 'heart') {
        heart(ctx, p.x, p.y, 7, '#ff5a6a');
      } else if (p.kind === 'mushroom') {
        ctx.arc(p.x, p.y - 2, 8, 0, TAU);
        paint(ctx, '#35ad99');
        ctx.fillStyle = '#fff';
        ctx.fillRect(p.x - 4, p.y - 1, 8, 3);
      } else {
        ctx.arc(p.x, p.y, 9, 0, TAU);
        paint(ctx, '#6b2bd6');
        ctx.fillStyle = '#fff';
        ctx.font = '700 9px "Avenir Next", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('LOST', p.x, p.y + 0.5);
      }
    }
  }

  function heart(ctx, x, y, s, color) {
    ctx.beginPath();
    ctx.moveTo(x, y + s * 0.3);
    ctx.bezierCurveTo(x - s, y - s * 0.4, x - s * 0.2, y - s, x, y - s * 0.3);
    ctx.bezierCurveTo(x + s * 0.2, y - s, x + s, y - s * 0.4, x, y + s * 0.3);
    paint(ctx, color);
  }

  function drawMeeting(ctx, run) {
    const m = run.meeting;
    if (!m) return;
    const pulse = 1 + Math.sin(run.time * 8) * 0.06;
    ctx.beginPath();
    ctx.arc(m.x, m.y, 18 * pulse, 0, TAU);
    paint(ctx, '#e23d28');
    ctx.fillStyle = '#fff';
    ctx.font = '800 16px Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('!', m.x, m.y + 1);
  }

  function drawSupply(ctx, run) {
    const s = run.supply;
    if (!s) return;
    if (s.phase === 'fall') {
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y - 28);
      ctx.lineTo(s.x, s.land);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(s.x, s.y - 36, 14, 18, 0, 0, TAU);
      paint(ctx, '#e23d28');
    }
    roundRect(ctx, s.x - 14, s.y - 12, 28, 24, 3);
    paint(ctx, '#c9862a');
    ctx.strokeStyle = '#8a5a22';
    ctx.beginPath();
    ctx.moveTo(s.x - 14, s.y);
    ctx.lineTo(s.x + 14, s.y);
    ctx.moveTo(s.x, s.y - 12);
    ctx.lineTo(s.x, s.y + 12);
    ctx.stroke();
  }

  function drawTrain(ctx, run) {
    const t = run.train;
    if (!t) return;
    if (t.warn > 0) {
      ctx.strokeStyle = 'rgba(226,61,40,0.85)';
      ctx.lineWidth = 8;
      ctx.setLineDash([16, 12]);
      ctx.beginPath();
      ctx.moveTo(40, t.y);
      ctx.lineTo(Sim().WORLD - 40, t.y);
      ctx.stroke();
      ctx.setLineDash([]);
      return;
    }
    for (let i = 0; i < 4; i++) {
      const x = t.x + i * 120;
      roundRect(ctx, x, t.y - 22, 108, 44, 8);
      paint(ctx, i === 0 ? '#ffd23f' : '#f4f4f4');
      ctx.fillStyle = '#9fd7ff';
      for (let w = 0; w < 3; w++) ctx.fillRect(x + 12 + w * 30, t.y - 12, 18, 14);
      ctx.strokeStyle = INK;
      ctx.strokeRect(x + 12, t.y - 12, 18, 14);
    }
  }

  function drawBus(ctx, run) {
    const y = run.mode === 'title' ? 760 : run.player.y - 280;
    const x = run.mode === 'title' ? run.busX : run.player.x + 180 - (1.65 - run.dropT) * 220;
    roundRect(ctx, x, y, 150, 48, 10);
    paint(ctx, '#ed9d40');
    ctx.fillStyle = '#dff4ff';
    for (let i = 0; i < 4; i++) ctx.fillRect(x + 12 + i * 32, y + 10, 22, 16);
    ctx.beginPath();
    ctx.ellipse(x + 40, y - 16, 18, 24, 0, 0, TAU);
    ctx.ellipse(x + 110, y - 16, 18, 24, 0, 0, TAU);
    paint(ctx, '#ffd23f');
  }

  function drawPlayer(ctx, run) {
    const p = run.player;
    const hop = run.mode === 'drop' ? (run.dropT / 1.65) * 150 : 0;
    const bob = hop > 0 ? 0 : Math.sin(run.time * 12) * (Math.hypot(p.vx, p.vy) > 30 ? 2 : 0);
    ctx.fillStyle = 'rgba(28,18,32,0.22)';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y + 16, hop > 0 ? 10 : 13, hop > 0 ? 4 : 5, 0, 0, TAU);
    ctx.fill();
    if (p.dashT > 0 || run.limitT > 0) {
      trail.push({ x: p.x, y: p.y - hop, a: 0.35 });
    }
    for (let i = trail.length - 1; i >= 0; i--) {
      trail[i].a -= 0.04;
      if (trail[i].a <= 0) { trail.splice(i, 1); continue; }
      ctx.globalAlpha = trail[i].a;
      ctx.beginPath();
      ctx.arc(trail[i].x, trail[i].y, 12, 0, TAU);
      ctx.fillStyle = '#ffd2a8';
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.save();
    ctx.translate(p.x, p.y - hop + bob);
    if (p.hitFlash > 0) ctx.globalAlpha = 0.65;
    if (p.riding) drawKart(ctx, 0, 8, p.kartHeading != null ? p.kartHeading : p.facing, true);
    if (p.shield > 0) {
      ctx.beginPath();
      ctx.arc(0, 0, p.r + 8, 0, TAU);
      ctx.strokeStyle = 'rgba(61,183,224,0.9)';
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    if (p.boxT > 0) {
      drawBox(ctx, 0, 0, 1);
    } else {
      drawHeroBody(ctx, p.hero || 'plumber', p.facing, p.swing, p.mushroomT > 0);
    }
    ctx.restore();
  }

  function drawSwing(ctx, face, swing, color) {
    if (swing <= 0.08) return;
    ctx.beginPath();
    ctx.arc(Math.cos(face) * 18, Math.sin(face) * 18 + 2, 16, face - 1.15, face + 0.45);
    ctx.strokeStyle = color.replace('A', String(0.25 + swing * 0.7));
    ctx.lineWidth = 5 * swing + 2;
    ctx.stroke();
  }

  function drawHeroBody(ctx, hero, face, swing, powered) {
    if (hero === 'blur') drawBlur(ctx, face, swing, powered);
    else if (hero === 'puff') drawPuff(ctx, face, swing, powered);
    else if (hero === 'intern') drawIntern(ctx, face, swing, powered);
    else drawPlumber(ctx, face, swing, powered);
  }

  function drawPlumber(ctx, face, swing, powered) {
    // Pipehand: a boiler worker in a coat and a square hard hat.
    ctx.fillStyle = INK;
    ctx.fillRect(-10, 7, 8, 9); ctx.fillRect(3, 7, 8, 9);
    roundRect(ctx, -13, -8, 26, 23, 4);
    paint(ctx, powered ? '#ffd23f' : '#e98732');
    ctx.fillStyle = '#f3e2bc'; ctx.fillRect(-10, 1, 20, 4);
    roundRect(ctx, -9, -20, 18, 15, 4); paint(ctx, '#84563c');
    roundRect(ctx, -13, -25, 26, 9, 2); paint(ctx, '#ffd23f');
    ctx.fillStyle = INK; ctx.fillRect(-4, -23, 8, 4);
    ctx.fillStyle = '#fff'; ctx.fillRect(-5, -14, 3, 3); ctx.fillRect(3, -14, 3, 3);
    drawSwing(ctx, face, swing, 'rgba(255, 210, 63, A)');
    ctx.save(); ctx.rotate(face + (swing > 0.2 ? 0 : 0.85));
    const reach = 20 + swing * 10;
    roundRect(ctx, 8, -3.5, reach, 7, 2); paint(ctx, '#d9dde2');
    ctx.beginPath(); ctx.arc(8 + reach, -1, 7, -Math.PI * 0.85, Math.PI * 0.35);
    ctx.strokeStyle = INK; ctx.lineWidth = 4; ctx.stroke(); ctx.restore();
  }

  function drawBlur(ctx, face, swing, powered) {
    // Scrap Runner: a wheeled delivery robot, with no animal silhouette.
    ctx.fillStyle = INK;
    for (const x of [-11, 11]) { ctx.beginPath(); ctx.arc(x, 11, 6, 0, TAU); ctx.fill(); }
    roundRect(ctx, -15, -12, 30, 25, 4); paint(ctx, powered ? '#ffe28a' : '#df9b35');
    roundRect(ctx, -11, -8, 22, 9, 2); paint(ctx, '#263d54');
    ctx.fillStyle = '#7ef0dc'; ctx.fillRect(-7 + Math.cos(face) * 2, -5, 5, 3); ctx.fillRect(3 + Math.cos(face) * 2, -5, 5, 3);
    ctx.fillStyle = '#f3e2bc'; ctx.fillRect(-8, 5, 16, 3);
    ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(0, -12); ctx.lineTo(0, -23); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, -24, 4, 0, TAU); paint(ctx, '#e23d28');
    drawSwing(ctx, face, swing, 'rgba(255, 210, 63, A)');
  }

  function drawPuff(ctx, face, swing, powered) {
    // Gutter Goblin: a teal, horned drain creature with a rectangular jaw.
    ctx.beginPath(); ctx.moveTo(-14, -10); ctx.lineTo(-20, -25); ctx.lineTo(-3, -17);
    ctx.lineTo(5, -17); ctx.lineTo(18, -25); ctx.lineTo(14, -8); ctx.closePath(); paint(ctx, '#dce9c8');
    roundRect(ctx, -16, -16, 32, 31, 7); paint(ctx, powered ? '#6eefbe' : '#35ad99');
    roundRect(ctx, -12 + Math.cos(face) * 2, -1, 24, 11, 3); paint(ctx, INK);
    ctx.fillStyle = '#fff'; ctx.fillRect(-9, 0, 4, 4); ctx.fillRect(6, 0, 4, 4);
    ctx.fillStyle = '#ffd23f'; ctx.fillRect(-9, -10, 5, 4); ctx.fillRect(5, -10, 5, 4);
    ctx.fillStyle = INK; ctx.fillRect(-13, 13, 8, 5); ctx.fillRect(5, 13, 8, 5);
    drawSwing(ctx, face, swing, 'rgba(53, 173, 153, A)');
  }

  function drawIntern(ctx, face, swing, powered) {
    // Overtime Intern: a purple office automaton with a timecard head.
    ctx.fillStyle = INK; ctx.fillRect(-11, 7, 8, 10); ctx.fillRect(3, 7, 8, 10);
    roundRect(ctx, -14, -8, 28, 22, 3); paint(ctx, powered ? '#d3a4fa' : '#a87ad3');
    ctx.fillStyle = '#f3e2bc'; ctx.fillRect(-4, -6, 8, 10);
    roundRect(ctx, -12, -27, 24, 20, 2); paint(ctx, '#f3e2bc');
    ctx.fillStyle = INK; ctx.fillRect(-8, -23, 16, 3); ctx.fillRect(-8, -17, 6, 3); ctx.fillRect(4, -17, 4, 3);
    drawSwing(ctx, face, swing, 'rgba(200, 107, 255, A)');
    ctx.save(); ctx.rotate(face + (swing > 0.2 ? 0 : 0.7));
    roundRect(ctx, 9, -5, 24 + swing * 8, 10, 2); paint(ctx, '#9aa3ad');
    ctx.fillStyle = '#ffd23f'; ctx.fillRect(27 + swing * 8, -7, 8, 14); ctx.restore();
  }

  function drawHeroIcon(ctx, hero, size, locked) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.translate(size / 2, size * 0.6);
    ctx.scale(size / 56, size / 56);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    drawHeroBody(ctx, hero, 0.5, 0, false);
    ctx.restore();
    if (locked) {
      ctx.save();
      ctx.globalCompositeOperation = 'source-atop';
      ctx.fillStyle = INK;
      ctx.fillRect(0, 0, size, size);
      ctx.restore();
      ctx.fillStyle = '#f3e2bc';
      ctx.font = '700 ' + Math.round(size * 0.32) + 'px Impact, "Arial Black", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('?', size / 2, size * 0.52);
    }
  }

  function drawBox(ctx, x, y, s) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    roundRect(ctx, -16, -14, 32, 28, 3);
    paint(ctx, '#c9862a');
    ctx.strokeStyle = '#8a5a22';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-16, 0);
    ctx.lineTo(16, 0);
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.fillRect(-8, -4, 16, 4);
    ctx.restore();
  }

  function drawKart(ctx, x, y, angle, local) {
    ctx.save();
    if (!local) ctx.translate(x, y);
    else ctx.translate(x, y);
    ctx.rotate(angle);
    roundRect(ctx, -22, -12, 44, 24, 6);
    paint(ctx, '#e23d28');
    ctx.fillStyle = '#1c1220';
    ctx.beginPath();
    ctx.arc(-14, -12, 6, 0, TAU);
    ctx.arc(14, -12, 6, 0, TAU);
    ctx.arc(-14, 12, 6, 0, TAU);
    ctx.arc(14, 12, 6, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#dff4ff';
    ctx.fillRect(4, -7, 12, 14);
    ctx.restore();
  }

  function enemyBody(ctx, run, e) {
    if (e.kind === 'brickling' || e.kind === 'boss1') drawBrickling(ctx, e);
    else if (e.kind === 'crew' || e.kind === 'boss2') drawCrew(ctx, e);
    else if (e.kind === 'powderkeg') drawPowderKeg(ctx, e);
    else if (e.kind === 'bandit') drawBandit(ctx, e, run);
    else if (e.kind === 'bean') drawBean(ctx, e);
    else if (e.kind === 'cop') drawCop(ctx, e);
    else if (e.kind === 'boss3') drawLandlord(ctx, e, run);
    else if (e.kind === 'boo') drawDrifter(ctx, e, run);
    else if (e.kind === 'slime' || e.kind === 'slimelet') drawSlime(ctx, e, run);
    else if (e.kind === 'pest') drawPest(ctx, e, run);
    else if (e.kind === 'meter') drawMeter(ctx, e, run);
    else if (e.kind === 'wader') drawWader(ctx);
    else if (e.kind === 'sump') drawSump(ctx, e);
    else if (e.kind === 'bailiff') drawBailiff(ctx, e, run);
  }

  function drawWader(ctx) {
    // A pair of rubber boots under one rain hood. Folded cuffs frame the face.
    ctx.beginPath();
    ctx.ellipse(0, -6, 15, 15, 0, 0, TAU);
    paint(ctx, '#637d6d');
    for (const side of [-1, 1]) {
      roundRect(ctx, side * 8 - 7, 0, 14, 15, 4);
      paint(ctx, '#eab850');
      roundRect(ctx, side * 11 - 8, 10, 16, 7, 3);
      paint(ctx, '#b48239');
      ctx.fillStyle = '#ffdf85';
      ctx.fillRect(side * 8 - 6, 1, 12, 3);
      ctx.fillStyle = INK;
      ctx.fillRect(side * 5 - 1.5, -11, 3, 5);
    }
  }

  function drawSump(ctx, e) {
    // Two bent outlets flank a cast-iron tank and a flanged pressure dial.
    for (const side of [-1, 1]) {
      roundRect(ctx, side * 25 - 8, -10, 16, 27, 5);
      paint(ctx, '#ad8160');
      roundRect(ctx, side * 25 - 10, -14, 20, 7, 3);
      paint(ctx, '#dfaa70');
    }
    roundRect(ctx, -23, -28, 46, 51, 11);
    paint(ctx, '#448981');
    roundRect(ctx, -27, 15, 54, 10, 4);
    paint(ctx, '#395c60');
    ctx.beginPath();
    ctx.arc(0, -14, 14, 0, TAU);
    paint(ctx, '#f5e5c2');
    const a = -2.65 + (e.pressure || 0) * 2.2;
    ctx.beginPath();
    ctx.moveTo(0, -14);
    ctx.lineTo(Math.cos(a) * 11, -14 + Math.sin(a) * 11);
    ctx.strokeStyle = '#c34830';
    ctx.lineWidth = 3;
    ctx.stroke();
    for (let i = -1; i <= 1; i++) {
      ctx.fillStyle = '#253f43';
      ctx.fillRect(i * 8 - 2, 5, 4, 7);
    }
  }

  const AFFIX_COLORS = { armored: '#c8d8ea', hasty: '#9de769', splitting: '#bb9fff',
    volatile: '#ff814e', vampiric: '#ed87ba' };

  function drawEnemy(ctx, run, e) {
    if (e.submerged) {
      ctx.strokeStyle = '#beefe3';
      ctx.lineWidth = 2.5;
      for (let i = 0; i < 2; i++) {
        const r = 10 + 18 * ((run.time * 1.5 + i / 2) % 1);
        ctx.beginPath();
        ctx.ellipse(e.x, e.y, r, r * 0.52, 0, 0, TAU);
        ctx.stroke();
      }
      if (e.mode === 'rising') {
        ctx.beginPath();
        ctx.arc(e.x, e.y, 58, 0, TAU);
        ctx.fillStyle = 'rgba(217,91,56,0.22)';
        ctx.fill();
        ctx.strokeStyle = '#ff6741';
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(e.x, e.y, 58 * clamp(1 - e.aiT / 0.6, 0, 1), 0, TAU);
        ctx.stroke();
      }
      return;
    }
    const rise = e.spawnT > 0 ? clamp(1 - e.spawnT / 0.45, 0, 1) : 1;
    const hop = (e.hop || 0) * 130;
    const fixed = e.kind === 'meter';
    const flying = e.kind === 'pest' || e.kind === 'boo' || e.kind === 'boss3';
    const bob = fixed ? 0 : Math.sin(run.time * 8 + e.id) * (flying ? 3 : 1.5);
    const lift = flying ? 12 : 0;
    const big = e.kind === 'boss1' ? 1.7 : 1;
    const sh = (1 - (e.hop || 0) * 0.55) * (0.35 + 0.65 * rise);
    ctx.fillStyle = 'rgba(28,18,32,0.26)';
    ctx.beginPath();
    ctx.ellipse(e.x, e.y + e.r * 0.9 + lift * 0.3, e.r * 0.95 * sh, e.r * 0.36 * sh, 0, 0, TAU);
    ctx.fill();
    if (e.boss && e.phase > 1) {
      // Angry bosses stand in a pulsing ring.
      const pu = (run.time * 1.4) % 1;
      ctx.globalAlpha = 0.7 * (1 - pu);
      ctx.beginPath();
      ctx.ellipse(e.x, e.y + e.r * 0.8, (e.r + 10) * big + pu * 46, ((e.r + 10) * big + pu * 46) * 0.42, 0, 0, TAU);
      ctx.strokeStyle = e.phase > 2 ? '#ff3b30' : '#ff8a4a';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    if (rise < 1) {
      ctx.fillStyle = '#5a3d26';
      for (let n = 0; n < 5; n++) {
        ctx.beginPath();
        ctx.arc(e.x + (n - 2) * e.r * 0.42, e.y + e.r * 0.9 + ((n * 7 + e.id) % 3), 4 + ((n + e.id) % 3), 0, TAU);
        ctx.fill();
      }
    }
    ctx.save();
    ctx.translate(e.x, e.y + bob - hop - lift * 0.4);
    if (rise < 1) {
      // Climb out of the ground: hide everything below the feet.
      ctx.beginPath();
      ctx.rect(-e.r * 4, -e.r * 6, e.r * 8, e.r * 7);
      ctx.clip();
      ctx.translate(0, (1 - rise) * e.r * 2.4);
    }
    if (e.flash > 0) {
      ctx.globalAlpha = 0.6;
      ctx.scale(1.12, 0.9);
    } else if (hop > 0) {
      ctx.scale(0.94, 1.08);
    }
    ctx.save();
    const baseRadius = Sim().KINDS[e.kind].r;
    if (e.r < baseRadius) ctx.scale(e.r / baseRadius, e.r / baseRadius);
    enemyBody(ctx, run, e);
    ctx.restore();
    if (e.fuse > 0) {
      ctx.beginPath();
      ctx.arc(0, 0, e.r + 8, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, e.fuse));
      ctx.strokeStyle = '#d6ff4a';
      ctx.lineWidth = 4;
      ctx.stroke();
    }
    if (e.windup > 0 && e.kind !== 'bailiff') {
      ctx.beginPath();
      ctx.arc(0, 0, e.r + 10, 0, TAU);
      ctx.strokeStyle = '#ffd23f';
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    if (e.dashLane && e.dashLane.len > 0) {
      const L = e.dashLane;
      const sx = L.x - e.x, sy = L.y - e.y;
      const ex = sx + Math.cos(L.ang || 0) * L.len;
      const ey = sy + Math.sin(L.ang || 0) * L.len;
      ctx.strokeStyle = 'rgba(255,59,48,' + (0.22 + 0.25 * (L.u || 0)) + ')';
      ctx.lineWidth = (L.half || e.r) * 2;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.strokeStyle = '#ff3b30';
      ctx.lineWidth = 4;
      ctx.stroke();
    } else if (e.mode === 'tell') {
      ctx.strokeStyle = 'rgba(255,59,48,0.35)';
      ctx.lineWidth = 30;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo((e.dx == null ? 1 : e.dx) * 280, (e.dy || 0) * 280);
      ctx.stroke();
      ctx.strokeStyle = '#ff3b30';
      ctx.lineWidth = 5;
      ctx.stroke();
    } else if (e.mode === 'brace') {
      // Show the lane the bailiff is about to charge down.
      ctx.strokeStyle = 'rgba(255,59,48,0.3)';
      ctx.lineWidth = 34;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(e.face) * 150, Math.sin(e.face) * 150);
      ctx.stroke();
    }
    if (e.stun > 0.05 && !e.boss) {
      for (let n = 0; n < 3; n++) {
        const a = run.time * 6 + (n / 3) * TAU;
        ctx.fillStyle = '#ffd23f';
        ctx.beginPath();
        ctx.arc(Math.cos(a) * 12, -e.r - 12 + Math.sin(a) * 4, 2.6, 0, TAU);
        ctx.fill();
      }
    }
    if (e.elite) {
      const color = AFFIX_COLORS[e.affix] || '#ffd23f';
      if (e.affix === 'armored') {
        ctx.beginPath();
        ctx.arc(0, 0, e.r + 1, e.face - 1.05, e.face + 1.05);
        ctx.strokeStyle = INK;
        ctx.lineWidth = 9;
        ctx.stroke();
        ctx.strokeStyle = color;
        ctx.lineWidth = 5;
        ctx.stroke();
      }
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3;
      ctx.strokeText(e.name, 0, -e.r - 21);
      ctx.fillStyle = color;
      ctx.fillText(e.name, 0, -e.r - 21);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 5]);
      ctx.lineDashOffset = -run.time * 18;
      ctx.beginPath();
      ctx.arc(0, 0, e.r + 5, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
    if (e.boss) {
      const w = 54;
      const left = e.x - w / 2, top = e.y - e.r * big - 22 - hop;
      roundRect(ctx, left, top, w, 6, 2);
      ctx.fillStyle = INK;
      ctx.fill();
      ctx.fillStyle = e.phase > 1 ? '#ff5a4a' : '#c86bff';
      ctx.fillRect(left, top, w * Math.max(0, e.hp / e.hpMax), 6);
      ctx.fillStyle = '#fff1c9';
      for (const mark of Sim().PHASE_MARKS[e.kind]) ctx.fillRect(left + mark * w - 1, top, 2, 6);
    } else if (e.hp < e.hpMax && e.hpMax >= 60 && rise >= 1) {
      const w = 28;
      ctx.fillStyle = 'rgba(28,18,32,0.7)';
      ctx.fillRect(e.x - w / 2, e.y - e.r - 15, w, 4);
      ctx.fillStyle = e.elite ? '#ffd23f' : '#ff5a6a';
      ctx.fillRect(e.x - w / 2, e.y - e.r - 15, w * Math.max(0, e.hp / e.hpMax), 4);
    }
  }

  function drawPest(ctx, e, run) {
    // A final demand folded into a dart, flapping after you.
    const a = Math.atan2(e.vy || 0, e.vx || 1);
    const flap = Math.sin(run.time * 22 + e.id * 2) * 5;
    ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(13, 0);
    ctx.lineTo(-9, -8 - flap);
    ctx.lineTo(-4, 0);
    ctx.lineTo(-9, 8 + flap);
    ctx.closePath();
    paint(ctx, '#fff7ea');
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(13, 0);
    ctx.lineTo(-4, 0);
    ctx.stroke();
    ctx.fillStyle = '#e23d28';
    ctx.beginPath();
    ctx.arc(-1, 0, 2.8, 0, TAU);
    ctx.fill();
  }

  function drawMeter(ctx, e, run) {
    // A coin meter bolted to the ground. The pips show where it fires next.
    const hot = e.windup > 0;
    roundRect(ctx, -4, -2, 8, 20, 2); paint(ctx, '#7b8591');
    roundRect(ctx, -10, 13, 20, 6, 2); paint(ctx, '#5c6570');
    roundRect(ctx, -13, -29, 26, 29, 10); paint(ctx, hot ? '#ffd23f' : '#aab4bf');
    ctx.beginPath(); ctx.arc(0, -15, 8, Math.PI, 0); ctx.closePath(); paint(ctx, '#f3e2bc');
    const na = Math.PI + clamp((e.age || 0) / 26, 0, 1) * Math.PI;
    ctx.strokeStyle = '#e23d28'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, -15); ctx.lineTo(Math.cos(na) * 6, -15 + Math.sin(na) * 6); ctx.stroke();
    ctx.fillStyle = INK; ctx.fillRect(-4, -9, 8, 2.5);
    const base = (e.shotN % 2) ? Math.PI / 4 : 0;
    for (let i = 0; i < 4; i++) {
      const a = base + (i * Math.PI) / 2;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * 26, -6 + Math.sin(a) * 26, hot ? 4 : 2.6, 0, TAU);
      ctx.fillStyle = hot ? '#ff3b30' : 'rgba(28,18,32,0.55)';
      ctx.fill();
    }
  }

  function drawBailiff(ctx, e, run) {
    // Big coat, small hat, door-sized shield.
    const brace = e.mode === 'brace';
    if (brace) ctx.translate(Math.sin(run.time * 60) * 1.5, 0);
    ctx.fillStyle = INK; ctx.fillRect(-11, 15, 8, 6); ctx.fillRect(3, 15, 8, 6);
    roundRect(ctx, -15, -10, 30, 28, 7); paint(ctx, '#3b3f55');
    ctx.fillStyle = '#f3e2bc'; ctx.fillRect(-3, -8, 6, 13);
    ctx.fillStyle = '#e23d28'; ctx.fillRect(-1.5, -6, 3, 10);
    ctx.beginPath(); ctx.arc(0, -17, 9, 0, TAU); paint(ctx, '#e0a57a');
    roundRect(ctx, -12, -25, 24, 5, 2); paint(ctx, INK);
    roundRect(ctx, -8, -33, 16, 10, 4); paint(ctx, INK);
    ctx.fillStyle = INK; ctx.fillRect(-5, -18, 3, 3); ctx.fillRect(2, -18, 3, 3); ctx.fillRect(-5, -12, 10, 2.5);
    ctx.save();
    ctx.rotate(e.face || 0);
    ctx.translate(e.r + 3, 0);
    if (e.stun > 0) ctx.rotate(0.9);
    roundRect(ctx, -4, -18, 9, 36, 3);
    paint(ctx, e.stun > 0 ? '#8f9298' : brace ? '#ff6a4a' : '#c9862a');
    ctx.fillStyle = '#f3e2bc'; ctx.fillRect(-2, -8, 5, 13);
    ctx.fillStyle = INK; ctx.fillRect(-1, -4, 3, 1.5); ctx.fillRect(-1, 0, 3, 1.5);
    ctx.restore();
  }

  // A portrait of any enemy for menus. Uses the same art as the game.
  function drawEnemyIcon(ctx, kind, size, locked) {
    const spec = Sim().KINDS[kind];
    if (!spec) return;
    const boss = kind === 'sump' || kind.indexOf('boss') === 0;
    const fake = {
      id: 1, kind: kind, r: spec.r, x: 0, y: 0, vx: 1, vy: 0, boss: boss, face: 0.3, age: 6, shotN: 0,
      windup: 0, stun: 0, hover: 0, shy: false, mode: 'idle', phase: 1, elite: false,
    };
    const stage = { time: 0.2, player: { x: 60, y: 30 } };
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    const fit = kind === 'sump' ? 85 : kind === 'boss1' ? 96 : kind === 'boss3' ? 92 : kind === 'boss2' ? 70 : 62;
    ctx.translate(size / 2, size * (kind === 'boss3' ? 0.66 : 0.6));
    ctx.scale(size / fit, size / fit);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    enemyBody(ctx, stage, fake);
    ctx.restore();
    if (locked) {
      ctx.save();
      ctx.globalCompositeOperation = 'source-atop';
      ctx.fillStyle = INK;
      ctx.fillRect(0, 0, size, size);
      ctx.restore();
    }
  }

  function drawBrickling(ctx, e) {
    const scale = e.boss ? 1.7 : 1; ctx.scale(scale, scale);
    roundRect(ctx, -16, -11, 32, 26, 2); paint(ctx, '#a573b8');
    ctx.strokeStyle = '#624978'; ctx.lineWidth = 2; ctx.beginPath();
    ctx.moveTo(-15, 1); ctx.lineTo(15, 1); ctx.moveTo(0, -10); ctx.lineTo(0, 1); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.fillRect(-9, -6, 6, 6); ctx.fillRect(5, -6, 6, 6);
    ctx.fillStyle = INK; ctx.fillRect(-6, -4, 3, 3); ctx.fillRect(8, -4, 3, 3);
    ctx.fillRect(-12, 14, 7, 4); ctx.fillRect(6, 14, 7, 4);
    if (e.boss) { ctx.fillStyle = '#ffd23f'; ctx.fillRect(-20, -17, 40, 7); ctx.fillRect(-13, -24, 26, 8); }
  }

  function drawCrew(ctx, e) {
    ctx.scale(1, e.boss ? 1.35 : 1);
    roundRect(ctx, -14, -18, 28, 33, 2); paint(ctx, e.boss ? '#59647e' : '#c5a878');
    for (const y of [-11, 1]) { roundRect(ctx, -10, y, 20, 9, 1); paint(ctx, '#f3e2bc'); ctx.fillStyle = INK; ctx.fillRect(-4, y + 3, 8, 2); }
    ctx.fillStyle = '#e23d28'; ctx.fillRect(-18, -7, 7, 3); ctx.fillRect(11, -7, 7, 3);
    ctx.fillStyle = INK; ctx.fillRect(-12, 15, 6, 5); ctx.fillRect(6, 15, 6, 5);
    if (e.boss) { ctx.fillStyle = '#ffd23f'; ctx.fillRect(-17, -24, 34, 5); }
  }

  function drawPowderKeg(ctx) {
    roundRect(ctx, -13, -14, 26, 29, 7); paint(ctx, '#dc8b51');
    ctx.fillStyle = '#66566f'; ctx.fillRect(-13, -9, 26, 4); ctx.fillRect(-13, 7, 26, 4);
    ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(2, -15); ctx.lineTo(7, -24); ctx.stroke();
    ctx.beginPath(); ctx.arc(7, -24, 3, 0, TAU); paint(ctx, '#ffd23f');
    ctx.fillStyle = INK; ctx.font = 'bold 16px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('!', 0, 6);
  }

  function drawBandit(ctx, e, run) {
    roundRect(ctx, -10, -8, 20, 22, 5);
    paint(ctx, '#6b4a2e');
    ctx.beginPath();
    ctx.arc(0, -12, 7, 0, TAU);
    paint(ctx, '#ffd2a8');
    ctx.fillStyle = '#3a2414';
    ctx.fillRect(-8, -18, 16, 4);
    ctx.strokeStyle = '#d9dde2';
    ctx.lineWidth = 2;
    const ang = Math.atan2(run.player.y - e.y, run.player.x - e.x);
    ctx.beginPath();
    ctx.arc(0, 0, 11, ang - 0.5, ang + 0.5);
    ctx.stroke();
  }

  function drawBean(ctx, e) {
    ctx.beginPath(); ctx.moveTo(-16, -18); ctx.lineTo(12, -23); ctx.lineTo(20, 17); ctx.lineTo(-18, 17); ctx.closePath();
    paint(ctx, e.windup > 0 ? '#ffd23f' : '#c9a476');
    ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-12, -9); ctx.lineTo(10, -13); ctx.stroke();
    ctx.fillStyle = INK; ctx.fillRect(-8, -2, 5, 5); ctx.fillRect(5, -4, 5, 5); ctx.fillRect(-4, 8, 12, 3);
  }

  function drawCop(ctx) {
    roundRect(ctx, -11, -6, 22, 20, 4);
    paint(ctx, '#243e73');
    ctx.beginPath();
    ctx.arc(0, -12, 8, 0, TAU);
    paint(ctx, '#ffd2a8');
    roundRect(ctx, -10, -20, 20, 6, 2);
    paint(ctx, '#1b2c52');
    ctx.fillStyle = '#ffd23f';
    ctx.fillRect(-2, -2, 4, 6);
  }

  function drawLandlord(ctx, e, run) {
    ctx.translate(0, Math.sin(run.time * 3 + (e.hover || 0)) * 3);
    roundRect(ctx, -22, -8, 44, 32, 4); paint(ctx, '#3a3d60');
    ctx.fillStyle = '#f3e2bc'; ctx.fillRect(-6, -7, 12, 20);
    ctx.fillStyle = '#e23d28'; ctx.fillRect(-2, -5, 5, 20);
    roundRect(ctx, -16, -32, 32, 24, 3); paint(ctx, '#c99469');
    ctx.fillStyle = INK; ctx.fillRect(-20, -35, 40, 7); ctx.fillRect(-13, -44, 26, 12);
    ctx.fillRect(-11, -25, 9, 6); ctx.fillRect(4, -25, 9, 6);
    ctx.fillStyle = '#fff'; ctx.fillRect(-5, -15, 15, 3);
    roundRect(ctx, 19, -7, 16, 23, 2); paint(ctx, '#a87ad3');
    ctx.fillStyle = '#fff'; ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('$', 27, 10);
  }

  function drawDrifter(ctx, e, run) {
    ctx.globalAlpha *= e.shy ? 0.5 : 0.9;
    ctx.beginPath(); ctx.moveTo(0, -22); ctx.lineTo(14, -6); ctx.lineTo(7, 16); ctx.lineTo(-10, 12); ctx.lineTo(-15, -4); ctx.closePath();
    paint(ctx, '#b7d8ed');
    ctx.fillStyle = INK; ctx.fillRect(-7, -5, 4, e.shy ? 2 : 7); ctx.fillRect(4, -5, 4, e.shy ? 2 : 7);
  }

  function drawSlime(ctx, e, run) {
    const s = e.kind === 'slimelet' ? 0.62 : 1;
    const squash = 1 + Math.max(0, Math.sin(run.time * 5.2 + e.id)) * 0.18;
    ctx.scale(s * squash, s / squash);
    ctx.beginPath();
    ctx.ellipse(0, 4, 18, 11, 0, 0, TAU);
    paint(ctx, '#d69ad7');
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath();
    ctx.ellipse(-8, -4, 3, 5, -0.4, 0, TAU);
    ctx.fill();
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.ellipse(-5, 1, 2.2, 3, 0, 0, TAU);
    ctx.ellipse(5, 1, 2.2, 3, 0, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 6, 5, 0.15, Math.PI - 0.15);
    ctx.fillStyle = '#e23d28';
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  function drawAlly(ctx, a) {
    ctx.beginPath();
    ctx.arc(a.x, a.y, 8, 0, TAU);
    paint(ctx, a.color);
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(a.x - 2, a.y - 1, 1.2, 0, TAU);
    ctx.arc(a.x + 2, a.y - 1, 1.2, 0, TAU);
    ctx.fill();
  }

  function drawGoose(ctx, run) {
    const g = run.goose;
    if (!g) return;
    ctx.save();
    ctx.translate(g.x, g.y);
    ctx.rotate(Math.atan2(g.vy, g.vx));
    ctx.beginPath();
    ctx.ellipse(0, 0, 14, 8, 0, 0, TAU);
    paint(ctx, '#f7f7f2');
    ctx.beginPath();
    ctx.moveTo(10, 0);
    ctx.lineTo(20, -3);
    ctx.lineTo(20, 3);
    ctx.closePath();
    paint(ctx, '#ff9f1c');
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(6, -2, 1.3, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function drawShells(ctx, run) {
    const n = Sim().shellCount(run.player);
    const red = !!run.player.up.redshell;
    for (let i = 0; i < n; i++) {
      const pos = Sim().shellPos(run, i, n);
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, 8, 0, TAU);
      paint(ctx, red ? '#f07845' : '#a9cad4');
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, 4, 0, TAU);
      ctx.fillStyle = '#f7f7f2';
      ctx.fill();
    }
  }

  function drawProjectiles(ctx, run) {
    for (let i = 0; i < run.projectiles.length; i++) {
      const s = run.projectiles[i];
      if (!s.alive) continue;
      // A short streak behind anything moving fast.
      const sp = Math.hypot(s.vx, s.vy);
      if (sp > 120 && s.kind !== 'bowl') {
        ctx.strokeStyle = s.team === 'player' ? 'rgba(255,247,234,0.45)' : s.kind === 'bell' || s.kind === 'coin' ? 'rgba(255,210,63,0.4)' : 'rgba(255,90,70,0.45)';
        ctx.lineWidth = Math.max(2, s.r * 1.1);
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(s.x - (s.vx / sp) * Math.min(22, sp * 0.06), s.y - (s.vy / sp) * Math.min(22, sp * 0.06));
        ctx.stroke();
      }
      ctx.beginPath();
      if (s.kind === 'bowl') {
        ctx.arc(s.x, s.y, s.r, 0, TAU);
        paint(ctx, '#6b4a2e');
      } else if (s.kind === 'blueshell') {
        ctx.arc(s.x, s.y, s.r, 0, TAU);
        paint(ctx, '#ed9d40');
      } else if (s.kind === 'bell') {
        ctx.arc(s.x, s.y, s.r, 0, TAU);
        paint(ctx, '#ffd23f');
        ctx.fillStyle = INK;
        ctx.fillRect(s.x - 1.5, s.y + 2, 3, 4);
      } else if (s.kind === 'coin') {
        ctx.arc(s.x, s.y, s.r + 1, 0, TAU);
        paint(ctx, '#ffd23f');
        ctx.fillStyle = '#c9862a';
        ctx.fillRect(s.x - 1, s.y - 3, 2, 6);
      } else if (s.kind === 'brick') {
        ctx.save();
        ctx.translate(s.x, s.y);
        ctx.rotate(run.time * 9 + i);
        roundRect(ctx, -8, -5, 16, 10, 2);
        paint(ctx, '#a573b8');
        ctx.restore();
      } else if (s.kind === 'notice') {
        ctx.save();
        ctx.translate(s.x, s.y);
        ctx.rotate(Math.atan2(s.vy, s.vx));
        roundRect(ctx, -10, -7, 20, 14, 2);
        paint(ctx, '#fff7ea');
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(-10, -7); ctx.lineTo(0, 1); ctx.lineTo(10, -7);
        ctx.stroke();
        ctx.fillStyle = '#e23d28';
        ctx.beginPath();
        ctx.arc(0, 2, 3.2, 0, TAU);
        ctx.fill();
        ctx.restore();
      } else if (s.kind === 'knife' || s.kind === 'arrow') {
        ctx.save();
        ctx.translate(s.x, s.y);
        ctx.rotate(Math.atan2(s.vy, s.vx));
        ctx.fillStyle = INK;
        ctx.fillRect(-10, -3.5, 20, 7);
        ctx.fillStyle = s.kind === 'knife' ? '#e8ecf0' : '#c9862a';
        ctx.fillRect(-8, -2, 16, 4);
        ctx.restore();
      } else if (s.kind === 'bullet') {
        ctx.arc(s.x, s.y, 4, 0, TAU);
        ctx.fillStyle = '#ffd23f';
        ctx.fill();
      } else {
        ctx.arc(s.x, s.y, s.r, 0, TAU);
        paint(ctx, s.kind === 'gold' ? '#ffd23f' : s.kind === 'fire' ? '#ff7a3c' : s.team === 'player' ? '#fff7ea' : '#ff8a8a');
      }
    }
  }

  function drawZones(ctx, run) {
    for (const e of run.enemies) {
      if (!e.alive || e.kind !== 'sump' || (e.mode !== 'jets' && e.mode !== 'pressure')) continue;
      const firing = e.mode === 'jets';
      ctx.save();
      if (!firing) ctx.setLineDash([8, 10]);
      for (let i = 0; i < 3; i++) {
        const a = e.face + i * TAU / 3;
        ctx.beginPath();
        ctx.moveTo(e.x, e.y);
        ctx.lineTo(e.x + Math.cos(a) * Sim().JET_LENGTH, e.y + Math.sin(a) * Sim().JET_LENGTH);
        ctx.lineWidth = firing ? 2 * Sim().JET_RADIUS : 3;
        ctx.strokeStyle = firing ? '#5ac3cd' : '#ef9764';
        ctx.stroke();
        if (firing) {
          ctx.lineWidth = 5;
          ctx.strokeStyle = '#daf6eb';
          ctx.stroke();
        }
      }
      ctx.restore();
    }
    for (let i = 0; i < run.zones.length; i++) {
      const z = run.zones[i];
      const u = z.delay > 0 ? Math.min(1, z.age / z.delay) : 1;
      if (z.kind === 'flood') {
        ctx.beginPath();
        ctx.arc(z.x, z.y, Math.max(4, z.age < z.delay ? 30 * u : z.r), 0, TAU);
        ctx.lineWidth = z.age < z.delay ? 3 : z.width * 2;
        ctx.strokeStyle = 'rgba(97,202,209,0.7)';
        ctx.stroke();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#e2fff4';
        ctx.stroke();
        continue;
      }
      if (z.kind === 'trail') {
        ctx.beginPath();
        ctx.arc(z.x, z.y, z.r * (z.hit ? 1 : 0.6 + u * 0.4), 0, TAU);
        ctx.fillStyle = z.hit ? 'rgba(255,183,3,0.35)' : 'rgba(255,106,40,0.45)';
        ctx.fill();
        continue;
      }
      const mine = z.team === 'player';
      const rgb = mine ? '255,211,63' : '226,61,40';
      if (z.hit) {
        const fade = clamp(1 - (z.age - z.delay) / 0.3, 0, 1);
        if (fade <= 0) continue;
        ctx.beginPath();
        if (z.r) ctx.arc(z.x, z.y, z.r, 0, TAU);
        else ctx.rect(z.x - z.hw, z.y - z.hh, z.hw * 2, z.hh * 2);
        ctx.fillStyle = mine ? 'rgba(255,244,200,' + (0.5 * fade) + ')' : 'rgba(255,120,60,' + (0.5 * fade) + ')';
        ctx.fill();
        continue;
      }
      if (z.r) {
        // The inner disc grows until it fills the ring. Then it lands.
        ctx.beginPath();
        ctx.arc(z.x, z.y, z.r, 0, TAU);
        ctx.fillStyle = 'rgba(' + rgb + ',0.13)';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(z.x, z.y, z.r * u, 0, TAU);
        ctx.fillStyle = z.kind === 'leap' || z.kind === 'rain' ? 'rgba(28,18,32,' + (0.18 + u * 0.3) + ')' : 'rgba(' + rgb + ',' + (0.16 + u * 0.2) + ')';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(z.x, z.y, z.r, 0, TAU);
        ctx.strokeStyle = INK;
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.strokeStyle = mine ? '#ffd23f' : '#ff3b30';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([12, 8]);
        ctx.lineDashOffset = -run.time * 30;
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        const long = z.hw > z.hh;
        ctx.beginPath();
        ctx.rect(z.x - z.hw, z.y - z.hh, z.hw * 2, z.hh * 2);
        ctx.fillStyle = 'rgba(' + rgb + ',' + (0.1 + u * 0.22) + ')';
        ctx.fill();
        if (z.kind === 'tape') {
          // Red and white hazard tape along the strip.
          ctx.save();
          ctx.clip();
          ctx.strokeStyle = 'rgba(255,247,234,' + (0.25 + u * 0.5) + ')';
          ctx.lineWidth = 7;
          ctx.beginPath();
          const span = long ? z.hw : z.hh;
          for (let k = -span; k < span; k += 34) {
            if (long) { ctx.moveTo(z.x + k, z.y - z.hh - 4); ctx.lineTo(z.x + k + 30, z.y + z.hh + 4); }
            else { ctx.moveTo(z.x - z.hw - 4, z.y + k); ctx.lineTo(z.x + z.hw + 4, z.y + k + 30); }
          }
          ctx.stroke();
          ctx.restore();
        }
        ctx.beginPath();
        if (long) {
          ctx.moveTo(z.x - z.hw, z.y - z.hh); ctx.lineTo(z.x + z.hw, z.y - z.hh);
          ctx.moveTo(z.x - z.hw, z.y + z.hh); ctx.lineTo(z.x + z.hw, z.y + z.hh);
        } else {
          ctx.moveTo(z.x - z.hw, z.y - z.hh); ctx.lineTo(z.x - z.hw, z.y + z.hh);
          ctx.moveTo(z.x + z.hw, z.y - z.hh); ctx.lineTo(z.x + z.hw, z.y + z.hh);
        }
        ctx.strokeStyle = mine ? '#ffd23f' : '#ff3b30';
        ctx.lineWidth = 3;
        ctx.stroke();
      }
    }
  }

  function drawJuice(ctx, run) {
    for (let i = 0; i < run.beams.length; i++) {
      const b = run.beams[i];
      const a = Math.min(1, b.life * 8);
      ctx.globalAlpha = a;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 26;
      ctx.beginPath();
      ctx.moveTo(b.x1, b.y1);
      ctx.lineTo(b.x2, b.y2);
      ctx.stroke();
      ctx.strokeStyle = b.golden ? '#ffb703' : '#c1121f';
      ctx.lineWidth = 20;
      ctx.stroke();
      ctx.strokeStyle = b.golden ? '#fff7c2' : '#ffd6d6';
      ctx.lineWidth = 7;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    if (run.inhaleFx > 0) {
      const p = run.player;
      const k = run.inhaleFx / 0.32;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.arc(p.x, p.y, 200, p.facing - 0.95, p.facing + 0.95);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255, 138, 196, ' + (0.28 * k) + ')';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 247, 234, ' + (0.8 * k) + ')';
      ctx.lineWidth = 3;
      for (let i = 0; i < 5; i++) {
        const a = p.facing + (i - 2) * 0.36;
        const r0 = 60 + ((1 - k) * 140 + i * 23) % 140;
        ctx.beginPath();
        ctx.moveTo(p.x + Math.cos(a) * (r0 + 30), p.y + Math.sin(a) * (r0 + 30));
        ctx.lineTo(p.x + Math.cos(a) * r0, p.y + Math.sin(a) * r0);
        ctx.stroke();
      }
    }
    if (run.shoutFlash > 0) {
      const a = run.player.facing;
      ctx.strokeStyle = 'rgba(255,247,234,' + Math.min(1, run.shoutFlash * 4) + ')';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.moveTo(run.player.x, run.player.y);
      ctx.lineTo(run.player.x + Math.cos(a) * 210, run.player.y + Math.sin(a) * 210);
      ctx.stroke();
    }
    for (let i = 0; i < run.bolts.length; i++) {
      const b = run.bolts[i];
      ctx.strokeStyle = '#fff1a8';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(b.x1, b.y1);
      ctx.lineTo(b.x2, b.y2);
      ctx.stroke();
    }
    for (let i = 0; i < run.impacts.length; i++) {
      const p = run.impacts[i];
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (1 - p.life), 0, TAU);
      ctx.strokeStyle = p.color || '#fff';
      ctx.globalAlpha = Math.max(0, p.life * 3);
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    for (let i = 0; i < run.particles.length; i++) {
      const p = run.particles[i];
      ctx.globalAlpha = Math.max(0, p.life / (p.max || 0.5));
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, p.r, p.r);
      ctx.globalAlpha = 1;
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < run.floats.length; i++) {
      const f = run.floats[i];
      const maxL = f.max || 0.75;
      const age = maxL - (f.life != null ? f.life : maxL);
      const frac = clamp((f.life != null ? f.life : maxL) / maxL, 0, 1);
      const pop = age < 0.08 ? 0.65 + (age / 0.08) * 0.55 : (age < 0.16 ? 1.2 - ((age - 0.08) / 0.08) * 0.2 : 1);
      const alpha = frac < 0.3 ? frac / 0.3 : 1;
      const heal = String(f.text || '').charAt(0) === '+';
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(f.x, f.y);
      if (f.big) ctx.rotate(-0.08);
      ctx.scale(pop, pop);
      if (f.big) outlinedText(ctx, f.text, 2, 2, 24, '#e23d28');
      outlinedText(ctx, f.text, 0, 0, f.big ? 24 : 16, heal ? '#6ef28a' : f.color);
      ctx.restore();
    }
  }

  function outlinedText(ctx, text, x, y, size, color) {
    ctx.font = '700 ' + size + 'px Impact, "Arial Black", sans-serif';
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  function drawStorm(ctx, run, cam, w, h, sx, sy) {
    if (run.mode === 'title') return;
    const cx = (run.storm.x - cam.x) * cam.zoom + sx;
    const cy = (run.storm.y - cam.y) * cam.zoom + sy;
    const r = Math.max(0, run.storm.r * cam.zoom);
    // Skip the work when the whole screen is inside the property line.
    const far = Math.max(Math.hypot(cx, cy), Math.hypot(w - cx, cy), Math.hypot(cx, h - cy), Math.hypot(w - cx, h - cy));
    if (far < r - 30) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.arc(cx, cy, r, 0, TAU, true);
    ctx.fillStyle = 'rgba(30, 10, 46, 0.6)';
    ctx.fill('evenodd');
    ctx.clip('evenodd');
    // Rain falls only outside the line.
    ctx.strokeStyle = 'rgba(196,176,255,0.3)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    const n = run.reduced ? 14 : 48;
    for (let i = 0; i < n; i++) {
      const hx = (hash(i, 7) % 1000) / 1000;
      const hy = (hash(i, 13) % 1000) / 1000;
      const x = ((hx * w + clock * 150 * (0.6 + hy)) % (w + 80)) - 40;
      const y = ((hy * h + clock * 640 * (0.6 + hx)) % (h + 80)) - 40;
      ctx.moveTo(x, y);
      ctx.lineTo(x - 6, y + 20);
    }
    ctx.stroke();
    ctx.restore();
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.arc(cx, cy, r + 8 + k * 10, 0, TAU);
      ctx.lineWidth = 12;
      ctx.strokeStyle = 'rgba(150,80,230,' + (0.2 - k * 0.055) + ')';
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.lineWidth = 8;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.setLineDash([16, 10]);
    ctx.lineDashOffset = run.reduced ? 0 : -clock * 26;
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#ffd23f';
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineDashOffset = 0;
  }

  let mapBox = null;
  let miniBase = null;
  function setMapBox(box) { mapBox = box; }
  function getMapBox() { return mapBox; }

  function ensureMiniBase() {
    if (miniBase) return miniBase;
    const S = Sim();
    const W = S.WORLD;
    const sz = 128;
    const cv = document.createElement('canvas');
    cv.width = cv.height = sz;
    const g = cv.getContext('2d');
    const sc = sz / W;
    g.scale(sc, sc);
    g.fillStyle = '#47a354';
    g.fillRect(0, 0, W, W);
    const regions = [
      ['ice', '#ebf9ff', '#cdeefb'],
      ['lava', '#5b2418', '#c9461d'],
      ['marsh', '#6d8f52', '#4c8983'],
      ['village', '#b99a62', '#dcc08e'],
    ];
    for (let n = 0; n < regions.length; n++) {
      const r = regions[n];
      regionPath(g, r[0]);
      g.strokeStyle = r[1];
      g.lineWidth = 36;
      g.stroke();
      g.fillStyle = r[2];
      g.fill();
    }
    // Road and drop pad.
    g.beginPath();
    g.moveTo(1200, 1200);
    g.quadraticCurveTo(1420, 1380, 1560, 1620);
    g.quadraticCurveTo(1700, 1830, 1900, 1960);
    g.strokeStyle = '#c8a369';
    g.lineWidth = 46;
    g.lineCap = 'round';
    g.stroke();
    g.beginPath();
    g.arc(1200, 1200, 74, 0, TAU);
    g.fillStyle = '#f3e2bc';
    g.fill();
    // Safe pads in lava.
    g.fillStyle = '#736a64';
    for (let i = 0; i < S.LAVA_PADS.length; i++) {
      const p = S.LAVA_PADS[i];
      g.beginPath();
      g.arc(p.x, p.y, p.r, 0, TAU);
      g.fill();
    }
    // Shoreline trim.
    g.strokeStyle = '#ead9a6';
    g.lineWidth = 44;
    g.strokeRect(0, 0, W, W);
    miniBase = cv;
    return cv;
  }

  function drawMinimap(ctx, run, w, h) {
    if (run.mode === 'title' || run.mode === 'dead' || run.mode === 'victory' ||
        run.mode === 'levelup' || run.mode === 'shop' || run.cine) return;
    const S = Sim();
    const compactLandscape = w > h && h < 500;
    let size = compactLandscape ? 84 : Math.max(84, Math.min(128, w * 0.14));
    let x = w - size - 14;
    let y = compactLandscape ? 112 : h - size - (h > w ? 240 : ((w < 760 || h < 780) ? 196 : 96));
    if (mapBox) { size = mapBox.size; x = mapBox.x; y = mapBox.y; }
    // Paper sticker frame shadow.
    ctx.save();
    roundRect(ctx, x + 3, y + 3, size, size, 12);
    ctx.fillStyle = INK;
    ctx.fill();
    roundRect(ctx, x, y, size, size, 12);
    ctx.fillStyle = '#47a354';
    ctx.fill();
    ctx.clip();
    ctx.drawImage(ensureMiniBase(), x, y, size, size);
    const scale = size / S.WORLD;
    // Everything outside the property line is shaded.
    ctx.beginPath();
    ctx.rect(x, y, size, size);
    ctx.arc(x + run.storm.x * scale, y + run.storm.y * scale, Math.max(2, run.storm.r * scale), 0, TAU, true);
    ctx.fillStyle = 'rgba(24,10,40,0.62)';
    ctx.fill('evenodd');
    ctx.beginPath();
    ctx.arc(x + run.storm.x * scale, y + run.storm.y * scale, Math.max(2, run.storm.r * scale), 0, TAU);
    ctx.strokeStyle = '#ffd23f';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Regular foes: bright rimmed pips so they read even inside the dark storm.
    for (let i = 0; i < run.enemies.length; i++) {
      const e = run.enemies[i];
      if (!e.alive || e.boss) continue;
      const ex = x + e.x * scale;
      const ey = y + e.y * scale;
      ctx.beginPath();
      ctx.arc(ex, ey, e.affix ? 2.8 : 2, 0, TAU);
      ctx.fillStyle = e.affix ? '#ffd23f' : '#ff6b72';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = INK;
      ctx.stroke();
    }

    // Distinct landmark icons: bonfire flame, merchant bag, kart chevron.
    const fire = run.props.find(function (p) { return p.kind === 'bonfire'; });
    if (fire) {
      const fx = x + fire.x * scale, fy = y + fire.y * scale;
      ctx.beginPath();
      ctx.moveTo(fx, fy - 5.5);
      ctx.quadraticCurveTo(fx + 4.5, fy, fx, fy + 4.5);
      ctx.quadraticCurveTo(fx - 4.5, fy, fx, fy - 5.5);
      ctx.fillStyle = '#ff6a1f';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(fx, fy + 0.8, 1.8, 0, TAU);
      ctx.fillStyle = '#ffe08a';
      ctx.fill();
    }
    if (S.MERCHANT) {
      const mx = x + S.MERCHANT.x * scale, my = y + S.MERCHANT.y * scale;
      roundRect(ctx, mx - 3.5, my - 3, 7, 6.5, 2);
      ctx.fillStyle = '#6b2bd6';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#ffd23f';
      ctx.stroke();
    }
    if (run.kart && !run.player.riding) {
      const kx = x + run.kart.x * scale, ky = y + run.kart.y * scale;
      ctx.fillStyle = '#3d7eff';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.2;
      ctx.fillRect(kx - 2.6, ky - 2, 5.2, 4);
      ctx.strokeRect(kx - 2.6, ky - 2, 5.2, 4);
    }
    for (let i = 0; i < run.props.length; i++) {
      if (run.props[i].kind !== 'pipe') continue;
      const chx = x + run.props[i].x * scale, chy = y + run.props[i].y * scale;
      ctx.beginPath();
      ctx.arc(chx, chy, 2.8, 0, TAU);
      ctx.fillStyle = '#d97736';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = INK;
      ctx.stroke();
    }

    // Pulsing boss marker (distinct magenta diamond + pulse ring).
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.008);
    for (let i = 0; i < run.enemies.length; i++) {
      const e = run.enemies[i];
      if (!e.alive || !e.boss) continue;
      const bx = x + e.x * scale, by = y + e.y * scale;
      ctx.beginPath();
      ctx.arc(bx, by, 5 + pulse * 4, 0, TAU);
      ctx.strokeStyle = 'rgba(200,107,255,' + (0.9 - pulse * 0.6) + ')';
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(bx, by - 5.5); ctx.lineTo(bx + 5, by); ctx.lineTo(bx, by + 5.5); ctx.lineTo(bx - 5, by);
      ctx.closePath();
      ctx.fillStyle = '#c86bff';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#fff7ea';
      ctx.stroke();
    }

    // Player directional wedge.
    const px = x + run.player.x * scale;
    const py = y + run.player.y * scale;
    const ang = run.player.riding && run.player.kartHeading != null ? run.player.kartHeading : (run.player.facing || 0);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.moveTo(5.8, 0);
    ctx.lineTo(-4.2, -3.8);
    ctx.lineTo(-2.4, 0);
    ctx.lineTo(-4.2, 3.8);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.restore();

    ctx.restore();
    // Paper rim + ink border.
    roundRect(ctx, x, y, size, size, 12);
    ctx.lineWidth = 3;
    ctx.strokeStyle = INK;
    ctx.stroke();
    roundRect(ctx, x + 2, y + 2, size - 4, size - 4, 10);
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(255,238,200,0.55)';
    ctx.stroke();
  }

  function needsFireArrow(run) {
    const p = run.player;
    if (!p) return false;
    return p.estus <= 0 || (p.hpMax > 0 && p.hp / p.hpMax < 0.55) || (p.bells >= run.note) || !!p.outside;
  }

  function drawArrows(ctx, run, cam, w, h) {
    if (run.mode === 'title' || run.mode === 'dead') return;
    if (needsFireArrow(run)) {
      const fire = run.props.find(function (p) { return p.kind === 'bonfire'; });
      if (fire) arrowTo(ctx, cam, w, h, fire.x, fire.y, '#e23d28');
    }
    for (let i = 0; i < run.enemies.length; i++) {
      const e = run.enemies[i];
      if (e.alive && e.boss) arrowTo(ctx, cam, w, h, e.x, e.y, '#c86bff');
    }
  }

  function arrowTo(ctx, cam, w, h, wx, wy, color) {
    const sx = (wx - cam.x) * cam.zoom;
    const sy = (wy - cam.y) * cam.zoom;
    if (sx > 28 && sy > 28 && sx < w - 28 && sy < h - 28) return;
    const cx = w / 2;
    const cy = h / 2;
    const ang = Math.atan2(sy - cy, sx - cx);
    const pad = 36;
    const ex = clamp(sx, pad, w - pad);
    const ey = clamp(sy, pad, h - pad);
    ctx.save();
    ctx.translate(ex, ey);
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.moveTo(12, 0);
    ctx.lineTo(-9, -8);
    ctx.lineTo(-9, 8);
    ctx.closePath();
    paint(ctx, color);
    ctx.restore();
  }

  // Channeling / shopping progress ring drawn over the player in 3D mode (2D draws its own).
  function drawChannelRing(ctx, run) {
    if (run.mode !== 'play') return;
    const ch = run.channel > 0 ? clamp(run.channel / 1.05, 0, 1) : 0;
    const sh = run.shopT > 0 ? clamp(run.shopT / 0.55, 0, 1) : 0;
    const frac = Math.max(ch, sh);
    if (frac <= 0.01) return;
    const R3 = root.BonkRender3D;
    if (!R3 || !R3.ready || !R3.ready()) return;
    const pt = R3.project(run.player.x, 22, run.player.y);
    if (!pt || pt.behind) return;
    const rad = 34;
    ctx.save();
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, rad, 0, TAU);
    ctx.strokeStyle = 'rgba(28,18,32,0.72)';
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, rad, -Math.PI / 2, -Math.PI / 2 + TAU * frac);
    ctx.strokeStyle = ch >= sh ? '#ffd23f' : '#c86bff';
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  }

  // HUD pieces the 3D renderer draws on its transparent overlay canvas.
  function drawHud(ctx, run, w, h, dpr, dt) {
    if (run.mode !== 'title') {
      drawChannelRing(ctx, run);
      drawMinimap(ctx, run, w, h);
    }
    drawCine(ctx, run, w, h, dt || 0.016);
  }

  root.BonkRender = {
    draw: draw, cameraFor: cameraFor, drawHeroIcon: drawHeroIcon, drawEnemyIcon: drawEnemyIcon,
    configure: configure, setMapBox: setMapBox, getMapBox: getMapBox, drawHud: drawHud,
  };
})(typeof self !== 'undefined' ? self : this);
