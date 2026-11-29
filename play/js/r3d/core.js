// Rent Ruckus 3D renderer: setup, camera, lights, post and the frame.
// Reads the same sim state as js/render.js and never writes to it.
(function (root) {
  'use strict';

  const R = root.R3D = root.R3D || {};
  const T = root.THREE;
  const TAU = Math.PI * 2;
  const Sim = function () { return root.BonkSim; };

  R.TAU = TAU;
  R.Sim = Sim;
  R.clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  R.lerp = function (a, b, k) { return a + (b - a) * k; };
  R.hash = function (i, j) {
    let n = (i * 374761393 + j * 668265263) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return (n ^ (n >>> 16)) >>> 0;
  };
  // Render-only randomness. It never touches the sim's seeded stream.
  let rs = 912367;
  R.rnd = function () { rs = (Math.imul(rs, 1664525) + 1013904223) >>> 0; return rs / 4294967296; };

  const state = {
    ok: false, failed: false, lost: false, onContextChange: null, canvas: null, renderer: null, scene: null, camera: null,
    composer: null, bloom: null, grade: null, quality: 'high', w: 0, h: 0, dpr: 1,
    sun: null, hemi: null, fill: null, points: [], time: 0, frame: 0, last: 0, fxaa: null, baseFov: 30, envTex: null,
    cam: {
      x: 1200, z: 1200, dist: 700, pitch: 0.98, yaw: 0, run: null, shake: 0,
      trauma: 0, px: 0, pz: 0, pvx: 0, pvz: 0, fov: 0, fovV: 0, lastFov: 0,
    },
    lighting: true, ft: 16, slowFrames: 0, fastFrames: 0, dprScale: 1, nightK: 0,
    flash: 0, hurt: 0, slow: 0,
  };
  R.state = state;

  let cachedSupported = null;
  function supported() {
    if (cachedSupported !== null) return cachedSupported;
    if (!T) { cachedSupported = false; return false; }
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2');
      cachedSupported = !!gl;
      if (gl) {
        const ext = gl.getExtension('WEBGL_lose_context');
        if (ext) ext.loseContext();
      }
      return cachedSupported;
    } catch (e) { cachedSupported = false; return false; }
  }

  const QUALITY = {
    high: { dpr: 1.5, shadow: 2048, post: true, samples: 4, bloom: 1, lights: 4, fxaa: false, tilt: true },
    medium: { dpr: 1.5, shadow: 1024, post: true, samples: 0, bloom: 0.5, lights: 2, fxaa: true, tilt: false },
    low: { dpr: 1, shadow: 0, post: false, samples: 0, bloom: 0, lights: 0, fxaa: false, tilt: false },
  };

  function init(canvas, opts) {
    if (state.ok) return true;
    if (state.failed || !supported()) { state.failed = true; return false; }
    opts = opts || {};
    try {
      const coarse = root.matchMedia && root.matchMedia('(pointer: coarse)').matches;
      state.quality = opts.quality || (coarse ? 'medium' : 'high');
      const q = QUALITY[state.quality];
      const renderer = new T.WebGLRenderer({ canvas: canvas, antialias: !q.post, powerPreference: 'high-performance', alpha: false, stencil: false });
      renderer.outputColorSpace = T.SRGBColorSpace;
      renderer.toneMapping = T.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      renderer.shadowMap.enabled = q.shadow > 0;
      renderer.shadowMap.type = T.PCFShadowMap;
      renderer.setClearColor(0x16384a, 1);
      state.renderer = renderer;
      state.canvas = canvas;

      const scene = new T.Scene();
      scene.fog = new T.Fog(0x9fd0e0, 1400, 3400);
      scene.background = new T.Color(0x2a6f8f);
      state.scene = scene;

      const camera = new T.PerspectiveCamera(30, 16 / 9, 20, 6000);
      state.camera = camera;

      // Sun, sky fill and a cool rim from behind the camera.
      const hemi = new T.HemisphereLight(0xcfe9ff, 0x4b5a2a, 0.9);
      scene.add(hemi);
      state.hemi = hemi;
      const sun = new T.DirectionalLight(0xfff1d6, 2.6);
      sun.castShadow = q.shadow > 0;
      if (sun.castShadow) {
        sun.shadow.mapSize.set(q.shadow, q.shadow);
        const sc = sun.shadow.camera;
        sc.left = -620; sc.right = 620; sc.top = 620; sc.bottom = -620; sc.near = 10; sc.far = 2600;
        sun.shadow.bias = -0.0004;
        sun.shadow.normalBias = 1.2;
        sun.shadow.radius = 2.5;
      }
      scene.add(sun);
      scene.add(sun.target);
      state.sun = sun;
      const fill = new T.DirectionalLight(0x9cc4ff, 0.55);
      scene.add(fill);
      scene.add(fill.target);
      state.fill = fill;
      // A fixed pool of point lights, handed to the nearest emitters each frame.
      for (let i = 0; i < q.lights; i++) {
        // decay 0: a clean falloff to zero at the range, no physical inverse square.
        const pl = new T.PointLight(0xffb070, 0, 320, 0);
        pl.castShadow = false;
        scene.add(pl);
        state.points.push(pl);
      }

      buildEnvironment(renderer, scene);
      if (q.post) buildPost(q);

      R.protos.setScene(scene);
      R.world.build(scene, state);
      R.actors.build(scene, state);
      R.fx.build(scene, state);
      R.actors.loadModels();

      canvas.addEventListener('webglcontextlost', function (e) {
        e.preventDefault();
        state.lost = true;
        if (state.onContextChange) state.onContextChange(true);
      }, false);
      canvas.addEventListener('webglcontextrestored', function () {
        state.lost = false;
        state.w = 0;
        if (state.onContextChange) state.onContextChange(false);
      }, false);

      state.ok = true;
      return true;
    } catch (err) {
      console.error('3D renderer failed to start', err);
      state.failed = true;
      return false;
    }
  }

  // A soft sky gradient baked once into a PMREM map, so metal and gloss pick
  // up a sky above and warm ground below instead of reflecting black.
  function buildEnvironment(renderer, scene) {
    try {
      const envScene = new T.Scene();
      const mat = new T.ShaderMaterial({
        side: T.BackSide, depthWrite: false,
        uniforms: {
          uTop: { value: new T.Color(0x6fa8e0) }, uHorizon: { value: new T.Color(0xfff0d8) },
          uGround: { value: new T.Color(0x5a5236) }, uSun: { value: new T.Color(0xfff4e0) },
          uSunDir: { value: new T.Vector3(0.45, 0.62, -0.3).normalize() },
        },
        vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: [
          'uniform vec3 uTop, uHorizon, uGround, uSun; uniform vec3 uSunDir; varying vec3 vD;',
          'void main(){',
          '  vec3 d = normalize(vD);',
          '  vec3 c = d.y > 0.0 ? mix(uHorizon, uTop, pow(smoothstep(0.0, 1.0, d.y), 0.6)) : mix(uHorizon * 0.7, uGround, smoothstep(0.0, 0.35, -d.y));',
          '  c += uSun * pow(max(dot(d, uSunDir), 0.0), 64.0) * 6.0;',
          '  gl_FragColor = vec4(c, 1.0);',
          '}',
        ].join('\n'),
      });
      const sphereGeo = new T.SphereGeometry(50, 32, 16);
      envScene.add(new T.Mesh(sphereGeo, mat));
      const pmrem = new T.PMREMGenerator(renderer);
      const rt = pmrem.fromScene(envScene, 0.04);
      pmrem.dispose();
      sphereGeo.dispose();
      mat.dispose();
      scene.environment = rt.texture;
      scene.environmentIntensity = 0.38;
      state.envTex = rt.texture;
    } catch (e) {
      console.warn('3D environment map skipped', e);
    }
  }

  const PASS_VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';

  // FXAA for the medium preset, which renders without MSAA.
  const FXAA_FS = [
    'uniform sampler2D tDiffuse; uniform vec2 uInv; varying vec2 vUv;',
    '#define FXAA_REDUCE_MIN (1.0 / 128.0)',
    '#define FXAA_REDUCE_MUL (1.0 / 8.0)',
    '#define FXAA_SPAN_MAX 8.0',
    'void main(){',
    '  vec3 rgbNW = texture2D(tDiffuse, vUv + vec2(-1.0, -1.0) * uInv).rgb;',
    '  vec3 rgbNE = texture2D(tDiffuse, vUv + vec2(1.0, -1.0) * uInv).rgb;',
    '  vec3 rgbSW = texture2D(tDiffuse, vUv + vec2(-1.0, 1.0) * uInv).rgb;',
    '  vec3 rgbSE = texture2D(tDiffuse, vUv + vec2(1.0, 1.0) * uInv).rgb;',
    '  vec3 rgbM = texture2D(tDiffuse, vUv).rgb;',
    '  vec3 luma = vec3(0.299, 0.587, 0.114);',
    '  float lNW = dot(rgbNW, luma); float lNE = dot(rgbNE, luma);',
    '  float lSW = dot(rgbSW, luma); float lSE = dot(rgbSE, luma);',
    '  float lM = dot(rgbM, luma);',
    '  float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));',
    '  float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));',
    '  if (lMax - lMin < max(0.0312, lMax * 0.125)) { gl_FragColor = vec4(rgbM, 1.0); return; }',
    '  vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));',
    '  float dirReduce = max((lNW + lNE + lSW + lSE) * (0.25 * FXAA_REDUCE_MUL), FXAA_REDUCE_MIN);',
    '  float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);',
    '  dir = clamp(dir * rcpDirMin, vec2(-FXAA_SPAN_MAX), vec2(FXAA_SPAN_MAX)) * uInv;',
    '  vec3 rgbA = 0.5 * (texture2D(tDiffuse, vUv + dir * (1.0 / 3.0 - 0.5)).rgb + texture2D(tDiffuse, vUv + dir * (2.0 / 3.0 - 0.5)).rgb);',
    '  vec3 rgbB = rgbA * 0.5 + 0.25 * (texture2D(tDiffuse, vUv - dir * 0.5).rgb + texture2D(tDiffuse, vUv + dir * 0.5).rgb);',
    '  float lB = dot(rgbB, luma);',
    '  gl_FragColor = vec4((lB < lMin || lB > lMax) ? rgbA : rgbB, 1.0);',
    '}',
  ].join('\n');

  // The grade runs after OutputPass, on display values in 0..1.
  const GRADE_FS = [
    'uniform sampler2D tDiffuse; uniform vec2 uRes; uniform float uVig, uHurt, uFlash, uSat, uSlow, uNight, uTime;',
    'varying vec2 vUv;',
    'vec3 tap(vec2 uv, vec2 d, float ca){',
    '  return vec3(texture2D(tDiffuse, uv - d * ca).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv + d * ca).b);',
    '}',
    'void main(){',
    '  vec2 d = vUv - 0.5;',
    '  float ca = 0.0012 + uSlow * 0.007;',
    '  vec3 c = tap(vUv, d, ca);',
    '#ifdef RR_TILT',
    // A gentle vertical tilt-shift: the band around the hero stays sharp.
    '  float tb = smoothstep(0.24, 0.5, abs(vUv.y - 0.52));',
    '  if (tb > 0.001) {',
    '    vec2 st = vec2(0.0, 1.0 / uRes.y) * 1.6 * tb;',
    '    vec3 b = c * 0.2;',
    '    b += (texture2D(tDiffuse, vUv + st).rgb + texture2D(tDiffuse, vUv - st).rgb) * 0.16;',
    '    b += (texture2D(tDiffuse, vUv + st * 2.0).rgb + texture2D(tDiffuse, vUv - st * 2.0).rgb) * 0.12;',
    '    b += (texture2D(tDiffuse, vUv + st * 3.0).rgb + texture2D(tDiffuse, vUv - st * 3.0).rgb) * 0.08;',
    '    b += (texture2D(tDiffuse, vUv + st * 4.0).rgb + texture2D(tDiffuse, vUv - st * 4.0).rgb) * 0.04;',
    '    c = mix(c, b, tb);',
    '  }',
    '#endif',
    '  float l = dot(c, vec3(0.299, 0.587, 0.114));',
    // Split tone: cool indigo-violet shadows, warm amber highlights.
    '  float hiK = smoothstep(0.35, 0.95, l);',
    '  float shK = 1.0 - smoothstep(0.05, 0.5, l);',
    '  c += vec3(0.05, 0.022, -0.035) * hiK * (1.0 - uNight * 0.6);',
    '  c += vec3(-0.012, -0.016, 0.04) * shK * (1.0 + uNight * 0.8);',
    '  float sat = uSat - uSlow * 0.6;',
    '  c = mix(vec3(l), c, sat);',
    '  c = mix(c, c * vec3(0.84, 0.88, 1.12), uNight * 0.3);',
    '  float r = length(d * vec2(uRes.x / uRes.y, 1.0));',
    '  float v = smoothstep(0.5, 1.02, r);',
    '  c *= 1.0 - v * uVig;',
    '  c = mix(c, vec3(0.9, 0.08, 0.06) * max(l, 0.4) + vec3(0.12, 0.0, 0.0), clamp(v * uHurt * 1.6, 0.0, 0.8));',
    '  c = mix(c, vec3(1.0, 0.97, 0.9), clamp(uFlash, 0.0, 1.0));',
    '  c = mix(c, c * vec3(0.92, 0.98, 1.08), uSlow * 0.4);',
    '  float g = fract(sin(dot(vUv * uRes + uTime, vec2(12.9898, 78.233))) * 43758.5453);',
    '  c += (g - 0.5) * 0.014;',
    '  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);',
    '}',
  ].join('\n');

  // RenderPass -> NaN clean -> bloom -> OutputPass (tone map, sRGB) -> FXAA
  // (medium) -> grade in display space.
  function buildPost(q) {
    const renderer = state.renderer;
    const rt = new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, samples: q.samples });
    const composer = new T.EffectComposer(renderer, rt);
    composer.addPass(new T.RenderPass(state.scene, state.camera));
    // A tight specular highlight can overflow the half-float buffer. Bloom would
    // then smear that Inf across the screen as black, so clean it up first.
    composer.addPass(new T.ShaderPass({
      uniforms: { tDiffuse: { value: null } },
      vertexShader: PASS_VS,
      fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ vec4 c = texture2D(tDiffuse, vUv); if (any(isnan(c)) || any(isinf(c))) c = vec4(0.0, 0.0, 0.0, 1.0); gl_FragColor = clamp(c, 0.0, 64.0); }',
    }));
    const bloom = new T.UnrealBloomPass(new T.Vector2(256, 256), 0.5 * q.bloom, 0.55, 1.1);
    composer.addPass(bloom);
    composer.addPass(new T.OutputPass());
    if (q.fxaa) {
      const fxaa = new T.ShaderPass({ uniforms: { tDiffuse: { value: null }, uInv: { value: new T.Vector2(1, 1) } }, vertexShader: PASS_VS, fragmentShader: FXAA_FS });
      composer.addPass(fxaa);
      state.fxaa = fxaa;
    }
    const grade = new T.ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        uRes: { value: new T.Vector2(1, 1) },
        uVig: { value: 0.3 }, uHurt: { value: 0 }, uFlash: { value: 0 },
        uSat: { value: 1.1 }, uSlow: { value: 0 }, uNight: { value: 0 }, uTime: { value: 0 },
      },
      defines: q.tilt ? { RR_TILT: 1 } : {},
      vertexShader: PASS_VS,
      fragmentShader: GRADE_FS,
    });
    composer.addPass(grade);
    state.composer = composer;
    state.bloom = bloom;
    state.grade = grade;
  }

  function resize(w, h, dpr) {
    const q = QUALITY[state.quality];
    const pr = Math.min(dpr || 1, q.dpr) * state.dprScale;
    if (w === state.w && h === state.h && pr === state.dpr) return;
    state.w = w; state.h = h; state.dpr = pr;
    state.renderer.setPixelRatio(pr);
    state.renderer.setSize(w, h, false);
    state.camera.aspect = w / Math.max(1, h);
    state.baseFov = fovFor(state.camera.aspect);
    state.camera.fov = state.baseFov + state.cam.fov;
    state.camera.updateProjectionMatrix();
    if (state.composer) {
      state.composer.setPixelRatio(pr);
      state.composer.setSize(w, h);
      state.grade.uniforms.uRes.value.set(w * pr, h * pr);
      if (state.fxaa) state.fxaa.uniforms.uInv.value.set(1 / Math.max(1, w * pr), 1 / Math.max(1, h * pr));
    }
  }

  // ---------- camera ----------
  const FOV = 30;
  // Portrait screens are narrow, so widen the vertical view to keep the sides in sight.
  function fovFor(aspect) {
    if (aspect >= 1) return FOV;
    const t = Math.tan((FOV * Math.PI / 180) / 2) / Math.max(aspect, 0.4);
    return Math.min(58, 2 * Math.atan(t) * 180 / Math.PI);
  }
  const _ray = new T.Raycaster();
  const _ndc = new T.Vector2();
  const _plane = new T.Plane(new T.Vector3(0, 1, 0), 0);
  const _hit = new T.Vector3();
  const _v = new T.Vector3();

  function viewSpan(run, w, h) {
    const short = Math.min(w, h);
    let span = R.clamp(short * 0.75, 420, 640);
    if (run.player && run.player.r > 28) span *= 1.3;
    if (h > w) span = run.player && run.player.r > 28 ? 780 : 600;
    return span * 1.08;
  }

  function cameraGoal(run, w, h, out) {
    const title = run.mode === 'title';
    const aspect = w / Math.max(1, h);
    const tanH = Math.tan((fovFor(aspect) * Math.PI / 180) / 2);
    let pitch = 0.9;
    let fx; let fz; let dist;
    if (title) {
      const t = state.time;
      fx = 1080 + Math.cos(t * 0.05) * 60;
      fz = 1260 + Math.sin(t * 0.05) * 120;
      pitch = 0.62;
      dist = aspect < 1 ? 1500 : 1150;
      out.yaw = Math.sin(t * 0.03) * 0.5;
    } else {
      const span = viewSpan(run, w, h);
      if (h <= w) dist = (span * Math.sin(pitch)) / (2 * tanH);
      else dist = span / (2 * tanH * aspect);
      fx = run.player.x;
      fz = run.player.y;
      if (run.mode === 'drop') pitch = 1.05;
      // Lead the view a little toward where the hero is heading.
      if (run.mode === 'play' && !run.reduced) {
        fx += (run.player.vx || 0) * 0.12;
        fz += (run.player.vy || 0) * 0.12;
      }
      if (run.cine) {
        const k = cineK(run);
        fx += (run.cine.x - fx) * k;
        fz += (run.cine.y - fz) * k;
        pitch += (0.62 - pitch) * k;
        dist *= 1 - 0.38 * k;
        out.yaw = Math.sin(state.time * 0.4) * 0.12 * k;
      } else out.yaw = 0;
      // In portrait the hero sits a little low so more of what is ahead shows.
      fz -= (h > w ? 0.04 : 0.02) * dist;
      fx = R.clamp(fx, 120, 2280);
      fz = R.clamp(fz, 120, 2300);
    }
    out.x = fx; out.z = fz; out.dist = dist; out.pitch = pitch;
    return out;
  }

  function cineK(run) {
    const c = run.cine;
    if (!c) return 0;
    const u = 1 - c.t / c.max;
    return R.clamp(Math.min(u / 0.2, (1 - u) / 0.2), 0, 1);
  }
  R.cineK = cineK;

  const goal = { x: 0, z: 0, dist: 0, pitch: 0, yaw: 0 };
  function updateCamera(run, w, h, dt) {
    const c = state.cam;
    cameraGoal(run, w, h, goal);
    const snap = c.run !== run || run.reduced || dt <= 0 || dt > 0.2;
    if (snap) {
      c.x = goal.x; c.z = goal.z; c.dist = goal.dist; c.pitch = goal.pitch; c.yaw = goal.yaw;
    } else {
      const k = 1 - Math.exp(-dt * (run.mode === 'title' ? 1.5 : run.mode === 'drop' ? 5 : 9));
      const kz = 1 - Math.exp(-dt * 4);
      c.x += (goal.x - c.x) * k;
      c.z += (goal.z - c.z) * k;
      c.dist += (goal.dist - c.dist) * kz;
      c.pitch += (goal.pitch - c.pitch) * kz;
      c.yaw += (goal.yaw - c.yaw) * kz;
    }
    c.run = run;
    const cam = state.camera;
    // Trauma shake: the sim's shake (0..16) feeds trauma, which decays on its
    // own. Offsets grow with trauma squared, so small hits stay small.
    let sx = 0; let sz = 0; let roll = 0;
    if (run.reduced) {
      c.trauma = 0; c.px = c.pz = c.pvx = c.pvz = 0; c.fov = c.fovV = 0;
    } else {
      const simShake = run.shake || 0;
      if (simShake > 0) c.trauma = Math.max(c.trauma, R.clamp(simShake / 16, 0, 1));
      c.trauma = Math.max(0, c.trauma - dt * 2.5);
      const tr = c.trauma * c.trauma;
      if (tr > 0) {
        const t = state.time;
        const amp = 12 * tr;
        sx = (Math.sin(t * 37.1) * 0.6 + Math.sin(t * 61.3 + 1.7) * 0.3 + Math.sin(t * 13.7 + 0.4) * 0.4) * amp;
        sz = (Math.cos(t * 41.9 + 0.9) * 0.6 + Math.sin(t * 57.7 + 2.3) * 0.3 + Math.cos(t * 11.3) * 0.4) * amp;
        roll = (Math.sin(t * 29.3 + 0.3) * 0.7 + Math.sin(t * 47.1) * 0.3) * 0.014 * tr;
      }
      // Directional punch and the FOV kick ride damped springs.
      const sdt = Math.min(dt, 1 / 30);
      if (sdt > 0) {
        const K = 220; const D = 21;
        c.pvx += (-K * c.px - D * c.pvx) * sdt; c.pvz += (-K * c.pz - D * c.pvz) * sdt;
        c.px += c.pvx * sdt; c.pz += c.pvz * sdt;
        c.fovV += (-160 * c.fov - 18 * c.fovV) * sdt;
        c.fov += c.fovV * sdt;
      }
      sx += c.px; sz += c.pz;
    }
    const back = Math.cos(c.pitch) * c.dist;
    const up = Math.sin(c.pitch) * c.dist;
    cam.position.set(c.x + sx + Math.sin(c.yaw) * back, up, c.z + sz + Math.cos(c.yaw) * back);
    cam.lookAt(c.x + sx, 0, c.z + sz);
    if (roll) cam.rotateZ(roll);
    if (Math.abs(c.fov - c.lastFov) > 1e-4) {
      cam.fov = state.baseFov + c.fov;
      cam.updateProjectionMatrix();
      c.lastFov = c.fov;
    }
    cam.updateMatrixWorld();
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
  }

  // A hit kicks the camera along the direction (dx, dz) (length up to 1),
  // by 6 to 30 world units as trauma (0..1) grows, adds that trauma, and
  // nudges the field of view by fovKick degrees (default -1.5, negative
  // narrows). Reduced motion ignores all of it.
  R.cameraPunch = function (dx, dz, trauma, fovKick) {
    const c = state.cam;
    if (c.run && c.run.reduced) return;
    dx = dx || 0; dz = dz || 0;
    const l = Math.hypot(dx, dz);
    if (l > 1) { dx /= l; dz /= l; }
    const dist = 6 + 24 * R.clamp(trauma || 0, 0, 1);
    c.pvx += dx * dist * 30;
    c.pvz += dz * dist * 30;
    if (trauma) c.trauma = R.clamp(c.trauma + trauma, 0, 1);
    c.fovV += (fovKick == null ? -1.5 : fovKick) * 26;
  };

  // Map a point in the canvas (CSS pixels) to the ground, for aiming.
  function screenToWorld(sx, sy, w, h, height) {
    if (!state.ok) return null;
    _ndc.set((sx / w) * 2 - 1, -(sy / h) * 2 + 1);
    _ray.setFromCamera(_ndc, state.camera);
    _plane.constant = -(height || 0);
    if (!_ray.ray.intersectPlane(_plane, _hit)) return null;
    return { x: _hit.x, y: _hit.z };
  }

  // World (sim x, height, sim y) to canvas CSS pixels.
  function project(x, y, z, out) {
    _v.set(x, y, z).project(state.camera);
    out = out || {};
    out.x = (_v.x + 1) * 0.5 * state.w;
    out.y = (1 - _v.y) * 0.5 * state.h;
    out.behind = _v.z > 1;
    return out;
  }
  R.project = project;

  // The ground rectangle the camera can see, padded, for culling.
  const view = { x0: 0, z0: 0, x1: 0, z1: 0 };
  R.view = view;
  function updateView() {
    const w = state.w; const h = state.h;
    let x0 = Infinity; let z0 = Infinity; let x1 = -Infinity; let z1 = -Infinity;
    const pts = [[0, 0], [w, 0], [0, h], [w, h]];
    for (let i = 0; i < 4; i++) {
      const p = screenToWorld(pts[i][0], pts[i][1], w, h, 0);
      if (!p) continue;
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
      z0 = Math.min(z0, p.y); z1 = Math.max(z1, p.y);
    }
    const pad = 140;
    view.x0 = x0 - pad; view.x1 = x1 + pad; view.z0 = z0 - pad * 2.2; view.z1 = z1 + pad;
  }
  R.inView = function (x, z, r) {
    r = r || 0;
    return x + r > view.x0 && x - r < view.x1 && z + r > view.z0 && z - r < view.z1;
  };

  // ---------- light and time of day ----------
  const DAY_SUN = new T.Color(0xfff1d6);
  const DUSK_SUN = new T.Color(0xff9a5a);
  const NIGHT_SUN = new T.Color(0x7d9cff);
  const DAY_SKY = new T.Color(0xcfe9ff);
  const NIGHT_SKY = new T.Color(0x5a74d0);
  const DAY_GROUND = new T.Color(0x56622e);
  const NIGHT_GROUND = new T.Color(0x1a1c3a);
  const DAY_FOG = new T.Color(0x9fd0e0);
  const NIGHT_FOG = new T.Color(0x141c3c);
  const DAY_BG = new T.Color(0x2a6f8f);
  const NIGHT_BG = new T.Color(0x0b1430);
  const _c = new T.Color();
  const _sd = new T.Vector3();
  const _sr = new T.Vector3();
  const _su = new T.Vector3();
  const _st = new T.Vector3();
  const _up = new T.Vector3(0, 1, 0);

  function updateLights(run) {
    const n = state.nightK;
    const dusk = Math.sin(Math.PI * n);
    const sun = state.sun;
    _c.copy(DAY_SUN).lerp(DUSK_SUN, dusk * 0.8).lerp(NIGHT_SUN, Math.max(0, n * 1.4 - 0.4));
    sun.color.copy(_c);
    // The light ramp gives flat ground the full sun, so the sun runs a bit lower.
    sun.intensity = 2.7 * (1 - n * 0.78);
    state.hemi.color.copy(DAY_SKY).lerp(NIGHT_SKY, n);
    state.hemi.groundColor.copy(DAY_GROUND).lerp(NIGHT_GROUND, n);
    // The sky map already lifts the shade, so the hemisphere light gives a little back.
    state.hemi.intensity = (state.envTex ? 0.72 : 0.9) - n * 0.2;
    if (state.envTex) state.scene.environmentIntensity = 0.38 * (1 - n * 0.6);
    state.fill.intensity = 0.5 + n * 0.25;
    state.scene.fog.color.copy(DAY_FOG).lerp(NIGHT_FOG, n);
    state.scene.background.copy(DAY_BG).lerp(NIGHT_BG, n);
    // The sun swings low toward evening, so shadows lengthen.
    const c = state.cam;
    const ang = 0.9 + n * 0.5;
    const elev = 0.78 - dusk * 0.3 - n * 0.1;
    const dx = Math.cos(ang) * Math.cos(elev);
    const dz = Math.sin(ang) * Math.cos(elev) * 0.6 - 0.4;
    const dy = Math.sin(elev);
    // Snap the shadow camera to its texel grid on the light's right and up
    // axes, so shadow edges do not shimmer while the camera pans.
    let tx = c.x; let tz = c.z;
    if (sun.castShadow) {
      _sd.set(-dx, -dy, -dz).normalize();
      _sr.crossVectors(_sd, _up).normalize();
      _su.crossVectors(_sr, _sd).normalize();
      const texel = 1240 / sun.shadow.mapSize.x;
      _st.set(c.x, 0, c.z);
      const r0 = _st.dot(_sr); const u0 = _st.dot(_su);
      const dr = Math.round(r0 / texel) * texel - r0;
      const du = Math.round(u0 / texel) * texel - u0;
      _st.addScaledVector(_sr, dr).addScaledVector(_su, du);
      tx = _st.x; tz = _st.z;
      sun.position.set(_st.x + dx * 900, _st.y + dy * 900, _st.z + dz * 900);
      sun.target.position.copy(_st);
    } else {
      sun.position.set(c.x + dx * 900, dy * 900, c.z + dz * 900);
      sun.target.position.set(c.x, 0, c.z);
    }
    void tx; void tz;
    sun.target.updateMatrixWorld();
    // Shaders get the direction toward the sun in view space.
    R.uniforms.uSunDirView.value.set(dx, dy, dz).normalize().transformDirection(state.camera.matrixWorldInverse);
    R.uniforms.uNight.value = n;
    state.fill.position.set(c.x - dx * 600, 400, c.z + 700);
    state.fill.target.position.set(c.x, 0, c.z);
    state.fill.target.updateMatrixWorld();
  }

  // Emitters register each frame, the nearest get the real lights.
  const emitters = [];
  // Every emitter also feeds the fx light pool, which paints cheap ground
  // light on every preset, including low with no real lights.
  R.emit = function (x, y, z, color, intensity, range) {
    if (emitters.length < 64) emitters.push({ x: x, y: y, z: z, c: color, i: intensity, r: range || 320 });
    if (R.fx && R.fx.lightPool) R.fx.lightPool(x, z, range || 320, color, intensity);
  };
  function assignLights() {
    const c = state.cam;
    emitters.sort(function (a, b) {
      const da = (a.x - c.x) * (a.x - c.x) + (a.z - c.z) * (a.z - c.z) - a.i * 4000;
      const db = (b.x - c.x) * (b.x - c.x) + (b.z - c.z) * (b.z - c.z) - b.i * 4000;
      return da - db;
    });
    for (let i = 0; i < state.points.length; i++) {
      const pl = state.points[i];
      const e = emitters[i];
      if (e) {
        pl.position.set(e.x, e.y, e.z);
        pl.color.set(e.c);
        // With decay 0 the old intensities read far too hot, so tame them.
        pl.intensity = Math.min(2.2, e.i * 0.55);
        pl.distance = e.r;
      } else pl.intensity = 0;
    }
    emitters.length = 0;
  }

  // ---------- frame ----------
  function draw(run, w, h, dpr, ctx2d) {
    if (!state.ok || state.lost) return;
    const now = performance.now();
    let dt = state.last ? (now - state.last) / 1000 : 0.016;
    state.last = now;
    if (!(dt > 0)) dt = 0;
    if (dt > 0.1) dt = 0.1;
    const frozen = run.mode === 'pause' || run.mode === 'levelup' || run.mode === 'shop';
    if (!frozen && run.mode !== 'title' && !(typeof document !== 'undefined' && document.hidden)) adapt(dt);
    const fdt = frozen ? 0 : dt * (run.timeScale > 0 ? run.timeScale : 1);
    state.time += dt;
    state.frame += 1;
    state.nightK = state.lighting && Sim().nightAt ? Sim().nightAt(run.time) : 0;
    resize(w, h, dpr);
    updateCamera(run, w, h, dt);
    updateView();
    updateLights(run);
    const U = R.uniforms;
    U.uTime.value = state.time;
    if (run.player) U.uHero.value.set(run.player.x, 0, run.player.y);
    updateCut(run, dt);

    R.world.update(run, fdt, state);
    R.fx.begin();
    R.actors.update(run, fdt, state);
    R.fx.update(run, fdt, state, dt);
    R.actors.finish();
    assignLights();

    if (state.composer) {
      const g = state.grade.uniforms;
      g.uFlash.value = run.reduced ? 0 : Math.min(0.42, state.flash * 0.9);
      g.uHurt.value = state.hurt;
      g.uSlow.value = state.slow;
      g.uNight.value = state.nightK;
      g.uTime.value = state.time % 100;
      state.bloom.strength = QUALITY[state.quality].bloom * (0.48 + state.nightK * 0.34);
      state.composer.render(dt);
    } else {
      state.renderer.render(state.scene, state.camera);
    }
    if (ctx2d) R.fx.overlay(ctx2d, run, w, h, dpr, dt);
  }

  // Where the hero sits on screen, so houses and trees in front of them dither
  // away. The cut eases in and out rather than popping.
  const _cv = new T.Vector3();
  function updateCut(run, dt) {
    const U = R.uniforms;
    if (!U.uCut) return;
    const p = run.player;
    const on = !!p && run.mode !== 'title' && run.mode !== 'dead';
    const k = U.uCutK.value;
    k.y += ((on ? 1 : 0) - k.y) * Math.min(1, dt * 8);
    if (!p || k.y < 0.01) { U.uCut.value.w = 0; return; }
    const cam = state.camera;
    _cv.set(p.x, 34, p.y).applyMatrix4(cam.matrixWorldInverse);
    const depth = -_cv.z;
    if (!(depth > 1)) { U.uCut.value.w = 0; return; }
    _cv.set(p.x, 34, p.y).project(cam);
    const rad = p.riding ? 110 : 78;
    U.uCut.value.set(_cv.x, _cv.y, depth, cam.projectionMatrix.elements[5] * rad / depth);
    k.x = state.h > 0 ? state.w / state.h : 1;
  }

  // Step down the pixel ratio if frames run long, and back up if there is room.
  function adapt(dt) {
    state.ft = state.ft * 0.95 + dt * 1000 * 0.05;
    if (state.ft > 24) { state.slowFrames++; state.fastFrames = 0; } else if (state.ft < 18) { state.fastFrames++; state.slowFrames = 0; }
    if (state.slowFrames > 90 && state.dprScale > 0.55) {
      state.dprScale = Math.max(0.55, state.dprScale - 0.15);
      state.slowFrames = 0;
      state.w = 0;
    } else if (state.fastFrames > 240 && state.dprScale < 1) {
      state.dprScale = Math.min(1, state.dprScale + 0.1);
      state.fastFrames = 0;
      state.w = 0;
    }
  }

  function setQuality(name) {
    if (!QUALITY[name] || name === state.quality) return;
    state.quality = name;
    // Shadows and post need a rebuild, so this applies on next load.
    state.w = 0;
  }

  root.BonkRender3D = {
    supported: supported,
    init: init,
    draw: draw,
    screenToWorld: screenToWorld,
    project: project,
    ready: function () { return state.ok && !state.lost; },
    onContextChange: function (fn) { state.onContextChange = fn; },
    setQuality: setQuality,
    configure: function (o) { if (o && 'lighting' in o) state.lighting = o.lighting !== false; },
    cameraPunch: function (dx, dz, trauma, fovKick) { R.cameraPunch(dx, dz, trauma, fovKick); },
    quality: function () { return state.quality; },
    state: state,
  };
})(typeof self !== 'undefined' ? self : this);
