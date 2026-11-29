// Model library: decodes packed GLBs, builds primitive stand-ins for anything
// missing, and turns each model into an instanced "proto" that can draw many
// copies with per-copy part animation in a handful of draw calls.
(function (root) {
  'use strict';

  const R = root.R3D = root.R3D || {};
  const T = root.THREE;
  const INK = 0x1c1220;

  // Shared shader uniforms. core.js ticks them once per frame. Other files
  // capture these objects, so only ever change .value, never replace them.
  const U = R.uniforms = R.uniforms || {};
  if (!U.uTime) U.uTime = { value: 0 };
  if (!U.uRim) U.uRim = { value: new T.Color(0xbfe3ff) };
  if (!U.uRimK) U.uRimK = { value: 0.35 };
  if (!U.uNight) U.uNight = { value: 0 };
  if (!U.uSunDirView) U.uSunDirView = { value: new T.Vector3(0.4, 0.7, 0.5) };
  if (!U.uWarm) U.uWarm = { value: new T.Color(0xff9248) };
  if (!U.uHero) U.uHero = { value: new T.Vector3(1200, 0, 1200) };
  // See-through cut around the hero: xy = hero in NDC, z = hero view depth,
  // w = radius in NDC height (0 = off). uCutK.x is the aspect ratio.
  if (!U.uCut) U.uCut = { value: new T.Vector4(0, 0, 0, 0) };
  if (!U.uCutK) U.uCutK = { value: new T.Vector2(1, 0) };

  // A shader replace that says so when three.js moved the text it hooks.
  function rep(src, needle, text, tag) {
    if (src.indexOf(needle) < 0) { console.warn('3D shader hook missing (' + (tag || 'rr') + '): ' + needle.slice(0, 60)); return src; }
    return src.replace(needle, text);
  }
  R.shaderReplace = rep;

  // Big props (houses, trees, signs) dither away where they stand between the
  // camera and the hero, so the hero is never lost behind a roof.
  const CUT_V_DECL = 'varying vec4 vCutClip;\nvarying float vCutZ;';
  const CUT_V = '  vCutClip = gl_Position;\n  vCutZ = -mvPosition.z;';
  const CUT_F_DECL = 'varying vec4 vCutClip;\nvarying float vCutZ;\nuniform vec4 uCut;\nuniform vec2 uCutK;';
  const CUT_F = [
    '  if ( uCut.w > 0.0 && vCutZ < uCut.z - 24.0 ) {',
    '    vec2 cutD = vCutClip.xy / vCutClip.w - uCut.xy;',
    '    cutD.x *= uCutK.x;',
    '    float cutK = ( 1.0 - smoothstep( 0.55, 1.0, length( cutD ) / uCut.w ) ) * uCutK.y;',
    '    float cutN = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );',
    '    if ( cutN < cutK * 0.82 ) discard;',
    '  }',
  ].join('\n');
  function addCutout(shader) {
    shader.uniforms.uCut = U.uCut;
    shader.uniforms.uCutK = U.uCutK;
    shader.vertexShader = rep(shader.vertexShader, '#include <common>', '#include <common>\n' + CUT_V_DECL, 'cut-v');
    shader.vertexShader = rep(shader.vertexShader, '#include <project_vertex>', '#include <project_vertex>\n' + CUT_V, 'cut-proj');
    shader.fragmentShader = rep(shader.fragmentShader, '#include <common>', '#include <common>\n' + CUT_F_DECL, 'cut-f');
    shader.fragmentShader = rep(shader.fragmentShader, '#include <clipping_planes_fragment>', CUT_F + '\n#include <clipping_planes_fragment>', 'cut-clip');
  }

  // ---------- stylized light ramp ----------
  // Swaps the smooth Lambert falloff for a crisp diorama ramp: a lit side, a
  // soft shoulder, a warm band at the terminator and a lifted shadow side.
  const RAMP_FNS = [
    'float rrRamp( float x ) {',
    '  return mix( 0.18, 1.0, smoothstep( 0.0, 0.14, x ) ) * mix( 0.86, 1.0, smoothstep( 0.36, 0.56, x ) );',
    '}',
    'vec3 rrTerm( float x ) {',
    '  float band = smoothstep( -0.06, 0.06, x ) * ( 1.0 - smoothstep( 0.06, 0.3, x ) );',
    '  return mix( vec3( 1.0 ), vec3( 1.22, 0.9, 0.7 ), band );',
    '}',
  ].join('\n');
  let rampChunk = null;
  function buildRampChunk() {
    let c = T.ShaderChunk.lights_physical_pars_fragment;
    c = rep(c, 'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );',
      'float rrNL = dot( geometryNormal, directLight.direction );\n\tfloat dotNL = rrRamp( rrNL );', 'ramp');
    c = rep(c, 'vec3 irradiance = dotNL * directLight.color;', 'vec3 irradiance = dotNL * directLight.color * rrTerm( rrNL );', 'ramp-term');
    c = rep(c, 'reflectedLight.directSpecular += irradiance * BRDF_GGX(', 'reflectedLight.directSpecular += irradiance * step( 0.0, rrNL ) * BRDF_GGX(', 'ramp-spec');
    return RAMP_FNS + '\n' + c;
  }
  // Safe to call more than once on the same shader.
  R.patchLightRamp = function (shader) {
    if (shader.fragmentShader.indexOf('rrRamp(') >= 0) return shader;
    if (!rampChunk) rampChunk = buildRampChunk();
    shader.fragmentShader = rep(shader.fragmentShader, '#include <lights_physical_pars_fragment>', rampChunk, 'ramp-include');
    return shader;
  };

  // ---------- materials ----------
  // Glow pieces animate by material name. 1: warm at night (windows, lamps).
  // 2..5: pulse (fuse and spark, fire, dial, lava).
  const GLOW_MODE = {
    glow_window: 1, glow_lamp: 1,
    glow_fuse: 2, glow_spark: 2,
    glow_fire_inner: 3, glow_fire_outer: 3, glow_ember: 3,
    glow_dial: 4,
    glow_lava: 5,
  };
  const GLOW_CODE = [
    '',
    '  totalEmissiveRadiance *= mix( 0.12, 1.75, smoothstep( 0.05, 0.75, uNight ) );',
    '  totalEmissiveRadiance *= 0.65 + 0.55 * abs( sin( uTime * 9.0 + vPhase * 7.0 ) ) + 0.2 * sin( uTime * 23.0 + vPhase );',
    '  totalEmissiveRadiance *= 0.82 + 0.16 * sin( uTime * 11.0 + vPhase * 5.0 ) + 0.1 * sin( uTime * 23.0 + vPhase * 3.0 ) + uNight * 0.25;',
    '  totalEmissiveRadiance *= 0.8 + 0.3 * sin( uTime * 3.0 + vPhase );',
    '  totalEmissiveRadiance *= 0.85 + 0.3 * sin( uTime * 1.7 + vPhase * 3.0 ) + uNight * 0.35;',
  ];

  // Sun-side rim light, a per-copy flash, the light ramp and glow animation
  // on top of the standard lit material.
  function stylize(mat, opts) {
    opts = opts || {};
    const sway = !!opts.sway;
    const glow = opts.glow || 0;
    const cut = !!opts.cutout;
    mat.onBeforeCompile = function (shader) {
      shader.uniforms.uTime = U.uTime;
      shader.uniforms.uRim = U.uRim;
      shader.uniforms.uRimK = U.uRimK;
      shader.uniforms.uNight = U.uNight;
      shader.uniforms.uSunDirView = U.uSunDirView;
      shader.vertexShader = rep(shader.vertexShader, '#include <common>', '#include <common>\nattribute float aFlash;\nvarying float vFlash;\nvarying float vPhase;\nuniform float uTime;', 'sty-v');
      shader.vertexShader = rep(shader.vertexShader, '#include <begin_vertex>', [
        '#include <begin_vertex>',
        '#ifdef USE_INSTANCING',
        '  vFlash = aFlash;',
        '  vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);',
        '#else',
        '  vFlash = 0.0;',
        '  vec3 ip = vec3(0.0);',
        '#endif',
        '  vPhase = ip.x * 0.013 + ip.z * 0.017;',
        sway ? SWAY : '',
      ].join('\n'), 'sty-begin');
      shader.fragmentShader = rep(shader.fragmentShader, '#include <common>', '#include <common>\nvarying float vFlash;\nvarying float vPhase;\nuniform vec3 uRim;\nuniform float uRimK;\nuniform float uNight;\nuniform float uTime;\nuniform vec3 uSunDirView;', 'sty-f');
      R.patchLightRamp(shader);
      if (glow) shader.fragmentShader = rep(shader.fragmentShader, '#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + GLOW_CODE[glow], 'sty-glow');
      shader.fragmentShader = rep(shader.fragmentShader, '#include <opaque_fragment>', [
        '  float rimF = pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 3.0 );',
        '  float rimSun = smoothstep( 0.0, 0.45, dot( normal, uSunDirView ) );',
        '  vec3 rimC = mix( vec3( 1.0, 0.88, 0.62 ), uRim * vec3( 0.75, 0.85, 1.15 ), uNight );',
        '  outgoingLight += rimC * rimF * uRimK * ( 0.25 + 0.95 * rimSun );',
        '  outgoingLight = mix( outgoingLight, vec3( 1.7, 1.65, 1.6 ), vFlash );',
        '#include <opaque_fragment>',
      ].join('\n'), 'sty-rim');
      if (cut) addCutout(shader);
    };
    mat.customProgramCacheKey = function () { return 'rr-std2-' + (sway ? 's' : 'n') + glow + (cut ? 'c' : ''); };
    return mat;
  }
  R.stylize = stylize;

  // The same wind sway for a model and its outline hull, so they never part.
  const SWAY = [
    '  float sw = (sin(uTime * 1.6 + ip.x * 0.013 + ip.z * 0.017) + 0.4 * sin(uTime * 3.7 + ip.x * 0.05)) * 0.05 * max(position.y, 0.0);',
    '  transformed.x += sw; transformed.z += sw * 0.6;',
  ].join('\n');

  function std(color, o) {
    o = o || {};
    const m = new T.MeshStandardMaterial({
      color: color, roughness: o.rough != null ? o.rough : 0.62, metalness: o.metal || 0,
      emissive: o.emissive || 0x000000, emissiveIntensity: o.ei != null ? o.ei : 1,
      flatShading: !!o.flat,
    });
    return m;
  }
  R.std = std;

  // Back-face hull for an ink outline. It pushes out along aOutN, the welded
  // smooth normal, so hard edges never split. width is the legacy per-model
  // number; it becomes a world thickness of width * OUTLINE_WORLD units
  // (at least OUTLINE_FLOOR),
  // capped at 1.25x the old per-model push so small things never go heavy.
  const OUTLINE_WORLD = 20;
  const OUTLINE_FLOOR = 0.5;   // big props with tiny widths still get visible ink
  function outlineMaterial(width, sway, cut) {
    const m = new T.MeshBasicMaterial({ color: INK, side: T.BackSide });
    m.onBeforeCompile = function (shader) {
      shader.uniforms.uOutline = { value: Math.max(OUTLINE_FLOOR, width * OUTLINE_WORLD) };
      shader.uniforms.uOutlineRel = { value: width * 1.25 };
      shader.uniforms.uTime = U.uTime;
      shader.vertexShader = rep(shader.vertexShader, '#include <common>', '#include <common>\nuniform float uOutline;\nuniform float uOutlineRel;\nuniform float uTime;\nattribute vec3 aOutN;', 'ol-v');
      shader.vertexShader = rep(shader.vertexShader, '#include <begin_vertex>', [
        '#ifdef USE_INSTANCING',
        '  float olS = max( 0.001, length( instanceMatrix[0].xyz ) );',
        '  vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);',
        '#else',
        '  float olS = max( 0.001, length( modelMatrix[0].xyz ) );',
        '  vec3 ip = vec3(0.0);',
        '#endif',
        '  vec3 transformed = vec3( position ) + aOutN * min( uOutline / olS, uOutlineRel );',
        sway ? SWAY : '',
      ].join('\n'), 'ol-begin');
      if (cut) addCutout(shader);
    };
    m.customProgramCacheKey = function () { return 'rr-ol2-' + (sway ? 's' : 'n') + (cut ? 'c' : ''); };
    return m;
  }

  // Additive fresnel afterimage, tinted by the copy's colour. No shadow, no ink.
  function ghostMaterial() {
    return new T.ShaderMaterial({
      uniforms: { uTime: U.uTime },
      vertexShader: [
        'varying vec3 vN; varying vec3 vV; varying vec3 vC;',
        'void main(){',
        '  vec4 p = vec4(position, 1.0); vec3 n = normal;',
        '#ifdef USE_INSTANCING',
        '  p = instanceMatrix * p; n = mat3(instanceMatrix) * n;',
        '#endif',
        '#ifdef USE_INSTANCING_COLOR',
        '  vC = instanceColor;',
        '#else',
        '  vC = vec3(1.0);',
        '#endif',
        '  vec4 mv = modelViewMatrix * p;',
        '  vN = normalize(normalMatrix * n); vV = -mv.xyz;',
        '  gl_Position = projectionMatrix * mv;',
        '}',
      ].join('\n'),
      fragmentShader: [
        'varying vec3 vN; varying vec3 vV; varying vec3 vC;',
        'void main(){',
        '  float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);',
        '  gl_FragColor = vec4(vC * (0.18 + f * 1.5), 1.0);',
        '  #include <tonemapping_fragment>',
        '  #include <colorspace_fragment>',
        '}',
      ].join('\n'),
      transparent: true, depthWrite: false, blending: T.AdditiveBlending,
    });
  }

  // ---------- stand-ins ----------
  // Primitive versions of every model, so the game draws before (or without)
  // the packed GLBs. They follow the same contract: footprint radius 1,
  // facing +X, feet at y = 0, named parts with their pivots.
  const G = {
    box: function (x, y, z) { return new T.BoxGeometry(x, y, z); },
    sph: function (r, ws, hs) { return new T.SphereGeometry(r, ws || 20, hs || 14); },
    cyl: function (rt, rb, h, s) { return new T.CylinderGeometry(rt, rb, h, s || 16); },
    cap: function (r, l) { return new T.CapsuleGeometry(r, l, 6, 14); },
    cone: function (r, h, s) { return new T.ConeGeometry(r, h, s || 16); },
    ico: function (r, d) { return new T.IcosahedronGeometry(r, d || 0); },
    oct: function (r) { return new T.OctahedronGeometry(r, 0); },
    tor: function (r, t) { return new T.TorusGeometry(r, t, 10, 24); },
    dod: function (r) { return new T.DodecahedronGeometry(r, 0); },
  };

  function mesh(geo, mat, x, y, z, name) {
    const m = new T.Mesh(geo, mat);
    m.position.set(x || 0, y || 0, z || 0);
    if (name) m.name = name;
    return m;
  }
  function pivot(name, x, y, z) {
    const g = new T.Group();
    g.name = name;
    g.position.set(x, y, z);
    return g;
  }

  function eyes(head, r, x, y, white, pupil) {
    const w = std(white || 0xffffff, { rough: 0.3 });
    const p = std(pupil || INK, { rough: 0.2 });
    for (let s = -1; s <= 1; s += 2) {
      head.add(mesh(G.sph(r, 12, 10), w, x, y, s * r * 1.15));
      head.add(mesh(G.sph(r * 0.55, 10, 8), p, x + r * 0.62, y, s * r * 1.15));
    }
  }

  // A chunky biped. c: {coat, skin, legs, hat, tool, toolColor}
  function biped(c) {
    const g = new T.Group();
    const coat = std(c.coat);
    const legsM = std(c.legs || 0x2b2440);
    for (let s = -1; s <= 1; s += 2) {
      const leg = pivot(s < 0 ? 'leg_r' : 'leg_l', 0, 0.55, s * 0.32);
      leg.add(mesh(G.cap(0.2, 0.25), legsM, 0, -0.3, 0));
      leg.add(mesh(G.box(0.42, 0.18, 0.3), std(0x1c1220), 0.08, -0.5, 0));
      g.add(leg);
    }
    const body = pivot('body', 0, 0.55, 0);
    body.add(mesh(G.cap(0.5, 0.35), coat, 0, 0.5, 0));
    if (c.belly) body.add(mesh(G.sph(0.38, 16, 12), std(c.belly), 0.22, 0.42, 0));
    const head = pivot('head', 0, 1.15, 0);
    head.add(mesh(G.sph(0.46, 22, 16), std(c.skin || 0xffd2a8), 0, 0.32, 0));
    eyes(head, 0.1, 0.38, 0.38);
    if (c.hat) {
      head.add(mesh(G.box(0.8, 0.28, 0.8), std(c.hat, { rough: 0.45 }), 0, 0.72, 0));
      head.add(mesh(G.box(0.4, 0.06, 0.82), std(c.hat, { rough: 0.45 }), 0.42, 0.6, 0));
    }
    body.add(head);
    for (let s = -1; s <= 1; s += 2) {
      const arm = pivot(s < 0 ? 'arm_r' : 'arm_l', 0, 0.82, s * 0.6);
      arm.add(mesh(G.cap(0.15, 0.3), coat, 0, -0.25, 0));
      arm.add(mesh(G.sph(0.17), std(c.skin || 0xffd2a8), 0, -0.52, 0));
      if (s < 0 && c.tool) {
        const tool = pivot('tool', 0.05, -0.52, 0);
        tool.add(mesh(G.box(0.12, 0.12, 1.3), std(c.toolColor || 0xb8c2cc, { metal: 0.7, rough: 0.3 }), 0.1, 0, -0.55));
        tool.add(mesh(G.box(0.4, 0.14, 0.16), std(c.toolColor || 0xb8c2cc, { metal: 0.7, rough: 0.3 }), 0.25, 0, -1.15));
        arm.add(tool);
      }
      body.add(arm);
    }
    g.add(body);
    return g;
  }

  function blob(color, opts) {
    opts = opts || {};
    const g = new T.Group();
    const body = pivot('body', 0, 0, 0);
    const m = std(color, { rough: 0.25, emissive: opts.glow || 0x000000, ei: 0.4 });
    const b = mesh(G.sph(1, 26, 18), m, 0, 0.75, 0);
    b.scale.set(1, 0.78, 1);
    body.add(b);
    const head = pivot('head', 0, 0.8, 0);
    eyes(head, 0.16, 0.82, 0.12);
    body.add(head);
    g.add(body);
    return g;
  }

  function floater(color, opts) {
    opts = opts || {};
    const g = new T.Group();
    const body = pivot('body', 0, 0.2, 0);
    const m = std(color, { rough: 0.5, emissive: opts.glow || 0x000000, ei: 0.5 });
    body.add(mesh(G.sph(0.85, 22, 16), m, 0, 0.9, 0));
    const tail = mesh(G.cone(0.75, 0.9, 16), m, 0, 0.25, 0);
    tail.rotation.x = Math.PI;
    body.add(tail);
    const head = pivot('head', 0, 0.9, 0);
    eyes(head, 0.15, 0.7, 0.1);
    body.add(head);
    g.add(body);
    return g;
  }

  function tree(kind) {
    const g = new T.Group();
    const body = pivot('body', 0, 0, 0);
    if (kind === 'ice') {
      body.add(mesh(G.cyl(0.18, 0.26, 0.8, 10), std(0x6b4a2e), 0, 0.4, 0));
      for (let i = 0; i < 3; i++) {
        body.add(mesh(G.cone(1.05 - i * 0.25, 1.1, 12), std(0x2f6d5a, { flat: true }), 0, 1.0 + i * 0.62, 0));
        body.add(mesh(G.cone(0.8 - i * 0.2, 0.4, 12), std(0xf4fbff, { rough: 0.4 }), 0, 1.35 + i * 0.62, 0));
      }
    } else if (kind === 'lava') {
      body.add(mesh(G.cyl(0.16, 0.34, 1.9, 8), std(0x2a1a16, { flat: true, emissive: 0xff4a10, ei: 0.25 }), 0, 0.95, 0));
      const br = mesh(G.cyl(0.08, 0.13, 1.0, 6), std(0x2a1a16, { flat: true }), 0.35, 1.6, 0);
      br.rotation.z = -0.8;
      body.add(br);
    } else {
      body.add(mesh(G.cyl(0.2, 0.3, 1.3, 10), std(0x7a5232), 0, 0.65, 0));
      const leaf = std(kind === 'village' ? 0x4f9a3a : 0x3f9a46, { flat: true, rough: 0.8 });
      body.add(mesh(G.ico(1.0, 1), leaf, 0, 1.75, 0));
      body.add(mesh(G.ico(0.7, 1), leaf, 0.45, 1.45, 0.4));
      body.add(mesh(G.ico(0.65, 1), leaf, -0.4, 1.5, -0.35));
      if (kind === 'village') for (let i = 0; i < 6; i++) body.add(mesh(G.sph(0.12, 10, 8), std(0xff5a3a, { rough: 0.3 }), Math.cos(i) * 0.85, 1.4 + (i % 3) * 0.25, Math.sin(i) * 0.85));
    }
    g.add(body);
    return g;
  }

  const STAND = {
    plumber: function () { return biped({ coat: 0xf07a2a, hat: 0xffd23f, legs: 0x2f4a7a, tool: true, toolColor: 0xc6ced6 }); },
    blur: function () {
      const g = new T.Group();
      for (let s = -1; s <= 1; s += 2) {
        const w = pivot(s < 0 ? 'wheel_r' : 'wheel_l', 0, 0.3, s * 0.45);
        const t = mesh(G.cyl(0.3, 0.3, 0.2, 16), std(0x1c1220), 0, 0, 0);
        t.rotation.x = Math.PI / 2;
        w.add(t);
        g.add(w);
      }
      const body = pivot('body', 0, 0.35, 0);
      body.add(mesh(G.box(1.1, 0.9, 1.0), std(0xd9a13b, { rough: 0.4, metal: 0.3 }), 0, 0.5, 0));
      const head = pivot('head', 0, 1.0, 0);
      head.add(mesh(G.box(0.8, 0.55, 0.8), std(0xe9b84f, { metal: 0.3, rough: 0.35 }), 0, 0.3, 0));
      head.add(mesh(G.box(0.1, 0.22, 0.6), std(0x7fe8ff, { emissive: 0x3fd0ff, ei: 1.4 }), 0.42, 0.32, 0));
      body.add(head);
      for (let s = -1; s <= 1; s += 2) {
        const arm = pivot(s < 0 ? 'arm_r' : 'arm_l', 0, 0.7, s * 0.6);
        arm.add(mesh(G.cap(0.12, 0.3), std(0x8a8f99, { metal: 0.6 }), 0, -0.22, 0));
        if (s < 0) {
          const tool = pivot('tool', 0, -0.45, 0);
          tool.add(mesh(G.box(0.12, 0.12, 1.1), std(0xc6ced6, { metal: 0.7, rough: 0.3 }), 0.1, 0, -0.45));
          arm.add(tool);
        }
        body.add(arm);
      }
      g.add(body);
      return g;
    },
    puff: function () {
      const g = biped({ coat: 0x2bb3a3, skin: 0x3cc7b4, legs: 0x1d7a70, belly: 0x9ff0dc, tool: true, toolColor: 0x8a5a32 });
      const head = g.getObjectByName('head');
      for (let s = -1; s <= 1; s += 2) {
        const horn = mesh(G.cone(0.1, 0.4, 8), std(0xfff1c9), 0, 0.8, s * 0.28);
        horn.rotation.x = s * 0.4;
        head.add(horn);
      }
      return g;
    },
    intern: function () {
      const g = biped({ coat: 0x6a4cc0, skin: 0xb9c2d6, legs: 0x2b2440, tool: true, toolColor: 0xd8dde4 });
      const head = g.getObjectByName('head');
      head.add(mesh(G.box(0.72, 0.5, 0.06), std(0xfff7ea), 0.47, 0.35, 0));
      return g;
    },
    brickling: function () {
      const g = new T.Group();
      for (let s = -1; s <= 1; s += 2) {
        const leg = pivot(s < 0 ? 'leg_r' : 'leg_l', 0, 0.35, s * 0.42);
        leg.add(mesh(G.box(0.45, 0.35, 0.32), std(0x3a2440), 0.05, -0.18, 0));
        g.add(leg);
      }
      const body = pivot('body', 0, 0.35, 0);
      body.add(mesh(G.box(1.5, 1.05, 1.5), std(0xa573b8, { rough: 0.7 }), 0, 0.52, 0));
      body.add(mesh(G.box(1.56, 0.12, 1.56), std(0x7f4f93), 0, 0.3, 0));
      const head = pivot('head', 0, 0.6, 0);
      eyes(head, 0.17, 0.72, 0.15);
      head.add(mesh(G.box(0.08, 0.1, 0.5), std(INK), 0.78, 0.42, 0));
      body.add(head);
      g.add(body);
      return g;
    },
    boo: function () { return floater(0xb7d8ed, { glow: 0x5a8cff }); },
    slime: function () { return blob(0xd69ad7); },
    slimelet: function () { return blob(0xe3b0e4); },
    crew: function () {
      const g = new T.Group();
      for (let s = -1; s <= 1; s += 2) {
        const leg = pivot(s < 0 ? 'leg_r' : 'leg_l', 0, 0.4, s * 0.35);
        leg.add(mesh(G.box(0.3, 0.4, 0.28), std(0x4a3a2a), 0, -0.2, 0));
        g.add(leg);
      }
      const body = pivot('body', 0, 0.4, 0);
      body.add(mesh(G.box(1.0, 1.5, 1.1), std(0xc5a878, { rough: 0.5, metal: 0.2 }), 0, 0.75, 0));
      for (let i = 0; i < 3; i++) body.add(mesh(G.box(0.06, 0.08, 0.36), std(0x6b5434, { metal: 0.6 }), 0.52, 0.35 + i * 0.45, 0));
      const head = pivot('head', 0, 1.2, 0);
      eyes(head, 0.13, 0.5, 0.0);
      body.add(head);
      g.add(body);
      return g;
    },
    powderkeg: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      body.add(mesh(G.cyl(0.85, 0.85, 1.4, 20), std(0xdc8b51, { rough: 0.5 }), 0, 0.72, 0));
      for (let i = 0; i < 2; i++) body.add(mesh(G.cyl(0.88, 0.88, 0.12, 20), std(0x6e4a2e, { metal: 0.6, rough: 0.4 }), 0, 0.3 + i * 0.85, 0));
      const fuse = pivot('extra', 0, 1.45, 0);
      fuse.add(mesh(G.cyl(0.05, 0.05, 0.4, 6), std(0x3a2a20), 0, 0.2, 0));
      fuse.add(mesh(G.sph(0.12, 10, 8), std(0xffd23f, { emissive: 0xff9a1f, ei: 3 }), 0, 0.44, 0));
      body.add(fuse);
      const head = pivot('head', 0, 0.9, 0);
      eyes(head, 0.13, 0.82, 0);
      body.add(head);
      g.add(body);
      return g;
    },
    bandit: function () { return biped({ coat: 0x6b4a2e, skin: 0xe0b48a, legs: 0x3a2a20, hat: 0x2a1e16 }); },
    bean: function () {
      const g = blob(0xc9a476);
      const b = g.getObjectByName('body');
      b.children[0].scale.set(0.9, 1.25, 0.9);
      return g;
    },
    cop: function () { return biped({ coat: 0x3d5fa8, skin: 0xffd2a8, legs: 0x1f2f5a, hat: 0x1f2f5a }); },
    pest: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0.5, 0);
      const p = mesh(G.box(1.4, 0.08, 1.0), std(0xfff7ea, { rough: 0.9 }), 0, 0.3, 0);
      p.rotation.z = 0.1;
      body.add(p);
      const wing = pivot('arm_l', 0, 0.3, 0.3);
      wing.add(mesh(G.box(0.8, 0.04, 0.8), std(0xf0e6d0), 0, 0, 0.4));
      body.add(wing);
      const wing2 = pivot('arm_r', 0, 0.3, -0.3);
      wing2.add(mesh(G.box(0.8, 0.04, 0.8), std(0xf0e6d0), 0, 0, -0.4));
      body.add(wing2);
      const head = pivot('head', 0.4, 0.4, 0);
      eyes(head, 0.12, 0.2, 0);
      body.add(head);
      g.add(body);
      return g;
    },
    meter: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      body.add(mesh(G.cyl(0.18, 0.24, 1.2, 10), std(0x6f7a86, { metal: 0.7, rough: 0.35 }), 0, 0.6, 0));
      body.add(mesh(G.box(0.9, 0.9, 0.9), std(0xaab4bf, { metal: 0.6, rough: 0.3 }), 0, 1.55, 0));
      const dial = pivot('extra', 0.46, 1.6, 0);
      dial.add(mesh(G.cyl(0.32, 0.32, 0.06, 20), std(0xfff7ea), 0, 0, 0).rotateZ(Math.PI / 2));
      dial.add(mesh(G.box(0.04, 0.3, 0.05), std(0xe23d28, { emissive: 0xe23d28, ei: 0.8 }), 0.05, 0.1, 0));
      body.add(dial);
      g.add(body);
      return g;
    },
    bailiff: function () {
      const g = biped({ coat: 0x5b6080, skin: 0xd9b48f, legs: 0x2a2d40, hat: 0x2a2d40 });
      const body = g.getObjectByName('body');
      const sh = pivot('extra', 0.75, 0.55, 0);
      sh.add(mesh(G.box(0.14, 1.2, 1.2), std(0x9aa3ad, { metal: 0.8, rough: 0.3 }), 0, 0, 0));
      sh.add(mesh(G.box(0.16, 0.3, 0.3), std(0xffd23f, { metal: 0.8, rough: 0.3 }), 0.02, 0.1, 0));
      body.add(sh);
      return g;
    },
    wader: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      body.add(mesh(G.cyl(0.55, 0.65, 1.6, 16), std(0x2a8a80, { rough: 0.35 }), 0, 0.8, 0));
      body.add(mesh(G.box(1.5, 0.45, 1.0), std(0x2a8a80, { rough: 0.35 }), 0.35, 0.22, 0));
      body.add(mesh(G.cyl(0.6, 0.6, 0.18, 16), std(0x6b4a2e), 0, 1.62, 0));
      const head = pivot('head', 0, 1.25, 0);
      eyes(head, 0.15, 0.55, 0);
      body.add(head);
      g.add(body);
      return g;
    },
    boss1: function () {
      const g = STAND.brickling();
      const head = g.getObjectByName('head');
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        head.add(mesh(G.cone(0.14, 0.4, 6), std(0xffd23f, { metal: 0.8, rough: 0.25 }), Math.cos(a) * 0.45, 0.62, Math.sin(a) * 0.45));
      }
      head.add(mesh(G.cyl(0.55, 0.55, 0.16, 20), std(0xffd23f, { metal: 0.8, rough: 0.25 }), 0, 0.5, 0));
      return g;
    },
    boss2: function () {
      const g = STAND.crew();
      g.getObjectByName('body').children[0].material = std(0x8f9bbd, { metal: 0.4, rough: 0.35 });
      return g;
    },
    boss3: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0.3, 0);
      body.add(mesh(G.cyl(0.55, 0.75, 1.3, 16), std(0x3a2a52), 0, 0.65, 0));
      body.add(mesh(G.box(0.25, 0.7, 0.2), std(0xe23d28), 0.6, 0.85, 0));
      const head = pivot('head', 0, 1.35, 0);
      head.add(mesh(G.box(1.0, 0.9, 1.0), std(0xd8b8e8, { rough: 0.5 }), 0, 0.45, 0));
      head.add(mesh(G.box(1.1, 0.2, 1.1), std(0x1c1220), 0, 0.95, 0));
      eyes(head, 0.13, 0.52, 0.5);
      body.add(head);
      for (let s = -1; s <= 1; s += 2) {
        const arm = pivot(s < 0 ? 'arm_r' : 'arm_l', 0, 1.05, s * 0.75);
        arm.add(mesh(G.cap(0.16, 0.4), std(0x3a2a52), 0, -0.3, 0));
        body.add(arm);
      }
      g.add(body);
      return g;
    },
    sump: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      body.add(mesh(G.cyl(0.95, 1.05, 1.9, 24), std(0x4b7a6a, { metal: 0.5, rough: 0.4 }), 0, 0.95, 0));
      body.add(mesh(G.cyl(1.1, 1.1, 0.2, 24), std(0xb87333, { metal: 0.8, rough: 0.3 }), 0, 0.4, 0));
      body.add(mesh(G.cyl(1.1, 1.1, 0.2, 24), std(0xb87333, { metal: 0.8, rough: 0.3 }), 0, 1.6, 0));
      const head = pivot('head', 0.9, 1.3, 0);
      head.add(mesh(G.cyl(0.42, 0.42, 0.14, 24), std(0xfff7ea), 0, 0, 0).rotateZ(Math.PI / 2));
      head.add(mesh(G.box(0.06, 0.34, 0.06), std(0xe23d28, { emissive: 0xe23d28, ei: 1.2 }), 0.08, 0.12, 0));
      body.add(head);
      for (let s = -1; s <= 1; s += 2) {
        const arm = pivot(s < 0 ? 'arm_r' : 'arm_l', 0, 1.3, s * 1.0);
        const p = mesh(G.cyl(0.18, 0.18, 1.2, 12), std(0xb87333, { metal: 0.8, rough: 0.3 }), 0.3, -0.3, 0);
        p.rotation.z = 0.9;
        arm.add(p);
        body.add(arm);
      }
      const stack = mesh(G.cyl(0.25, 0.25, 1.0, 12), std(0xb87333, { metal: 0.8, rough: 0.3 }), -0.4, 2.3, 0);
      body.add(stack);
      g.add(body);
      return g;
    },
    tree_grass: function () { return tree('grass'); },
    tree_ice: function () { return tree('ice'); },
    tree_lava: function () { return tree('lava'); },
    tree_village: function () { return tree('village'); },
    tree_marsh: function () {
      const g = tree('grass');
      return g;
    },
    house: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      body.add(mesh(G.box(1.9, 1.1, 1.9), std(0xf3e2c0, { rough: 0.8 }), 0, 0.55, 0));
      const roof = mesh(G.cone(1.6, 0.9, 4), std(0xc0462a, { flat: true, rough: 0.7 }), 0, 1.55, 0);
      roof.rotation.y = Math.PI / 4;
      roof.scale.set(1, 1, 1);
      body.add(roof);
      body.add(mesh(G.box(0.06, 0.6, 0.4), std(0x7a5232), 0.96, 0.3, 0));
      for (let s = -1; s <= 1; s += 2) body.add(mesh(G.box(0.05, 0.3, 0.3), std(0xffd27a, { emissive: 0xffb040, ei: 0.0 }), 0.96, 0.7, s * 0.55));
      body.add(mesh(G.box(0.3, 0.6, 0.3), std(0x8a5a40), -0.4, 1.7, 0.5));
      g.add(body);
      return g;
    },
    block: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      body.add(mesh(G.box(1.9, 1.6, 1.9), std(0x64b1b0, { rough: 0.45 }), 0, 0.8, 0));
      body.add(mesh(G.box(1.95, 0.2, 0.5), std(0xfff7ea, { emissive: 0xffffff, ei: 0.2 }), 0, 1.0, 0));
      body.add(mesh(G.box(0.5, 0.2, 1.95), std(0xfff7ea, { emissive: 0xffffff, ei: 0.2 }), 0, 1.0, 0));
      g.add(body);
      return g;
    },
    pipe: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      body.add(mesh(G.cyl(0.85, 0.95, 0.9, 24), std(0xb87333, { metal: 0.85, rough: 0.3 }), 0, 0.45, 0));
      body.add(mesh(G.cyl(1.0, 1.0, 0.25, 24), std(0xd08a45, { metal: 0.85, rough: 0.25 }), 0, 0.95, 0));
      body.add(mesh(G.cyl(0.7, 0.7, 0.05, 24), std(0x0b0a10), 0, 1.08, 0));
      g.add(body);
      return g;
    },
    bonfire: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      for (let i = 0; i < 4; i++) {
        const log = mesh(G.cyl(0.14, 0.16, 1.5, 8), std(0x5a3a22), 0, 0.2, 0);
        log.rotation.z = Math.PI / 2;
        log.rotation.y = (i / 4) * Math.PI;
        body.add(log);
      }
      for (let i = 0; i < 8; i++) body.add(mesh(G.dod(0.2), std(0x8a8f99, { flat: true }), Math.cos(i * 0.785) * 0.95, 0.1, Math.sin(i * 0.785) * 0.95));
      const flame = pivot('extra', 0, 0.3, 0);
      flame.add(mesh(G.cone(0.55, 1.4, 10), std(0xff7a1f, { emissive: 0xff6a10, ei: 3.5, rough: 1 }), 0, 0.6, 0));
      flame.add(mesh(G.cone(0.3, 0.9, 8), std(0xffe08a, { emissive: 0xffd040, ei: 4.5, rough: 1 }), 0, 0.45, 0));
      body.add(flame);
      g.add(body);
      return g;
    },
    sign: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      body.add(mesh(G.box(0.12, 1.6, 0.12), std(0x7a5232), 0, 0.8, 0));
      body.add(mesh(G.box(0.1, 0.8, 1.6), std(0xfff1c9), 0.06, 1.4, 0));
      body.add(mesh(G.box(0.11, 0.12, 1.3), std(0xe23d28), 0.07, 1.5, 0));
      g.add(body);
      return g;
    },
    merchant: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      body.add(mesh(G.cone(0.9, 1.6, 16), std(0x6b2bd6, { rough: 0.8 }), 0, 0.8, 0));
      const head = pivot('head', 0, 1.5, 0);
      head.add(mesh(G.sph(0.5, 18, 14), std(0x4a1d9a, { rough: 0.8 }), 0, 0.15, 0));
      head.add(mesh(G.sph(0.08, 8, 6), std(0xffe08a, { emissive: 0xffd040, ei: 3 }), 0.4, 0.15, 0.15));
      head.add(mesh(G.sph(0.08, 8, 6), std(0xffe08a, { emissive: 0xffd040, ei: 3 }), 0.4, 0.15, -0.15));
      body.add(head);
      const lamp = pivot('extra', 0.6, 1.0, -0.6);
      lamp.add(mesh(G.box(0.25, 0.32, 0.25), std(0xffe08a, { emissive: 0xffb040, ei: 3 }), 0, 0, 0));
      body.add(lamp);
      g.add(body);
      return g;
    },
    kart: function () {
      const g = new T.Group();
      for (let i = 0; i < 4; i++) {
        const w = pivot(i < 2 ? 'wheel_l' : 'wheel_r', i % 2 ? 0.7 : -0.7, 0.28, i < 2 ? 0.7 : -0.7);
        const t = mesh(G.cyl(0.28, 0.28, 0.24, 14), std(0x1c1220), 0, 0, 0);
        t.rotation.x = Math.PI / 2;
        w.add(t);
        g.add(w);
      }
      const body = pivot('body', 0, 0.3, 0);
      body.add(mesh(G.box(2.0, 0.35, 1.2), std(0x3d7eff, { rough: 0.3, metal: 0.4 }), 0, 0.15, 0));
      body.add(mesh(G.box(0.5, 0.3, 1.0), std(0x2b5fd0, { rough: 0.3, metal: 0.4 }), 0.75, 0.38, 0));
      body.add(mesh(G.cyl(0.25, 0.25, 0.08, 14), std(0x1c1220), 0.2, 0.62, 0).rotateZ(0.6));
      g.add(body);
      return g;
    },
    goose: function () {
      const g = new T.Group();
      for (let s = -1; s <= 1; s += 2) {
        const leg = pivot(s < 0 ? 'leg_r' : 'leg_l', 0, 0.4, s * 0.2);
        leg.add(mesh(G.cyl(0.04, 0.04, 0.4, 6), std(0xff9f1c), 0, -0.2, 0));
        g.add(leg);
      }
      const body = pivot('body', 0, 0.4, 0);
      const b = mesh(G.sph(0.6, 18, 12), std(0xf7f7f2, { rough: 0.7 }), 0, 0.35, 0);
      b.scale.set(1.3, 0.8, 0.8);
      body.add(b);
      const head = pivot('head', 0.55, 0.6, 0);
      head.add(mesh(G.cyl(0.1, 0.13, 0.7, 10), std(0xf7f7f2), 0, 0.3, 0));
      head.add(mesh(G.sph(0.18, 12, 10), std(0xf7f7f2), 0.05, 0.68, 0));
      head.add(mesh(G.cone(0.08, 0.32, 8), std(0xff9f1c), 0.32, 0.66, 0).rotateZ(-Math.PI / 2));
      eyes(head, 0.04, 0.17, 0.74);
      body.add(head);
      g.add(body);
      return g;
    },
    wall: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      body.add(mesh(G.box(2, 1.2, 2), std(0x8a5a32, { rough: 0.85 }), 0, 0.6, 0));
      body.add(mesh(G.box(2.04, 0.08, 2.04), std(0x5a3a22), 0, 0.6, 0));
      g.add(body);
      return g;
    },
    box: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      body.add(mesh(G.box(1.8, 1.5, 1.8), std(0xc9a46a, { rough: 0.9 }), 0, 0.75, 0));
      body.add(mesh(G.box(1.82, 0.1, 0.4), std(0xb08850), 0, 1.5, 0));
      g.add(body);
      return g;
    },
    supply: function () {
      const g = STAND.crate();
      return g;
    },
    crate: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      body.add(mesh(G.box(1.6, 1.4, 1.6), std(0xc9862a, { rough: 0.8 }), 0, 0.7, 0));
      body.add(mesh(G.box(1.64, 0.14, 1.64), std(0x8a5a22), 0, 0.7, 0));
      body.add(mesh(G.box(1.64, 1.44, 0.14), std(0x8a5a22), 0, 0.7, 0));
      g.add(body);
      return g;
    },
    bell: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      body.add(mesh(G.cyl(0.35, 0.8, 0.9, 16), std(0xffd23f, { metal: 0.9, rough: 0.2, emissive: 0x6a4a00, ei: 0.6 }), 0, 0.55, 0));
      body.add(mesh(G.sph(0.18, 10, 8), std(0xc9862a, { metal: 0.9, rough: 0.3 }), 0, 0.1, 0));
      g.add(body);
      return g;
    },
    flask: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      body.add(mesh(G.sph(0.7, 16, 12), std(0x8dff9a, { rough: 0.1, emissive: 0x2a8a3a, ei: 0.8 }), 0, 0.7, 0));
      body.add(mesh(G.cyl(0.2, 0.25, 0.5, 10), std(0xfff7ea), 0, 1.4, 0));
      g.add(body);
      return g;
    },
    bus: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      body.add(mesh(G.box(2.0, 0.65, 0.7), std(0xed9d40, { rough: 0.4 }), 0, 0.33, 0));
      for (let i = 0; i < 4; i++) body.add(mesh(G.box(0.3, 0.22, 0.72), std(0xdff4ff, { emissive: 0x6fb0ff, ei: 0.3, rough: 0.1 }), -0.65 + i * 0.43, 0.42, 0));
      for (let s = -1; s <= 1; s += 2) {
        body.add(mesh(G.sph(0.35, 16, 12), std(0xffd23f, { rough: 0.3 }), s * 0.55, 1.35, 0));
        body.add(mesh(G.cyl(0.01, 0.01, 0.65, 4), std(INK), s * 0.55, 0.95, 0));
      }
      g.add(body);
      return g;
    },
    rock: function () {
      const g = new T.Group();
      const m = mesh(G.dod(0.8), std(0x9aa3ad, { flat: true, rough: 0.9 }), 0, 0.35, 0);
      m.scale.set(1.2, 0.7, 1);
      g.add(m);
      return g;
    },
    tuft: function () {
      const g = new T.Group();
      const mat = std(0x5fb84f, { rough: 0.9 });
      for (let i = 0; i < 5; i++) {
        const c = mesh(G.cone(0.12, 1.0 + (i % 3) * 0.3, 4), mat, Math.cos(i * 1.3) * 0.35, 0.5, Math.sin(i * 1.3) * 0.35);
        c.rotation.z = Math.cos(i * 2.1) * 0.25;
        c.rotation.x = Math.sin(i * 2.1) * 0.25;
        g.add(c);
      }
      return g;
    },
    crystal: function () {
      const g = new T.Group();
      const mat = std(0xbfe9ff, { rough: 0.1, metal: 0.1, emissive: 0x4fa8ff, ei: 0.35, flat: true });
      for (let i = 0; i < 3; i++) {
        const c = mesh(G.oct(0.45 - i * 0.08), mat, Math.cos(i * 2.1) * 0.3, 0.45, Math.sin(i * 2.1) * 0.3);
        c.scale.set(0.6, 1.8 - i * 0.3, 0.6);
        c.rotation.z = (i - 1) * 0.3;
        g.add(c);
      }
      return g;
    },
    lavarock: function () {
      const g = new T.Group();
      g.add(mesh(G.dod(0.8), std(0x2a1a16, { flat: true, rough: 0.95, emissive: 0xff3a08, ei: 0.35 }), 0, 0.3, 0));
      return g;
    },
    reed: function () {
      const g = new T.Group();
      const mat = std(0x7a8a3a, { rough: 0.9 });
      const top = std(0x6b4a2e, { rough: 0.9 });
      for (let i = 0; i < 4; i++) {
        const x = Math.cos(i * 1.7) * 0.3; const z = Math.sin(i * 1.7) * 0.3;
        g.add(mesh(G.cyl(0.03, 0.04, 1.8, 5), mat, x, 0.9, z));
        g.add(mesh(G.cap(0.07, 0.25), top, x, 1.75, z));
      }
      return g;
    },
    // Renderer-only things that the contract does not ask the artist for.
    xp: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      body.add(mesh(G.oct(0.8), std(0x7ec8ff, { emissive: 0x3d9cff, ei: 1.6, rough: 0.15, flat: true }), 0, 0.9, 0));
      g.add(body);
      return g;
    },
    heart: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      const mat = std(0xff5a6a, { emissive: 0xff2a3a, ei: 0.8, rough: 0.25 });
      body.add(mesh(G.sph(0.45, 14, 10), mat, 0, 1.0, 0.3));
      body.add(mesh(G.sph(0.45, 14, 10), mat, 0, 1.0, -0.3));
      const c = mesh(G.cone(0.62, 0.9, 14), mat, 0, 0.55, 0);
      c.rotation.x = Math.PI;
      body.add(c);
      g.add(body);
      return g;
    },
    boost: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      body.add(mesh(G.cyl(0.35, 0.35, 0.6, 12), std(0xfff7ea), 0, 0.3, 0));
      body.add(mesh(new T.SphereGeometry(0.8, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), std(0x35ad99, { emissive: 0x1a6a5a, ei: 0.6 }), 0, 0.6, 0));
      g.add(body);
      return g;
    },
    orb: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      body.add(mesh(G.ico(0.8, 2), std(0xc86bff, { emissive: 0x8a2bff, ei: 1.4, rough: 0.2 }), 0, 1.0, 0));
      g.add(body);
      return g;
    },
    washer: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      const t = mesh(G.tor(0.7, 0.3), std(0xa9cad4, { metal: 0.9, rough: 0.25 }), 0, 0.3, 0);
      t.rotation.x = Math.PI / 2;
      body.add(t);
      g.add(body);
      return g;
    },
    pal: function () {
      const g = blob(0xffffff);
      return g;
    },
    train: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      body.add(mesh(G.box(2.0, 0.95, 0.85), std(0xf4f4f4, { rough: 0.35, metal: 0.2 }), 0, 0.6, 0));
      for (let i = 0; i < 3; i++) body.add(mesh(G.box(0.36, 0.3, 0.87), std(0x9fd7ff, { emissive: 0x4f9fff, ei: 0.4, rough: 0.1 }), -0.6 + i * 0.6, 0.75, 0));
      body.add(mesh(G.box(2.02, 0.1, 0.87), std(0xe23d28), 0, 0.3, 0));
      g.add(body);
      return g;
    },
    button: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      body.add(mesh(G.cyl(0.9, 1.0, 0.3, 20), std(0x2a2d40, { metal: 0.6 }), 0, 0.15, 0));
      body.add(mesh(G.cyl(0.6, 0.7, 0.4, 20), std(0xe23d28, { emissive: 0xe23d28, ei: 0.8, rough: 0.3 }), 0, 0.45, 0));
      g.add(body);
      return g;
    },
    chute: function () {
      const g = new T.Group();
      const body = pivot('body', 0, 0, 0);
      const c = mesh(new T.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), std(0xe23d28, { rough: 0.7 }), 0, 0, 0);
      c.scale.set(1, 0.6, 1);
      body.add(c);
      g.add(body);
      return g;
    },
  };
  STAND.tree = STAND.tree_grass;

  // ---------- packed GLBs ----------
  const glbs = {};
  let loading = 0;
  function loadModels(done) {
    const packed = root.BonkModels;
    if (!packed || !T.GLTFLoader) { if (done) done(); return; }
    const loader = new T.GLTFLoader();
    const ids = Object.keys(packed);
    loading = ids.length;
    if (!loading) { if (done) done(); return; }
    ids.forEach(function (id) {
      let buf;
      try {
        const bin = atob(packed[id]);
        const u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        buf = u8.buffer;
      } catch (e) { finish(); return; }
      loader.parse(buf, '', function (gltf) {
        glbs[id] = gltf.scene;
        R.protos.replace(id, gltf.scene);
        finish();
      }, function (err) {
        console.warn('model ' + id + ' did not load', err);
        finish();
      });
    });
    function finish() {
      loading--;
      if (loading <= 0 && done) done();
    }
  }
  R.loadModels = loadModels;
  R.hasModel = function (id) { return !!glbs[id]; };

  // ---------- protos ----------
  const PART = { body: 1, head: 1, arm_l: 1, arm_r: 1, leg_l: 1, leg_r: 1, tool: 1, wheel_l: 1, wheel_r: 1, extra: 1 };
  function partName(name) {
    if (!name) return '';
    if (PART[name]) return name;
    const s = name.replace(/[._]\d+$/, '');
    if (PART[s]) return s;
    // glTF exporters sometimes add the mesh name after the object name.
    for (const k in PART) if (name.indexOf(k + '.') === 0 || name.indexOf(k + '_mesh') === 0) return k;
    return '';
  }

  const _m = new T.Matrix4();
  const _a = new T.Matrix4();
  const _q = new T.Quaternion();
  const _e = new T.Euler();
  const _p = new T.Vector3();
  const _s = new T.Vector3();
  const _box = new T.Box3();
  const WHITE = new T.Color(1, 1, 1);

  function Proto(id, source, scene, opts) {
    this.id = id;
    this.scene = scene;
    this.opts = opts || {};
    this.count = 0;
    this.cap = 0;
    this.nodes = [];
    this.entries = [];
    this.world = [];
    this.height = 1;
    this.setup(source);
  }

  Proto.prototype.setup = function (source) {
    const self = this;
    source.updateMatrixWorld(true);
    // Fit to the contract even if a model drifts: footprint radius 1, feet at 0.
    _box.setFromObject(source);
    const sx = _box.max.x - _box.min.x;
    const sz = _box.max.z - _box.min.z;
    let fit = 1;
    const fr = Math.max(sx, sz) / 2;
    if (!(fr > 0.55 && fr < 1.9) && fr > 0) fit = 1 / fr;
    if (this.opts.noFit) fit = 1;
    this.pre = new T.Matrix4().makeScale(fit, fit, fit).multiply(new T.Matrix4().makeTranslation(-(_box.min.x + _box.max.x) / 2 * (this.opts.center ? 1 : 0), -_box.min.y, -(_box.min.z + _box.max.z) / 2 * (this.opts.center ? 1 : 0)));
    this.height = (_box.max.y - _box.min.y) * fit;
    const index = new Map();
    function nodeOf(o) {
      if (o === source) return -1;
      if (index.has(o)) return index.get(o);
      const parent = nodeOf(o.parent);
      o.updateMatrix();
      // A part with several materials loads as a group of meshes. Only the
      // group carries the part name, so the pose is not applied twice.
      let name = partName(o.name);
      if (name && parent >= 0 && self.nodes[parent].name === name) name = '';
      const n = { name: name, rest: o.matrix.clone(), parent: parent };
      self.nodes.push(n);
      const i = self.nodes.length - 1;
      index.set(o, i);
      return i;
    }
    source.traverse(function (o) {
      if (!o.isMesh || !o.geometry) return;
      const node = nodeOf(o);
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const geo = o.geometry.clone();
      if (!geo.attributes.normal) geo.computeVertexNormals();
      if (self.opts.outline && !self.opts.ghost) weldOutlineNormals(geo);
      const mat = convertMaterial(mats[0], self.opts);
      self.entries.push({ node: node, geo: geo, mat: mat, mesh: null, outline: null, flash: null });
    });
    this.world = this.nodes.map(function () { return new T.Matrix4(); });
    this.grow(this.opts.cap || 16);
  };

  // Averages the normals of every vertex that shares a position, so the
  // outline hull of a box or a flat-shaded rock stays closed at the corners.
  // Thin two-sided sheets can cancel to zero; those keep their own normal.
  function weldOutlineNormals(geo) {
    const pos = geo.attributes.position;
    const nor = geo.attributes.normal;
    const n = pos.count;
    const out = new Float32Array(n * 3);
    const key = new Int32Array(n);
    const map = new Map();
    const acc = [];
    const Q = 1e4;
    for (let i = 0; i < n; i++) {
      const k = Math.round(pos.getX(i) * Q) + ',' + Math.round(pos.getY(i) * Q) + ',' + Math.round(pos.getZ(i) * Q);
      let id = map.get(k);
      if (id === undefined) { id = acc.length / 3; map.set(k, id); acc.push(0, 0, 0); }
      key[i] = id;
      acc[id * 3] += nor.getX(i); acc[id * 3 + 1] += nor.getY(i); acc[id * 3 + 2] += nor.getZ(i);
    }
    for (let i = 0; i < n; i++) {
      const id = key[i];
      let x = acc[id * 3]; let y = acc[id * 3 + 1]; let z = acc[id * 3 + 2];
      let l = Math.sqrt(x * x + y * y + z * z);
      if (!(l > 0.35)) { x = nor.getX(i); y = nor.getY(i); z = nor.getZ(i); l = Math.sqrt(x * x + y * y + z * z) || 1; }
      out[i * 3] = x / l; out[i * 3 + 1] = y / l; out[i * 3 + 2] = z / l;
    }
    geo.setAttribute('aOutN', new T.BufferAttribute(out, 3));
  }

  function convertMaterial(src, opts) {
    if (opts.ghost) return ghostMaterial();
    let m;
    if (src && src.isMeshStandardMaterial) {
      m = src.clone();
    } else {
      m = new T.MeshStandardMaterial({ color: src && src.color ? src.color : 0xcccccc, roughness: 0.6 });
    }
    m.side = T.FrontSide;
    if (opts.emissiveBoost && m.emissive) m.emissiveIntensity *= opts.emissiveBoost;
    const glow = src && src.name ? (GLOW_MODE[src.name] || 0) : 0;
    return stylize(m, { sway: !!opts.sway, glow: glow, cutout: !!opts.cutout });
  }

  Proto.prototype.grow = function (cap) {
    const scene = this.scene;
    const ghost = !!this.opts.ghost;
    const ow = ghost ? 0 : this.opts.outline;
    for (let i = 0; i < this.entries.length; i++) {
      const en = this.entries[i];
      const old = en.mesh;
      const mesh = new T.InstancedMesh(en.geo, en.mat, cap);
      mesh.frustumCulled = false;
      mesh.castShadow = !ghost && this.opts.shadow !== false;
      mesh.receiveShadow = !ghost && this.opts.receive !== false;
      if (ghost) mesh.renderOrder = 9;
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
      mesh.instanceColor = new T.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
      mesh.instanceColor.setUsage(T.DynamicDrawUsage);
      const flash = new T.InstancedBufferAttribute(new Float32Array(cap), 1);
      flash.setUsage(T.DynamicDrawUsage);
      en.geo.setAttribute('aFlash', flash);
      if (old) {
        mesh.instanceMatrix.array.set(old.instanceMatrix.array.subarray(0, Math.min(old.instanceMatrix.array.length, cap * 16)));
        if (old.instanceColor) {
          mesh.instanceColor.array.set(old.instanceColor.array.subarray(0, Math.min(old.instanceColor.array.length, cap * 3)));
        }
        if (en.flash) {
          flash.array.set(en.flash.array.subarray(0, Math.min(en.flash.array.length, cap)));
        }
        scene.remove(old);
        old.dispose();
        if (en.outline) { scene.remove(en.outline); en.outline.dispose(); en.outline.material.dispose(); }
      }
      mesh.count = 0;
      mesh.visible = false;
      scene.add(mesh);
      en.mesh = mesh;
      en.flash = flash;
      if (ow) {
        if (!en.geo.attributes.aOutN) weldOutlineNormals(en.geo);
        const om = new T.InstancedMesh(en.geo, outlineMaterial(ow, !!this.opts.sway, !!this.opts.cutout), cap);
        om.instanceMatrix = mesh.instanceMatrix;
        om.frustumCulled = false;
        om.count = 0;
        om.visible = false;
        scene.add(om);
        en.outline = om;
      }
    }
    this.cap = cap;
  };

  Proto.prototype.begin = function () { this.count = 0; };

  // root: Matrix4 for the whole model. pose: part name -> {rx, ry, rz, ty, s}.
  Proto.prototype.push = function (rootM, pose, color, flash) {
    if (this.count >= this.cap) this.grow(this.cap * 2);
    const n = this.nodes.length;
    const W = this.world;
    for (let i = 0; i < n; i++) {
      const node = this.nodes[i];
      const parentM = node.parent < 0 ? null : W[node.parent];
      if (parentM) W[i].copy(parentM); else W[i].multiplyMatrices(rootM, this.pre);
      W[i].multiply(node.rest);
      const a = pose && node.name ? pose[node.name] : null;
      if (a && a.on) {
        _e.set(a.rx, a.ry, a.rz);
        _q.setFromEuler(_e);
        _p.set(a.tx, a.ty, a.tz);
        _s.set(a.sx, a.sy, a.sz);
        _a.compose(_p, _q, _s);
        W[i].multiply(_a);
      }
    }
    const k = this.count;
    const c = color || WHITE;
    const f = flash || 0;
    for (let i = 0; i < this.entries.length; i++) {
      const en = this.entries[i];
      const m = en.node < 0 ? _m.multiplyMatrices(rootM, this.pre) : W[en.node];
      m.toArray(en.mesh.instanceMatrix.array, k * 16);
      en.mesh.instanceColor.array[k * 3] = c.r;
      en.mesh.instanceColor.array[k * 3 + 1] = c.g;
      en.mesh.instanceColor.array[k * 3 + 2] = c.b;
      en.flash.array[k] = f;
    }
    this.count++;
  };

  Proto.prototype.end = function () {
    const k = this.count;
    for (let i = 0; i < this.entries.length; i++) {
      const en = this.entries[i];
      en.mesh.count = k;
      en.mesh.visible = k > 0;
      if (k > 0) {
        en.mesh.instanceMatrix.clearUpdateRanges();
        en.mesh.instanceMatrix.addUpdateRange(0, k * 16);
        en.mesh.instanceMatrix.needsUpdate = true;
        en.mesh.instanceColor.clearUpdateRanges();
        en.mesh.instanceColor.addUpdateRange(0, k * 3);
        en.mesh.instanceColor.needsUpdate = true;
        en.flash.clearUpdateRanges();
        en.flash.addUpdateRange(0, k);
        en.flash.needsUpdate = true;
      }
      if (en.outline) { en.outline.count = k; en.outline.visible = k > 0; }
    }
  };

  // For static protos: cull the whole batch against the camera. pad grows the
  // bounds for sway and outlines.
  Proto.prototype.cull = function (pad) {
    for (let i = 0; i < this.entries.length; i++) {
      const en = this.entries[i];
      const list = en.outline ? [en.mesh, en.outline] : [en.mesh];
      for (let j = 0; j < list.length; j++) {
        const m = list[j];
        if (m.count <= 0) continue;
        m.computeBoundingSphere();
        if (m.boundingSphere) m.boundingSphere.radius += pad || 0;
        m.frustumCulled = true;
      }
    }
  };

  Proto.prototype.dispose = function () {
    for (let i = 0; i < this.entries.length; i++) {
      const en = this.entries[i];
      this.scene.remove(en.mesh);
      en.mesh.dispose();
      if (en.outline) { this.scene.remove(en.outline); en.outline.dispose(); en.outline.material.dispose(); }
      en.geo.dispose();
      en.mat.dispose();
    }
    this.entries.length = 0;
  };

  // A registry of protos keyed by "id" or "id#variant".
  const registry = new Map();
  let regScene = null;
  const OPTS = {};
  R.protos = {
    setScene: function (s) { regScene = s; },
    // Options per key: { outline, sway, shadow, static, cap, ghost, cutout }
    get: function (key, opts) {
      let p = registry.get(key);
      if (p) return p;
      const id = key.split('#')[0];
      if (opts) OPTS[key] = opts;
      const src = glbs[id] || (STAND[id] ? STAND[id]() : STAND.crate());
      p = new Proto(key, src, regScene, OPTS[key] || {});
      registry.set(key, p);
      return p;
    },
    // A GLB arrived: rebuild every proto that uses it.
    replace: function (id, scene) {
      registry.forEach(function (p, key) {
        if (key.split('#')[0] !== id) return;
        const opts = OPTS[key] || {};
        p.dispose();
        const fresh = new Proto(key, scene, regScene, opts);
        registry.set(key, fresh);
        if (opts.onReplace) opts.onReplace(fresh);
      });
    },
    each: function (fn) { registry.forEach(fn); },
  };
  R.stand = STAND;
})(typeof self !== 'undefined' ? self : this);
