// Effects: particles, ground decals (warnings, rings, shadows, light pools),
// projectiles, the storm wall, beams and streaks, the swing ribbon, ambient
// life and grass on the GPU, and the 2D overlay drawn on top.
(function (root) {
  'use strict';

  const R = root.R3D = root.R3D || {};
  const T = root.THREE;
  const TAU = Math.PI * 2;
  const rnd = function () { return R.rnd(); };

  let scene = null;
  let st = null;
  R.deathPops = R.deathPops || [];

  // ---------- particles ----------
  // Two point clouds: normal blending (dust, smoke, chunks) and additive (sparks, embers, magic).
  // Shapes: 0 soft dot, 1 puff, 2 plus sparkle, 3 inked chunk, 4 four-point starburst.
  function PointSystem(cap, additive) {
    this.cap = cap;
    this.n = 0;
    this.px = new Float32Array(cap); this.py = new Float32Array(cap); this.pz = new Float32Array(cap);
    this.vx = new Float32Array(cap); this.vy = new Float32Array(cap); this.vz = new Float32Array(cap);
    this.life = new Float32Array(cap); this.max = new Float32Array(cap);
    this.size = new Float32Array(cap); this.grow = new Float32Array(cap);
    this.g = new Float32Array(cap); this.drag = new Float32Array(cap);
    this.r = new Float32Array(cap); this.gg = new Float32Array(cap); this.b = new Float32Array(cap);
    this.shape = new Float32Array(cap); this.bounce = new Float32Array(cap);
    const geo = new T.BufferGeometry();
    this.aPos = new T.BufferAttribute(new Float32Array(cap * 3), 3).setUsage(T.DynamicDrawUsage);
    this.aCol = new T.BufferAttribute(new Float32Array(cap * 4), 4).setUsage(T.DynamicDrawUsage);
    this.aSize = new T.BufferAttribute(new Float32Array(cap), 1).setUsage(T.DynamicDrawUsage);
    this.aShape = new T.BufferAttribute(new Float32Array(cap), 1).setUsage(T.DynamicDrawUsage);
    geo.setAttribute('position', this.aPos);
    geo.setAttribute('aCol', this.aCol);
    geo.setAttribute('aSize', this.aSize);
    geo.setAttribute('aShape', this.aShape);
    geo.setDrawRange(0, 0);
    const mat = new T.ShaderMaterial({
      uniforms: { uScale: { value: 400 } },
      vertexShader: [
        'attribute vec4 aCol; attribute float aSize; attribute float aShape;',
        'uniform float uScale; varying vec4 vCol; varying float vShape;',
        'void main(){ vCol = aCol; vShape = aShape;',
        '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
        '  gl_PointSize = max(1.0, aSize * uScale / -mv.z);',
        '  gl_Position = projectionMatrix * mv; }',
      ].join('\n'),
      fragmentShader: [
        'varying vec4 vCol; varying float vShape;',
        'void main(){ vec2 p = gl_PointCoord * 2.0 - 1.0; float r = length(p); float a; vec3 c = vCol.rgb;',
        '  if (vShape < 0.5) { a = 1.0 - smoothstep(0.55, 1.0, r); }',
        '  else if (vShape < 1.5) { a = (1.0 - smoothstep(0.2, 1.0, r)) * 0.85; }',
        '  else if (vShape < 2.5) { float cr = min(abs(p.x), abs(p.y)); a = (1.0 - smoothstep(0.18, 0.32, cr)) * (1.0 - smoothstep(0.8, 1.0, r)); }',
        '  else if (vShape < 3.5) { float m = max(abs(p.x), abs(p.y)); a = step(m, 0.8); if (m > 0.62 && a > 0.0) { gl_FragColor = vec4(vec3(0.11, 0.07, 0.12), vCol.a); return; } }',
        '  else { vec2 q = abs(p); float s = sqrt(q.x) + sqrt(q.y);',
        '    a = 1.0 - smoothstep(0.86, 1.0, s);',
        '    float core = 1.0 - smoothstep(0.0, 0.32, r);',
        '    a = max(a, core); c = mix(c, vec3(2.2, 2.1, 1.9), core); }',
        '  if (a <= 0.01) discard;',
        '  gl_FragColor = vec4(c, vCol.a * a); }',
      ].join('\n'),
      transparent: true,
      depthWrite: false,
      blending: additive ? T.AdditiveBlending : T.NormalBlending,
    });
    this.points = new T.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 12 : 11;
    this.mat = mat;
  }
  const _col = new T.Color();
  PointSystem.prototype.add = function (x, y, z, vx, vy, vz, life, size, color, shape, grav, drag, grow, bounce) {
    if (this.n >= this.cap) return;
    const i = this.n++;
    this.px[i] = x; this.py[i] = y; this.pz[i] = z;
    this.vx[i] = vx; this.vy[i] = vy; this.vz[i] = vz;
    this.life[i] = life; this.max[i] = life;
    this.size[i] = size; this.grow[i] = grow || 0;
    this.g[i] = grav || 0; this.drag[i] = drag == null ? 2 : drag;
    _col.set(color);
    this.r[i] = _col.r; this.gg[i] = _col.g; this.b[i] = _col.b;
    this.shape[i] = shape || 0;
    this.bounce[i] = bounce || 0;
  };
  function upload(attr, count) {
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, count);
    attr.needsUpdate = true;
  }
  PointSystem.prototype.step = function (dt, boost) {
    const pos = this.aPos.array; const col = this.aCol.array; const sz = this.aSize.array; const sh = this.aShape.array;
    let n = this.n;
    for (let i = 0; i < n; i++) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        n--;
        if (i !== n) this.move(n, i);
        i--;
        continue;
      }
      const k = Math.exp(-this.drag[i] * dt);
      this.vx[i] *= k; this.vz[i] *= k;
      this.vy[i] = this.vy[i] * k - this.g[i] * dt;
      this.px[i] += this.vx[i] * dt;
      this.py[i] += this.vy[i] * dt;
      this.pz[i] += this.vz[i] * dt;
      if (this.py[i] < 1 && this.bounce[i] > 0) {
        this.py[i] = 1;
        this.vy[i] = -this.vy[i] * this.bounce[i];
        this.vx[i] *= 0.6; this.vz[i] *= 0.6;
      }
      const u = this.life[i] / this.max[i];
      pos[i * 3] = this.px[i]; pos[i * 3 + 1] = this.py[i]; pos[i * 3 + 2] = this.pz[i];
      col[i * 4] = this.r[i] * boost; col[i * 4 + 1] = this.gg[i] * boost; col[i * 4 + 2] = this.b[i] * boost;
      col[i * 4 + 3] = Math.min(1, u * 2.2);
      sz[i] = this.size[i] * (1 + this.grow[i] * (1 - u));
      sh[i] = this.shape[i];
    }
    this.n = n;
    this.points.geometry.setDrawRange(0, n);
    if (n > 0) {
      upload(this.aPos, n * 3); upload(this.aCol, n * 4); upload(this.aSize, n); upload(this.aShape, n);
    }
  };
  // Swap-remove: copy the last live particle into the freed slot.
  PointSystem.prototype.move = function (from, to) {
    this.px[to] = this.px[from]; this.py[to] = this.py[from]; this.pz[to] = this.pz[from];
    this.vx[to] = this.vx[from]; this.vy[to] = this.vy[from]; this.vz[to] = this.vz[from];
    this.life[to] = this.life[from]; this.max[to] = this.max[from];
    this.size[to] = this.size[from]; this.grow[to] = this.grow[from];
    this.g[to] = this.g[from]; this.drag[to] = this.drag[from];
    this.r[to] = this.r[from]; this.gg[to] = this.gg[from]; this.b[to] = this.b[from];
    this.shape[to] = this.shape[from]; this.bounce[to] = this.bounce[from];
  };

  let soft = null;
  let glow = null;

  // Burst helpers in sim coordinates (x, y on the ground; h is height).
  function spray(sys, x, y, h, n, sp, life, size, color, shape, grav, up, bounce) {
    for (let i = 0; i < n; i++) {
      const a = rnd() * TAU;
      const s = sp * (0.35 + rnd() * 0.85);
      sys.add(x, h, y, Math.cos(a) * s, (up || 0) * (0.5 + rnd()), Math.sin(a) * s,
        life * (0.6 + rnd() * 0.7), size * (0.7 + rnd() * 0.6), color, shape, grav, 2.2, 0.4, bounce);
    }
  }

  // ---------- ground decals ----------
  // Instanced quads lying on the ground with a shader that draws warning zones,
  // expanding rings, soft shadows, auras, slashes and light pools. Three layers
  // with their own budgets: telegraphs can never be crowded out by shadows,
  // and light pools blend additively under everything else.
  const M = { ZONE: 0, RECT: 1, RING: 2, SHADOW: 3, AURA: 4, ARC: 5, SECTOR: 6, DISC: 7, RIPPLE: 8, LIGHT: 9 };
  const DECAL_FRAG = [
    'uniform float uTime; varying float vMode; varying vec4 vP; varying vec4 vCol; varying vec2 vQ; varying vec2 vScale;',
    'void main(){',
    '  vec2 p = vQ; float r = length(p); float a = 0.0; vec3 c = vCol.rgb; float m = vMode;',
    '  float px = 2.0 / max(vScale.x, 1.0);',
    '  if (m < 0.5) {',
    // warning circle: filling disc, two rings closing on the fill front, a sharp
    // dashed rim with a whole number of dashes (no seam), cracks for slams and a
    // white snap just before it lands
    '    if (r > 1.0) discard;',
    '    float u = vP.x;',
    '    float rimW = max(0.05, px * 6.0);',
    '    float rim = smoothstep(1.0 - rimW - px * 1.5, 1.0 - rimW, r) * (1.0 - smoothstep(1.0 - px * 1.5, 1.0, r));',
    '    float nd = max(6.0, floor(vScale.x * 6.2831853 / 38.0));',
    '    float ang = atan(p.y, p.x) / 6.2831853;',
    '    float dash = step(0.42, fract(ang * nd - uTime * 1.2));',
    '    float fillA = (1.0 - smoothstep(u - px * 2.0, u, r)) * (0.22 + 0.38 * u);',
    '    float edge = smoothstep(u - 0.06, u, r) * (1.0 - smoothstep(u, u + 0.02, r)) * 0.9;',
    '    float cl = 0.0;',
    '    float cw = max(0.018, px * 2.5);',
    '    for (int k = 0; k < 2; k++) {',
    '      float f = fract(uTime * 1.4 + float(k) * 0.5);',
    '      float rr = mix(1.0, u, f);',
    '      cl += smoothstep(rr - cw, rr, r) * (1.0 - smoothstep(rr, rr + cw, r)) * (1.0 - f) * (0.35 + 0.65 * u);',
    '    }',
    '    a = max(0.1, fillA) + edge + cl * 0.6;',
    '    if (vP.z > 0.5) {',
    '      c = mix(c, vec3(0.12, 0.07, 0.14), 0.6);',
    '      float cr = 0.0;',
    '      for (int k = 0; k < 6; k++) {',
    '        float th = float(k) * 1.0471976 + 0.4 + float(k) * float(k) * 0.13;',
    '        vec2 d = vec2(cos(th), sin(th));',
    '        float along = dot(p, d);',
    '        float side = dot(p, vec2(-d.y, d.x)) + sin(along * 23.0 + float(k) * 3.1) * 0.035 * along;',
    '        cr = max(cr, (1.0 - smoothstep(px * 1.2, px * 3.0, abs(side))) * step(0.06, along) * step(along, u * 1.02));',
    '      }',
    '      a = max(a, cr * 0.95);',
    '      c = mix(c, vec3(0.04, 0.02, 0.04), cr);',
    '    }',
    '    a = max(a, rim * mix(0.6, 1.0, dash));',
    '    c = mix(c, c * 1.8, rim * dash);',
    '    float snap = step(0.94, u);',
    '    c = mix(c, vec3(1.9, 1.85, 1.8), snap * (0.55 + 0.45 * rim));',
    '    a = mix(a, max(a, 0.75), snap);',
    '    a *= vCol.a;',
    '  } else if (m < 1.5) {',
    // warning strip, with hazard stripes for tape
    '    vec2 d = abs(p);',
    '    float u = vP.x;',
    '    a = 0.12 + 0.25 * u;',
    '    float edge = max(smoothstep(1.0 - px * 6.0, 1.0, d.x), smoothstep(1.0 - (2.0 / max(vScale.y, 1.0)) * 6.0, 1.0, d.y));',
    '    if (vP.z > 0.5) { float s = step(0.5, fract((p.x * vScale.x + p.y * vScale.y) / 34.0 - uTime * 0.5)); c = mix(c, vec3(1.0, 0.97, 0.92), s * (0.35 + u * 0.5)); a += s * 0.2 * u; }',
    '    a = max(a, edge * 0.9) * vCol.a;',
    '  } else if (m < 2.5) {',
    // expanding ring
    '    float w = vP.y;',
    '    a = smoothstep(1.0 - w, 1.0 - w * 0.5, r) * (1.0 - smoothstep(1.0 - w * 0.25, 1.0, r));',
    '    a *= vCol.a;',
    '  } else if (m < 3.5) {',
    // soft contact shadow
    '    a = (1.0 - smoothstep(0.2, 1.0, r)) * vCol.a;',
    '  } else if (m < 4.5) {',
    // pulsing boss aura
    '    float k = fract(uTime * 1.2 + vP.x);',
    '    float rr = 0.5 + k * 0.5;',
    '    a = (smoothstep(rr - 0.08, rr, r) * (1.0 - smoothstep(rr, rr + 0.04, r))) * (1.0 - k) * vCol.a;',
    '    a += (1.0 - smoothstep(0.3, 0.55, r)) * 0.18 * vCol.a;',
    '  } else if (m < 5.5) {',
    // crescent slash in front of the hero; vP.z flips the sweep
    '    float ang = atan(p.y, p.x) * (vP.z < 0.0 ? -1.0 : 1.0);',
    '    float span = vP.y;',
    '    float head = vP.x;',
    '    float t = clamp((ang + span) / (2.0 * span), 0.0, 1.0);',
    '    float inArc = step(abs(ang), span) * step(t, head) * smoothstep(head - 0.55, head, t);',
    '    float band = smoothstep(0.55, 0.75, r) * (1.0 - smoothstep(0.92, 1.0, r));',
    '    a = inArc * band * vCol.a;',
    '    c = mix(c, vec3(1.6), smoothstep(0.75, 0.9, r) * (1.0 - smoothstep(0.9, 0.98, r)));',
    '  } else if (m < 6.5) {',
    // inhale cone
    '    float ang = atan(p.y, p.x);',
    '    a = step(abs(ang), vP.y) * (1.0 - smoothstep(0.85, 1.0, r)) * (0.4 + 0.6 * step(0.5, fract(r * 5.0 + uTime * 6.0))) * vCol.a;',
    '  } else if (m < 7.5) {',
    // glowing disc
    '    a = (1.0 - smoothstep(0.0, 1.0, r)) * vCol.a;',
    '  } else if (m < 8.5) {',
    // ripples on water
    '    float k = fract(uTime * 1.5 + vP.x);',
    '    a = smoothstep(k - 0.1, k, r) * (1.0 - smoothstep(k, k + 0.06, r)) * (1.0 - k) * vCol.a;',
    '  } else {',
    // warm light pool: a soft falloff with a brighter heart
    '    if (r > 1.0) discard;',
    '    float f = 1.0 - r;',
    '    a = (f * f * 0.75 + pow(f, 6.0) * 0.5) * vCol.a;',
    '  }',
    '  if (a <= 0.003) discard;',
    '  gl_FragColor = vec4(c, a);',
    '}',
  ].join('\n');
  const DECAL_VERT = [
    'attribute float aMode; attribute vec4 aP; attribute vec4 aCol;',
    'varying float vMode; varying vec4 vP; varying vec4 vCol; varying vec2 vQ; varying vec2 vScale;',
    'void main(){ vMode = aMode; vP = aP; vCol = aCol; vQ = position.xz;',
    '  vScale = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[2].xyz));',
    '  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
  ].join('\n');

  function DecalLayer(cap, additive, order) {
    const geo = new T.PlaneGeometry(2, 2);
    geo.rotateX(-Math.PI / 2);
    this.cap = cap;
    this.n = 0;
    this.mode = new T.InstancedBufferAttribute(new Float32Array(cap), 1).setUsage(T.DynamicDrawUsage);
    this.p = new T.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(T.DynamicDrawUsage);
    this.col = new T.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(T.DynamicDrawUsage);
    geo.setAttribute('aMode', this.mode);
    geo.setAttribute('aP', this.p);
    geo.setAttribute('aCol', this.col);
    const mat = new T.ShaderMaterial({
      uniforms: { uTime: R.uniforms.uTime },
      vertexShader: DECAL_VERT,
      fragmentShader: DECAL_FRAG,
      transparent: true,
      depthWrite: false,
      blending: additive ? T.AdditiveBlending : T.NormalBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    });
    this.mesh = new T.InstancedMesh(geo, mat, cap);
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    this.mesh.count = 0;
    scene.add(this.mesh);
  }
  DecalLayer.prototype.end = function () {
    const n = this.n;
    this.mesh.count = n;
    if (n > 0) {
      upload(this.mesh.instanceMatrix, n * 16);
      upload(this.mode, n); upload(this.p, n * 4); upload(this.col, n * 4);
    }
  };

  let base = null;
  let tele = null;
  let pools = null;
  function layerFor(mode) {
    if (mode === M.ZONE || mode === M.RECT) return tele;
    if (mode === M.LIGHT) return pools;
    return base;
  }

  const _dm = new T.Matrix4();
  const _dq = new T.Quaternion();
  const _dp = new T.Vector3();
  const _ds = new T.Vector3();
  const _up = new T.Vector3(0, 1, 0);
  const _dc = new T.Color();
  // Lava pads stand about 8 units tall, so a decal that touches one sits on its top.
  // Shadows only lift when their centre is on the pad.
  let lavaPads = null;
  function padLift(mode, x, y, sx, sz) {
    if (!lavaPads) lavaPads = (R.Sim() && R.Sim().LAVA_PADS) || [];
    // Wide rectangular strips (train, red tape, dragon, row) span across biomes and stay grounded.
    if (mode === M.RECT && Math.max(sx, sz) > 120) return 0;
    const reach = mode === M.SHADOW ? 0 : Math.min(80, Math.max(sx, sz));
    for (let k = 0; k < lavaPads.length; k++) {
      const p = lavaPads[k];
      const d = p.r + reach;
      const dx = x - p.x; const dy = y - p.y;
      if (dx * dx + dy * dy < d * d) return 7.6;
    }
    return 0;
  }
  // Returns the slot written, or -1 when the layer is full.
  function addDecal(mode, x, y, h, sx, sz, rot, p0, p1, p2, p3, color, alpha) {
    const L = layerFor(mode);
    if (!L || L.n >= L.cap) return -1;
    if (h < 7) h += padLift(mode, x, y, sx, sz);
    const i = L.n++;
    _dp.set(x, h, y);
    _dq.setFromAxisAngle(_up, -(rot || 0));
    _ds.set(sx, 1, sz);
    _dm.compose(_dp, _dq, _ds);
    _dm.toArray(L.mesh.instanceMatrix.array, i * 16);
    L.mode.array[i] = mode;
    const pa = L.p.array;
    pa[i * 4] = p0 || 0; pa[i * 4 + 1] = p1 || 0; pa[i * 4 + 2] = p2 || 0; pa[i * 4 + 3] = p3 || 0;
    _dc.set(color);
    const ca = L.col.array;
    ca[i * 4] = _dc.r; ca[i * 4 + 1] = _dc.g; ca[i * 4 + 2] = _dc.b; ca[i * 4 + 3] = alpha == null ? 1 : alpha;
    return i;
  }
  function addDecalRGB(mode, x, y, h, sx, sz, rot, p0, p1, p2, r, g, b, alpha) {
    const i = addDecal(mode, x, y, h, sx, sz, rot, p0, p1, p2, 0, 0xffffff, alpha);
    if (i < 0) return;
    const ca = layerFor(mode).col.array;
    ca[i * 4] = r; ca[i * 4 + 1] = g; ca[i * 4 + 2] = b;
  }
  function endDecals() {
    base.end();
    tele.end();
  }

  // Short-lived rings that expand on the ground.
  const rings = [];
  function ring(x, y, r0, r1, life, color, width, h) {
    if (rings.length > 80) return;
    rings.push({ x: x, y: y, r0: r0, r1: r1, life: life, max: life, color: color, w: width || 0.12, h: h || 1.5 });
  }

  // ---------- light pools ----------
  // Every light emitter also paints a warm additive pool on the ground, so the
  // glow reads on every preset, even with no real point lights.
  let inEmit = false;
  function pool(x, z, range, color, intensity) {
    if (!pools || !(intensity > 0.2)) return;
    const rad = R.clamp((range || 320) * 0.42, 36, 240);
    if (!R.inView(x, z, rad)) return;
    const k = Math.min(1, intensity / 2.5);
    const night = st ? st.nightK : 0;
    const alpha = (0.08 + 0.3 * k) * (0.4 + 0.8 * night);
    addDecal(M.LIGHT, x, z, 1.0, rad, rad, 0, 0, 0, 0, 0, color, alpha);
  }
  // Core may call fx.lightPool from its own R.emit. The wrapper below adds a pool
  // for each emit itself, so a call made from inside that emit is skipped.
  function wrapEmit() {
    const orig = R.emit;
    if (typeof orig !== 'function' || orig.rrPool) return;
    const wrapped = function (x, y, z, color, intensity, range) {
      inEmit = true;
      try { orig.apply(this, arguments); } finally { inEmit = false; }
      pool(x, z, range, color, intensity);
    };
    wrapped.rrPool = true;
    R.emit = wrapped;
  }

  // ---------- projectiles ----------
  const PROJ = {
    tear: { color: 0xeaf6ff, emissive: 0x9fd6ff, ei: 1.8, shape: 'sph', s: 1 },
    enemy: { color: 0xff8a8a, emissive: 0xff3030, ei: 1.6, shape: 'sph', s: 1 },
    coin: { color: 0xffd23f, emissive: 0xc08a00, ei: 0.9, shape: 'coin', s: 1.2, metal: 0.9 },
    bell: { color: 0xffd23f, emissive: 0xc08a00, ei: 0.9, shape: 'sph', s: 1, metal: 0.9 },
    brick: { color: 0xa573b8, shape: 'box', s: 1.4 },
    notice: { color: 0xfff7ea, shape: 'card', s: 1.6 },
    knife: { color: 0xe8ecf0, shape: 'blade', s: 1.5, metal: 0.9 },
    arrow: { color: 0xc9862a, shape: 'blade', s: 1.5 },
    bullet: { color: 0xffd23f, emissive: 0xffb000, ei: 2.5, shape: 'sph', s: 0.6 },
    bowl: { color: 0x6b4a2e, shape: 'sph', s: 1, rough: 0.3 },
    blueshell: { color: 0xed9d40, emissive: 0x803000, ei: 1, shape: 'sph', s: 1 },
    fire: { color: 0xff7a3c, emissive: 0xff5a10, ei: 2.6, shape: 'sph', s: 1 },
    gold: { color: 0xffd23f, emissive: 0xffa000, ei: 2.2, shape: 'sph', s: 1 },
  };
  function projStand(def) {
    return function () {
      const g = new T.Group();
      const body = new T.Group();
      body.name = 'body';
      const m = R.std(def.color, { emissive: def.emissive || 0, ei: def.ei || 1, metal: def.metal || 0, rough: def.rough != null ? def.rough : 0.4 });
      let geo;
      if (def.shape === 'sph') geo = new T.SphereGeometry(1, 14, 10);
      else if (def.shape === 'coin') { geo = new T.CylinderGeometry(1, 1, 0.3, 16); geo.rotateX(Math.PI / 2); }
      else if (def.shape === 'box') geo = new T.BoxGeometry(1.6, 1, 1);
      else if (def.shape === 'card') geo = new T.BoxGeometry(1.4, 0.15, 1);
      else geo = new T.BoxGeometry(2, 0.35, 0.5);
      const mesh = new T.Mesh(geo, m);
      mesh.position.y = 1;
      body.add(mesh);
      if (def.shape === 'card') {
        const seal = new T.Mesh(new T.CylinderGeometry(0.25, 0.25, 0.2, 12), R.std(0xe23d28, { emissive: 0x801010, ei: 1 }));
        seal.position.set(0, 1.1, 0);
        body.add(seal);
      }
      g.add(body);
      return g;
    };
  }
  for (const k in PROJ) R.stand['proj_' + k] = projStand(PROJ[k]);

  function projKind(s) {
    if (PROJ[s.kind]) return s.kind;
    return s.team === 'player' ? 'tear' : 'enemy';
  }

  const _pm = new T.Matrix4();
  const _pq = new T.Quaternion();
  const _pe = new T.Euler();
  const _pp = new T.Vector3();
  const _ps = new T.Vector3();
  function drawProjectiles(run, dt, t) {
    for (let i = 0; i < run.projectiles.length; i++) {
      const s = run.projectiles[i];
      if (!s.alive || !R.inView(s.x, s.y, 40)) continue;
      const k = projKind(s);
      const def = PROJ[k];
      const proto = R.protos.get('proj_' + k, { outline: def.emissive ? 0 : 0.12, cap: 64, shadow: false });
      const sp = Math.hypot(s.vx, s.vy);
      const yaw = Math.atan2(s.vy, s.vx);
      const r = Math.max(3.5, s.r || 5) * def.s;
      let h = 14;
      if (k === 'bowl') h = 0;
      if (k === 'brick' || k === 'coin') {
        _pe.set(t * 9 + i, -yaw, 0);
        _pq.setFromEuler(_pe);
      } else _pq.setFromAxisAngle(_up, -yaw);
      _pp.set(s.x, h - r, s.y);
      _ps.set(r, r, r);
      _pm.compose(_pp, _pq, _ps);
      proto.push(_pm, null, null, 0);
      // Streaks behind fast shots.
      if (sp > 120 && k !== 'bowl' && dt > 0) {
        const col = s.team === 'player' ? 0xbfe3ff : (k === 'coin' || k === 'bell' || k === 'gold') ? 0xffc040 : 0xff5040;
        glow.add(s.x - s.vx * dt * 0.5, h, s.y - s.vy * dt * 0.5, 0, 0, 0, 0.14, r * 1.8, col, 0, 0, 0, -0.6);
      }
      if (k === 'fire' || k === 'tear') R.emit(s.x, h, s.y, k === 'fire' ? 0xff6a20 : 0x9fd6ff, 0.35, 90);
      R.fx.blobShadow(s.x, s.y, r * 0.8, h);
    }
  }

  // ---------- storm ----------
  let wall = null;
  let line = null;
  let outside = null;
  function buildStorm() {
    const geo = new T.CylinderGeometry(1, 1, 1, 160, 1, true);
    geo.translate(0, 0.5, 0);
    const mat = new T.ShaderMaterial({
      uniforms: { uTime: R.uniforms.uTime },
      vertexShader: 'varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vW = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }',
      fragmentShader: [
        'uniform float uTime; varying vec2 vUv; varying vec3 vW;',
        'float h(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }',
        'float n(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }',
        'void main(){',
        '  float u = vUv.x * 160.0; float v = vUv.y;',
        '  float s = n(vec2(u * 0.6, v * 3.0 - uTime * 0.8)) * 0.6 + n(vec2(u * 1.7 + uTime, v * 7.0 - uTime * 1.6)) * 0.4;',
        '  float fade = pow(1.0 - v, 1.6);',
        '  float base = smoothstep(0.08, 0.0, v) * 1.2;',
        '  vec3 c = mix(vec3(0.45, 0.2, 0.9), vec3(1.0, 0.75, 0.3), base);',
        '  float a = fade * (0.12 + 0.3 * s) + base * 0.35;',
        '  gl_FragColor = vec4(c * (0.7 + 0.6 * s), a);',
        '}',
      ].join('\n'),
      transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending,
    });
    wall = new T.Mesh(geo, mat);
    wall.frustumCulled = false;
    wall.renderOrder = 20;
    scene.add(wall);

    // One ring mesh, built once. The shader trims its inside edge with uInner
    // so the dashed line stays a few units wide at any radius, and it uses a
    // whole number of dashes so there is no seam.
    const lgeo = new T.RingGeometry(0.86, 1, 512, 1);
    lgeo.rotateX(-Math.PI / 2);
    const lmat = new T.ShaderMaterial({
      uniforms: { uTime: R.uniforms.uTime, uR: { value: 1 }, uInner: { value: 0.99 } },
      vertexShader: 'varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: [
        'uniform float uTime; uniform float uR; uniform float uInner; varying vec2 vP;',
        'void main(){ float r = length(vP); if (r < uInner) discard;',
        '  float n = max(8.0, floor(uR * 6.2831853 / 26.0));',
        '  float a = atan(vP.y, vP.x) / 6.2831853;',
        '  float d = step(0.4, fract(a * n + uTime * 0.8));',
        '  gl_FragColor = vec4(mix(vec3(0.12, 0.07, 0.14), vec3(1.6, 1.3, 0.3), d), 1.0); }',
      ].join('\n'),
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6,
    });
    line = new T.Mesh(lgeo, lmat);
    line.frustumCulled = false;
    line.renderOrder = 6;
    scene.add(line);

    const ogeo = new T.PlaneGeometry(7000, 7000);
    ogeo.rotateX(-Math.PI / 2);
    const omat = new T.ShaderMaterial({
      uniforms: { uC: { value: new T.Vector2() }, uR: { value: 1000 }, uTime: R.uniforms.uTime },
      vertexShader: 'varying vec2 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: 'uniform vec2 uC; uniform float uR; uniform float uTime; varying vec2 vW; void main(){ float d = length(vW - uC) - uR; float a = smoothstep(0.0, 40.0, d) * 0.55; if (a <= 0.0) discard; gl_FragColor = vec4(0.14, 0.04, 0.22, a); }',
      transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
    });
    outside = new T.Mesh(ogeo, omat);
    outside.position.set(1200, 2, 1200);
    outside.frustumCulled = false;
    outside.renderOrder = 4;
    scene.add(outside);
  }
  function updateStorm(run) {
    const on = run.mode !== 'title' && run.storm;
    wall.visible = line.visible = outside.visible = !!on;
    if (!on) return;
    const s = run.storm;
    const r = Math.max(1, s.r);
    wall.position.set(s.x, 0, s.y);
    wall.scale.set(r, 360, r);
    line.position.set(s.x, 1.5, s.y);
    line.scale.set(r, 1, r);
    const u = line.material.uniforms;
    u.uR.value = r;
    u.uInner.value = Math.max(0.86, 1 - 6 / r);
    outside.material.uniforms.uC.value.set(s.x, s.y);
    outside.material.uniforms.uR.value = r;
  }

  // ---------- beams, bolts and streaks ----------
  let beamMesh = null;
  const BEAM_CAP = 64;
  function buildBeams() {
    const geo = new T.CylinderGeometry(1, 1, 1, 12, 1, true);
    geo.rotateZ(Math.PI / 2);
    const mat = new T.ShaderMaterial({
      uniforms: { uTime: R.uniforms.uTime },
      vertexShader: 'attribute vec4 aCol; varying vec4 vCol; varying vec2 vUv; void main(){ vCol = aCol; vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform float uTime; varying vec4 vCol; varying vec2 vUv; void main(){ float e = abs(vUv.x - 0.5) * 2.0; float core = 1.0 - smoothstep(0.0, 0.5, e); float s = 0.8 + 0.2 * sin(vUv.y * 60.0 - uTime * 40.0); gl_FragColor = vec4(mix(vCol.rgb, vec3(2.4, 2.2, 2.2), core * 0.7) * s, vCol.a * (0.5 + 0.5 * core)); }',
      transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide,
    });
    const col = new T.InstancedBufferAttribute(new Float32Array(BEAM_CAP * 4), 4).setUsage(T.DynamicDrawUsage);
    geo.setAttribute('aCol', col);
    beamMesh = new T.InstancedMesh(geo, mat, BEAM_CAP);
    beamMesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    beamMesh.frustumCulled = false;
    beamMesh.count = 0;
    beamMesh.renderOrder = 14;
    beamMesh.userData.col = col;
    scene.add(beamMesh);
  }
  let beamN = 0;
  const _bc = new T.Color();
  const _bd = new T.Vector3();
  const _bx = new T.Vector3(1, 0, 0);
  // A glowing tube from (x1, h1, y1) to (x2, h2, y2) in sim coordinates.
  function addBeam3(x1, h1, y1, x2, h2, y2, width, color, alpha) {
    if (beamN >= BEAM_CAP) return;
    _bd.set(x2 - x1, h2 - h1, y2 - y1);
    const len = _bd.length();
    if (len < 0.01) return;
    _bd.multiplyScalar(1 / len);
    _pq.setFromUnitVectors(_bx, _bd);
    _pp.set((x1 + x2) / 2, (h1 + h2) / 2, (y1 + y2) / 2);
    _ps.set(len, width, width);
    _pm.compose(_pp, _pq, _ps);
    _pm.toArray(beamMesh.instanceMatrix.array, beamN * 16);
    _bc.set(color);
    const c = beamMesh.userData.col.array;
    c[beamN * 4] = _bc.r * 2; c[beamN * 4 + 1] = _bc.g * 2; c[beamN * 4 + 2] = _bc.b * 2; c[beamN * 4 + 3] = alpha;
    beamN++;
  }
  function addBeam(x1, y1, x2, y2, h, width, color, alpha) {
    addBeam3(x1, h, y1, x2, h, y2, width, color, alpha);
  }

  // Thin bright sparks that shoot outward from hits, guards and blasts.
  const streaks = [];
  function streak(x, y, h, ang, speed, life, width, color, rise) {
    if (streaks.length >= 48) return;
    streaks.push({ x: x, y: y, h: h, vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed, vh: rise || 0, life: life, max: life, w: width, c: color });
  }
  function streakFan(x, y, h, ang, spread, n, speed, life, width, color) {
    for (let i = 0; i < n; i++) {
      const a = ang + (rnd() - 0.5) * spread;
      streak(x, y, h, a, speed * (0.7 + rnd() * 0.6), life * (0.7 + rnd() * 0.5), width, color, (rnd() - 0.3) * speed * 0.35);
    }
  }
  function drawStreaks(dt) {
    for (let i = streaks.length - 1; i >= 0; i--) {
      const s = streaks[i];
      s.life -= dt;
      if (s.life <= 0) { streaks.splice(i, 1); continue; }
      const k = Math.exp(-7 * dt);
      s.vx *= k; s.vy *= k; s.vh = s.vh * k - 300 * dt;
      s.x += s.vx * dt; s.y += s.vy * dt; s.h = Math.max(2, s.h + s.vh * dt);
      const u = s.life / s.max;
      const tail = 0.045;
      addBeam3(s.x - s.vx * tail, s.h - s.vh * tail, s.y - s.vy * tail, s.x, s.h, s.y, s.w * (0.4 + 0.6 * u), s.c, Math.min(1, u * 1.6));
    }
  }

  // ---------- the swing ribbon ----------
  // A tapered additive strip that trails the tool tip through the bonk arc.
  const RIB_SEG = 12;
  let ribbon = null;
  function buildRibbon() {
    const n = (RIB_SEG + 1) * 2;
    const geo = new T.BufferGeometry();
    const pos = new T.BufferAttribute(new Float32Array(n * 3), 3).setUsage(T.DynamicDrawUsage);
    const uvs = new Float32Array(n * 2);
    const idx = [];
    for (let i = 0; i <= RIB_SEG; i++) {
      uvs[i * 4] = i / RIB_SEG; uvs[i * 4 + 1] = 0;
      uvs[i * 4 + 2] = i / RIB_SEG; uvs[i * 4 + 3] = 1;
      if (i < RIB_SEG) {
        const a = i * 2; const b = a + 1; const c = a + 2; const d = a + 3;
        idx.push(a, b, c, b, d, c);
      }
    }
    geo.setAttribute('position', pos);
    geo.setAttribute('aUv', new T.BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    const mat = new T.ShaderMaterial({
      uniforms: { uCol: { value: new T.Color(1.5, 1.35, 1.0) }, uAlpha: { value: 0 } },
      vertexShader: 'attribute vec2 aUv; varying vec2 vUv; void main(){ vUv = aUv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: [
        'uniform vec3 uCol; uniform float uAlpha; varying vec2 vUv;',
        'void main(){ float s = vUv.x; float side = vUv.y;',
        '  float a = pow(s, 1.5) * smoothstep(0.0, 0.35, side) * (0.55 + 0.45 * side) * uAlpha;',
        '  float hot = pow(side, 4.0) * s;',
        '  if (a <= 0.004) discard;',
        '  gl_FragColor = vec4(mix(uCol, vec3(2.4, 2.3, 2.1), hot * 0.7), a); }',
      ].join('\n'),
      transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide,
    });
    ribbon = new T.Mesh(geo, mat);
    ribbon.frustumCulled = false;
    ribbon.renderOrder = 13;
    ribbon.visible = false;
    scene.add(ribbon);
  }
  function placeRibbon(x, y, facing, span, dir, reach, head, tail, alpha, finisher) {
    const arr = ribbon.geometry.attributes.position.array;
    for (let i = 0; i <= RIB_SEG; i++) {
      const s = i / RIB_SEG;
      const k = tail + (head - tail) * s;
      const ang = facing + dir * (-span / 2 + span * k);
      const ca = Math.cos(ang); const sa = Math.sin(ang);
      const outer = reach * 0.98;
      const inner = reach * (0.96 - (finisher ? 0.5 : 0.4) * Math.pow(s, 0.8));
      const o = i * 6;
      arr[o] = x + ca * inner; arr[o + 1] = 13 + 4 * s; arr[o + 2] = y + sa * inner;
      arr[o + 3] = x + ca * outer; arr[o + 4] = 19 + 9 * s; arr[o + 5] = y + sa * outer;
    }
    ribbon.geometry.attributes.position.needsUpdate = true;
    const u = ribbon.material.uniforms;
    if (finisher) u.uCol.value.setRGB(2.3, 1.15, 0.3); else u.uCol.value.setRGB(1.5, 1.35, 1.0);
    u.uAlpha.value = alpha;
    ribbon.visible = alpha > 0.01;
  }

  function drawJuice(run, dt, t) {
    beamN = 0;
    for (let i = 0; i < run.beams.length; i++) {
      const b = run.beams[i];
      const a = Math.min(1, b.life * 8);
      const inner = b.golden ? 0xfff1a8 : 0xff2a2a;
      const outer = b.golden ? 0xffb703 : 0xc1121f;
      const glowC = b.golden ? 0xffd23f : 0xff3020;
      addBeam(b.x1, b.y1, b.x2, b.y2, 16, 11, inner, a);
      addBeam(b.x1, b.y1, b.x2, b.y2, 16, 22, outer, a * 0.55);
      R.emit((b.x1 + b.x2) / 2, 30, (b.y1 + b.y2) / 2, glowC, (b.golden ? 2.0 : 1.5) * a, 300);
    }
    // The sump pump's three rotating jets.
    const S = R.Sim();
    for (let i = 0; i < run.enemies.length; i++) {
      const e = run.enemies[i];
      if (!e.alive || e.kind !== 'sump') continue;
      if (e.mode === 'jets') {
        const len = S.JET_LENGTH || 420;
        const rad = S.JET_RADIUS || 11;
        for (let j = 0; j < 3; j++) {
          const a = e.face + j * TAU / 3;
          const x2 = e.x + Math.cos(a) * len; const y2 = e.y + Math.sin(a) * len;
          addBeam(e.x, e.y, x2, y2, 12, rad * 1.4, 0x7fe0ea, 0.8);
          addBeam(e.x, e.y, x2, y2, 12, rad * 2.6, 0x2a8a9a, 0.35);
          if (dt > 0 && rnd() < 0.7) soft.add(x2, 10, y2, (rnd() - 0.5) * 80, 120 + rnd() * 80, (rnd() - 0.5) * 80, 0.6, 8, '#d8f6ff', 0, 500, 1, 0.3);
        }
      } else if (e.mode === 'pressure') {
        const k = e.pressure || 0;
        // The three jet lanes, locked when pressure starts, as striped ground strips.
        const len = S.JET_LENGTH || 420;
        const rad = S.JET_RADIUS || 11;
        for (let j = 0; j < 3; j++) {
          const a = e.face + j * TAU / 3;
          const ca = Math.cos(a) * len / 2; const sa = Math.sin(a) * len / 2;
          addDecalRGB(M.RECT, e.x + ca, e.y + sa, 1.8, len / 2, rad * 1.8, a, 1, 0, 0, 1.0, 0.32, 0.14, 1);
          addDecalRGB(M.RECT, e.x + ca, e.y + sa, 1.85, len / 2, rad * 1.8, a, 0.4 + k * 0.6, 0, 1, 1.0, 0.55, 0.3, 1);
        }
        R.emit(e.x, 40, e.y, 0x7fe0ea, 0.6 + k * 2, 260);
        if (dt > 0 && rnd() < k) soft.add(e.x + (rnd() - 0.5) * 30, 50, e.y + (rnd() - 0.5) * 30, (rnd() - 0.5) * 30, 80, (rnd() - 0.5) * 30, 0.8, 14, '#e8f4f8', 1, -10, 1.5);
      }
    }
    if (run.shoutFlash > 0) {
      const p = run.player;
      const a = p.facing;
      addBeam(p.x, p.y, p.x + Math.cos(a) * 210, p.y + Math.sin(a) * 210, 18, 8, 0xfff7ea, Math.min(1, run.shoutFlash * 4));
    }
    // Chain lightning: jagged thin glowing tubes, re-jittered each frame.
    for (let i = 0; i < run.bolts.length; i++) {
      const b = run.bolts[i];
      const steps = 5;
      let px = b.x1; let py = b.y1; let ph = 18;
      const fade = b.life != null ? Math.min(1, b.life * 10) : 1;
      for (let s = 1; s <= steps; s++) {
        const u = s / steps;
        const end = s === steps;
        const nx = b.x1 + (b.x2 - b.x1) * u + (end ? 0 : (rnd() - 0.5) * 22);
        const ny = b.y1 + (b.y2 - b.y1) * u + (end ? 0 : (rnd() - 0.5) * 22);
        const nh = 18 + (end ? 0 : (rnd() - 0.5) * 12);
        addBeam3(px, ph, py, nx, nh, ny, 3.2, 0xfff1a8, fade);
        px = nx; py = ny; ph = nh;
      }
      R.emit(b.x2, 20, b.y2, 0xfff1a8, 0.8, 140);
    }
    // Cosmetic sparks go last, so gameplay beams always fit.
    drawStreaks(dt);
    beamMesh.count = beamN;
    if (beamN > 0) {
      upload(beamMesh.instanceMatrix, beamN * 16);
      upload(beamMesh.userData.col, beamN * 4);
    }

    for (let i = 0; i < run.impacts.length; i++) {
      const p = run.impacts[i];
      addDecal(M.RING, p.x, p.y, 2, p.r * (1 - p.life) + 4, p.r * (1 - p.life) + 4, 0, 0, 0.2, 0, 0, p.color || '#ffffff', Math.max(0, p.life * 3));
    }
    for (let i = 0; i < run.particles.length; i++) {
      const p = run.particles[i];
      if (dt > 0 && rnd() < 0.5) glow.add(p.x, 10, p.y, 0, 20, 0, 0.12, p.r * 2.2, p.color || '#ffffff', 0, 0, 0);
    }
    if (run.inhaleFx > 0) {
      const p = run.player;
      const k = run.inhaleFx / 0.32;
      addDecalRGB(M.SECTOR, p.x, p.y, 2, 200, 200, p.facing, 0, 0.95, 0, 1.6, 0.8, 1.2, 0.5 * k);
    }
    void t;
  }

  // ---------- zones ----------
  let dtNow = 0;
  function drawZones(run) {
    for (let i = 0; i < run.zones.length; i++) {
      const z = run.zones[i];
      if (!R.inView(z.x, z.y, (z.r || Math.max(z.hw || 0, z.hh || 0)) + 20)) continue;
      const u = z.delay > 0 ? Math.min(1, z.age / z.delay) : 1;
      const mine = z.team === 'player';
      if (z.kind === 'trail') {
        addDecalRGB(M.DISC, z.x, z.y, 1.6, z.r * 1.2, z.r * 1.2, 0, 0, 0, 0, 2.2, 0.9, 0.2, z.hit ? 0.5 : 0.75);
        continue;
      }
      if (z.kind === 'flood') {
        // A tell at the pump, then a crest that rolls outward.
        if (z.age < z.delay) {
          const rr = Math.max(6, 34 * u);
          addDecalRGB(M.RING, z.x, z.y, 1.8, rr, rr, 0, 0, 0.3, 0, 0.6, 1.8, 2.0, 0.5 + u * 0.5);
        } else {
          const outer = z.r + z.width;
          const w = Math.min(1, (z.width * 2) / Math.max(1, outer));
          addDecalRGB(M.RING, z.x, z.y, 1.8, outer, outer, 0, 0, w, 0, 0.5, 1.6, 1.7, z.hit ? 0.35 : 0.85);
          if (dtNow > 0 && rnd() < 0.6) {
            const a = rnd() * TAU;
            soft.add(z.x + Math.cos(a) * z.r, 3, z.y + Math.sin(a) * z.r, Math.cos(a) * 60, 90 + rnd() * 60, Math.sin(a) * 60, 0.5, 7, '#cfeefc', 0, 500, 1);
          }
        }
        continue;
      }
      if (z.hit) {
        const fade = R.clamp(1 - (z.age - z.delay) / 0.3, 0, 1);
        if (fade <= 0) continue;
        if (z.r) addDecalRGB(M.DISC, z.x, z.y, 1.7, z.r, z.r, 0, 0, 0, 0, mine ? 2 : 2.2, mine ? 1.8 : 0.9, mine ? 1.2 : 0.5, 0.7 * fade);
        else addDecalRGB(M.RECT, z.x, z.y, 1.7, z.hw, z.hh, 0, 1, 0, 0, 2, 0.8, 0.4, fade);
        continue;
      }
      const dark = z.kind === 'leap' || z.kind === 'rain' || z.kind === 'slam' ? 1 : 0;
      if (z.r) addDecalRGB(M.ZONE, z.x, z.y, 1.7, z.r, z.r, 0, u, 0, dark, 1.0, mine ? 0.83 : 0.24, mine ? 0.25 : 0.16, 1);
      else addDecalRGB(M.RECT, z.x, z.y, 1.7, z.hw, z.hh, 0, u, 0, z.kind === 'tape' ? 1 : 0, 1.0, mine ? 0.83 : 0.24, mine ? 0.25 : 0.16, 1);
    }
  }

  // ---------- events from the sim ----------
  const KCOL = {
    brickling: '#a573b8', boo: '#b7d8ed', slime: '#d69ad7', slimelet: '#d69ad7', crew: '#c5a878',
    powderkeg: '#dc8b51', bandit: '#6b4a2e', bean: '#c9a476', cop: '#3d5fa8', pest: '#fff7ea',
    meter: '#aab4bf', bailiff: '#5b6080', boss1: '#a573b8', boss2: '#8f9bbd', boss3: '#a87ad3',
    wader: '#2a8a80', sump: '#4b7a6a',
  };
  const PICKCOL = { xp: '#7ec8ff', bell: '#ffd23f', heart: '#ff5a6a', mushroom: '#35ad99', stain: '#c86bff' };

  function punch(run, dx, dz, trauma, kick) {
    if (run.reduced || typeof R.cameraPunch !== 'function') return;
    try { R.cameraPunch(dx, dz, trauma, kick); } catch (err) { /* the camera hook is optional */ }
  }
  // Push the camera away from the event and fade it with distance. kick is the
  // field-of-view nudge in degrees (negative narrows it).
  function punchFrom(run, x, y, trauma, kick, far) {
    const p = run.player;
    if (!p) return;
    const dx = p.x - x; const dy = p.y - y;
    const d = Math.hypot(dx, dy);
    const k = R.clamp(1 - d / (far || 700), 0, 1);
    if (k <= 0) return;
    punch(run, d > 1 ? dx / d : 0, d > 1 ? dy / d : 0, trauma * k, kick * k);
  }

  // Kills become pop-tumble ghosts drawn by the actors. Actors call this before
  // they draw, so the ghost appears on the same frame the resident vanishes.
  function popOf(ev) {
    if (ev.rrPop || !KCOL[ev.b]) return;
    ev.rrPop = true;
    const pops = R.deathPops || (R.deathPops = []);
    if (pops.length >= 40) pops.shift();
    const dir = ev.dir != null ? ev.dir : rnd() * TAU;
    pops.push({ kind: ev.b, x: ev.x, z: ev.y, r: ev.a || 14, yaw: dir + Math.PI, life: 0.16, max: 0.16, dir: dir });
  }

  function drainFx(run) {
    const list = run.fx;
    if (!list || !list.length) return;
    const lite = !!run.reduced;
    for (let i = 0; i < list.length; i++) {
      const ev = list[i];
      const x = ev.x; const y = ev.y;
      const dir = ev.dir;
      switch (ev.k) {
        case 'hit':
          spray(glow, x, y, 18, lite ? 2 : 5, 200, 0.22, 5, '#fff7ea', 0, 300, 120);
          if (!lite) streakFan(x, y, 18, dir != null ? dir : rnd() * TAU, dir != null ? 1.1 : TAU, 2, 520, 0.12, 1.6, 0xfff7ea);
          break;
        case 'crit':
          spray(glow, x, y, 18, lite ? 4 : 12, 280, 0.32, 6, '#ffd23f', 2, 200, 160);
          glow.add(x, 22, y, 0, 0, 0, 0.13, 46, '#ffe9a0', 4, 0, 0, 0.6);
          ring(x, y, 6, 50, 0.24, '#ffd23f', 0.2);
          if (!lite) streakFan(x, y, 20, dir != null ? dir : rnd() * TAU, dir != null ? 1.6 : TAU, 6, 680, 0.16, 2.2, 0xffd23f);
          punch(run, dir != null ? Math.cos(dir) : 0, dir != null ? Math.sin(dir) : 0, 0.22, -0.6);
          break;
        case 'kill': {
          const col = KCOL[ev.b] || '#fff1c9';
          const a = ev.a || 14;
          spray(soft, x, y, a, lite ? 4 : 10, 170, 0.9, a * 0.35, col, 3, 520, 260, 0.45);
          spray(glow, x, y, a, lite ? 3 : 8, 230, 0.35, 5, '#fff7ea', 0, 0, 120);
          spray(soft, x, y, 6, lite ? 2 : 5, 60, 0.7, a * 0.9, '#fff6d6', 1, -20, 20);
          ring(x, y, a * 0.6, a * 2.6, 0.25, col, 0.2);
          popOf(ev);
          if (!lite) st.flash = Math.max(st.flash, 0.02);
          break;
        }
        case 'boom': {
          const r = ev.a || 110;
          ring(x, y, 12, r, 0.3, '#ffb703', 0.25);
          ring(x, y, 6, r * 0.7, 0.22, '#fff1a8', 0.15);
          spray(glow, x, y, 10, lite ? 8 : 26, 360, 0.5, 9, '#ff8a1f', 0, 300, 260);
          spray(soft, x, y, 10, lite ? 4 : 12, 90, 1.3, 26, '#463c42', 1, -40, 60);
          if (!lite) streakFan(x, y, 14, 0, TAU, 10, 760, 0.22, 2.6, 0xffb040);
          explosions.push({ x: x, y: y, life: 0.35, max: 0.35, r: r });
          punchFrom(run, x, y, 0.45, -1.0, 800);
          if (!lite) st.flash = Math.max(st.flash, 0.1);
          break;
        }
        case 'spawn':
          spray(soft, x, y, 2, lite ? 3 : 8, 90, 0.55, 8, '#6b4a2e', 3, 400, 160, 0.3);
          ring(x, y, 4, (ev.a || 16) * 1.6, 0.3, '#3c281e', 0.2);
          break;
        case 'level':
          ring(x, y, 10, 150, 0.5, '#ffd23f', 0.15);
          ring(x, y, 4, 90, 0.38, '#fff7ea', 0.1);
          for (let n = 0; n < (lite ? 8 : 30); n++) glow.add(x + (rnd() - 0.5) * 30, 5, y + (rnd() - 0.5) * 30, (rnd() - 0.5) * 40, 120 + rnd() * 160, (rnd() - 0.5) * 40, 0.9 + rnd() * 0.4, 6, '#ffd23f', 2, 60, 1.2);
          st.flash = Math.max(st.flash, 0.08);
          break;
        case 'heal':
          for (let n = 0; n < 10; n++) glow.add(x + (rnd() - 0.5) * 30, 10 + rnd() * 20, y + (rnd() - 0.5) * 20, 0, 50 + rnd() * 40, 0, 0.8, 7, '#8dff9a', 2, 0, 1);
          ring(x, y, 8, 50, 0.3, '#8dff9a', 0.15);
          break;
        case 'dash':
          for (let n = 0; n < (lite ? 3 : 10); n++) {
            const a = (ev.a || 0) + Math.PI + (rnd() - 0.5) * 1.2;
            soft.add(x, 4, y, Math.cos(a) * (60 + rnd() * 80), 20 + rnd() * 30, Math.sin(a) * (60 + rnd() * 80), 0.45, 10, '#fff6d6', 1, 0, 4, 1.2);
          }
          break;
        case 'land':
          ring(x, y + 4, 10, (ev.a || 60) * 1.8, 0.4, '#fff7ea', 0.12);
          spray(soft, x, y, 4, lite ? 5 : 16, 180, 0.6, 14, '#fff6d6', 1, 0, 40);
          break;
        case 'hurt':
          spray(glow, x, y, 20, lite ? 4 : 10, 220, 0.3, 6, '#ff5a6a', 0, 300, 120);
          st.hurt = Math.max(st.hurt, 0.45);
          break;
        case 'shield':
          spray(glow, x, y, 20, lite ? 5 : 16, 260, 0.45, 6, '#7fdcff', 2, 200, 100);
          ring(x, y, 14, 80, 0.3, '#3db7e0', 0.15);
          break;
        case 'guard':
          for (let n = 0; n < 6; n++) {
            const a = (ev.a || 0) + (rnd() - 0.5) * 1.6;
            glow.add(x, 20, y, Math.cos(a) * (180 + rnd() * 80), 60, Math.sin(a) * (180 + rnd() * 80), 0.25, 5, '#fff7ea', 0, 300, 2);
          }
          if (!lite) streakFan(x, y, 20, ev.a || 0, 1.8, 5, 620, 0.14, 1.8, 0xe8f4ff);
          break;
        case 'pick':
          spray(glow, x, y, 10, 3, 80, 0.3, 5, PICKCOL[ev.b] || '#fff7ea', 0, 0, 80);
          break;
        case 'zone': {
          const mine = String(ev.b).indexOf('player') === 0;
          const r = ev.a || 60;
          ring(x, y, r * 0.5, r * 1.1, 0.3, mine ? '#ffd23f' : '#ff6a4a', 0.2);
          if (!lite && r < 220) spray(soft, x, y, 4, 10, r * 1.5, 0.5, 12, '#fff6d6', 1, 0, 50);
          if (!lite && r > 40) spray(soft, x, y, 2, 6, 120, 0.8, 7, '#6b4a2e', 3, 500, 220, 0.3);
          break;
        }
        case 'slam':
          ring(x, y, 20, ev.a || 150, 0.34, '#fff7ea', 0.2);
          spray(soft, x, y, 6, lite ? 8 : 22, 320, 0.8, 9, '#a573b8', 3, 600, 300, 0.4);
          punchFrom(run, x, y, 0.5, -1.2, 900);
          st.flash = Math.max(st.flash, 0.05);
          break;
        case 'leap':
          spray(soft, x, y, 4, lite ? 4 : 14, 160, 0.6, 14, '#fff6d6', 1, 0, 30);
          break;
        case 'phase':
          ring(x, y, 20, 360, 0.6, '#fff7ea', 0.15);
          ring(x, y, 10, 260, 0.45, KCOL[ev.b] || '#c86bff', 0.2);
          spray(glow, x, y, 40, lite ? 10 : 40, 360, 0.8, 7, '#ffd23f', 2, 200, 200);
          punchFrom(run, x, y, 0.55, -1.5, 1200);
          if (!lite) st.flash = Math.max(st.flash, 0.25);
          break;
        case 'bossdie': {
          const cols = ['#ffd23f', '#ff5a6a', '#7ec8ff', '#8dff9a', '#c86bff', '#fff7ea'];
          for (let n = 0; n < (lite ? 16 : 80); n++) {
            const a = rnd() * TAU; const s = 120 + rnd() * 380;
            glow.add(x, 30, y, Math.cos(a) * s, 150 + rnd() * 300, Math.sin(a) * s, 1.2 + rnd() * 0.8, 8, cols[n % cols.length], 2, 300, 0.8);
          }
          spray(soft, x, y, 30, lite ? 6 : 24, 260, 1.6, 30, '#3a3040', 1, -40, 60);
          ring(x, y, 20, 460, 0.7, '#fff7ea', 0.15);
          ring(x, y, 10, 320, 0.55, '#ffd23f', 0.2);
          if (!lite) streakFan(x, y, 30, 0, TAU, 16, 900, 0.3, 3, 0xffe9a0);
          explosions.push({ x: x, y: y, life: 0.7, max: 0.7, r: 260 });
          punchFrom(run, x, y, 0.9, -2.5, 1600);
          if (!lite) st.flash = Math.max(st.flash, 0.4);
          break;
        }
        case 'evolve':
          ring(x, y, 10, 170, 0.5, '#c86bff', 0.15);
          for (let n = 0; n < (lite ? 8 : 30); n++) glow.add(x + (rnd() - 0.5) * 40, 4, y + (rnd() - 0.5) * 40, 0, 100 + rnd() * 200, 0, 0.9, 7, '#e2b3ff', 2, 40, 1);
          break;
        case 'oneup':
          ring(x, y, 10, ev.a || 200, 0.5, '#49d17d', 0.15);
          spray(glow, x, y, 20, lite ? 8 : 26, 260, 0.6, 7, '#8dff9a', 2, 0, 100);
          break;
        case 'dead':
          ring(x, y, 10, 180, 0.6, '#e23d28', 0.2);
          spray(soft, x, y, 10, lite ? 6 : 22, 140, 1.1, 18, '#2a1e2e', 1, -40, 30);
          break;
        case 'crier':
          ring(x, y, 20, ev.a || 270, 0.36, '#ffd23f', 0.2);
          ring(x, y, 10, (ev.a || 270) * 0.7, 0.3, '#fff7ea', 0.12);
          break;
        case 'mend':
          ring(x, y, 6, (ev.a || 30) * 1.5, 0.4, '#ff5a8a', 0.15);
          for (let n = 0; n < (lite ? 3 : 8); n++) glow.add(x + (rnd() - 0.5) * 20, 10, y + (rnd() - 0.5) * 20, 0, 60 + rnd() * 40, 0, 0.6, 6, '#ff5a8a', 2, 0, 1);
          break;
        case 'poof':
          spray(soft, x, y, 10, lite ? 4 : 10, 90, 0.6, 16, '#d2d6dc', 1, -40, 30);
          break;
        case 'perfectDodge':
        case 'perfect':
        case 'dodge':
          ring(x, y, 10, 120, 0.4, '#bfe3ff', 0.18);
          for (let n = 0; n < (lite ? 6 : 20); n++) {
            const a = rnd() * TAU;
            glow.add(x, 20, y, Math.cos(a) * 260, 40, Math.sin(a) * 260, 0.35, 6, '#bfe3ff', 2, 0, 6);
          }
          if (!lite) st.flash = Math.max(st.flash, 0.12);
          break;
        case 'splash':
          ring(x, y, 6, (ev.a || 40) * 1.6, 0.45, '#bfe9ff', 0.15);
          for (let n = 0; n < (lite ? 6 : 18); n++) {
            const a = rnd() * TAU; const s = 40 + rnd() * 90;
            soft.add(x, 4, y, Math.cos(a) * s, 160 + rnd() * 160, Math.sin(a) * s, 0.7, 7, '#cfeefc', 0, 600, 0.5);
          }
          break;
        default:
          if (ev.k && x != null) spray(glow, x, y, 16, 3, 120, 0.3, 5, '#fff7ea', 0, 0, 60);
          break;
      }
    }
    list.length = 0;
  }

  const explosions = [];
  function drawExplosions(dt) {
    for (let i = explosions.length - 1; i >= 0; i--) {
      const e = explosions[i];
      e.life -= dt;
      if (e.life <= 0) { explosions.splice(i, 1); continue; }
      const u = 1 - e.life / e.max;
      addDecalRGB(M.DISC, e.x, e.y, 2.5, e.r * (0.4 + u * 0.7), e.r * (0.4 + u * 0.7), 0, 0, 0, 0, 3, 1.4, 0.4, (1 - u) * 0.8);
      R.emit(e.x, 60, e.y, 0xffa040, 6 * (1 - u), e.r * 3);
    }
  }

  function drawRings(dt) {
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i];
      r.life -= dt;
      if (r.life <= 0) { rings.splice(i, 1); continue; }
      const u = 1 - r.life / r.max;
      const e = 1 - (1 - u) * (1 - u);
      const rad = r.r0 + (r.r1 - r.r0) * e;
      _dc.set(r.color);
      addDecalRGB(M.RING, r.x, r.y, r.h, rad, rad, 0, 0, r.w * (1 - u * 0.5), 0, _dc.r * 1.6, _dc.g * 1.6, _dc.b * 1.6, 1 - u);
    }
  }

  // ---------- biome weights for the GPU ----------
  // world.js may publish a blurred RGBA weight texture (R grass, G ice, B lava,
  // A marsh, village is what is left). Until it does, a small one is built here
  // from the sim's own biome map, with the same layout.
  const BIOME_GLSL = [
    'uniform sampler2D uBiome; uniform vec3 uBiomeMap;',
    'vec4 biomeW(vec2 w){ vec2 uv = vec2((w.x + uBiomeMap.x) / uBiomeMap.y, 1.0 - (w.y + uBiomeMap.x) / uBiomeMap.y); return texture2D(uBiome, uv); }',
    'float inWorld(vec2 w){ return step(0.0, w.x) * step(w.x, uBiomeMap.z) * step(0.0, w.y) * step(w.y, uBiomeMap.z); }',
  ].join('\n');
  const biomeU = { uBiome: { value: null }, uBiomeMap: { value: new T.Vector3(520, 3440, 2400) } };
  let fallbackTex = null;
  function biomeLayout() {
    const W = (R.Sim() && R.Sim().WORLD) || 2400;
    const w = R.world || {};
    const pad = typeof w.PAD === 'number' ? w.PAD : 520;
    const span = typeof w.SPAN === 'number' ? w.SPAN : W + pad * 2;
    biomeU.uBiomeMap.value.set(pad, span, W);
    return { pad: pad, span: span, W: W };
  }
  function buildFallbackBiome(L) {
    const S = R.Sim();
    const N = 128;
    const data = new Uint8Array(N * N * 4);
    for (let j = 0; j < N; j++) {
      const z = (1 - (j + 0.5) / N) * L.span - L.pad;
      for (let i = 0; i < N; i++) {
        const x = (i + 0.5) / N * L.span - L.pad;
        if (x < 0 || z < 0 || x > L.W || z > L.W) continue;
        const b = S.biomeAt(x, z);
        const o = (j * N + i) * 4;
        if (b === 'grass') data[o] = 255;
        else if (b === 'ice') data[o + 1] = 255;
        else if (b === 'lava') data[o + 2] = 255;
        else if (b === 'marsh') data[o + 3] = 255;
      }
    }
    const tex = new T.DataTexture(data, N, N, T.RGBAFormat, T.UnsignedByteType);
    tex.magFilter = T.LinearFilter;
    tex.minFilter = T.LinearFilter;
    tex.wrapS = tex.wrapT = T.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  }
  function refreshBiome() {
    const w = R.world;
    let tex = null;
    if (w && typeof w.getBiomeTex === 'function') {
      try { tex = w.getBiomeTex(); } catch (err) { tex = null; }
    }
    const L = biomeLayout();
    if (!tex) {
      if (!fallbackTex) fallbackTex = buildFallbackBiome(L);
      tex = fallbackTex;
    }
    biomeU.uBiome.value = tex;
  }

  // ---------- ambient life ----------
  // Points that wrap around the camera and take their look from the biome under
  // them: motes and fireflies in the meadow, snow on ice, embers over lava,
  // spores in the marsh, sparks in the village and rain outside the storm.
  const ambU = {
    uCenter: { value: new T.Vector2(1200, 1200) },
    uStorm: { value: new T.Vector4(0, 0, 1e5, 0) },
    uNightA: { value: 0 },
    uScale: { value: 400 },
  };
  let ambient = null;
  function buildAmbient(count) {
    const geo = new T.BufferGeometry();
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count * 4);
    const ph = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      seed[i * 4] = rnd(); seed[i * 4 + 1] = rnd(); seed[i * 4 + 2] = rnd(); seed[i * 4 + 3] = rnd();
      ph[i] = rnd();
    }
    geo.setAttribute('position', new T.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new T.BufferAttribute(seed, 4));
    geo.setAttribute('aPh', new T.BufferAttribute(ph, 1));
    const mat = new T.ShaderMaterial({
      uniforms: {
        uTime: R.uniforms.uTime, uCenter: ambU.uCenter, uStorm: ambU.uStorm, uNightA: ambU.uNightA, uScale: ambU.uScale,
        uBiome: biomeU.uBiome, uBiomeMap: biomeU.uBiomeMap,
      },
      vertexShader: [
        BIOME_GLSL,
        'attribute vec4 aSeed; attribute float aPh;',
        'uniform float uTime; uniform vec2 uCenter; uniform vec4 uStorm; uniform float uNightA; uniform float uScale;',
        'varying vec4 vCol; varying float vKind;',
        'const float BOX = 1500.0;',
        'void main(){',
        '  float t = uTime; float ph = aPh * 6.2831853;',
        '  vec2 drift = vec2(t * 7.0 + sin(t * 0.31 + ph) * 14.0, t * 3.0 + cos(t * 0.27 + ph * 1.7) * 12.0);',
        '  vec2 w = uCenter + mod(aSeed.xy * BOX + drift - uCenter + BOX * 0.5, BOX) - BOX * 0.5;',
        '  vec4 bw = biomeW(w);',
        '  float tot = bw.r + bw.g + bw.b + bw.a;',
        '  float vil = max(0.0, 1.0 - tot);',
        '  float sum = max(0.001, tot + vil);',
        '  float sel = aSeed.z * sum;',
        '  float night = uNightA;',
        '  float h = 0.0; vec3 c = vec3(1.0); float size = 3.0; float a = 0.0; float kind = 0.0;',
        '  float outside = uStorm.w * step(uStorm.z, length(w - uStorm.xy));',
        '  if (outside > 0.5) {',
        '    float H = 300.0; h = H - mod(t * (520.0 + aSeed.w * 200.0) + aPh * H, H);',
        '    w.x -= h * 0.08;',
        '    c = vec3(0.8, 0.68, 1.3); size = 7.0; a = 0.5; kind = 1.0;',
        '  } else if (sel < bw.r) {',
        '    float fire = smoothstep(0.3, 0.5, night);',
        '    if (fire > 0.5) {',
        '      h = 10.0 + aSeed.w * 34.0 + sin(t * 1.3 + ph * 3.0) * 8.0;',
        '      w += vec2(sin(t * 0.7 + ph * 5.0), cos(t * 0.6 + ph * 4.0)) * 14.0;',
        '      float blink = pow(max(0.0, sin(t * (1.4 + aPh * 1.6) + ph * 7.0)), 6.0);',
        '      c = vec3(1.7, 2.1, 0.55); size = 5.5; a = fire * blink;',
        '    } else {',
        '      h = 18.0 + aSeed.w * 50.0 + sin(t * 0.8 + ph) * 6.0;',
        '      c = vec3(1.25, 1.2, 0.95); size = 2.6; a = 0.42 * (0.6 + 0.4 * sin(t * 2.0 + ph * 3.0)) * (1.0 - fire);',
        '    }',
        '  } else if (sel < bw.r + bw.g) {',
        '    float H = 260.0; h = H - mod(t * (26.0 + aSeed.w * 16.0) + aPh * H, H);',
        '    w.x += sin(t * 1.2 + ph * 3.0) * 10.0;',
        '    c = vec3(1.05, 1.08, 1.15); size = 3.8; a = 0.85 * smoothstep(0.0, 24.0, h);',
        '  } else if (sel < bw.r + bw.g + bw.b) {',
        '    float H = 200.0; h = mod(t * (40.0 + aSeed.w * 40.0) + aPh * H, H);',
        '    w += vec2(sin(t * 2.0 + ph * 2.0), cos(t * 1.7 + ph)) * 6.0;',
        '    c = vec3(2.6, 0.95, 0.25); size = 3.0; a = (1.0 - h / H) * (0.6 + 0.4 * sin(t * 9.0 + ph * 8.0));',
        '  } else if (sel < tot) {',
        '    h = 6.0 + aSeed.w * 34.0 + sin(t * 0.6 + ph * 2.0) * 5.0;',
        '    c = vec3(0.65, 1.55, 1.1); size = 4.5; a = 0.45 * (0.5 + 0.5 * sin(t * 1.5 + ph * 5.0)) * (0.5 + 0.5 * night);',
        '  } else {',
        '    float H = 160.0; h = mod(t * (20.0 + aSeed.w * 20.0) + aPh * H, H);',
        '    c = vec3(2.1, 1.2, 0.45); size = 2.6; a = 0.5 * (1.0 - h / H) * (0.35 + 0.65 * night) * step(0.5, aSeed.w);',
        '  }',
        '  a *= inWorld(w);',
        '  vCol = vec4(c, a); vKind = kind;',
        '  vec4 mv = modelViewMatrix * vec4(w.x, h, w.y, 1.0);',
        '  gl_PointSize = a > 0.01 ? max(1.0, size * uScale / -mv.z) : 0.0;',
        '  gl_Position = projectionMatrix * mv;',
        '}',
      ].join('\n'),
      fragmentShader: [
        'varying vec4 vCol; varying float vKind;',
        'void main(){ vec2 p = gl_PointCoord * 2.0 - 1.0; float a;',
        '  if (vKind > 0.5) a = (1.0 - smoothstep(0.08, 0.22, abs(p.x))) * (1.0 - smoothstep(0.55, 1.0, abs(p.y)));',
        '  else a = 1.0 - smoothstep(0.35, 1.0, length(p));',
        '  a *= vCol.a;',
        '  if (a <= 0.01) discard;',
        '  gl_FragColor = vec4(vCol.rgb, a); }',
      ].join('\n'),
      transparent: true,
      depthWrite: false,
    });
    ambient = new T.Points(geo, mat);
    ambient.frustumCulled = false;
    ambient.renderOrder = 10;
    scene.add(ambient);
  }

  // ---------- grass ----------
  // Tufts of three blades that wrap around the camera, stand only where the
  // biome map is mostly meadow, stay off the road and the drop pad, sway in the
  // wind and bend away from the hero. Normals point up so the blades take the
  // same light as the ground they grow from.
  const grassU = { uRoad: { value: [] }, uDrop: { value: new T.Vector3(1200, 1200, 112) } };
  let grass = null;
  function roadPoints() {
    const pts = [];
    for (let k = 0; k <= 20; k++) {
      const t = k / 20;
      let px; let py;
      if (t < 0.5) {
        const u = t * 2;
        px = (1 - u) * (1 - u) * 1200 + 2 * (1 - u) * u * 1420 + u * u * 1560;
        py = (1 - u) * (1 - u) * 1200 + 2 * (1 - u) * u * 1380 + u * u * 1620;
      } else {
        const u = (t - 0.5) * 2;
        px = (1 - u) * (1 - u) * 1560 + 2 * (1 - u) * u * 1700 + u * u * 1900;
        py = (1 - u) * (1 - u) * 1620 + 2 * (1 - u) * u * 1830 + u * u * 1960;
      }
      pts.push(new T.Vector2(px, py));
    }
    return pts;
  }
  function buildGrass(count, receive) {
    // One tuft: three tapered blades fanned around the centre, 3 triangles each.
    const P = []; const C = []; const I = [];
    const blades = [[0, 1.0], [2.15, 0.8], [4.25, 0.9]];
    for (let b = 0; b < blades.length; b++) {
      const a = blades[b][0]; const hh = blades[b][1];
      const ca = Math.cos(a); const sa = Math.sin(a);
      const lean = 0.35;
      const local = [[-0.5, 0, 0], [0.5, 0, 0], [-0.32, 0.5, lean * 0.5], [0.32, 0.5, lean * 0.5], [0.05, 1, lean]];
      const o = P.length / 3;
      for (let v = 0; v < local.length; v++) {
        const lx = local[v][0]; const ly = local[v][1]; const lz = local[v][2] + 0.55;
        P.push(lx * ca - lz * sa, ly * hh, lx * sa + lz * ca);
        const k = ly;
        C.push(0.6 + k * 0.62, 0.62 + k * 0.58, 0.6 + k * 0.3);
      }
      I.push(o, o + 1, o + 3, o, o + 3, o + 2, o + 2, o + 3, o + 4);
    }
    const geo = new T.InstancedBufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(new Float32Array(P), 3));
    geo.setAttribute('normal', new T.BufferAttribute(new Float32Array(P.length).fill(0).map(function (v, i) { return i % 3 === 1 ? 1 : 0; }), 3));
    geo.setAttribute('color', new T.BufferAttribute(new Float32Array(C), 3));
    geo.setIndex(I);
    const seed = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      seed[i * 4] = rnd(); seed[i * 4 + 1] = rnd(); seed[i * 4 + 2] = rnd(); seed[i * 4 + 3] = rnd();
    }
    geo.setAttribute('aSeed', new T.InstancedBufferAttribute(seed, 4));
    geo.instanceCount = count;
    grassU.uRoad.value = roadPoints();
    const mat = new T.MeshLambertMaterial({ color: 0x4aa553, vertexColors: true, side: T.DoubleSide });
    const hero = R.uniforms.uHero;
    mat.onBeforeCompile = function (sh) {
      sh.uniforms.uTime = R.uniforms.uTime;
      sh.uniforms.uHeroG = R.uniforms.uHero || hero;
      sh.uniforms.uCenter = ambU.uCenter;
      sh.uniforms.uBiome = biomeU.uBiome;
      sh.uniforms.uBiomeMap = biomeU.uBiomeMap;
      sh.uniforms.uRoad = grassU.uRoad;
      sh.uniforms.uDrop = grassU.uDrop;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', [
          '#include <common>',
          BIOME_GLSL,
          'attribute vec4 aSeed;',
          'uniform float uTime; uniform vec3 uHeroG; uniform vec2 uCenter; uniform vec2 uRoad[21]; uniform vec3 uDrop;',
        ].join('\n'))
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);\n#ifdef USE_TANGENT\nvec3 objectTangent = vec3(1.0, 0.0, 0.0);\n#endif')
        .replace('#include <begin_vertex>', [
          'const float PATCH = 1000.0;',
          'vec2 gw = uCenter + mod(aSeed.xy * PATCH - uCenter + PATCH * 0.5, PATCH) - PATCH * 0.5;',
          'vec4 gb = biomeW(gw);',
          'float keep = smoothstep(0.55, 0.72, gb.r) * inWorld(gw);',
          'float dr = 1e5;',
          'for (int i = 0; i < 20; i++) { vec2 ra = uRoad[i]; vec2 ab = uRoad[i + 1] - ra; float tt = clamp(dot(gw - ra, ab) / max(dot(ab, ab), 0.001), 0.0, 1.0); dr = min(dr, length(gw - ra - ab * tt)); }',
          'keep *= smoothstep(30.0, 46.0, dr);',
          'keep *= smoothstep(uDrop.z - 8.0, uDrop.z + 8.0, length(gw - uDrop.xy));',
          'float gs = keep * (0.75 + aSeed.w * 0.6);',
          'float ga = aSeed.z * 6.2831853;',
          'float gc = cos(ga); float gsn = sin(ga);',
          'vec2 lxz = vec2(position.x * gc - position.z * gsn, position.x * gsn + position.z * gc) * 2.6 * gs;',
          'float gk = position.y * position.y;',
          'vec2 wind = vec2(sin(uTime * 1.6 + gw.x * 0.013 + gw.y * 0.017) + 0.4 * sin(uTime * 3.7 + gw.x * 0.05), 0.6 * sin(uTime * 1.3 + gw.y * 0.021)) * 3.2;',
          'vec2 dh = gw - uHeroG.xz; float dd = length(dh);',
          'float push = 1.0 - smoothstep(10.0, 48.0, dd);',
          'vec2 away = dd > 0.001 ? dh / dd : vec2(0.0);',
          'vec3 transformed = vec3(gw.x + lxz.x, position.y * (11.0 + aSeed.w * 8.0) * gs * (1.0 - push * 0.5 * position.y), gw.y + lxz.y);',
          'transformed.xz += (wind + away * push * 14.0) * gk * gs;',
          'if (gs < 0.02) transformed = vec3(gw.x, -60.0, gw.y);',
        ].join('\n'));
      // Both sides of a blade face the sky, so the back face must not flip the normal.
      const nfb = T.ShaderChunk && T.ShaderChunk.normal_fragment_begin;
      if (nfb && nfb.indexOf('gl_FrontFacing ? 1.0 : - 1.0') >= 0) {
        sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', nfb.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'));
      }
    };
    mat.customProgramCacheKey = function () { return 'rr-grass'; };
    grass = new T.Mesh(geo, mat);
    grass.frustumCulled = false;
    grass.castShadow = false;
    grass.receiveShadow = !!receive;
    scene.add(grass);
  }

  // ---------- small helpers used by actors ----------
  const fx = {};
  fx.blobShadow = function (x, y, r, h) {
    const k = 1 / (1 + (h || 0) / 80);
    addDecalRGB(M.SHADOW, x, y, 0.8, r * 1.15 * k, r * 1.15 * k, 0, 0, 0, 0, 0.05, 0.03, 0.08, (st.renderer.shadowMap.enabled ? 0.28 : 0.42) * k);
  };
  // The bonk: a crescent on the ground and a ribbon trailing the tool tip,
  // both on the same arc the sim uses to find hits.
  fx.swingArc = function (p, u, run) {
    const arc = p.swingArc;
    const hammer = (p.up && p.up.hammer) || 0;
    const reach = arc && arc.reach ? arc.reach : 88 + 15 * hammer;
    const step = arc && arc.step != null ? arc.step : (p.swingStep || 0);
    const span = arc && arc.span ? arc.span : (step === 2 ? Math.PI * 1.2 : Math.PI * 0.78);
    const dir = arc && arc.dir ? (arc.dir < 0 ? -1 : 1) : (step === 1 ? -1 : 1);
    const facing = arc && arc.facing != null ? arc.facing : p.facing;
    const finisher = step === 2;
    let head = R.clamp((u - 0.1) / 0.5, 0, 1);
    head = 1 - (1 - head) * (1 - head);
    const tail = Math.max(0, head - 0.65);
    const fade = 1 - R.clamp((u - 0.6) / 0.4, 0, 1);
    const a = 1 - Math.pow(u, 1.4);
    if (finisher) addDecalRGB(M.ARC, p.x, p.y, 3, reach, reach, facing, Math.min(1, u * 2.2), span / 2, dir, 2.2, 1.25, 0.4, a * 0.9);
    else addDecalRGB(M.ARC, p.x, p.y, 3, reach, reach, facing, Math.min(1, u * 2.2), span / 2, dir, 1.4, 1.35, 1.2, a * 0.85);
    if (ribbon && head > 0) placeRibbon(p.x, p.y, facing, span, dir, reach, head, tail, fade * (finisher ? 1 : 0.85), finisher);
    void run;
  };
  fx.bossAura = function (e, r, t) {
    const red = e.phase > 2;
    addDecalRGB(M.AURA, e.x, e.y, 1.2, r * 2.4, r * 2.4, 0, e.id * 0.13, 0, 0, red ? 2.2 : 2.0, red ? 0.3 : 0.7, red ? 0.25 : 0.35, 0.9);
    void t;
  };
  const AFFIX = { armored: [0.7, 0.8, 1.0], hasty: [1.0, 0.95, 0.3], splitting: [0.4, 1.0, 0.5], volatile: [1.0, 0.45, 0.2], vampiric: [0.9, 0.2, 0.35] };
  fx.eliteRing = function (e, r, t) {
    const c = AFFIX[e.affix] || [1.0, 0.85, 0.3];
    addDecalRGB(M.AURA, e.x, e.y, 1.1, r * 1.9, r * 1.9, 0, e.id * 0.2, 0, 0, c[0] * 2, c[1] * 2, c[2] * 2, 0.8);
    void t;
  };
  fx.armorArc = function (e, r) {
    addDecalRGB(M.ARC, e.x, e.y, 1.65, r * 1.85, r * 1.85, e.face || 0, 1.6, 1.05, 1, 1.1, 1.5, 2.1, 0.9);
  };
  fx.meterPips = function (e) {
    const off = e.cross ? Math.PI / 4 : 0;
    const hot = (e.windup || 0) > 0;
    for (let k = 0; k < 4; k++) {
      const a = off + (k * Math.PI) / 2;
      const px = e.x + Math.cos(a) * (e.r + 14);
      const py = e.y + Math.sin(a) * (e.r + 14);
      addDecalRGB(M.DISC, px, py, 1.7, hot ? 7 : 5, hot ? 7 : 5, 0, 0, 0, 0, hot ? 2.2 : 1.8, hot ? 0.35 : 1.4, hot ? 0.2 : 0.4, hot ? 0.95 : 0.72);
    }
  };
  fx.dirt = function (x, y, r, rise) {
    addDecalRGB(M.DISC, x, y, 1, r * 1.4, r * 1.4, 0, 0, 0, 0, 0.25, 0.16, 0.1, 0.7 * (1 - rise * 0.5));
  };
  // A red attack lane from (x, y) along angle a. u fills the strip as the dash nears.
  fx.lane = function (x, y, a, len, half, alpha, u) {
    const ca = Math.cos(a) * len / 2; const sa = Math.sin(a) * len / 2;
    addDecalRGB(M.RECT, x + ca, y + sa, 1.8, len / 2, half, a, u == null ? 1 : u, 0, 0, 1.0, 0.16, 0.1, alpha);
  };
  // The same filling red disc the hostile zones use. dark adds the slam cracks.
  fx.dangerZone = function (x, y, r, u, dark) {
    addDecalRGB(M.ZONE, x, y, 1.75, r, r, 0, u, 0, dark ? 1 : 0, 1.0, 0.24, 0.16, 1);
  };
  fx.ripple = function (x, y, r, t) {
    addDecalRGB(M.RIPPLE, x, y, 1.2, r * 2.2, r * 2.2, 0, (x * 0.01) % 1, 0, 0, 1.2, 1.5, 1.6, 0.8);
    void t;
  };
  // Where a Clerk will reappear: a soft, slowly pulsing ring of paper-white.
  fx.refileMark = function (x, y, r) {
    addDecalRGB(M.RIPPLE, x, y, 1.3, r * 2.4, r * 2.4, 0, (x * 0.013) % 1, 0, 0, 1.6, 1.5, 1.3, 0.55);
    addDecalRGB(M.SHADOW, x, y, 0.9, r * 1.2, r * 1.2, 0, 0, 0, 0, 0.05, 0.03, 0.08, 0.18);
  };
  // A heavy landing: slam ring, dust burst and a camera punch.
  fx.landing = function (x, y, r, run) {
    const lite = !!(run && run.reduced);
    ring(x, y, r * 0.5, r * 4.2, 0.45, '#fff7ea', 0.16);
    ring(x, y, r * 0.3, r * 2.8, 0.35, '#ffd9a0', 0.22);
    spray(soft, x, y, 6, lite ? 8 : 26, 300, 0.9, 16, '#e9dcc0', 1, -20, 50);
    spray(soft, x, y, 4, lite ? 4 : 14, 220, 0.8, 8, '#6b4a2e', 3, 600, 260, 0.35);
    if (!lite) streakFan(x, y, 10, 0, TAU, 10, 640, 0.2, 2.4, 0xfff1d0);
    if (run) punchFrom(run, x, y, 0.8, -2.0, 1400);
    st.flash = Math.max(st.flash, lite ? 0 : 0.12);
  };
  // Kills already in this frame's event list become pop ghosts right away.
  fx.collectPops = function (run) {
    const list = run && run.fx;
    if (!list) return;
    for (let i = 0; i < list.length; i++) if (list[i].k === 'kill') popOf(list[i]);
  };
  fx.ring = ring;
  fx.lightPool = function (x, z, range, color, intensity) {
    if (inEmit) return;
    pool(x, z, range, color, intensity);
  };
  // A puff under the hero's foot, made from whatever the ground is.
  fx.footstep = function (x, z, biome) {
    if (!soft) return;
    const a = rnd() * TAU;
    if (biome === 'marsh') {
      ring(x, z, 3, 18, 0.5, '#cfeefc', 0.2, 1.2);
      for (let n = 0; n < 3; n++) {
        const b = a + n * 2.1;
        soft.add(x, 3, z, Math.cos(b) * 30, 70 + rnd() * 40, Math.sin(b) * 30, 0.4, 4, '#d8f2ff', 0, 500, 1);
      }
    } else if (biome === 'ice') {
      for (let n = 0; n < 3; n++) {
        const b = a + n * 2.1;
        soft.add(x, 3, z, Math.cos(b) * 26, 22 + rnd() * 14, Math.sin(b) * 26, 0.55, 7, '#f4f8ff', 1, 20, 3, 1.1);
      }
    } else if (biome === 'lava') {
      for (let n = 0; n < 2; n++) glow.add(x, 3, z, (rnd() - 0.5) * 40, 60 + rnd() * 50, (rnd() - 0.5) * 40, 0.5, 3.5, '#ff8a2a', 0, 120, 1);
      soft.add(x, 4, z, (rnd() - 0.5) * 20, 18, (rnd() - 0.5) * 20, 0.6, 8, '#4a3a3e', 1, -10, 2, 1.0);
    } else if (biome === 'village') {
      soft.add(x, 3, z, Math.cos(a) * 18, 14, Math.sin(a) * 18, 0.45, 7, '#d6cbb8', 1, 0, 3, 1.0);
    } else {
      for (let n = 0; n < 2; n++) {
        const b = a + n * Math.PI;
        soft.add(x, 3, z, Math.cos(b) * 22, 16 + rnd() * 10, Math.sin(b) * 22, 0.45, 7, '#e2d4a8', 1, 0, 3, 1.1);
      }
    }
  };
  let fireAcc = 0;
  fx.fire = function (x, y, r, dt) {
    if (dt <= 0) return;
    fireAcc += dt * 40;
    while (fireAcc > 1) {
      fireAcc -= 1;
      glow.add(x + (rnd() - 0.5) * r, 14, y + (rnd() - 0.5) * r, (rnd() - 0.5) * 10, 60 + rnd() * 50, (rnd() - 0.5) * 10, 0.6 + rnd() * 0.4, 9, rnd() < 0.5 ? '#ff8a1f' : '#ffd040', 0, -20, 1.5, -0.6);
      if (rnd() < 0.15) soft.add(x, 50, y, (rnd() - 0.5) * 10, 40, 10, 2.2, 18, '#50464c', 1, -5, 0.4, 1.8);
    }
  };
  R.fx = fx;

  // ---------- 2D overlay ----------
  const _pr = {};
  function outlined(ctx, text, x, y, size, color) {
    ctx.font = '700 ' + size + 'px Impact, "Arial Black", sans-serif';
    ctx.lineWidth = Math.max(3, size * 0.22);
    ctx.strokeStyle = '#1c1220';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }
  function arrowTo(ctx, w, h, wx, wy, color) {
    R.project(wx, 20, wy, _pr);
    if (!_pr.behind && _pr.x > 30 && _pr.x < w - 30 && _pr.y > 30 && _pr.y < h - 30) return;
    let sx = _pr.x; let sy = _pr.y;
    if (_pr.behind) { sx = w - sx; sy = h - sy; }
    const cx = w / 2; const cy = h / 2;
    const ang = Math.atan2(sy - cy, sx - cx);
    const padX = 28;
    const padTop = h > w ? 112 : 94;
    const padBot = h > w ? 168 : 112;
    const ex = R.clamp(sx, padX, w - padX);
    const ey = R.clamp(sy, padTop, h - padBot);
    ctx.save();
    ctx.translate(ex, ey);
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.moveTo(12, 0); ctx.lineTo(-9, -8); ctx.lineTo(-9, 8);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#1c1220';
    ctx.stroke();
    ctx.restore();
  }
  function drawWorldPill(ctx, wx, wy, hY, text, bg, fg) {
    if (!R.inView(wx, wy, 40)) return;
    R.project(wx, hY, wy, _pr);
    if (_pr.behind) return;
    ctx.save();
    ctx.font = '800 11px "Avenir Next", "Segoe UI", sans-serif';
    const tw = ctx.measureText(text).width + 14;
    const bx = _pr.x - tw / 2;
    const by = _pr.y - 11;
    ctx.fillStyle = bg;
    ctx.strokeStyle = '#1c1220';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(bx, by, tw, 20, 7);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, _pr.x, by + 10.5);
    ctx.restore();
  }
  // The bonfire arrow only shows when the fire is worth a trip: the flask is
  // dry, health is low, the bells cover the note, or the hero is in the storm.
  function needFire(run) {
    const p = run.player;
    if (!p) return false;
    if (p.estus != null && p.estus <= 0) return true;
    if (p.hpMax > 0 && p.hp / p.hpMax < 0.55) return true;
    if (run.note > 0 && p.bells >= run.note) return true;
    const s = run.storm;
    if (s && Math.hypot(p.x - s.x, p.y - s.y) > s.r) return true;
    return false;
  }
  // A floating number: a quick pop in, a drift up, a fade at the end.
  function drawFloat(ctx, f) {
    const max = f.max || 0.72;
    const life = f.life == null ? max : f.life;
    const age = max - life;
    let s = 1;
    if (age < 0.08) s = 0.55 + (age / 0.08) * 0.75;
    else if (age < 0.16) s = 1.3 - ((age - 0.08) / 0.08) * 0.3;
    const alpha = R.clamp(life / (max * 0.3), 0, 1);
    const heal = typeof f.text === 'string' && f.text.charAt(0) === '+';
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(_pr.x, _pr.y);
    if (f.big) {
      ctx.rotate(-0.08);
      ctx.scale(s * 1.08, s * 1.08);
      ctx.font = '700 26px Impact, "Arial Black", sans-serif';
      ctx.fillStyle = '#e23d28';
      ctx.fillText(f.text, 2.5, 2.5);
      outlined(ctx, f.text, 0, 0, 26, f.color || '#ffd23f');
    } else if (heal) {
      ctx.scale(s, s);
      ctx.font = '700 18px Impact, "Arial Black", sans-serif';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = '#123a1c';
      ctx.strokeText(f.text, 0, 0);
      ctx.fillStyle = f.color || '#8dff9a';
      ctx.fillText(f.text, 0, 0);
    } else {
      ctx.scale(s, s);
      outlined(ctx, f.text, 0, 0, 17, f.color);
    }
    ctx.restore();
  }
  function overlay(ctx, run, w, h, dpr, dt) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const Render = root.BonkRender;
    if (run.mode !== 'title') {
      // Health bars over hurt residents, and elite tags.
      for (let i = 0; i < run.enemies.length; i++) {
        const e = run.enemies[i];
        if (!e.alive || e.boss || e.submerged) continue;
        const hurt = e.hp < e.hpMax;
        if (!hurt && !e.affix) continue;
        if (!R.inView(e.x, e.y, 0)) continue;
        R.project(e.x, e.r * 2.6 + (FLY[e.kind] ? 20 : 0), e.y, _pr);
        if (_pr.behind) continue;
        const bw = Math.max(22, e.r * 1.8);
        if (hurt) {
          const k = Math.max(0, e.hp / e.hpMax);
          ctx.fillStyle = 'rgba(28,18,32,0.85)';
          ctx.fillRect(_pr.x - bw / 2 - 1.5, _pr.y - 1.5, bw + 3, 7);
          ctx.fillStyle = e.affix ? '#ffd23f' : '#ff5a6a';
          ctx.fillRect(_pr.x - bw / 2, _pr.y, bw * k, 4);
        }
        if (e.affix) {
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          outlined(ctx, String(e.affix).toUpperCase(), _pr.x, _pr.y - 3, 12, '#ffd23f');
        }
      }
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < run.floats.length; i++) {
        const f = run.floats[i];
        R.project(f.x, 34, f.y, _pr);
        if (_pr.behind) continue;
        drawFloat(ctx, f);
      }
      if (!run.cine && run.mode !== 'dead') {
        const S = R.Sim();
        if (S && S.MERCHANT && Math.hypot(run.player.x - S.MERCHANT.x, run.player.y - S.MERCHANT.y) < 380) {
          drawWorldPill(ctx, S.MERCHANT.x, S.MERCHANT.y, 62, 'ODDS & ENDS', '#f3e2bc', '#1c1220');
        }
        const stain = run.pickups.find(function (pk) { return pk.alive && pk.kind === 'stain'; });
        if (stain) {
          drawWorldPill(ctx, stain.x, stain.y, 44, 'LOST', '#ffb703', '#1c1220');
          arrowTo(ctx, w, h, stain.x, stain.y, '#ffb703');
        }
        if (needFire(run)) {
          const fire = run.props.find(function (p) { return p.kind === 'bonfire'; });
          if (fire) arrowTo(ctx, w, h, fire.x, fire.y, '#e23d28');
        }
        if (run.supply) arrowTo(ctx, w, h, run.supply.x, run.supply.y, '#3db7e0');
        if (run.meeting) arrowTo(ctx, w, h, run.meeting.x, run.meeting.y, '#ffd23f');
        if (run.time >= 240 && !run.sumpBeaten && !run.sumpAwake) {
          arrowTo(ctx, w, h, 480, 1960, '#49d17d');
        }
        for (let i = 0; i < run.enemies.length; i++) {
          const e = run.enemies[i];
          if (e.alive && e.boss) arrowTo(ctx, w, h, e.x, e.y, '#c86bff');
        }
      }
    }
    if (Render && Render.drawHud) Render.drawHud(ctx, run, w, h, dpr, dt);
  }
  const FLY = { pest: 1, boo: 1, boss3: 1 };

  // The train lane flashes red during its warning, as the 2D dashed line does.
  function trainWarn(run) {
    const tr = run.train;
    if (!tr || !(tr.warn > 0)) return;
    const W = R.Sim().WORLD;
    const pulse = 0.55 + 0.35 * Math.sin(run.time * 18);
    // The strip shader is faint on its own, so a solid layer goes under the stripes.
    addDecalRGB(M.RECT, W / 2, tr.y, 1.85, W / 2 - 40, 26, 0, 1, 0, 0, 1.0, 0.16, 0.1, 1);
    addDecalRGB(M.RECT, W / 2, tr.y, 1.9, W / 2 - 40, 26, 0, 1, 0, 1, 1.0, 0.2, 0.12, pulse);
  }

  function updateAmbient(run, state) {
    const lite = !!run.reduced;
    if (ambient) ambient.visible = !lite;
    if (grass) grass.visible = true;
    if (!ambient && !grass) return;
    refreshBiome();
    const c = state.cam;
    ambU.uCenter.value.set(c.x, c.z - 120);
    ambU.uNightA.value = state.nightK;
    const s = run.storm;
    if (s && run.mode !== 'title') ambU.uStorm.value.set(s.x, s.y, Math.max(1, s.r), 1);
    else ambU.uStorm.value.set(0, 0, 1e5, 0);
  }

  // ---------- frame ----------
  // Runs before the actors draw, since they add shadows, lanes and the swing to the decals.
  fx.begin = function () {
    base.n = 0;
    tele.n = 0;
    if (ribbon) ribbon.visible = false;
  };
  function update(run, dt, state, realDt) {
    dtNow = dt;
    drainFx(run);
    drawZones(run);
    trainWarn(run);
    drawProjectiles(run, dt, run.mode === 'title' ? state.time : run.time);
    drawJuice(run, dt, run.time);
    drawRings(dt);
    drawExplosions(dt);
    updateStorm(run);
    // The shield bubble and the slow-motion tint.
    if (run.player && run.player.shield > 0 && run.mode !== 'title') {
      addDecalRGB(M.RING, run.player.x, run.player.y, 2, run.player.r + 12, run.player.r + 12, 0, 0, 0.18, 0, 0.6, 1.6, 2.2, 0.8);
    }
    endDecals();
    // Light pools collect across the whole frame (world, actors and fx all emit),
    // so they upload here and start over afterwards.
    pools.end();
    pools.n = 0;
    const boost = 1 + state.nightK * 0.2;
    soft.step(dt, 1);
    glow.step(dt, 1.15 * boost);
    const scale = state.h * state.dpr * state.camera.projectionMatrix.elements[5] * 0.5;
    soft.mat.uniforms.uScale.value = scale;
    glow.mat.uniforms.uScale.value = scale;
    ambU.uScale.value = scale;
    updateAmbient(run, state);
    // Screen effects decay in real time.
    state.flash = Math.max(0, state.flash - realDt * 2.4);
    state.hurt = Math.max(0, state.hurt - realDt * 1.2);
    const p = run.player;
    if (p && run.mode === 'play' && p.hpMax > 0 && p.hp / p.hpMax < 0.3) {
      state.hurt = Math.max(state.hurt, (0.3 - p.hp / p.hpMax) * 1.6 + (run.reduced ? 0.08 : (Math.sin(state.time * 6) + 1) * 0.07));
    }
    const slowGoal = run.timeScale > 0 && run.timeScale < 1 ? 1 - run.timeScale : 0;
    state.slow += (slowGoal - state.slow) * Math.min(1, realDt * 10);
  }

  function build(s, state) {
    scene = s;
    st = state;
    if (!R.uniforms.uHero) R.uniforms.uHero = { value: new T.Vector3(1200, 0, 1200) };
    soft = new PointSystem(2400, false);
    glow = new PointSystem(2400, true);
    scene.add(soft.points);
    scene.add(glow.points);
    pools = new DecalLayer(48, true, 3);
    base = new DecalLayer(600, false, 5);
    tele = new DecalLayer(160, false, 6);
    buildStorm();
    buildBeams();
    buildRibbon();
    wrapEmit();
    refreshBiome();
    const q = state.quality || 'high';
    buildAmbient(q === 'high' ? 600 : q === 'medium' ? 300 : 120);
    if (q === 'high') buildGrass(2400, true);
    else if (q === 'medium') buildGrass(1200, false);
  }

  fx.build = build;
  fx.update = update;
  fx.overlay = overlay;
})(typeof self !== 'undefined' ? self : this);
