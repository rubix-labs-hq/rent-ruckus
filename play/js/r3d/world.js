// The island: a procedural biome terrain, the sea, marsh water with lily
// pads, the drop pad and road, lava pads, snowbanks, chunked dressing and
// the trees that frame the shore.
(function (root) {
  'use strict';

  const R = root.R3D = root.R3D || {};
  const T = root.THREE;
  const TAU = Math.PI * 2;

  const PAD = 520;          // terrain reaches this far past the world edge
  const BN = 256;           // biome weight texture resolution
  let W = 2400;
  let SPAN = W + PAD * 2;

  let terrain = null;
  let sea = null;
  let biomeTex = null;
  let waterMask = null;
  const U0 = R.uniforms || {};
  const TU = {
    uTime: U0.uTime || { value: 0 },
    uLava: { value: 1 },
    uSky: { value: new T.Color(0xbfe3ff) },
  };
  const DAY_SKY = new T.Color(0xbfe3ff);
  const NIGHT_SKY = new T.Color(0x2a3a70);

  // ---------- shared shape functions (mirrored in the shaders) ----------
  function coastWob(x, z) {
    return Math.sin(x * 0.007 + 1.3) * 28 + Math.sin(z * 0.009 + 0.7) * 22 + Math.sin((x + z) * 0.013) * 12;
  }
  function boxDist(x, z) {
    const dx = Math.max(-x, x - W, 0);
    const dz = Math.max(-z, z - W, 0);
    const inside = Math.min(Math.min(x, W - x), Math.min(z, W - z));
    if (dx === 0 && dz === 0) return -inside;
    return Math.hypot(dx, dz);
  }
  function heightAt(x, z) {
    const d = boxDist(x, z) - 30 - coastWob(x, z) * 0.6;
    if (d <= 0) return 0;
    const k = Math.min(1, d / 260);
    return -52 * k * k * (3 - 2 * k);
  }

  function onPad(x, y) {
    const pads = R.Sim().LAVA_PADS;
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      const dx = x - p.x; const dy = y - p.y;
      if (dx * dx + dy * dy < p.r * p.r) return true;
    }
    return false;
  }
  // Height actors stand at: the lava pads are raised stone.
  R.groundAt = function (x, y) { return onPad(x, y) ? 7 : 0; };

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function smooth(a, b, v) { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

  // Render-only value noise for building masks. Never touches the sim stream.
  function vnoise(x, y) {
    const xi = Math.floor(x); const yi = Math.floor(y);
    const xf = x - xi; const yf = y - yi;
    const h = function (i, j) { return (R.hash(i, j) & 0xffff) / 65535; };
    const u = xf * xf * (3 - 2 * xf); const v = yf * yf * (3 - 2 * yf);
    const a = h(xi, yi) + (h(xi + 1, yi) - h(xi, yi)) * u;
    const b = h(xi, yi + 1) + (h(xi + 1, yi + 1) - h(xi, yi + 1)) * u;
    return a + (b - a) * v;
  }

  // ---------- biome weights ----------
  function wob(t, seed) { return Math.sin(t * 0.021 + seed) * 14 + Math.sin(t * 0.057 + seed * 2.3) * 7; }
  // A soft edge for looks, except lava, which keeps the sim's exact edge
  // because standing in it hurts.
  function biomeKey(x, y) {
    const S = R.Sim();
    if (x < -10 || y < -10 || x > W + 10 || y > W + 10) return 'sand';
    if (S.biomeAt(x, y) === 'lava') return 'lava';
    const b = S.biomeAt(x + wob(y, 1.7), y + wob(x, 4.1));
    return b === 'lava' ? S.biomeAt(x, y) : b;
  }

  function boxBlur(src, n, r) {
    const tmp = new Float32Array(n * n);
    const out = new Float32Array(n * n);
    const k = 1 / (r * 2 + 1);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let d = -r; d <= r; d++) s += src[j * n + clamp(i + d, 0, n - 1)];
        tmp[j * n + i] = s * k;
      }
    }
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let d = -r; d <= r; d++) s += tmp[clamp(j + d, 0, n - 1) * n + i];
        out[j * n + i] = s * k;
      }
    }
    return out;
  }

  // RGBA = grass, ice, lava, marsh. Village is what is left over.
  // UV = ((x + PAD) / SPAN, 1 - (z + PAD) / SPAN), so row j sits at
  // z = (1 - (j + 0.5) / BN) * SPAN - PAD.
  function buildBiomeTex() {
    const n = BN * BN;
    const chans = [new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)];
    const CH = { grass: 0, ice: 1, lava: 2, marsh: 3 };
    for (let j = 0; j < BN; j++) {
      const z = (1 - (j + 0.5) / BN) * SPAN - PAD;
      for (let i = 0; i < BN; i++) {
        const x = (i + 0.5) / BN * SPAN - PAD;
        const c = CH[biomeKey(x, z)];
        if (c !== undefined) chans[c][j * BN + i] = 1;
      }
    }
    const data = new Uint8Array(n * 4);
    for (let c = 0; c < 4; c++) {
      const b = boxBlur(boxBlur(chans[c], BN, 2), BN, 1);
      for (let p = 0; p < n; p++) data[p * 4 + c] = Math.round(clamp(b[p], 0, 1) * 255);
    }
    const tex = new T.DataTexture(data, BN, BN, T.RGBAFormat, T.UnsignedByteType);
    tex.magFilter = T.LinearFilter;
    tex.minFilter = T.LinearFilter;
    tex.wrapS = tex.wrapT = T.ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    // The lava corner must read blue, or the row order is upside down.
    const u = (2200 + PAD) / SPAN; const v = 1 - (200 + PAD) / SPAN;
    const pi = Math.floor(u * BN); const pj = Math.floor(v * BN);
    if (data[(pj * BN + pi) * 4 + 2] < 200) console.warn('biome texture rows look flipped');
    return tex;
  }

  // ---------- GLSL helpers ----------
  const NOISE = [
    '#define RRC(r, g, b) pow(vec3(r, g, b), vec3(2.2))',
    'float rrHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }',
    'vec2 rrHash2(vec2 p){ p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3))); return fract(sin(p) * 43758.5453); }',
    'float rrNoise(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);',
    '  return mix(mix(rrHash(i), rrHash(i + vec2(1.0, 0.0)), u.x), mix(rrHash(i + vec2(0.0, 1.0)), rrHash(i + vec2(1.0, 1.0)), u.x), u.y); }',
    'float rrFbm(vec2 p){ float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * rrNoise(p); p *= 2.03; a *= 0.5; } return v; }',
    // x: distance to the nearest seed, y: gap to the second (0 on a border), z: cell hash.
    'vec3 rrVoro(vec2 p){',
    '  vec2 n = floor(p); vec2 f = fract(p);',
    '  float d1 = 8.0; float d2 = 8.0; vec2 id = n;',
    '  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {',
    '    vec2 g = vec2(float(i), float(j));',
    '    vec2 r = g + rrHash2(n + g) * 0.85 + 0.075 - f;',
    '    float d = dot(r, r);',
    '    if (d < d1) { d2 = d1; d1 = d; id = n + g; } else if (d < d2) { d2 = d; }',
    '  }',
    '  d1 = sqrt(d1); d2 = sqrt(d2);',
    '  return vec3(d1, d2 - d1, rrHash(id));',
    '}',
  ].join('\n');
  const COAST = [
    'float coastWob(vec2 p){ return sin(p.x * 0.007 + 1.3) * 28.0 + sin(p.y * 0.009 + 0.7) * 22.0 + sin((p.x + p.y) * 0.013) * 12.0; }',
    'float boxDist(vec2 p){ vec2 d = max(vec2(-p.x, -p.y), p - vec2(uW)); d = max(d, vec2(0.0)); float ins = min(min(p.x, uW - p.x), min(p.y, uW - p.y)); return (d.x == 0.0 && d.y == 0.0) ? -ins : length(d); }',
  ].join('\n');

  function rep(src, needle, text, tag) {
    return R.shaderReplace ? R.shaderReplace(src, needle, text, tag) : src.replace(needle, text);
  }

  // ---------- terrain ----------
  const TERRAIN_FS = [
    '  vec2 P = vWXZ;',
    '  vec2 bUv = vec2((P.x + uPad) / uSpan, 1.0 - (P.y + uPad) / uSpan);',
    '  vec4 bw = texture2D(uBiome, bUv);',
    '  float wV0 = max(0.0, 1.0 - bw.r - bw.g - bw.b - bw.a);',
    // Sharpen the blurred weights so biomes meet in a crisp seam.
    '  vec4 w4 = bw * bw * bw; float wV = wV0 * wV0 * wV0;',
    '  float wSum = max(1e-4, w4.r + w4.g + w4.b + w4.a + wV);',
    '  w4 /= wSum; wV /= wSum;',
    '  float sd = boxDist(P) - 30.0 - coastWob(P) * 0.6;',
    '  float wS = smoothstep(-95.0, -40.0, sd + (rrNoise(P * 0.03) - 0.5) * 36.0);',
    '  float big = rrFbm(P * 0.004);',
    '  float mid = rrNoise(P * 0.045);',
    '  vec3 col = vec3(0.0); float rough = 0.0; vec3 emi = vec3(0.0);',
    // Meadow: dappled emerald and chartreuse, blade streaks, flower specks.
    '  if (w4.r > 0.01) {',
    '    float dap = smoothstep(0.38, 0.72, big + (mid - 0.5) * 0.4);',
    '    vec3 gc = mix(RRC(0.22, 0.55, 0.25), RRC(0.52, 0.77, 0.27), dap);',
    '    gc *= 0.88 + 0.22 * rrNoise(P * vec2(0.55, 0.16));',
    '#if RR_DETAIL > 0',
    '    vec2 fc = floor(P / 7.0); vec2 fo = rrHash2(fc + 3.1); float fh = rrHash(fc + 17.0);',
    '    float fd = length(fract(P / 7.0) - (0.2 + fo * 0.6)) * 7.0;',
    '    if (fh < 0.07 && fd < 1.2) {',
    '      float pick = fract(fh * 53.0);',
    '      vec3 fl = pick < 0.3 ? RRC(1.0, 0.97, 0.9) : pick < 0.55 ? RRC(1.0, 0.82, 0.25) : pick < 0.8 ? RRC(1.0, 0.56, 0.76) : RRC(0.7, 0.85, 1.0);',
    '      gc = mix(gc, fl, smoothstep(1.2, 0.6, fd));',
    '    }',
    '#endif',
    '    col += gc * w4.r; rough += 0.92 * w4.r;',
    '  }',
    // Ice: glistening snow, wind drifts and twinkling frost glints.
    '  if (w4.g > 0.01) {',
    '    vec3 sn = mix(RRC(0.74, 0.83, 0.9), RRC(0.88, 0.92, 0.95), smoothstep(0.3, 0.7, big * 0.7 + mid * 0.4));',
    '    sn = mix(sn, RRC(0.62, 0.74, 0.88), smoothstep(0.55, 0.8, rrNoise(P * vec2(0.02, 0.06))) * 0.7);',
    '#if RR_DETAIL > 0',
    '    vec2 gcl = floor(P / 3.0); float gh = rrHash(gcl);',
    '    float gd = length(fract(P / 3.0) - 0.5);',
    '    float tw = 0.5 + 0.5 * sin(uTime * 3.0 + gh * 60.0 + dot(vViewPosition.xy, vec2(0.045, 0.03)));',
    '    emi += vec3(0.9, 0.96, 1.0) * step(0.93, gh) * smoothstep(0.32, 0.0, gd) * pow(tw, 6.0) * 2.4 * w4.g;',
    '#endif',
    '    col += sn * w4.g; rough += 0.55 * w4.g;',
    '  }',
    // Lava: basalt plates with molten cracks that flow and pulse.
    '  if (w4.b > 0.01) {',
    '    float flow = rrFbm(P * 0.012 + vec2(uTime * 0.05, -uTime * 0.035));',
    '    vec3 molten = mix(RRC(1.0, 0.36, 0.06), RRC(1.0, 0.8, 0.28), smoothstep(0.45, 0.9, flow));',
    '#if RR_DETAIL > 0',
    '    vec3 vo = rrVoro(P / 17.0 + (vec2(rrNoise(P * 0.03), rrNoise(P * 0.03 + 7.0)) - 0.5) * 0.5);',
    '    float crack = 1.0 - smoothstep(0.03, 0.12, vo.y);',
    '    float ph = vo.z;',
    '#else',
    '    float crack = smoothstep(0.62, 0.7, rrNoise(P * 0.06));',
    '    float ph = mid;',
    '#endif',
    '    float pulse = 0.7 + 0.5 * flow + 0.15 * sin(uTime * 2.1 + P.x * 0.02 + ph * 6.0);',
    '    vec3 crust = mix(RRC(0.16, 0.085, 0.065), RRC(0.26, 0.15, 0.11), ph) * (0.8 + 0.35 * mid);',
    '    vec3 lc = mix(crust, molten * 0.5, crack);',
    '    float halo = 0.0;',
    '    for (int i = 0; i < 4; i++) { float d = length(P - uPads[i].xy); halo = max(halo, smoothstep(uPads[i].z + 34.0, uPads[i].z + 2.0, d)); }',
    '    emi += molten * (crack * 2.3 + halo * 0.9) * pulse * uLava * w4.b;',
    '    col += lc * w4.b; rough += mix(0.7, 0.3, crack) * w4.b;',
    '  }',
    // Marsh: wet moss under the water.
    '  if (w4.a > 0.01) {',
    '    vec3 mc = mix(RRC(0.29, 0.38, 0.22), RRC(0.4, 0.48, 0.29), smoothstep(0.3, 0.7, big + mid * 0.3));',
    '    mc *= 0.85 + 0.25 * rrNoise(P * 0.12);',
    '    col += mc * w4.a; rough += 0.6 * w4.a;',
    '  }',
    // Village: warm sunlit cobbles with soft sandstone mortar.
    '  if (wV > 0.01) {',
    '#if RR_DETAIL > 0',
    '    vec3 cb = rrVoro(P / 12.5);',
    '    float mortar = 1.0 - smoothstep(0.035, 0.115, cb.y);',
    '    vec3 stone = mix(RRC(0.79, 0.68, 0.50), RRC(0.90, 0.80, 0.61), cb.z);',
    '    stone *= 0.90 + 0.14 * rrNoise(P * 0.30 + cb.z * 10.0);',
    '    stone *= 0.95 + 0.08 * (1.0 - smoothstep(0.0, 0.7, cb.x));',
    '    vec3 vc = mix(stone, RRC(0.56, 0.44, 0.31), mortar * 0.68);',
    '#else',
    '    vec3 vc = mix(RRC(0.8, 0.68, 0.48), RRC(0.86, 0.75, 0.55), mid);',
    '#endif',
    '    vc *= 0.86 + 0.28 * big;',
    '    col += vc * wV; rough += 0.85 * wV;',
    '  }',
    // Borders: ash at the lava, lacy frost at the ice, mud at the marsh.
    '  float eL = smoothstep(0.04, 0.3, bw.b) * (1.0 - smoothstep(0.48, 0.6, bw.b));',
    '  col = mix(col, RRC(0.32, 0.29, 0.27) * (0.8 + 0.4 * mid), eL * smoothstep(0.3, 0.55, rrFbm(P * 0.05) + eL * 0.35));',
    '  float eI = smoothstep(0.05, 0.3, bw.g) * (1.0 - smoothstep(0.42, 0.6, bw.g));',
    '  col = mix(col, RRC(0.93, 0.97, 1.0), eI * smoothstep(0.62, 0.7, rrNoise(P * 0.17) * 0.65 + rrNoise(P * 0.43) * 0.35 + eI * 0.25) * 0.9);',
    '  float eM = smoothstep(0.05, 0.3, bw.a) * (1.0 - smoothstep(0.45, 0.62, bw.a));',
    '  col = mix(col, RRC(0.33, 0.26, 0.17), eM * smoothstep(0.4, 0.6, rrFbm(P * 0.04)) * 0.8);',
    // Beach, with a wet band where the waves reach.
    '  vec3 sc = mix(RRC(0.9, 0.82, 0.61), RRC(0.84, 0.74, 0.52), mid) * (0.95 + 0.08 * rrNoise(P * 0.5));',
    '  float wet = smoothstep(28.0, 70.0, sd);',
    '  sc = mix(sc, RRC(0.6, 0.5, 0.35), wet * 0.7);',
    '  col = mix(col, sc, wS); rough = mix(rough, mix(0.95, 0.35, wet), wS);',
    '  emi *= 1.0 - wS;',
    // Slow cloud shadows.
    '  float cloud = smoothstep(0.48, 0.72, rrFbm(P * 0.0011 + vec2(uTime * 0.012, uTime * 0.006)));',
    '  col *= 1.0 - cloud * 0.2;',
    '  diffuseColor.rgb = col;',
  ].join('\n');

  function buildTerrain(scene, detail) {
    const seg = 200;
    const geo = new T.PlaneGeometry(SPAN, SPAN, seg, seg);
    geo.rotateX(-Math.PI / 2);
    geo.translate(W / 2, 0, W / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
    geo.computeVertexNormals();
    const pads = R.Sim().LAVA_PADS;
    const padU = [];
    for (let i = 0; i < 4; i++) {
      const p = pads[i] || { x: -9999, y: -9999, r: 0 };
      padU.push(new T.Vector3(p.x, p.y, p.r));
    }
    const mat = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
    mat.onBeforeCompile = function (shader) {
      shader.uniforms.uTime = TU.uTime;
      shader.uniforms.uLava = TU.uLava;
      shader.uniforms.uBiome = { value: biomeTex };
      shader.uniforms.uPad = { value: PAD };
      shader.uniforms.uSpan = { value: SPAN };
      shader.uniforms.uW = { value: W };
      shader.uniforms.uPads = { value: padU };
      shader.defines = shader.defines || {};
      shader.defines.RR_DETAIL = detail;
      shader.vertexShader = rep(shader.vertexShader, '#include <common>', '#include <common>\nvarying vec2 vWXZ;', 'ter-v');
      shader.vertexShader = rep(shader.vertexShader, '#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWXZ = (modelMatrix * vec4(transformed, 1.0)).xz;', 'ter-wp');
      shader.fragmentShader = rep(shader.fragmentShader, '#include <common>', [
        '#include <common>',
        'varying vec2 vWXZ;',
        'uniform float uTime; uniform float uLava; uniform sampler2D uBiome; uniform float uPad; uniform float uSpan; uniform float uW;',
        'uniform vec3 uPads[4];',
        NOISE, COAST,
      ].join('\n'), 'ter-f');
      shader.fragmentShader = rep(shader.fragmentShader, '#include <map_fragment>', '#include <map_fragment>\n' + TERRAIN_FS, 'ter-map');
      shader.fragmentShader = rep(shader.fragmentShader, '#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = rough;', 'ter-rough');
      shader.fragmentShader = rep(shader.fragmentShader, '#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += emi;', 'ter-emi');
      R.patchLightRamp(shader);
    };
    mat.customProgramCacheKey = function () { return 'rr-terrain2-' + detail; };
    terrain = new T.Mesh(geo, mat);
    terrain.receiveShadow = true;
    terrain.renderOrder = -2;
    scene.add(terrain);
  }

  // ---------- sea ----------
  function buildSea(scene) {
    const geo = new T.PlaneGeometry(14000, 14000, 1, 1);
    geo.rotateX(-Math.PI / 2);
    geo.translate(W / 2, -12, W / 2);
    const mat = new T.MeshStandardMaterial({ color: 0x1f7fa0, roughness: 0.34, metalness: 0.0 });
    mat.onBeforeCompile = function (shader) {
      shader.uniforms.uTime = TU.uTime;
      shader.uniforms.uW = { value: W };
      shader.uniforms.uSky = TU.uSky;
      shader.uniforms.uSunDirView = R.uniforms.uSunDirView;
      shader.uniforms.uNight = R.uniforms.uNight;
      shader.vertexShader = rep(shader.vertexShader, '#include <common>', '#include <common>\nvarying vec2 vWXZ;', 'sea-v');
      shader.vertexShader = rep(shader.vertexShader, '#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWXZ = (modelMatrix * vec4(transformed, 1.0)).xz;', 'sea-wp');
      shader.fragmentShader = rep(shader.fragmentShader, '#include <common>', '#include <common>\nvarying vec2 vWXZ;\nuniform float uTime;\nuniform float uW;\nuniform vec3 uSky;\nuniform vec3 uSunDirView;\nuniform float uNight;\n' + NOISE + '\n' + COAST, 'sea-f');
      shader.fragmentShader = rep(shader.fragmentShader, '#include <color_fragment>', [
        '#include <color_fragment>',
        '  float sd = boxDist(vWXZ) - 30.0 - coastWob(vWXZ) * 0.6;',
        '  vec3 deep = vec3(0.03, 0.22, 0.36);',
        '  vec3 shallow = vec3(0.16, 0.62, 0.66);',
        '  float sh = smoothstep(520.0, 60.0, sd);',
        '  diffuseColor.rgb = mix(deep, shallow, sh);',
        '  float w = rrFbm(vWXZ * 0.01 + vec2(uTime * 0.03, uTime * 0.02));',
        '  diffuseColor.rgb += (w - 0.5) * 0.08;',
        '  float band = sd - 82.0 - sin(uTime * 1.3 + vWXZ.x * 0.01) * 6.0;',
        '  float foam = smoothstep(26.0, 0.0, abs(band)) * (0.55 + 0.45 * rrNoise(vWXZ * 0.08 + uTime));',
        '  float foam2 = smoothstep(10.0, 0.0, abs(sd - 130.0 - sin(uTime * 0.9 + vWXZ.y * 0.012) * 14.0)) * 0.5;',
        '  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95, 0.98, 1.0), clamp(foam + foam2, 0.0, 1.0));',
      ].join('\n'), 'sea-col');
      shader.fragmentShader = rep(shader.fragmentShader, '#include <normal_fragment_maps>', [
        '#include <normal_fragment_maps>',
        '  vec2 q = vWXZ * 0.02;',
        '  float e = 0.6;',
        '  float h0 = rrNoise(q + uTime * 0.25) + rrNoise(q * 2.3 - uTime * 0.31) * 0.5;',
        '  float hx = rrNoise(q + vec2(e, 0.0) + uTime * 0.25) + rrNoise((q + vec2(e, 0.0)) * 2.3 - uTime * 0.31) * 0.5;',
        '  float hz = rrNoise(q + vec2(0.0, e) + uTime * 0.25) + rrNoise((q + vec2(0.0, e)) * 2.3 - uTime * 0.31) * 0.5;',
        '  vec3 wn = normalize(vec3((h0 - hx) * 0.55, 1.0, (h0 - hz) * 0.55));',
        '  normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);',
      ].join('\n'), 'sea-n');
      // Sky in the grazing angles and sun glints that wink on the swell.
      shader.fragmentShader = rep(shader.fragmentShader, '#include <opaque_fragment>', [
        '  vec3 vdir = normalize(vViewPosition);',
        '  float fres = pow(1.0 - saturate(dot(normal, vdir)), 4.0);',
        '  outgoingLight = mix(outgoingLight, uSky * (1.0 - uNight * 0.5), fres * 0.6);',
        '  float sp = pow(saturate(dot(reflect(-uSunDirView, normal), vdir)), 220.0);',
        '  float twk = step(0.55, rrNoise(vWXZ * 0.35 + vec2(uTime * 0.9, -uTime * 0.6)));',
        '  outgoingLight += vec3(1.0, 0.95, 0.85) * sp * twk * 4.0 * (1.0 - uNight * 0.75);',
        '#include <opaque_fragment>',
      ].join('\n'), 'sea-out');
    };
    mat.customProgramCacheKey = function () { return 'rr-sea2'; };
    sea = new T.Mesh(geo, mat);
    sea.receiveShadow = true;
    scene.add(sea);
  }

  // ---------- marsh water and lily pads ----------
  const MX0 = -60; const MZ0 = 1440; const MS = 1020; const MN = 192;
  function maskAt(x, z) {
    if (!waterMask) return 0;
    const i = clamp(Math.floor((x - MX0) / MS * MN), 0, MN - 1);
    const j = clamp(Math.floor((z - MZ0) / MS * MN), 0, MN - 1);
    return waterMask[j * MN + i];
  }
  function buildWaterMask() {
    const S = R.Sim();
    const raw = new Float32Array(MN * MN);
    for (let j = 0; j < MN; j++) {
      const z = MZ0 + (j + 0.5) / MN * MS;
      for (let i = 0; i < MN; i++) {
        const x = MX0 + (i + 0.5) / MN * MS;
        if (x < 0 || z > W || S.biomeAt(x, z) !== 'marsh') continue;
        const inMarsh = Math.min(900 - x, z - 1500);
        const inIsland = -boxDist(x, z) - 40;
        const inner = smooth(10, 70, Math.min(inMarsh, inIsland));
        const m = vnoise(x / 120, z / 120) * 0.62 + vnoise(x / 46 + 7.3, z / 46 + 3.1) * 0.38;
        raw[j * MN + i] = smooth(0.5, 0.62, m) * inner;
      }
    }
    const b = boxBlur(raw, MN, 1);
    const data = new Uint8Array(MN * MN * 4);
    for (let p = 0; p < MN * MN; p++) {
      const v = Math.round(clamp(b[p], 0, 1) * 255);
      data[p * 4] = v; data[p * 4 + 1] = v; data[p * 4 + 2] = v; data[p * 4 + 3] = 255;
    }
    waterMask = b;
    const tex = new T.DataTexture(data, MN, MN, T.RGBAFormat, T.UnsignedByteType);
    tex.magFilter = T.LinearFilter;
    tex.minFilter = T.LinearFilter;
    tex.wrapS = tex.wrapT = T.ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  }

  function buildWater(scene) {
    const tex = buildWaterMask();
    const geo = new T.PlaneGeometry(MS, MS, 1, 1);
    geo.rotateX(-Math.PI / 2);
    geo.translate(MX0 + MS / 2, 0.65, MZ0 + MS / 2);
    const uniforms = T.UniformsUtils.merge([T.UniformsLib.fog, {
      uMask: { value: null }, uRect: { value: new T.Vector3(MX0, MZ0, MS) },
      uDeep: { value: new T.Color(0x1d4a46) }, uShallow: { value: new T.Color(0x5a8f6a) },
      uFoam: { value: new T.Color(0xe8f2e0) },
    }]);
    uniforms.uMask.value = tex;
    uniforms.uTime = TU.uTime;
    uniforms.uSky = TU.uSky;
    uniforms.uSunDirView = R.uniforms.uSunDirView;
    uniforms.uNight = R.uniforms.uNight;
    const mat = new T.ShaderMaterial({
      uniforms: uniforms,
      fog: true, transparent: true, depthWrite: false,
      vertexShader: [
        '#include <common>',
        '#include <fog_pars_vertex>',
        'varying vec3 vW;',
        'void main(){',
        '  vec4 wp = modelMatrix * vec4(position, 1.0);',
        '  vW = wp.xyz;',
        '  vec4 mvPosition = viewMatrix * wp;',
        '  gl_Position = projectionMatrix * mvPosition;',
        '#include <fog_vertex>',
        '}',
      ].join('\n'),
      fragmentShader: [
        '#include <common>',
        '#include <fog_pars_fragment>',
        'uniform sampler2D uMask; uniform vec3 uRect; uniform float uTime; uniform vec3 uSunDirView; uniform float uNight;',
        'uniform vec3 uSky; uniform vec3 uDeep; uniform vec3 uShallow; uniform vec3 uFoam;',
        'varying vec3 vW;',
        NOISE,
        'float wh(vec2 q){ return rrNoise(q + vec2(uTime * 0.18, uTime * 0.11)) + 0.5 * rrNoise(q * 2.7 - vec2(uTime * 0.23, -uTime * 0.17)); }',
        'void main(){',
        '  float m = texture2D(uMask, (vW.xz - uRect.xy) / uRect.z).r;',
        '  float edgeN = rrNoise(vW.xz * 0.08 + uTime * 0.2);',
        '  float a = smoothstep(0.38, 0.5, m + (edgeN - 0.5) * 0.08);',
        '  if (a < 0.01) discard;',
        '  vec2 q = vW.xz * 0.05;',
        '  float h0 = wh(q); float hx = wh(q + vec2(0.3, 0.0)); float hz = wh(q + vec2(0.0, 0.3));',
        '  vec3 n = normalize(vec3((h0 - hx) * 0.9, 1.0, (h0 - hz) * 0.9));',
        '  vec3 v = normalize(cameraPosition - vW);',
        '  vec3 sunW = normalize(uSunDirView * mat3(viewMatrix));',
        '  float depth = smoothstep(0.5, 0.95, m);',
        '  vec3 col = mix(uShallow, uDeep, depth);',
        '  col *= (0.55 + 0.45 * max(dot(n, sunW), 0.0)) * (1.0 - uNight * 0.6);',
        '  float fres = pow(1.0 - max(dot(n, v), 0.0), 4.0);',
        '  col = mix(col, uSky * (1.0 - uNight * 0.5), clamp(0.12 + fres * 0.88, 0.0, 1.0) * 0.55);',
        '  float spec = pow(max(dot(reflect(-sunW, n), v), 0.0), 160.0);',
        '  col += vec3(1.0, 0.95, 0.85) * spec * 2.5 * (1.0 - uNight * 0.7);',
        '  float rim = smoothstep(0.38, 0.48, m) * (1.0 - smoothstep(0.5, 0.62, m));',
        '  float fn = rrNoise(vW.xz * 0.25 + vec2(uTime * 0.4, -uTime * 0.3));',
        '  col = mix(col, uFoam * (1.0 - uNight * 0.5), rim * smoothstep(0.35, 0.7, fn) * 0.85);',
        '  gl_FragColor = vec4(col, a * mix(0.62, 0.88, depth));',
        '#include <tonemapping_fragment>',
        '#include <colorspace_fragment>',
        '#include <fog_fragment>',
        '}',
      ].join('\n'),
    });
    const water = new T.Mesh(geo, mat);
    water.renderOrder = 1;
    scene.add(water);
    buildLilies(scene);
  }

  function lilyMaterial(color, o) {
    o = o || {};
    const mat = new T.MeshStandardMaterial({ color: color, roughness: o.rough || 0.55, emissive: o.emissive || 0, emissiveIntensity: o.ei || 1 });
    mat.onBeforeCompile = function (shader) {
      shader.uniforms.uTime = TU.uTime;
      shader.vertexShader = rep(shader.vertexShader, '#include <common>', '#include <common>\nuniform float uTime;', 'lily-v');
      shader.vertexShader = rep(shader.vertexShader, '#include <begin_vertex>', [
        '#include <begin_vertex>',
        '#ifdef USE_INSTANCING',
        '  vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);',
        '#else',
        '  vec3 ip = vec3(0.0);',
        '#endif',
        '  float ph = ip.x * 0.071 + ip.z * 0.053;',
        '  float ra = sin(uTime * 0.35 + ph) * 0.18;',
        '  float cr = cos(ra); float sr = sin(ra);',
        '  transformed.xz = vec2(cr * transformed.x - sr * transformed.z, sr * transformed.x + cr * transformed.z);',
        '  transformed.y += sin(uTime * 1.3 + ph) * 0.04 + (transformed.x * sin(uTime * 0.9 + ph) + transformed.z * cos(uTime * 0.8 + ph * 1.3)) * 0.035;',
      ].join('\n'), 'lily-begin');
      R.patchLightRamp(shader);
    };
    mat.customProgramCacheKey = function () { return 'rr-lily'; };
    return mat;
  }

  function buildLilies(scene) {
    const spots = [];
    for (let k = 0; k < 900 && spots.length < 60; k++) {
      const hs = R.hash(k * 13 + 5, 4242);
      const x = (hs % 900);
      const z = 1500 + ((hs >>> 10) % 900);
      if (maskAt(x, z) < 0.72) continue;
      let close = false;
      for (let s = 0; s < spots.length; s++) {
        const o = spots[s];
        if ((o[0] - x) * (o[0] - x) + (o[1] - z) * (o[1] - z) < 26 * 26) { close = true; break; }
      }
      if (close) continue;
      spots.push([x, z, 6 + ((hs >>> 4) % 50) / 10, ((hs >>> 7) % 628) / 100, (hs >>> 20) % 3 === 0 ? ((hs >>> 22) & 1) + 1 : 0]);
    }
    if (!spots.length) return;
    const padGeo = new T.CircleGeometry(1, 18, 0.32, TAU - 0.64);
    padGeo.rotateX(-Math.PI / 2);
    const pads = new T.InstancedMesh(padGeo, lilyMaterial(0xffffff), spots.length);
    const blooms = spots.filter(function (s) { return s[4]; });
    const bloomGeo = new T.ConeGeometry(0.34, 0.42, 7);
    bloomGeo.rotateX(Math.PI);
    bloomGeo.translate(-0.25, 0.3, 0.12);
    const flowers = blooms.length ? new T.InstancedMesh(bloomGeo, lilyMaterial(0xffffff, { rough: 0.4, emissive: 0x3a2a2a, ei: 0.5 }), blooms.length) : null;
    const m = new T.Matrix4(); const q = new T.Quaternion(); const p = new T.Vector3(); const sc = new T.Vector3();
    const up = new T.Vector3(0, 1, 0);
    const c = new T.Color();
    let bi = 0;
    for (let i = 0; i < spots.length; i++) {
      const s = spots[i];
      p.set(s[0], 0.75 + (i % 3) * 0.03, s[1]);
      q.setFromAxisAngle(up, s[3]);
      sc.set(s[2], s[2], s[2]);
      m.compose(p, q, sc);
      pads.setMatrixAt(i, m);
      pads.setColorAt(i, c.set(i % 4 === 0 ? 0x6aa84a : i % 3 === 0 ? 0x3f7a34 : 0x55933f));
      if (s[4] && flowers) {
        flowers.setMatrixAt(bi, m);
        flowers.setColorAt(bi, c.set(s[4] === 1 ? 0xfff1d6 : 0xff9ac4));
        bi++;
      }
    }
    [pads, flowers].forEach(function (mesh) {
      if (!mesh) return;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      mesh.boundingSphere.radius += 20;
      mesh.frustumCulled = true;
      mesh.renderOrder = 2;
      scene.add(mesh);
    });
  }

  // ---------- drop pad and road ----------
  function buildDropPad(scene) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 512;
    const g = cv.getContext('2d');
    if (!g) return;
    const k = 256 / 86;
    g.translate(256, 256);
    g.scale(k, k);
    g.beginPath(); g.arc(0, 2, 85, 0, TAU); g.fillStyle = 'rgba(40,24,20,0.38)'; g.fill();
    g.beginPath(); g.arc(0, 0, 78, 0, TAU); g.fillStyle = '#efe0b6'; g.fill();
    g.lineWidth = 4; g.strokeStyle = '#1c1220'; g.stroke();
    g.beginPath(); g.arc(0, 0, 70, 0, TAU); g.lineWidth = 1.2; g.strokeStyle = 'rgba(28,18,32,0.35)'; g.stroke();
    g.beginPath(); g.arc(0, 0, 61, 0, TAU); g.strokeStyle = '#e23d28'; g.lineWidth = 6; g.setLineDash([14, 10]); g.stroke(); g.setLineDash([]);
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + Math.PI / 4;
      g.save(); g.rotate(a); g.translate(0, -48);
      g.beginPath(); g.moveTo(-6, -4); g.lineTo(6, -4); g.lineTo(0, 5); g.closePath();
      g.fillStyle = '#1c1220'; g.fill();
      g.restore();
    }
    g.fillStyle = '#1c1220';
    g.font = '700 30px Impact, "Arial Black", sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('DROP', 0, 1);
    const map = new T.CanvasTexture(cv);
    map.colorSpace = T.SRGBColorSpace;
    map.anisotropy = 8;
    const mat = new T.MeshStandardMaterial({
      // A slightly grey tint keeps the sunlit cream under the bloom threshold.
      map: map, color: 0xc9c0ae, transparent: true, depthWrite: false, roughness: 0.92, metalness: 0,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
    });
    mat.onBeforeCompile = function (shader) { R.patchLightRamp(shader); };
    mat.customProgramCacheKey = function () { return 'rr-droppad'; };
    const geo = new T.CircleGeometry(86, 72);
    geo.rotateX(-Math.PI / 2);
    const mesh = new T.Mesh(geo, mat);
    mesh.position.set(1200, 0.35, 1200);
    mesh.receiveShadow = true;
    mesh.renderOrder = -1;
    scene.add(mesh);
  }

  function roadPoint(t, out) {
    let ax; let ay; let bx; let by; let cx; let cy; let u;
    if (t < 0.5) { u = t * 2; ax = 1200; ay = 1200; bx = 1420; by = 1380; cx = 1560; cy = 1620; } else { u = (t - 0.5) * 2; ax = 1560; ay = 1620; bx = 1700; by = 1830; cx = 1900; cy = 1960; }
    out.x = (1 - u) * (1 - u) * ax + 2 * (1 - u) * u * bx + u * u * cx;
    out.y = (1 - u) * (1 - u) * ay + 2 * (1 - u) * u * by + u * u * cy;
    return out;
  }

  function buildRoad(scene) {
    const N = 140; const half = 25;
    const pos = new Float32Array((N + 1) * 2 * 3);
    const nor = new Float32Array((N + 1) * 2 * 3);
    const road = new Float32Array((N + 1) * 2 * 2);
    const idx = [];
    const a = { x: 0, y: 0 }; const b = { x: 0, y: 0 };
    let along = 0; let px = 0; let py = 0;
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      roadPoint(t, a);
      roadPoint(Math.min(1, t + 0.004), b);
      if (t >= 0.996) { roadPoint(t - 0.004, b); b.x = 2 * a.x - b.x; b.y = 2 * a.y - b.y; }
      let tx = b.x - a.x; let ty = b.y - a.y;
      const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
      const nx = -ty; const ny = tx;
      if (i > 0) along += Math.hypot(a.x - px, a.y - py);
      px = a.x; py = a.y;
      for (let s = 0; s < 2; s++) {
        const sg = s ? 1 : -1;
        const o = (i * 2 + s);
        pos[o * 3] = a.x + nx * half * sg; pos[o * 3 + 1] = 0.2; pos[o * 3 + 2] = a.y + ny * half * sg;
        nor[o * 3 + 1] = 1;
        road[o * 2] = s; road[o * 2 + 1] = along;
      }
      if (i < N) { const o = i * 2; idx.push(o, o + 2, o + 1, o + 1, o + 2, o + 3); }
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new T.BufferAttribute(nor, 3));
    geo.setAttribute('aRoad', new T.BufferAttribute(road, 2));
    geo.setIndex(idx);
    // Wind the triangles to face up whichever way the curve turns.
    const ia = geo.index.array;
    for (let i = 0; i < ia.length; i += 3) {
      const ax = pos[ia[i] * 3]; const az = pos[ia[i] * 3 + 2];
      const bx = pos[ia[i + 1] * 3]; const bz = pos[ia[i + 1] * 3 + 2];
      const cx = pos[ia[i + 2] * 3]; const cz = pos[ia[i + 2] * 3 + 2];
      const cy = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
      if (cy < 0) { const tmp = ia[i + 1]; ia[i + 1] = ia[i + 2]; ia[i + 2] = tmp; }
    }
    geo.computeBoundingSphere();
    const mat = new T.MeshStandardMaterial({
      color: 0xffffff, roughness: 0.9, metalness: 0, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    mat.onBeforeCompile = function (shader) {
      shader.vertexShader = rep(shader.vertexShader, '#include <common>', '#include <common>\nattribute vec2 aRoad;\nvarying vec2 vRoad;\nvarying vec2 vRoadW;', 'road-v');
      shader.vertexShader = rep(shader.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\n  vRoad = aRoad;\n  vRoadW = (modelMatrix * vec4(position, 1.0)).xz;', 'road-begin');
      shader.fragmentShader = rep(shader.fragmentShader, '#include <common>', '#include <common>\nvarying vec2 vRoad;\nvarying vec2 vRoadW;\n' + NOISE, 'road-f');
      shader.fragmentShader = rep(shader.fragmentShader, '#include <map_fragment>', [
        '#include <map_fragment>',
        '  float across = abs(vRoad.x - 0.5) * 2.0;',
        '  float wn = rrNoise(vRoadW * 0.09) * 0.5 + rrNoise(vRoadW * 0.31) * 0.25;',
        '  float edge = 0.74 + wn * 0.34;',
        '  if (across > edge) discard;',
        '  vec3 c = mix(RRC(0.85, 0.71, 0.49), RRC(0.73, 0.58, 0.37), smoothstep(0.3, 0.8, across));',
        '  c = mix(c, RRC(0.52, 0.4, 0.26), smoothstep(edge - 0.14, edge, across) * 0.8);',
        '  c *= 1.0 - smoothstep(0.08, 0.0, abs(across - 0.46)) * 0.1;',
        '  vec3 pv = rrVoro(vRoadW / 5.5);',
        '  float peb = smoothstep(0.42, 0.3, pv.x) * step(0.58, pv.z);',
        '  c = mix(c, mix(RRC(0.66, 0.6, 0.5), RRC(0.88, 0.82, 0.7), fract(pv.z * 7.0)), peb * 0.6);',
        '  c *= 0.92 + 0.12 * rrNoise(vRoadW * 0.05);',
        '  diffuseColor.rgb = c;',
      ].join('\n'), 'road-map');
      R.patchLightRamp(shader);
    };
    mat.customProgramCacheKey = function () { return 'rr-road'; };
    const mesh = new T.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.renderOrder = -1;
    scene.add(mesh);
  }

  // ---------- lava pads ----------
  // Every pad shares three merged meshes: sides, caps and rim rocks.
  function buildPads(scene) {
    const pads = R.Sim().LAVA_PADS;
    const sides = []; const caps = []; const rocks = [];
    const m = new T.Matrix4(); const e = new T.Euler();
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      sides.push(new T.CylinderGeometry(p.r, p.r * 1.06, 10, 28, 1).translate(p.x, 2, p.y));
      caps.push(new T.CylinderGeometry(p.r * 0.97, p.r, 1.5, 28, 1).translate(p.x, 7.4, p.y));
      for (let k = 0; k < 14; k++) {
        const a = (k / 14) * TAU + i;
        const g = new T.DodecahedronGeometry(6 + (k % 3) * 3, 0);
        e.set(k, k * 2, 0);
        m.makeRotationFromEuler(e).setPosition(p.x + Math.cos(a) * p.r * 0.98, 4, p.y + Math.sin(a) * p.r * 0.98);
        g.applyMatrix4(m);
        rocks.push(g);
      }
    }
    const parts = [
      [sides, R.stylize(R.std(0x3c3532, { rough: 0.95, flat: true }))],
      [caps, R.stylize(R.std(0x6d645e, { rough: 0.9, flat: true }))],
      [rocks, R.stylize(R.std(0x4a403a, { rough: 0.9, flat: true }))],
    ];
    parts.forEach(function (pt) {
      if (!pt[0].length) return;
      const geo = T.mergeGeometries(pt[0], false);
      pt[0].forEach(function (g) { g.dispose(); });
      if (!geo) return;
      const mesh = new T.Mesh(geo, pt[1]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      scene.add(mesh);
    });
  }

  // ---------- dressing ----------
  function avoidSpots() {
    const S = R.Sim();
    const spots = [{ x: 1200, y: 1200, r: 110 }];
    S.PROPS.forEach(function (p) { spots.push({ x: p.x, y: p.y, r: (p.r || p.hw || 30) + 40 }); });
    S.LAVA_PADS.forEach(function (p) { spots.push({ x: p.x, y: p.y, r: p.r + 20 }); });
    return spots;
  }
  const _rp = { x: 0, y: 0 };
  function nearRoad(x, y) {
    for (let k = 0; k <= 20; k++) {
      roadPoint(k / 20, _rp);
      if ((x - _rp.x) * (x - _rp.x) + (y - _rp.y) * (y - _rp.y) < 44 * 44) return true;
    }
    return false;
  }
  function blockedAt(spots, x, y) {
    for (let s = 0; s < spots.length; s++) {
      const sp = spots[s];
      if ((x - sp.x) * (x - sp.x) + (y - sp.y) * (y - sp.y) < sp.r * sp.r) return true;
    }
    return nearRoad(x, y);
  }

  const SHORE_TREE = { grass: 'tree_grass', ice: 'tree_ice', lava: 'tree_lava', village: 'tree_village', marsh: 'tree_grass' };

  function scatter() {
    const spots = avoidSpots();
    const list = { tuft: [], rock: [], crystal: [], lavarock: [], reed: [], crate: [], tree_grass: [], tree_ice: [], tree_lava: [], tree_village: [], rockbig: [], snowbank: [] };
    const cell = 34;
    for (let j = 0; j * cell < W; j++) {
      for (let i = 0; i * cell < W; i++) {
        const hs = R.hash(i * 7 + 1, j * 13 + 5);
        const x = i * cell + (hs % cell);
        const y = j * cell + ((hs >>> 6) % cell);
        if (x < 30 || y < 30 || x > W - 30 || y > W - 30) continue;
        if (blockedAt(spots, x, y)) continue;
        const b = R.Sim().biomeAt(x, y);
        const k = (hs >>> 12) % 1000;
        const s = 0.7 + ((hs >>> 3) % 100) / 100 * 0.6;
        const yaw = ((hs >>> 9) % 628) / 100;
        if (b === 'grass') {
          if (k < 150) list.tuft.push([x, y, 9 * s, yaw]);
          else if (k < 165) list.rock.push([x, y, 9 * s, yaw]);
        } else if (b === 'ice') {
          if (k < 35) list.crystal.push([x, y, 12 * s, yaw]);
          else if (k < 50) list.rock.push([x, y, 10 * s, yaw, 1]);
          else if (k < 62) list.snowbank.push([x, y, s, yaw]);
        } else if (b === 'lava') {
          if (k < 40) list.lavarock.push([x, y, 11 * s, yaw]);
        } else if (b === 'village') {
          if (k < 10) list.crate.push([x, y, 10 * s, yaw]);
          else if (k < 50) list.tuft.push([x, y, 7 * s, yaw]);
        } else if (b === 'marsh') {
          // Keep reeds and tufts out of open water.
          if (maskAt(x, y) > 0.45) continue;
          if (k < 50) list.reed.push([x, y, 11 * s, yaw]);
          else if (k < 75) list.tuft.push([x, y, 8 * s, yaw]);
        }
      }
    }
    // The sim's reed beds are cover from shots, so draw them dense and tall.
    const beds = R.Sim().REEDS || [];
    for (let n = 0; n < beds.length; n++) {
      const bed = beds[n];
      const count = Math.round(bed.r * bed.r / 160);
      for (let m = 0; m < count; m++) {
        const hs = R.hash(n * 977 + m, m * 31 + 5);
        const a = (hs % 6283) / 1000;
        const d = Math.sqrt(((hs >>> 13) % 1000) / 1000) * bed.r * 0.95;
        const s = 0.9 + ((hs >>> 3) % 60) / 100;
        list.reed.push([bed.x + Math.cos(a) * d, bed.y + Math.sin(a) * d, 15 * s, (hs % 628) / 100]);
      }
    }
    // Trees and boulders on the beach frame the island, each in its biome's kind.
    const S = R.Sim();
    for (let k = 0; k < 90; k++) {
      const hs = R.hash(k, 999);
      const side = k % 4;
      const along = (hs % 2600) - 100;
      const out = 40 + (hs >>> 12) % 60;
      let x; let y;
      if (side === 0) { x = along; y = -out; } else if (side === 1) { x = W + out; y = along; } else if (side === 2) { x = along; y = W + out; } else { x = -out; y = along; }
      if (heightAt(x, y) < -6) continue;
      const s = 0.8 + ((hs >>> 5) % 50) / 100;
      if ((hs >>> 3) % 3 === 0) list.rockbig.push([x, y, 26 * s, (hs % 628) / 100]);
      else list[SHORE_TREE[S.biomeAt(clamp(x, 1, W - 1), clamp(y, 1, W - 1))] || 'tree_grass'].push([x, y, 30 * s, (hs % 628) / 100]);
    }
    return list;
  }

  // Static dressing is split into a grid of chunks so the camera can skip
  // whole batches that are off screen.
  const CHUNKS = 4;
  function chunkOf(x, y) {
    const cs = W / CHUNKS;
    return clamp(Math.floor(x / cs), 0, CHUNKS - 1) + '_' + clamp(Math.floor(y / cs), 0, CHUNKS - 1);
  }

  function fillStatic(key, items, opts) {
    if (!items.length) return;
    const groups = {};
    for (let i = 0; i < items.length; i++) {
      const c = chunkOf(items[i][0], items[i][1]);
      (groups[c] = groups[c] || []).push(items[i]);
    }
    Object.keys(groups).forEach(function (c) { fillChunk(key + '_' + c, groups[c], opts); });
  }

  function fillChunk(key, items, base) {
    const id = key.split('#')[0];
    const opts = Object.assign({ static: true, cap: Math.max(4, items.length) }, base || {});
    const pad = (opts.sway ? 30 : 6) + (opts.outline ? 4 : 0);
    opts.onReplace = function (p) { fill(p); };
    const m = new T.Matrix4();
    const q = new T.Quaternion();
    const up = new T.Vector3(0, 1, 0);
    const pos = new T.Vector3();
    const sc = new T.Vector3();
    const col = new T.Color();
    function fill(p) {
      p.begin();
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        pos.set(it[0], heightAt(it[0], it[1]), it[1]);
        q.setFromAxisAngle(up, it[3]);
        sc.set(it[2], it[2] * (id === 'tuft' || id === 'reed' ? 1.2 : 1), it[2]);
        m.compose(pos, q, sc);
        if (it[4]) col.setRGB(1.4, 1.45, 1.5); else col.setRGB(1, 1, 1);
        p.push(m, null, col, 0);
      }
      p.end();
      p.cull(pad);
    }
    fill(R.protos.get(key, opts));
  }

  // Smooth snow drifts in the ice field, one instanced batch.
  function buildSnowbanks(scene, items) {
    if (!items.length) return;
    const geo = new T.SphereGeometry(1, 20, 8, 0, TAU, 0, Math.PI / 2);
    const mat = R.stylize(R.std(0xdde8ef, { rough: 0.55 }));
    const mesh = new T.InstancedMesh(geo, mat, items.length);
    const m = new T.Matrix4(); const q = new T.Quaternion(); const p = new T.Vector3(); const sc = new T.Vector3();
    const up = new T.Vector3(0, 1, 0);
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const hs = R.hash(i, 77);
      p.set(it[0], -0.5, it[1]);
      q.setFromAxisAngle(up, it[3]);
      sc.set((16 + (hs % 18)) * it[2], (3.5 + ((hs >>> 6) % 40) / 10) * it[2], (9 + ((hs >>> 11) % 9)) * it[2]);
      m.compose(p, q, sc);
      mesh.setMatrixAt(i, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    mesh.frustumCulled = true;
    scene.add(mesh);
  }

  function build(scene, state) {
    W = R.Sim().WORLD;
    SPAN = W + PAD * 2;
    R.world.SPAN = SPAN;
    if (R.uniforms && R.uniforms.uTime) TU.uTime = R.uniforms.uTime;
    const q = state && state.quality;
    const detail = q === 'low' ? 0 : q === 'medium' ? 1 : 2;
    biomeTex = buildBiomeTex();
    buildTerrain(scene, detail);
    buildSea(scene);
    buildWater(scene);
    buildDropPad(scene);
    buildRoad(scene);
    buildPads(scene);
    const list = scatter();
    buildSnowbanks(scene, list.snowbank);
    fillStatic('tuft#dress', list.tuft, { sway: true, shadow: false });
    fillStatic('reed#dress', list.reed, { sway: true, shadow: false, noFit: true });
    fillStatic('rock#dress', list.rock, { outline: 0.03 });
    fillStatic('crystal#dress', list.crystal, { outline: 0.03 });
    fillStatic('lavarock#dress', list.lavarock, { outline: 0.03 });
    fillStatic('crate#dress', list.crate, { outline: 0.03 });
    fillStatic('tree_grass#shore', list.tree_grass, { sway: true, outline: 0.02 });
    fillStatic('tree_ice#shore', list.tree_ice, { sway: true, outline: 0.02 });
    fillStatic('tree_lava#shore', list.tree_lava, { sway: true, outline: 0.02 });
    fillStatic('tree_village#shore', list.tree_village, { sway: true, outline: 0.02 });
    fillStatic('rock#shore', list.rockbig, { outline: 0.02 });
  }

  function update(run, dt, state) {
    R.uniforms.uTime.value = state.time;
    TU.uLava.value = 1 + state.nightK * 0.6;
    TU.uSky.value.copy(DAY_SKY).lerp(NIGHT_SKY, state.nightK);
    void run; void dt;
  }

  R.world = {
    build: build,
    update: update,
    heightAt: heightAt,
    getBiomeTex: function () { return biomeTex; },
    PAD: PAD,
    SPAN: SPAN,
  };
})(typeof self !== 'undefined' ? self : this);
