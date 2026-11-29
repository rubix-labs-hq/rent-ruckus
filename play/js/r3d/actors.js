// Everything that moves or can be bonked: heroes, residents, bosses, pals,
// pickups, props, the kart, the goose, walls, trains and buses.
(function (root) {
  'use strict';

  const R = root.R3D = root.R3D || {};
  const T = root.THREE;
  const TAU = Math.PI * 2;

  const OUT_CHAR = 0.045;
  const OUT_PROP = 0.018;

  // Kinds that hover, and how big each kind draws relative to its radius.
  const FLYING = { pest: 1, boo: 1, boss3: 1 };
  const SIZE = { boss1: 1.05, boss2: 1.2, boss3: 1.0, sump: 1.15, slimelet: 1.05, pest: 1.25, meter: 1.0 };
  const BOSS = { boss1: 1, boss2: 1, boss3: 1, sump: 1 };
  // The Sump's gauge needle turns about the dial's normal, in glTF space.
  const DIAL = new T.Vector3(0.914, 0.407, 0).normalize();
  const DROP_H = 540;

  R.deathPops = R.deathPops || [];

  let scene = null;
  const _m = new T.Matrix4();
  const _q = new T.Quaternion();
  const _p = new T.Vector3();
  const _s = new T.Vector3();
  const _up = new T.Vector3(0, 1, 0);
  const _tq = new T.Quaternion();
  const _te = new T.Euler();
  const _c = new T.Color();
  const _c2 = new T.Color();
  const _tilt = { x: 0, z: 0 };

  // Smoothed per-entity visual state: gait phase, yaw, lean, hit spring.
  const vis = new WeakMap();
  function visOf(e, yaw) {
    let v = vis.get(e);
    if (!v) {
      v = {
        ph: Math.random() * TAU, yaw: yaw, lx: e.x, ly: e.y, sp: 0, land: 0, air: 0,
        hitT: 0, hitDir: 0, lastFlash: 0, step: null, wasDrop: false, kyaw: yaw, bank: 0,
        head: 0, needle: 0, dropped: false, ghostT: 0,
      };
      vis.set(e, v);
    }
    return v;
  }

  function angDiff(a, b) {
    let d = a - b;
    while (d > Math.PI) d -= TAU;
    while (d < -Math.PI) d += TAU;
    return d;
  }

  // A reusable pose: part name -> transform. Only parts marked "on" apply.
  function makePose() {
    const p = {};
    ['body', 'head', 'arm_l', 'arm_r', 'leg_l', 'leg_r', 'tool', 'wheel_l', 'wheel_r', 'extra'].forEach(function (k) {
      p[k] = { on: false, rx: 0, ry: 0, rz: 0, tx: 0, ty: 0, tz: 0, sx: 1, sy: 1, sz: 1 };
    });
    return p;
  }
  function resetPose(p) {
    for (const k in p) {
      const a = p[k];
      a.on = false; a.rx = 0; a.ry = 0; a.rz = 0; a.tx = 0; a.ty = 0; a.tz = 0; a.sx = 1; a.sy = 1; a.sz = 1;
    }
    return p;
  }
  const pose = makePose();

  function rootMatrix(x, y, z, yaw, sx, sy, sz, tilt) {
    _p.set(x, y, z);
    _q.setFromAxisAngle(_up, -yaw);
    if (tilt) {
      _tq.setFromEuler(_te.set(tilt.x || 0, 0, tilt.z || 0));
      _q.multiply(_tq);
    }
    _s.set(sx, sy, sz);
    return _m.compose(_p, _q, _s);
  }

  // Tip the model's top toward sim angle `dir` by `amt` radians, given its yaw.
  // Local +X is the model's front and local +Z its right side (sim yaw + 90 deg).
  function tiltToward(dir, yaw, amt, out) {
    const rel = dir - yaw;
    out.x = Math.sin(rel) * amt;
    out.z = -Math.cos(rel) * amt;
    return out;
  }

  // A damped spring from 1 to 0 over the hit window: overshoots once, then settles.
  function hitSpring(v) {
    if (!(v.hitT > 0)) return 0;
    const s = 1 - v.hitT / 0.2;
    return Math.exp(-4 * s) * Math.cos(s * 9);
  }

  // Walk cycle on whatever limbs a model has.
  function gait(v, speed, dt, amp, rate) {
    const k = Math.min(1, speed / 140);
    v.ph += dt * (rate || 1) * (4 + speed * 0.045);
    const s = Math.sin(v.ph);
    const a = amp * k;
    pose.leg_l.on = pose.leg_r.on = pose.arm_l.on = pose.arm_r.on = pose.body.on = true;
    pose.leg_l.rz = s * 0.75 * a;
    pose.leg_r.rz = -s * 0.75 * a;
    pose.arm_l.rz = -s * 0.6 * a;
    pose.arm_r.rz = s * 0.6 * a;
    pose.body.ty = Math.abs(Math.cos(v.ph)) * 0.07 * a;
    pose.body.rz = -0.14 * a;
    pose.body.rx = s * 0.05 * a;
    pose.wheel_l.on = pose.wheel_r.on = true;
    pose.wheel_l.rz = pose.wheel_r.rz = -v.ph * 2;
    return k;
  }

  function idle(t, seed, amt) {
    pose.body.on = true;
    const b = Math.sin(t * 2.4 + seed);
    pose.body.sy = 1 + b * 0.025 * amt;
    pose.body.sx = pose.body.sz = 1 - b * 0.012 * amt;
    pose.head.on = true;
    pose.head.ry = Math.sin(t * 0.9 + seed * 1.7) * 0.25 * amt;
  }

  // ---------- dash afterimages ----------
  const ghosts = [];
  const ghostOK = {};
  // Old model libraries ignore { ghost: true } and hand back an opaque copy,
  // which would look like a second hero. Only draw ghosts that really glow.
  function ghostProto(hero) {
    const key = hero + '#ghost';
    const proto = R.protos.get(key, { ghost: true, cap: 4, shadow: false });
    if (ghostOK[key] == null) {
      const en = proto.entries && proto.entries[0];
      const mat = en && en.mat;
      ghostOK[key] = !!(mat && mat.blending === T.AdditiveBlending);
    }
    return ghostOK[key] ? proto : null;
  }
  function dashPose() {
    resetPose(pose);
    pose.body.on = pose.leg_l.on = pose.leg_r.on = true;
    pose.body.rz = -0.5;
    pose.body.sx = 1.15;
    pose.body.sy = 0.88;
    pose.leg_l.rz = 1.0;
    pose.leg_r.rz = -0.6;
  }
  function drawGhosts(hero, dt) {
    for (let i = ghosts.length - 1; i >= 0; i--) {
      ghosts[i].life -= dt;
      if (ghosts[i].life <= 0) ghosts.splice(i, 1);
    }
    if (!ghosts.length) return;
    const proto = ghostProto(hero);
    if (!proto) return;
    dashPose();
    for (let i = 0; i < ghosts.length; i++) {
      const g = ghosts[i];
      const k = g.life / g.max;
      _c.setRGB(0.55, 0.78, 1.1).multiplyScalar(0.25 + 0.75 * k);
      proto.push(rootMatrix(g.x, g.y, g.z, g.yaw, g.s * 0.98, g.s * 0.98, g.s * 0.98), pose, _c, 0);
    }
  }

  // ---------- heroes ----------
  function drawPlayer(run, dt, t) {
    const p = run.player;
    if (run.mode === 'title') return;
    const U = R.uniforms;
    if (U && U.uHero && U.uHero.value) U.uHero.value.set(p.x, 0, p.y);
    const dropping = run.mode === 'drop';
    const hop = dropping ? Math.max(0, run.dropT / 1.65) * 520 : 0;
    const v = visOf(p, p.facing);
    const speed = Math.hypot(p.vx, p.vy);
    if (dt > 0) v.yaw += angDiff(p.facing, v.yaw) * Math.min(1, dt * 22 + 0.05);
    // Touchdown from the bus drop: squash, then spring back.
    if (v.wasDrop && !dropping && run.mode === 'play') v.land = 1;
    v.wasDrop = dropping;
    if (v.land > 0) v.land = Math.max(0, v.land - dt / 0.32);
    resetPose(pose);
    const r = p.r || 16;
    let scale = r * 1.45;
    if (p.mushroomT > 0) scale *= 1.25;
    let lift = hop + R.groundAt(p.x, p.y);
    let yaw = v.yaw;
    if (p.riding) {
      const kart = R.protos.get('kart', { outline: OUT_CHAR, cap: 2 });
      const kh = p.kartHeading != null ? p.kartHeading : v.yaw;
      v.kyaw += angDiff(kh, v.kyaw) * Math.min(1, dt * 14);
      yaw = v.kyaw;
      // Lean into a drift, with a little road buzz.
      const want = p.drifting ? R.clamp(angDiff(p.facing, kh), -0.8, 0.8) * -0.32 : 0;
      v.bank += (want - v.bank) * Math.min(1, dt * 10);
      const buzz = p.drifting ? Math.sin(t * 30) * 0.02 : 0;
      resetPose(pose);
      gait(v, speed, dt, 0, 2);
      pose.leg_l.on = pose.leg_r.on = pose.arm_l.on = pose.arm_r.on = false;
      _tilt.x = v.bank + buzz; _tilt.z = 0;
      kart.push(rootMatrix(p.x, 0, p.y, yaw, 18, 18, 18, _tilt), pose, null, 0);
      lift += 10;
      resetPose(pose);
      pose.leg_l.on = pose.leg_r.on = true;
      pose.leg_l.rz = pose.leg_r.rz = 1.2;
      pose.body.on = true;
      pose.body.rz = 0.1;
      pose.body.rx = v.bank * 0.8;
      pose.body.ty = -0.15;
    } else if (p.boxT > 0) {
      const box = R.protos.get('box', { outline: OUT_CHAR, cap: 4 });
      resetPose(pose);
      const sneak = speed > 20 ? Math.abs(Math.sin(t * 14)) * 0.08 : 0;
      box.push(rootMatrix(p.x, sneak * 20, p.y, v.yaw, 20, 20 * (1 - sneak), 20), pose, null, 0);
      drawGhosts(p.hero || 'plumber', dt);
      const nBox = R.state.nightK;
      if (nBox > 0.05) R.emit(p.x, 70, p.y, 0xffe2b0, 1.1 * nBox + 0.2, 300);
      R.fx.blobShadow(p.x, p.y, r * 1.1, sneak * 20);
      return;
    } else {
      gait(v, speed, dt, 1, 1);
      if (speed < 30) idle(t, 0, 1);
      // A puff under each footfall, made of whatever the ground is.
      const stepI = Math.floor(v.ph / Math.PI);
      if (speed > 40 && !dropping && dt > 0 && v.step != null && stepI !== v.step && R.fx.footstep) {
        const side = (stepI & 1) ? 1 : -1;
        const fx = p.x + Math.cos(v.yaw + Math.PI / 2) * side * r * 0.35;
        const fy = p.y + Math.sin(v.yaw + Math.PI / 2) * side * r * 0.35;
        R.fx.footstep(fx, fy, R.Sim().biomeAt(p.x, p.y));
      }
      v.step = stepI;
    }
    const hero = p.hero || 'plumber';
    // The intern's wind-up key turns all the time, faster on the move.
    if (hero === 'intern') {
      pose.extra.on = true;
      pose.extra.rx = t * 6 * (1 + Math.min(1.5, speed / 120));
    }
    // The bonk: three steps. Step 1 sweeps back the other way, and the
    // finisher swings wider with the whole body behind it.
    if (p.swing > 0.02) {
      const u = 1 - p.swing;
      const step = p.swingArc && p.swingArc.step != null ? p.swingArc.step : (p.swingStep || 0);
      const dir = step === 1 ? -1 : 1;
      const fin = step === 2;
      const amp = fin ? 1.3 : 1;
      const sweep = (u < 0.18 ? 1.5 + u * 2 : 1.86 - Math.pow((u - 0.18) / 0.82, 0.55) * 3.4) * amp * dir;
      pose.tool.on = pose.arm_r.on = pose.body.on = true;
      pose.arm_r.rx = -1.3;
      pose.arm_r.ry = sweep * 0.8;
      pose.arm_r.rz = -0.4;
      pose.tool.rx = 0.2;
      pose.tool.ry = sweep * 0.4;
      pose.body.ry = sweep * (fin ? 0.55 : 0.35);
      if (fin) {
        const hit = Math.sin(R.clamp((u - 0.15) / 0.6, 0, 1) * Math.PI);
        pose.body.rz = -0.28 * hit;
        pose.body.sy *= 1 - 0.06 * hit;
        pose.tool.sx = pose.tool.sy = pose.tool.sz = 1.12;
        pose.arm_l.on = true;
        pose.arm_l.rx = 0.6 * hit;
      }
      R.fx.swingArc(p, u, run);
    }
    if (p.dashT > 0) {
      pose.body.on = true;
      pose.body.rz = -0.5;
      pose.body.sx = 1.15;
      pose.body.sy = 0.88;
      pose.leg_l.rz = 1.0;
      pose.leg_r.rz = -0.6;
    }
    let flash = 0;
    if (p.hitFlash > 0) flash = Math.min(1, p.hitFlash * 6) * 0.8;
    if (run.limitT > 0) flash = Math.max(flash, 0.25 + Math.sin(t * 20) * 0.15);
    const proto = R.protos.get(hero, { outline: OUT_CHAR, cap: 4 });
    _c.setRGB(1, 1, 1);
    if (p.mushroomT > 0) _c.setRGB(1.1, 1.25, 1.2);
    let sx = 1; let sy = 1;
    if (hop > 0) { sx = 1 / 1.12; sy = 1.12; }
    if (v.land > 0) {
      const lt = 1 - v.land;
      const sq = Math.exp(-lt * 5) * Math.cos(lt * 14) * 0.3;
      sy *= 1 - sq;
      sx *= 1 + sq * 0.6;
    }
    proto.push(rootMatrix(p.x, lift, p.y, yaw, scale * sx, scale * sy, scale * sx), pose, _c, flash);
    // Afterimages: up to three snapshots along the dash.
    if (p.dashT > 0 && dt > 0) {
      v.ghostT -= dt;
      if (v.ghostT <= 0) {
        v.ghostT = 0.035;
        if (ghosts.length >= 3) ghosts.shift();
        ghosts.push({ x: p.x, y: lift, z: p.y, yaw: yaw, s: scale, life: 0.2, max: 0.2 });
      }
    } else v.ghostT = 0;
    drawGhosts(hero, dt);
    // The hero always gets a soft lamp at night.
    const n = R.state.nightK;
    if (n > 0.05) R.emit(p.x, 70, p.y, 0xffe2b0, 1.1 * n + 0.2, 300);
    R.fx.blobShadow(p.x, p.y, r * (hop > 0 ? 0.6 : 1.0), hop);
  }

  // ---------- boss drop-in ----------
  // During the boss intro the newcomer falls from the sky in the first 35% of
  // the cine, with a growing shadow and a cracked warning ring, then lands hard.
  function dropIn(run, e, v, r) {
    const c = run.cine;
    if (v.dropped) return 0;
    if (run.reduced || !c || !e.boss || c.kind !== e.kind || !(c.max > 0)) { v.dropped = true; return 0; }
    const u = 1 - c.t / c.max;
    const f = R.clamp(u / 0.35, 0, 1);
    if (f >= 1) {
      v.dropped = true;
      if (R.fx.landing) R.fx.landing(e.x, e.y, r, run);
      return 0;
    }
    return DROP_H * (1 - f * f);
  }

  // ---------- residents ----------
  function drawEnemies(run, dt, t) {
    const p = run.player;
    for (let i = 0; i < run.enemies.length; i++) {
      const e = run.enemies[i];
      if (!e.alive) continue;
      const big = SIZE[e.kind] || 1;
      const r = e.r * big * (e.boss ? 1.0 : 1.3);
      const toP = Math.atan2(p.y - e.y, p.x - e.x);
      const v = visOf(e, toP);
      // The drop and its touchdown run even off screen, so the landing fires once.
      const fall = e.boss ? dropIn(run, e, v, r) : 0;
      // Hit spring: catch the rising edge of the sim's flash.
      const fl = e.flash || 0;
      if (fl > v.lastFlash + 1e-4) {
        v.hitT = 0.2;
        v.hitDir = Math.atan2(e.y - p.y, e.x - p.x);
      }
      v.lastFlash = fl;
      if (v.hitT > 0) v.hitT = Math.max(0, v.hitT - dt);
      // Draw Clerk refile destination even if the Clerk itself is off screen.
      if (e.refileTo && R.fx.refileMark && R.inView(e.refileTo.x, e.refileTo.y, e.r * 3)) {
        R.fx.refileMark(e.refileTo.x, e.refileTo.y, e.r);
      }
      if (!R.inView(e.x, e.y, r * 3)) continue;
      const vx = e.vx || 0;
      const vy = e.vy || 0;
      const speed = Math.hypot(vx, vy);
      const fixed = e.kind === 'meter';
      let want = e.kind === 'boo' || e.kind === 'bailiff' ? e.face : toP;
      if (speed > 40 && e.kind !== 'bailiff' && e.kind !== 'boo') want = Math.atan2(vy, vx);
      // The meter stays planted; only its head turns.
      if (fixed) want = v.yaw;
      // Armor blocks hits from the front the sim tracks, so show that front.
      if (e.affix === 'armored' && e.face != null) want = e.face;
      v.yaw += angDiff(want, v.yaw) * Math.min(1, dt * 10);
      resetPose(pose);
      const flying = !!FLYING[e.kind];
      if (!fixed) gait(v, speed, dt, flying ? 0.25 : 1, e.boss ? 0.7 : 1.1);
      if (speed < 25 || fixed) idle(t, e.id, e.boss ? 1.6 : 1);
      let lift = 0;
      if (flying) lift = 16 + Math.sin(t * 3 + e.id) * 5;
      const rise = fall > 0 ? 1 : e.spawnT > 0 ? R.clamp(1 - e.spawnT / 0.45, 0, 1) : 1;
      const hop = (e.hop || 0) * 130;
      lift += hop + fall;
      let sx = 1; let sy = 1;
      // Anticipation before an attack: crouch, then stretch.
      if (e.windup > 0) {
        const w = Math.min(1, e.windup * 3);
        sy = 1 - 0.14 * w;
        sx = 1 + 0.1 * w;
        pose.body.on = true;
        pose.body.rz = 0.25 * w;
        pose.arm_l.on = pose.arm_r.on = true;
        pose.arm_l.rz = pose.arm_r.rz = 2.2 * w;
      }
      if (e.hop > 0) { sy *= 1.12; sx *= 0.92; }
      if (fall > 0) { sy *= 1.14; sx *= 0.9; }
      if (e.kind === 'slime' || e.kind === 'slimelet' || e.kind === 'bean') {
        const b = Math.sin(v.ph * 1.3);
        sy *= 1 + b * 0.12;
        sx *= 1 - b * 0.06;
        lift += Math.max(0, b) * r * 0.25;
      }
      if (e.kind === 'powderkeg' && e.fuse > 0) {
        const f = Math.sin(t * (20 + (1 - e.fuse) * 30));
        sx *= 1 + f * 0.06; sy *= 1 - f * 0.05;
      }
      if (e.kind === 'boo' && e.shy) {
        sx *= 0.9; sy *= 0.86;
        pose.arm_l.on = pose.arm_r.on = true;
        pose.arm_l.rx = -1.1; pose.arm_r.rx = -1.1;
      }
      if (e.kind === 'pest') {
        pose.arm_l.on = pose.arm_r.on = true;
        pose.arm_l.rx = Math.sin(t * 24 + e.id) * 0.7;
        pose.arm_r.rx = -Math.sin(t * 24 + e.id) * 0.7;
      }
      if (fixed) {
        // Head tracks the hero. +ry turns toward the model's left.
        v.head += angDiff(-angDiff(toP, v.yaw), v.head) * Math.min(1, dt * 6);
        pose.head.on = true;
        pose.head.ry = v.head;
      }
      // The named extra parts, per docs/3D.md.
      if (e.kind === 'boss1') { pose.extra.on = true; pose.extra.ty = Math.sin(t * 4) * 0.08; }
      else if (e.kind === 'boss2') { pose.extra.on = true; pose.extra.ry = t * 2.4; }
      else if (e.kind === 'boss3') { pose.extra.on = true; pose.extra.rz = Math.sin(t * 3.5) * 0.25; }
      else if (e.kind === 'sump') {
        const rate = e.mode === 'jets' ? 9 : e.mode === 'pressure' ? 5 + (e.pressure || 0) * 10 : 1.2;
        v.needle = (v.needle + dt * rate) % TAU;
        _tq.setFromAxisAngle(DIAL, v.needle);
        _te.setFromQuaternion(_tq, 'XYZ');
        pose.extra.on = true;
        pose.extra.rx = _te.x; pose.extra.ry = _te.y; pose.extra.rz = _te.z;
      } else if (e.kind === 'wader') {
        pose.extra.on = true;
        pose.extra.rz = Math.sin(t * 5 + e.id) * (e.submerged ? 0.18 : 0.08);
      }
      if (e.stun > 0) {
        pose.body.on = true;
        pose.body.rx = Math.sin(t * 9 + e.id) * 0.2;
        pose.head.on = true;
        pose.head.ry = t * 6;
      }
      // Knockback: squash and tip away from the blow, then spring back.
      let tilt = null;
      const spring = hitSpring(v);
      if (spring !== 0) {
        const k = e.boss ? 0.4 : 1;
        sx *= 1 + 0.22 * spring * k;
        sy *= 1 - 0.2 * spring * k;
        tilt = tiltToward(v.hitDir, v.yaw, 0.35 * spring * k, _tilt);
      }
      const proto = R.protos.get(e.kind, { outline: OUT_CHAR, cap: e.boss ? 2 : 32 });
      // A submerged wader sinks so only its cattail shows above the water.
      if (e.submerged) {
        R.fx.ripple(e.x, e.y, r, t);
        // The splash lands 0.6 s after it starts rising, over 58 units.
        if (e.mode === 'rising') R.fx.dangerZone(e.x, e.y, 58, R.clamp(1 - (e.aiT || 0) / 0.6, 0, 1));
        if (e.kind === 'wader') {
          let sink = -r * 2.35;
          if (e.mode === 'rising') sink *= R.clamp((e.aiT || 0) / 0.6, 0, 1);
          proto.push(rootMatrix(e.x, sink, e.y, v.yaw, r, r, r), pose, null, 0);
        }
        continue;
      }
      let y = lift + R.groundAt(e.x, e.y);
      if (rise < 1) {
        y -= (1 - rise) * r * 2.6;
        R.fx.dirt(e.x, e.y, r, rise);
      }
      // Bosses take hits constantly, so their flash stays a tint, not a whiteout.
      const flash = fl > 0 ? Math.min(1, fl * 10) * (e.boss ? 0.45 : 1) : 0;
      _c.setRGB(1, 1, 1);
      if (e.elite || e.affix) {
        _c.setRGB(1.08, 1.0, 1.0);
        sx *= 1.12; sy *= 1.12;
      }
      if (e.windup > 0 && e.kind !== 'bailiff') {
        const pulse = 0.5 + 0.5 * Math.sin(t * 30);
        _c.setRGB(1 + pulse * 0.6, 1 - pulse * 0.25, 1 - pulse * 0.3);
      }
      if (e.kind === 'boo' && e.shy) _c.setRGB(0.65, 0.78, 0.95);
      if (e.burn > 0) _c.lerp(_c2.setRGB(1.4, 0.8, 0.5), 0.35);
      proto.push(rootMatrix(e.x, y, e.y, v.yaw, r * sx, r * sy, r * sx, tilt), pose, _c, flash);
      R.fx.blobShadow(e.x, e.y, fall > 0 ? r * 1.6 : r, lift);
      if (fall > 0) R.fx.dangerZone(e.x, e.y, r * 1.8, 1 - fall / DROP_H, true);
      if (e.boss && e.phase > 1) R.fx.bossAura(e, r, t);
      if (e.elite || e.affix) R.fx.eliteRing(e, r, t);
      if (e.affix === 'armored' && R.fx.armorArc) R.fx.armorArc(e, r);
      if (e.kind === 'powderkeg' && e.fuse > 0) {
        R.fx.dangerZone(e.x, e.y, 112, R.clamp(1 - e.fuse / 1.15, 0, 1));
      }
      if (e.kind === 'meter' && R.fx.meterPips) R.fx.meterPips(e);
      // Attack lanes: the sim's locked lane when it has one, else the old tells.
      const L = e.dashLane;
      if (L && L.len > 0) R.fx.lane(L.x, L.y, L.ang || 0, L.len, L.half || e.r, 1, L.u == null ? 1 : 0.25 + 0.75 * L.u);
      else {
        if (e.mode === 'tell') R.fx.lane(e.x, e.y, Math.atan2(e.dy || 0, e.dx == null ? 1 : e.dx), 280, 15, 1);
        if (e.mode === 'brace') R.fx.lane(e.x, e.y, e.face || 0, 150, 17, 0.9);
      }
      if (e.kind === 'powderkeg') R.emit(e.x, 40, e.y, 0xffa040, e.fuse > 0 ? 1.4 : 0.35, 160);
      if (e.boss) R.emit(e.x, r * 3, e.y, e.phase > 2 ? 0xff4030 : 0xc86bff, 0.9 + (e.phase > 1 ? 0.6 : 0), 420);
    }
  }

  // ---------- death pops ----------
  // A short white ghost of the resident that swells, tumbles away from the hit
  // and shrinks to nothing: 1 -> 1.32 -> 0 over 0.16 s.
  function drawDeathPops(dt) {
    const pops = R.deathPops;
    if (!pops || !pops.length) return;
    for (let i = pops.length - 1; i >= 0; i--) {
      const d = pops[i];
      d.life -= dt;
      if (d.life <= 0) { pops.splice(i, 1); continue; }
      if (!R.inView(d.x, d.z, 60)) continue;
      const u = 1 - d.life / d.max;
      const s = u < 0.35 ? 1 + 0.32 * (u / 0.35) : 1.32 * (1 - Math.pow((u - 0.35) / 0.65, 1.6));
      const r = d.r * (SIZE[d.kind] || 1) * (BOSS[d.kind] ? 1 : 1.3);
      const dir = d.dir || 0;
      const x = d.x + Math.cos(dir) * u * r * 0.8;
      const z = d.z + Math.sin(dir) * u * r * 0.8;
      const y = Math.sin(u * Math.PI) * r * 0.6 + (FLYING[d.kind] ? 16 : 0);
      resetPose(pose);
      tiltToward(dir, d.yaw, u * 1.6, _tilt);
      const proto = R.protos.get(d.kind, { outline: OUT_CHAR, cap: BOSS[d.kind] ? 2 : 32 });
      proto.push(rootMatrix(x, y, z, d.yaw + u * 1.2, r * s, r * s, r * s, _tilt), pose, null, 1);
    }
  }

  function drawAllies(run, dt, t) {
    const proto = R.protos.get('pal', { outline: OUT_CHAR, cap: 16 });
    for (let i = 0; i < run.allies.length; i++) {
      const a = run.allies[i];
      if (!R.inView(a.x, a.y, 40)) continue;
      resetPose(pose);
      const v = visOf(a, 0);
      const dx = a.x - v.lx; const dy = a.y - v.ly;
      v.lx = a.x; v.ly = a.y;
      if (dx * dx + dy * dy > 0.01) v.yaw = Math.atan2(dy, dx);
      idle(t, i, 1.5);
      const hopY = Math.abs(Math.sin(t * 8 + i)) * 6;
      _c.set(a.color || '#8dff9a');
      proto.push(rootMatrix(a.x, hopY, a.y, v.yaw, 9, 9, 9), pose, _c, 0);
      R.fx.blobShadow(a.x, a.y, 8, hopY);
    }
    if (run.decoy && run.decoy.life > 0) {
      const box = R.protos.get('box', { outline: OUT_CHAR, cap: 4 });
      resetPose(pose);
      box.push(rootMatrix(run.decoy.x, 0, run.decoy.y, 0.3, 17, 17, 17), pose, null, 0);
    }
  }

  // ---------- pickups ----------
  function drawPickups(run, dt, t) {
    const xp = R.protos.get('xp', { cap: 64, shadow: false });
    const bell = R.protos.get('bell', { outline: OUT_PROP, cap: 64 });
    const heart = R.protos.get('heart', { outline: OUT_PROP, cap: 8 });
    const boost = R.protos.get('boost', { outline: OUT_PROP, cap: 8 });
    const orb = R.protos.get('orb', { cap: 4 });
    resetPose(pose);
    for (let i = 0; i < run.pickups.length; i++) {
      const p = run.pickups[i];
      if (!p.alive || !R.inView(p.x, p.y, 30)) continue;
      const bob = Math.sin(t * 4 + i * 0.7) * 2.5;
      const spin = t * 2.2 + i;
      if (p.kind === 'xp') {
        xp.push(rootMatrix(p.x, 3 + bob, p.y, spin, 6, 6, 6), pose, null, 0);
      } else if (p.kind === 'bell') {
        if (p.ring && p.life < 1 && Math.floor(p.life * 12) % 2) continue;
        bell.push(rootMatrix(p.x, 2 + bob, p.y, spin, 7, 7, 7), pose, null, 0);
      } else if (p.kind === 'heart') {
        heart.push(rootMatrix(p.x, 3 + bob, p.y, spin, 9, 9, 9), pose, null, 0);
      } else if (p.kind === 'mushroom') {
        boost.push(rootMatrix(p.x, 1 + bob, p.y, spin, 10, 10, 10), pose, null, 0);
      } else {
        orb.push(rootMatrix(p.x, 3 + bob, p.y, spin, 10, 10, 10), pose, null, 0);
        R.emit(p.x, 30, p.y, 0xc86bff, 0.8, 160);
      }
    }
  }

  // ---------- props ----------
  function treeKind(x, y) {
    const b = R.Sim().biomeAt(x, y);
    if (b === 'ice') return 'tree_ice';
    if (b === 'lava') return 'tree_lava';
    if (b === 'village') return 'tree_village';
    if (b === 'marsh') return R.hasModel('tree_marsh') ? 'tree_marsh' : 'tree_grass';
    return 'tree_grass';
  }

  function drawProps(run, dt, t) {
    const n = R.state.nightK;
    for (let i = 0; i < run.props.length; i++) {
      const pr = run.props[i];
      if (pr.kind === 'kart') continue;
      const span = pr.r || pr.hw || 40;
      if (!R.inView(pr.x, pr.y, span * 3)) continue;
      resetPose(pose);
      if (pr.kind === 'tree') {
        const k = treeKind(pr.x, pr.y);
        const proto = R.protos.get(k, { outline: OUT_PROP, cap: 8, sway: true, cutout: true });
        const s = pr.r * 1.25;
        proto.push(rootMatrix(pr.x, 0, pr.y, (pr.x * 0.37) % TAU, s, s * 1.15, s), pose, null, 0);
      } else if (pr.kind === 'block') {
        const hop = Math.sin(Math.min(1, pr.bounce || 0) * Math.PI) * 14;
        const proto = R.protos.get('block', { outline: OUT_PROP, cap: 8 });
        if (pr.cd > 0) _c.setRGB(0.55, 0.57, 0.6); else _c.setRGB(1, 1, 1);
        const sq = 1 + Math.sin(Math.min(1, pr.bounce || 0) * Math.PI) * 0.1;
        proto.push(rootMatrix(pr.x, hop, pr.y, 0, pr.hw / sq, pr.hw * sq * 0.9, pr.hh / sq), pose, _c, pr.bounce > 0.7 ? 0.4 : 0);
      } else if (pr.kind === 'house') {
        const proto = R.protos.get('house', { outline: OUT_PROP * 0.5, cap: 4, cutout: true });
        _c.setRGB(1, 1, 1);
        proto.push(rootMatrix(pr.x, 0, pr.y, Math.PI / 2, pr.hh * 1.05, (pr.hw + pr.hh) * 0.62, pr.hw * 1.05), pose, _c, 0);
        if (n > 0.15) R.emit(pr.x, 50, pr.y + pr.hh + 20, 0xffc070, 1.6 * n, 260);
      } else if (pr.kind === 'bonfire') {
        const proto = R.protos.get('bonfire', { outline: OUT_PROP, cap: 2 });
        pose.extra.on = true;
        const f = Math.sin(t * 13) * 0.08 + Math.sin(t * 7.3) * 0.06;
        pose.extra.sy = 1 + f;
        pose.extra.sx = pose.extra.sz = 1 - f * 0.5;
        pose.extra.ry = t * 0.8;
        proto.push(rootMatrix(pr.x, 0, pr.y, 0, pr.r * 1.4, pr.r * 1.4, pr.r * 1.4), pose, null, 0);
        R.emit(pr.x, 45, pr.y, 0xff9a40, 2.2 + Math.sin(t * 11) * 0.3 + n * 1.4, 420);
        R.fx.fire(pr.x, pr.y, pr.r, dt);
      } else if (pr.kind === 'pipe') {
        const proto = R.protos.get('pipe', { outline: OUT_PROP, cap: 4 });
        proto.push(rootMatrix(pr.x, 0, pr.y, 0, 26, 26, 26), pose, null, 0);
      } else if (pr.kind === 'sign') {
        const proto = R.protos.get('sign', { outline: OUT_PROP, cap: 2, cutout: true });
        proto.push(rootMatrix(pr.x, 0, pr.y, Math.PI / 2, 22, 22, 22), pose, null, 0);
      } else if (pr.kind === 'merchant') {
        const proto = R.protos.get('merchant', { outline: OUT_CHAR, cap: 2 });
        idle(t, 3, 1.4);
        const near = run.nearShop && !run.shopLock;
        if (near) pose.head.ry = Math.sin(t * 2) * 0.3;
        // The lantern swings gently on its hook.
        pose.extra.on = true;
        pose.extra.rz = Math.sin(t * 2.2) * 0.14;
        const yaw = Math.atan2(run.player.y - pr.y, run.player.x - pr.x);
        proto.push(rootMatrix(pr.x, 0, pr.y, yaw, pr.r * 1.2, pr.r * 1.2, pr.r * 1.2), pose, null, near ? 0.12 + Math.sin(t * 6) * 0.08 : 0);
        R.emit(pr.x, 50, pr.y, 0xffc060, 0.6 + n * 1.2, 220);
      }
    }
    // The spare kart.
    if (!run.player.riding && run.kart && R.inView(run.kart.x, run.kart.y, 60)) {
      resetPose(pose);
      const kart = R.protos.get('kart', { outline: OUT_CHAR, cap: 2 });
      kart.push(rootMatrix(run.kart.x, 0, run.kart.y, run.kart.angle || 0, 18, 18, 18), pose, null, 0);
    }
  }

  function drawWalls(run) {
    const proto = R.protos.get('wall', { outline: OUT_PROP, cap: 8 });
    resetPose(pose);
    for (let i = 0; i < run.walls.length; i++) {
      const w = run.walls[i];
      if (!w.alive) continue;
      proto.push(rootMatrix(w.x, 0, w.y, 0, w.hw, 26, w.hh), pose, null, 0);
    }
  }

  function drawGooseAndShells(run, dt, t) {
    const g = run.goose;
    if (g) {
      const proto = R.protos.get('goose', { outline: OUT_CHAR, cap: 2 });
      resetPose(pose);
      const v = visOf(g, 0);
      gait(v, Math.hypot(g.vx, g.vy), dt, 1, 2.2);
      pose.head.on = true;
      pose.head.rz = -0.5 + Math.sin(t * 18) * 0.15;
      proto.push(rootMatrix(g.x, 0, g.y, Math.atan2(g.vy, g.vx), 15, 15, 15), pose, null, 0);
    }
    const S = R.Sim();
    const n = S.shellCount(run.player);
    if (n > 0 && run.mode !== 'title') {
      const red = !!run.player.up.redshell;
      const proto = R.protos.get('washer', { outline: OUT_PROP, cap: 8 });
      resetPose(pose);
      if (red) _c.setRGB(2.2, 0.8, 0.45); else _c.setRGB(1, 1, 1);
      for (let i = 0; i < n; i++) {
        const pos = S.shellPos(run, i, n);
        proto.push(rootMatrix(pos.x, 14, pos.y, t * 8 + i, 9, 9, 9), pose, _c, 0);
        if (red) R.emit(pos.x, 20, pos.y, 0xff6a30, 0.4, 100);
      }
    }
  }

  function drawVehicles(run, dt, t) {
    const tr = run.train;
    if (tr && !(tr.warn > 0)) {
      const proto = R.protos.get('train', { outline: OUT_PROP, cap: 8 });
      resetPose(pose);
      for (let i = 0; i < 4; i++) {
        const x = tr.x + i * 120 + 54;
        _c.setRGB(1, 1, 1);
        if (i === 0) _c.setRGB(1.0, 0.85, 0.3);
        proto.push(rootMatrix(x, 0, tr.y, 0, 54, 42, 40), pose, _c, 0);
      }
      R.emit(tr.x, 40, tr.y, 0xfff0c0, 2, 300);
    }
    if (run.mode === 'title' || run.mode === 'drop') {
      const y = run.mode === 'title' ? 760 : run.player.y - 280;
      const x = run.mode === 'title' ? run.busX + 75 : run.player.x + 255 - (1.65 - run.dropT) * 220;
      const proto = R.protos.get('bus', { outline: OUT_PROP, cap: 2, cutout: true });
      resetPose(pose);
      pose.body.on = true;
      pose.body.rx = Math.sin(t * 1.3) * 0.05;
      // The balloons bob on their strings.
      pose.extra.on = true;
      pose.extra.ty = Math.sin(t * 2.6) * 0.1;
      proto.push(rootMatrix(x, 260 + Math.sin(t * 1.7) * 10, y + 120, 0, 75, 75, 75), pose, null, 0);
    }
    const s = run.supply;
    if (s) {
      const crate = R.protos.get('supply', { outline: OUT_PROP, cap: 2 });
      const falling = s.phase === 'fall';
      const air = falling ? Math.max(0, s.land - s.y) * 1.6 : 0;
      const gy = falling ? s.land : s.y;
      resetPose(pose);
      // The model's own parachute rides down with it and is packed away on landing.
      pose.extra.on = true;
      if (falling) pose.extra.rz = Math.sin(t * 1.4) * 0.08;
      else pose.extra.sx = pose.extra.sy = pose.extra.sz = 0;
      crate.push(rootMatrix(s.x, air, gy, 0.4, 15, 15, 15), pose, null, 0);
      if (falling && !R.hasModel('supply')) {
        resetPose(pose);
        const chute = R.protos.get('chute', { cap: 2 });
        chute.push(rootMatrix(s.x, air + 70, s.land, Math.sin(t) * 0.2, 34, 26, 34), pose, null, 0);
      }
      R.fx.blobShadow(s.x, gy, 16, air);
    }
    const m = run.meeting;
    if (m) {
      const proto = R.protos.get('button', { outline: OUT_PROP, cap: 2 });
      resetPose(pose);
      const pulse = 1 + Math.sin(t * 8) * 0.06;
      proto.push(rootMatrix(m.x, 0, m.y, 0, 20 * pulse, 20, 20 * pulse), pose, null, 0.15 + Math.sin(t * 8) * 0.15);
      R.emit(m.x, 30, m.y, 0xff3020, 1.2, 200);
    }
  }

  // ---------- frame ----------
  function update(run, dt, state) {
    const t = run.mode === 'title' ? state.time : run.time;
    R.protos.each(function (p) { if (!p.opts.static) p.begin(); });
    // Kills from this frame turn into pop ghosts before the residents draw.
    if (R.fx && R.fx.collectPops) R.fx.collectPops(run);
    drawProps(run, dt, t);
    drawWalls(run);
    drawPickups(run, dt, t);
    drawAllies(run, dt, t);
    drawEnemies(run, dt, t);
    drawDeathPops(dt);
    drawPlayer(run, dt, t);
    drawGooseAndShells(run, dt, t);
    drawVehicles(run, dt, t);
  }

  function build(s) {
    scene = s;
    R.protos.setScene(s);
  }

  R.actors = {
    build: build,
    update: update,
    // Called after R.fx.update, which queues projectiles into the same protos.
    finish: function () { R.protos.each(function (p) { if (!p.opts.static) p.end(); }); },
    loadModels: function (done) { R.loadModels(done); },
  };
})(typeof self !== 'undefined' ? self : this);
