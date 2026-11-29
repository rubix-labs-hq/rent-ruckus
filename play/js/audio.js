(function (root) {
  'use strict';

  // All pitches and rhythms below are original. No samples, timers or fetches.
  function createAudio() {
    let ctx = null;
    let permitted = false;
    let failed = false;
    let muted = false;
    let master, musicGain, sfxGain, musicDuck, musicFilter, dodgeFilter, sidechain;
    let white = null;
    let pink = null;
    let brown = null;
    let echo = null;
    let kart = null;
    let wade = null;
    let loopsBroken = false;
    let nextRipple = 0;
    let musicVol = 0.7;
    let sfxVol = 0.8;
    let nextStep = 0;
    let step = 0;
    let bar = 0;
    let currentMood = null;
    let pendingMood = null;
    let pendingKey = null;
    let pendingSince = 0;
    let lastTick = 0;
    let energy = 0;
    let controlAt = -1;
    let duckUntil = 0;
    let duckLevel = 1;
    let randomState = 0x51f15e;
    const layers = {};
    const last = Object.create(null);
    const turns = Object.create(null);
    const parked = Object.create(null);
    const aims = new WeakMap();
    const voices = new Set();
    const events = new Set();
    // Quick blips stop at sfx - reserve voices, so a major cue always has room.
    const limits = { music: 72, sfx: 84, reserve: 36, events: 14 };
    const counts = { music: 0, sfx: 0 };
    const floor = 0.0001;

    function clamp(value, low, high, fallback) {
      return Number.isFinite(value) ? Math.max(low, Math.min(high, value)) : fallback;
    }

    // Bounded PRNG also keeps the noise useful when a test replaces Math.random.
    function random() {
      randomState ^= randomState << 13;
      randomState ^= randomState >>> 17;
      randomState ^= randomState << 5;
      return (randomState >>> 0) / 4294967296;
    }

    function disconnect(node) {
      try { if (node) node.disconnect(); } catch (_) { /* Already released. */ }
    }

    // Glides a parameter to a value, arriving in about `seconds`. cancelAndHoldAtTime is
    // avoided on purpose: called again and again, Chrome sometimes holds 0 instead of the
    // current value, which dropped the music out and made its filter pop.
    function steer(param, value, seconds, time) {
      if (aims.get(param) === value) return;
      aims.set(param, value);
      param.cancelScheduledValues(time);
      param.setTargetAtTime(value, time, seconds / 3);
    }

    // White is bright, pink is warm and brown is a low rumble. Each loops cleanly.
    function makeNoise(color) {
      const length = ctx.sampleRate * 2;
      const blend = 2048;
      const raw = new Float32Array(length + blend);
      let b0 = 0, b1 = 0, b2 = 0, lastOut = 0, peak = 0;
      for (let i = 0; i < raw.length; i++) {
        const w = random() * 2 - 1;
        let out = w;
        if (color === 'pink') {
          b0 = 0.99765 * b0 + w * 0.0990460;
          b1 = 0.96300 * b1 + w * 0.2965164;
          b2 = 0.57000 * b2 + w * 1.0526913;
          out = b0 + b1 + b2 + w * 0.1848;
        } else if (color === 'brown') {
          lastOut = (lastOut + 0.02 * w) / 1.02;
          out = lastOut;
        }
        raw[i] = out;
        if (Math.abs(out) > peak) peak = Math.abs(out);
      }
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      const scale = peak > 0 ? 0.92 / peak : 1;
      for (let i = 0; i < length; i++) {
        // The first samples fade in from what follows the end, so the loop has no seam.
        const mix = i < blend ? i / blend : 1;
        data[i] = (raw[i] * mix + (i < blend ? raw[length + i] * (1 - mix) : 0)) * scale;
      }
      return buffer;
    }

    // One room for music and effects. Its return is band-limited so it adds space, not mud or fizz.
    function reverb(output, sends) {
      if (typeof ctx.createConvolver !== 'function') return;
      const made = [];
      try {
        const convolver = ctx.createConvolver();
        made.push(convolver);
        const length = Math.ceil(ctx.sampleRate * 0.68);
        const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
        // Local seed makes the room independent of gameplay and instrument use.
        let seed = 0x2a7139;
        for (let channel = 0; channel < 2; channel++) {
          const data = impulse.getChannelData(channel);
          for (let i = 0; i < length; i++) {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            const decay = Math.pow(1 - i / length, 3.3);
            data[i] = (seed / 2147483648 - 1) * decay * (i < 200 ? i / 200 : 1);
          }
        }
        convolver.buffer = impulse;
        const low = ctx.createBiquadFilter();
        made.push(low);
        low.type = 'highpass';
        low.frequency.value = 250;
        low.Q.value = 0.7;
        const high = ctx.createBiquadFilter();
        made.push(high);
        high.type = 'lowpass';
        high.frequency.value = 4500;
        high.Q.value = 0.7;
        convolver.connect(low);
        low.connect(high);
        high.connect(output);
        for (const item of sends) {
          const send = ctx.createGain();
          made.push(send);
          send.gain.value = item.amount;
          item.from.connect(send);
          send.connect(convolver);
        }
      } catch (_) {
        for (const node of made) disconnect(node);
      }
    }

    // Lead notes bounce left then right, three sixteenths apart.
    function buildEcho() {
      if (typeof ctx.createDelay !== 'function' || typeof ctx.createStereoPanner !== 'function') return;
      const made = [];
      try {
        const make = function (node) { made.push(node); return node; };
        const send = make(ctx.createGain());
        send.gain.value = 0.3;
        const tone = make(ctx.createBiquadFilter());
        tone.type = 'lowpass';
        tone.frequency.value = 2600;
        tone.Q.value = 0.5;
        const left = make(ctx.createDelay(1.5));
        const right = make(ctx.createDelay(1.5));
        left.delayTime.value = 0.3;
        right.delayTime.value = 0.3;
        const feedback = make(ctx.createGain());
        feedback.gain.value = 0.3;
        const panLeft = make(ctx.createStereoPanner());
        panLeft.pan.value = -0.7;
        const panRight = make(ctx.createStereoPanner());
        panRight.pan.value = 0.7;
        const back = make(ctx.createGain());
        back.gain.value = 0.5;
        layers.lead.connect(send);
        send.connect(tone);
        tone.connect(left);
        left.connect(panLeft);
        left.connect(right);
        right.connect(panRight);
        right.connect(feedback);
        feedback.connect(left);
        panLeft.connect(back);
        panRight.connect(back);
        back.connect(musicGain);
        echo = { left: left, right: right };
      } catch (_) {
        for (const node of made) disconnect(node);
        echo = null;
      }
    }

    // Returns the new node wired in front of `next`, or `next` when the browser lacks it.
    function insert(make, next) {
      let node = null;
      try {
        node = make();
        if (!node) return next;
        node.connect(next);
        return node;
      } catch (_) {
        disconnect(node);
        return next;
      }
    }

    function compressor(threshold, knee, ratio, attack, release) {
      if (typeof ctx.createDynamicsCompressor !== 'function') return null;
      const node = ctx.createDynamicsCompressor();
      node.threshold.value = threshold;
      node.knee.value = knee;
      node.ratio.value = ratio;
      node.attack.value = attack;
      node.release.value = release;
      return node;
    }

    function ensure() {
      // Calling play/tick/ensure before a gesture must not open an audio device.
      if (ctx) return true;
      if (!permitted || failed || typeof window === 'undefined') return false;
      if (!(window.AudioContext || window.webkitAudioContext)) return false;
      let created = null;
      try {
        created = new (window.AudioContext || window.webkitAudioContext)();
        ctx = created;
        master = ctx.createGain();
        master.gain.value = muted ? 0 : 0.76;
        master.connect(ctx.destination);
        // The curve never leaves -1..1, so with master below 1 the output cannot clip.
        const saturator = insert(function () {
          if (typeof ctx.createWaveShaper !== 'function') return null;
          const node = ctx.createWaveShaper();
          const curve = new Float32Array(1024);
          for (let i = 0; i < curve.length; i++) {
            const x = i * 2 / (curve.length - 1) - 1;
            curve[i] = Math.tanh(x * 1.12) / Math.tanh(1.12);
          }
          node.curve = curve;
          node.oversample = '4x';
          return node;
        }, master);
        const limiter = insert(function () { return compressor(-3, 2, 20, 0.001, 0.08); }, saturator);
        const sum = ctx.createGain();
        sum.connect(limiter);
        // Each bus is glued on its own, so a loud effect cannot pump the music.
        const musicBus = insert(function () { return compressor(-18, 12, 2.5, 0.012, 0.22); }, sum);
        const sfxBus = insert(function () { return compressor(-14, 10, 3, 0.004, 0.12); }, sum);

        musicGain = ctx.createGain();
        musicGain.gain.value = musicVol * 0.55;
        musicDuck = ctx.createGain();
        musicFilter = ctx.createBiquadFilter();
        musicFilter.type = 'lowpass';
        musicFilter.frequency.value = 14000;
        musicFilter.Q.value = 0.45;
        // Kept apart from musicFilter, which the mix controls rewrite many times a second.
        dodgeFilter = ctx.createBiquadFilter();
        dodgeFilter.type = 'lowpass';
        dodgeFilter.frequency.value = 18000;
        dodgeFilter.Q.value = 0.6;
        musicGain.connect(musicDuck);
        musicDuck.connect(musicFilter);
        musicFilter.connect(dodgeFilter);
        dodgeFilter.connect(musicBus);
        sfxGain = ctx.createGain();
        sfxGain.gain.value = sfxVol * 0.72;
        sfxGain.connect(sfxBus);
        // The kick dips bass and pad through this gain, clear of the layer faders.
        sidechain = ctx.createGain();
        sidechain.connect(musicGain);
        for (const name of ['drums', 'bass', 'pad', 'lead', 'air']) {
          layers[name] = ctx.createGain();
          layers[name].gain.value = 0;
          layers[name].connect(name === 'bass' || name === 'pad' ? sidechain : musicGain);
        }
        buildEcho();
        reverb(sum, [{ from: dodgeFilter, amount: 0.16 }, { from: sfxGain, amount: 0.08 }]);
        white = makeNoise('white');
        pink = makeNoise('pink');
        brown = makeNoise('brown');
        return true;
      } catch (_) {
        failed = true;
        ctx = null;
        if (created && typeof created.close === 'function') {
          try {
            const closing = created.close();
            if (closing && closing.catch) closing.catch(function () {});
          } catch (_) { /* No usable audio device. */ }
        }
        return false;
      }
    }

    function resume() {
      try {
        permitted = true;
        if (!ensure()) return;
        if (ctx.state !== 'running' && typeof ctx.resume === 'function') {
          const resumed = ctx.resume();
          if (resumed && resumed.catch) resumed.catch(function () {});
        }
        if (!nextStep) nextStep = ctx.currentTime + 0.035;
      } catch (_) { /* Browser gesture restrictions are recoverable next time. */ }
    }

    function suspend() {
      try {
        if (!ctx) return;
        if (kart) { closeLoop(kart); kart = null; }
        if (wade) { closeLoop(wade); wade = null; }
        if (ctx.state === 'running' && typeof ctx.suspend === 'function') {
          const suspended = ctx.suspend();
          if (suspended && suspended.catch) suspended.catch(function () {});
        }
      } catch (_) { /* Suspend is best-effort. */ }
    }

    function setMuted(value) {
      muted = !!value;
      try { if (ctx) steer(master.gain, muted ? 0 : 0.76, 0.025, ctx.currentTime); } catch (_) {}
    }

    function setVolumes(music, effects) {
      musicVol = clamp(music, 0, 1, musicVol);
      sfxVol = clamp(effects, 0, 1, sfxVol);
      try {
        if (!ctx) return;
        steer(musicGain.gain, musicVol * 0.55, 0.04, ctx.currentTime);
        steer(sfxGain.gain, sfxVol * 0.72, 0.04, ctx.currentTime);
      } catch (_) {}
    }

    function releaseEvent(event) {
      if (!event || event.open || event.sources.size) return;
      disconnect(event.gain);
      disconnect(event.pan);
      events.delete(event);
    }

    // Where a voice's envelope is at a time, and whether that stretch is an exponential one.
    function envelope(v, time) {
      const span = function (from, to, start, end, curved) {
        const x = end > start ? (time - start) / (end - start) : 1;
        return { value: curved ? from * Math.pow(to / from, x) : from + (to - from) * x, curved: curved };
      };
      if (v.swell) {
        return time < v.turn ? span(floor, v.level, v.start, v.turn, true) : span(v.level, floor, v.turn, v.end, false);
      }
      if (time < v.attackEnd) return span(floor, v.level, v.start, v.attackEnd, false);
      if (!v.sustain) return span(v.level, floor, v.attackEnd, v.end, true);
      const held = Math.max(floor, v.level * 0.65);
      return time < v.turn ? span(v.level, held, v.attackEnd, v.turn, false) : span(held, floor, v.turn, v.end, true);
    }

    // Cuts a voice short without a click: rebuild its envelope up to `time`, then fade.
    function stopVoice(voice, time, fade) {
      try {
        // Cut once: a second cut would rebuild the envelope and swell a fading voice back up.
        if (voice.cut) return;
        let until = time;
        if (time > voice.start) {
          // Already in its last moments: its own release is the fade.
          if (time + fade >= voice.end) return;
          const g = voice.gain.gain;
          const at = envelope(voice, time);
          g.cancelScheduledValues(time);
          if (at.curved) g.exponentialRampToValueAtTime(Math.max(floor, at.value), time);
          else g.linearRampToValueAtTime(Math.max(floor, at.value), time);
          g.linearRampToValueAtTime(floor, time + fade);
          until = time + fade + 0.005;
        }
        voice.cut = true;
        voice.cutAt = until;
        // A voice that has not started yet is stopped at or before its start, so it never sounds.
        voice.source.stop(until);
        if (voice.lfo) voice.lfo.stop(until);
      } catch (_) { /* onended or stale reaper owns final cleanup. */ }
    }

    function cleanupVoice(record) {
      if (!voices.delete(record)) return;
      counts[record.kind] = Math.max(0, counts[record.kind] - 1);
      for (const node of record.nodes) disconnect(node);
      record.source.onended = null;
      if (record.event) {
        record.event.sources.delete(record);
        releaseEvent(record.event);
      }
    }

    function stopEvent(event, time) {
      event.open = false;
      for (const voice of event.sources) stopVoice(voice, time, 0.012);
      // Release its slot immediately; fading sources still count toward the cap.
      events.delete(event);
      releaseEvent(event);
    }

    // Each voice owns and disconnects its entire graph, even delayed jingle notes.
    // Options: freq/to/to2/glide (pitch path), noise/pink/brown, filter/cutoff/q/sweep/
    // sweepTime/settle, attack/sustain/swell (envelope), pan, lfo { rate, depth, target }.
    function voice(kind, destination, event, time, duration, peak, options) {
      if (!ctx) return;
      const cap = kind === 'sfx' && !(event && event.protect) ? limits.sfx - limits.reserve : limits[kind];
      if (counts[kind] >= cap) return;
      const p = options || {};
      const nodes = [];
      let source, gain, record, lfo = null;
      try {
        const level = clamp(peak, floor, 1, floor);
        const end = time + duration;
        source = p.noise ? ctx.createBufferSource() : ctx.createOscillator();
        nodes.push(source);
        gain = ctx.createGain();
        nodes.push(gain);
        const attackEnd = time + Math.min(duration * 0.35, p.attack || 0.003);
        const turn = time + duration * (p.swell ? 0.86 : 0.65);
        gain.gain.setValueAtTime(floor, time);
        if (p.swell) {
          // Reverse envelope: grows to the end, then lets go.
          gain.gain.exponentialRampToValueAtTime(level, turn);
          gain.gain.linearRampToValueAtTime(floor, end);
        } else {
          gain.gain.linearRampToValueAtTime(level, attackEnd);
          if (p.sustain) gain.gain.linearRampToValueAtTime(Math.max(floor, level * 0.65), turn);
          gain.gain.exponentialRampToValueAtTime(floor, end);
        }
        if (p.noise) {
          source.buffer = p.brown ? brown : p.pink ? pink : white;
          source.loop = true;
          source.playbackRate.value = p.rate || 1;
        } else {
          source.type = p.type || 'sine';
          source.frequency.setValueAtTime(clamp(p.freq, 20, 18000, 220), time);
          if (p.to) {
            // A glide lands the pitch early, which is what makes a drum or a knock punch.
            const landed = p.glide ? Math.min(end, time + p.glide) : end;
            source.frequency.exponentialRampToValueAtTime(clamp(p.to, 20, 18000, 220), landed);
            if (p.to2 && landed < end) source.frequency.exponentialRampToValueAtTime(clamp(p.to2, 20, 18000, 220), end);
          }
          source.detune.value = p.detune || 0;
        }
        let head = source;
        let filter = null;
        if (p.filter) {
          filter = ctx.createBiquadFilter();
          nodes.push(filter);
          filter.type = p.filter;
          filter.frequency.setValueAtTime(clamp(p.cutoff, 20, 18000, 1600), time);
          filter.Q.value = p.q || 0.7;
          if (p.sweep) {
            const opened = p.sweepTime ? Math.min(end, time + p.sweepTime) : end;
            filter.frequency.exponentialRampToValueAtTime(clamp(p.sweep, 20, 18000, 1600), opened);
            if (p.settle && opened < end) filter.frequency.exponentialRampToValueAtTime(clamp(p.settle, 20, 18000, 1600), end);
          }
          head.connect(filter);
          head = filter;
        }
        if (p.lfo && p.lfo.rate > 0 && p.lfo.depth > 0) {
          lfo = ctx.createOscillator();
          nodes.push(lfo);
          const amount = ctx.createGain();
          nodes.push(amount);
          lfo.frequency.value = clamp(p.lfo.rate, 0.05, 200, 6);
          lfo.connect(amount);
          if (p.lfo.target === 'gain') {
            // Tremolo sits before the envelope, so the tail still fades to silence.
            const half = clamp(p.lfo.depth, 0, 1, 0.3) * 0.5;
            const tremolo = ctx.createGain();
            nodes.push(tremolo);
            tremolo.gain.value = 1 - half;
            amount.gain.value = half;
            amount.connect(tremolo.gain);
            head.connect(tremolo);
            head = tremolo;
          } else {
            // Depth is in cents for pitch and for the filter.
            const target = p.lfo.target === 'filter' && filter ? filter.detune : source.detune;
            amount.gain.value = clamp(p.lfo.depth, 0, 4800, 0);
            if (target) amount.connect(target);
          }
        }
        head.connect(gain);
        let tail = gain;
        if (p.pan && typeof ctx.createStereoPanner === 'function') {
          const panner = ctx.createStereoPanner();
          nodes.push(panner);
          panner.pan.value = clamp(p.pan, -1, 1, 0);
          gain.connect(panner);
          tail = panner;
        }
        tail.connect(destination);
        record = {
          source: source, gain: gain, lfo: lfo, kind: kind, event: event, nodes: nodes,
          start: time, end: end, attackEnd: attackEnd, turn: turn, level: level, sustain: !!p.sustain, swell: !!p.swell,
          cut: false
        };
        source.onended = function () {
          cleanupVoice(record);
        };
        voices.add(record);
        counts[kind]++;
        if (event) event.sources.add(record);
        if (p.noise) source.start(time, random() * 1.5);
        else source.start(time);
        source.stop(end + 0.012);
        if (lfo) {
          lfo.start(time);
          lfo.stop(end + 0.012);
        }
      } catch (_) {
        if (record && voices.delete(record)) {
          counts[kind]--;
          if (event) event.sources.delete(record);
        }
        try { if (source) source.stop(); } catch (_) {}
        try { if (lfo) lfo.stop(); } catch (_) {}
        for (const node of nodes) disconnect(node);
      }
    }

    function note(midi) { return 440 * Math.pow(2, (midi - 69) / 12); }

    // Preserve the original spam guards, including a first event at time zero.
    const gap = {
      shot: 0.045, xp: 0.05, coin: 0.04, hurt: 0.09, hiss: 0.2,
      swing: 0.05, beam: 0.08, split: 0.06, ring: 0.2,
      bonk: 0.045, dash: 0.09, crit: 0.06, turret: 0.055, swarm: 0.12,
      ui: 0.035, uiback: 0.07, receipt: 0.05, regen: 0.15, thorn: 0.05,
      guard: 0.07, thud: 0.055, bump: 0.05, fire: 0.08, wall: 0.06,
      box: 0.06, kart: 0.08, boost: 0.1, jump: 0.15, slam: 0.2,
      lightning: 0.2, crier: 0.4, boss: 0.5, cine: 0.5, phase: 0.4,
      bossdie: 0.8, youdied: 0.8, ult: 0.6, deposit: 0.3, shieldbreak: 0.15,
      heal: 0.1, pick: 0.06, power: 0.12, victory: 1, level: 0.4,
      finisher: 0.06, splash: 0.08, stamp: 0.08, uifocus: 0.03,
      pause: 0.2, resume: 0.2, dropin: 0.3
    };

    // Major cues. Shots and pickups can neither steal their slot nor use up their voices.
    const guarded = {
      level: 1, evolve: 1, boss: 1, bossdie: 1, victory: 1, youdied: 1, trophy: 1,
      oneup: 1, cine: 1, phase: 1, ult: 1, perfectDodge: 1, stamp: 1
    };
    // name: [music level, seconds held, seconds to recover]
    const ducks = {
      bossdie: [0.35, 0.85, 0.35], ult: [0.35, 0.45, 0.35], youdied: [0.15, 0.45, 0.35],
      slam: [0.35, 0.45, 0.35], perfectDodge: [0.5, 0.35, 0.2], crit: [0.8, 0.12, 0.08]
    };
    const climbs = { bonk: 1, finisher: 1, crit: 1 };

    // A second, quieter duck never lifts a deeper one that is still holding.
    function duck(time, strength, length, recover) {
      if (time < duckUntil) strength = Math.min(strength, duckLevel);
      duckLevel = strength;
      duckUntil = Math.max(duckUntil, time + length);
      const g = musicDuck.gain;
      g.cancelScheduledValues(time);
      g.setTargetAtTime(strength, time, 0.007);
      g.setTargetAtTime(1, duckUntil, recover / 3);
    }

    // The music goes underwater for a moment while time bends around a perfect dodge.
    function dip(time) {
      const f = dodgeFilter.frequency;
      f.cancelScheduledValues(time);
      f.setTargetAtTime(600, time, 0.012);
      f.setTargetAtTime(18000, time + 0.3, 0.07);
    }

    function makeEvent(pan, level, protect) {
      const event = { gain: ctx.createGain(), pan: null, sources: new Set(), open: true, protect: protect };
      event.gain.gain.value = 0.8 * level;
      if (typeof ctx.createStereoPanner === 'function') {
        try {
          event.pan = ctx.createStereoPanner();
          event.pan.pan.value = clamp(pan, -1, 1, 0);
          event.gain.connect(event.pan);
          event.pan.connect(sfxGain);
        } catch (_) { disconnect(event.pan); event.pan = null; }
      }
      if (!event.pan) event.gain.connect(sfxGain);
      events.add(event);
      return event;
    }

    // Frees a slot by ending the oldest ordinary sound. Major cues are the last to go.
    function admit(protect) {
      if (events.size < limits.events) return true;
      let victim = null;
      for (const event of events) {
        if (!event.protect) { victim = event; break; }
      }
      if (!victim) {
        if (!protect) return false;
        victim = events.values().next().value;
      }
      stopEvent(victim, ctx.currentTime);
      return true;
    }

    const ladders = { xp: { rung: 0, at: -9 }, coin: { rung: 0, at: -9 } };
    const majorSteps = [0, 2, 4, 7, 9];
    const minorSteps = [0, 3, 5, 7, 10];

    // Pickups inside half a second climb a pentatonic ladder in the key of the music.
    function climb(name, time) {
      const ladder = ladders[name];
      const idle = time - ladder.at;
      if (idle < 0) ladder.rung = 0;
      else if (idle < 0.5) ladder.rung++;
      else ladder.rung = Math.max(0, ladder.rung - 1 - Math.floor((idle - 0.5) / 0.1));
      if (ladder.rung > 10) ladder.rung = 8;
      ladder.at = time;
      // Past the top the ladder circles its last three rungs.
      const rung = ladder.rung <= 7 ? ladder.rung : ladder.rung - 3;
      const score = currentMood ? currentMood.score : scores.grass;
      const minor = score.chords[0][1] === 3 || (currentMood && currentMood.night);
      const steps = minor ? minorSteps : majorSteps;
      // Rooted on the tonic of the piece that is playing, in the octave above middle C.
      return note(72 + score.roots[0] % 12 + steps[rung % 5] + 12 * Math.floor(rung / 5));
    }

    // opts.pitch is a frequency multiplier (1 leaves it alone), opts.gain a level
    // multiplier and opts.combo the hit count that lifts bonk, crit and finisher.
    function play(name, pan, opts) {
      let event;
      try {
        if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(sounds, name)) return;
        if (!ctx || ctx.state !== 'running' || muted || !permitted) return;
        const time = ctx.currentTime + 0.003;
        if (last[name] !== undefined && time - last[name] < (gap[name] || 0.08)) return;
        last[name] = time;
        const protect = guarded[name] === 1;
        if (!protect && counts.sfx >= limits.sfx - limits.reserve - 3) return;
        if (!admit(protect)) return;
        const o = opts && typeof opts === 'object' ? opts : {};
        const combo = clamp(o.combo, 0, 99, 0);
        let pitch = clamp(o.pitch, 0.25, 4, 1);
        // Half a semitone a hit, up to a fifth.
        if (climbs[name]) pitch *= Math.pow(2, Math.min(7, combo * 0.5) / 12);
        event = makeEvent(pan, clamp(o.gain, 0, 2, 1), protect);
        const jitter = (random() - 0.5) * 16;
        const turn = turns[name] || 0;
        turns[name] = (turn + 1) % 3;
        // Recipes share instruments, but each event has its own pitch and timing.
        const kit = {
          variant: turn,
          pitch: pitch,
          tone: function (freq, dur, amp, type, to, delay, cutoff) {
            voice('sfx', event.gain, event, time + (delay || 0), dur, amp, {
              freq: freq * pitch, to: to ? to * pitch : to, type: type || 'sine', detune: jitter,
              filter: cutoff ? 'lowpass' : null, cutoff: cutoff
            });
          },
          noise: function (dur, amp, cutoff, sweep, delay, type, attack) {
            voice('sfx', event.gain, event, time + (delay || 0), dur, amp, {
              noise: true, filter: type || 'bandpass', cutoff: cutoff, sweep: sweep, attack: attack
            });
          },
          // Full access to the voice options, for the layered recipes.
          v: function (dur, amp, options, delay) {
            const p = Object.assign({}, options);
            if (!p.noise) {
              p.freq = (p.freq || 220) * pitch;
              if (p.to) p.to *= pitch;
              if (p.to2) p.to2 *= pitch;
              if (p.detune === undefined) p.detune = jitter;
            }
            voice('sfx', event.gain, event, time + (delay || 0), dur, amp, p);
          },
          rung: function () { return climb(name, time); }
        };
        sounds[name](kit);
        event.open = false;
        releaseEvent(event);
        const d = ducks[name];
        if (d) duck(time, d[0], d[1], d[2]);
        if (name === 'perfectDodge') dip(time);
      } catch (_) {
        if (event && ctx) stopEvent(event, ctx.currentTime);
      }
    }

    function hit(k, pitch, weight, bright) {
      k.v(0.11 + weight * 0.08, 0.15, { freq: pitch * 2.3, to: pitch * 0.62, glide: 0.05 + weight * 0.03 });
      k.noise(0.035, 0.14, bright || 1800, 360);
      k.tone(pitch * 0.5, 0.18 + weight * 0.12, 0.1, 'triangle', pitch * 0.4, 0.012);
    }

    function sweep(k, pitch, length, up) {
      k.noise(length, 0.1, up ? 400 : 3200, up ? 5400 : 220);
      k.tone(pitch, length, 0.055, 'sawtooth', pitch * (up ? 2.7 : 0.4), 0, 1700);
    }

    function bell(k, pitch, length, amp) {
      k.tone(pitch, length, amp || 0.12, 'sine');
      k.tone(pitch * 2.76, length * 0.43, (amp || 0.12) * 0.33, 'sine');
      k.noise(0.013, 0.025, 6200);
    }

    function tune(k, notes, spacing, warm) {
      for (let i = 0; i < notes.length && i < 8; i++) {
        k.tone(note(notes[i]), warm ? 0.35 : 0.23, 0.09, warm ? 'triangle' : 'sine', 0, i * spacing);
        k.tone(note(notes[i] + 12), 0.1, 0.025, 'sine', 0, i * spacing + 0.008);
      }
    }

    function paper(k, count, pitch) {
      for (let i = 0; i < count && i < 5; i++) k.noise(0.04, 0.065, pitch + i * 430, 900, i * 0.035);
      k.tone(280, 0.04, 0.035, 'triangle', 190);
    }

    function horn(k, pitch, length) {
      k.tone(pitch, length, 0.08, 'sawtooth', pitch * 0.94, 0, 1500);
      k.tone(pitch * 1.5, length * 0.85, 0.055, 'square', 0, 0.015, 1700);
      k.noise(0.04, 0.045, 700);
    }

    // Wooden bonk: a click, a resonant knock and a body that drops fast. Three takes rotate.
    function knock(k, weight) {
      const take = k.variant;
      const wood = [1100, 1190, 1030][take] * k.pitch;
      const body = [190, 198, 183][take];
      k.v(0.004, 0.2, { noise: true, filter: 'bandpass', cutoff: 7000 - take * 350, q: 0.9, attack: 0.0006 });
      k.v(0.06, 0.4 * weight, { noise: true, filter: 'bandpass', cutoff: wood, q: 5, attack: 0.001 });
      k.v(0.13 + weight * 0.02, 0.3 * weight, { freq: body, to: 68, glide: 0.04, attack: 0.002, detune: 0 });
    }

    // Rubber stamp: the pad thumps, then the paper slaps back.
    function stamp(k, weight) {
      k.v(0.17, 0.24 * weight, { freq: 150, to: 58, glide: 0.05, attack: 0.002 });
      k.v(0.08, 0.27 * weight, { noise: true, pink: true, filter: 'bandpass', cutoff: 240, q: 4, attack: 0.002 });
      k.v(0.03, 0.17, { noise: true, filter: 'bandpass', cutoff: 2600, q: 1.2, attack: 0.001 }, 0.005);
      k.v(0.06, 0.03, { noise: true, filter: 'highpass', cutoff: 4200, attack: 0.01 }, 0.05);
    }

    // Brassy roar: a saw body, a sub, two formants that open like a mouth and a growl.
    function roar(k, base, length, amp) {
      const growl = { rate: 26, depth: 0.5, target: 'gain' };
      k.v(length, amp * 0.55, {
        freq: base, to: base * 0.9, type: 'sawtooth', filter: 'lowpass', cutoff: 520, sweep: 1100,
        sweepTime: length * 0.35, settle: 300, q: 1, attack: 0.03, sustain: true, lfo: growl
      });
      k.v(length, amp * 0.9, { freq: base < 80 ? base : base / 2, to: (base < 80 ? base : base / 2) * 0.92, attack: 0.02, sustain: true });
      k.v(length, amp * 1.5, {
        freq: base, to: base * 0.9, type: 'sawtooth', filter: 'bandpass', cutoff: 420, sweep: 760,
        sweepTime: length * 0.4, settle: 380, q: 6, attack: 0.05, sustain: true, lfo: growl, detune: 7
      });
      k.v(length * 0.9, amp * 1.1, {
        freq: base * 2, to: base * 1.8, type: 'sawtooth', filter: 'bandpass', cutoff: 1050, sweep: 1500,
        sweepTime: length * 0.4, settle: 900, q: 7, attack: 0.06, sustain: true, lfo: growl, detune: -9
      });
    }

    // Two notes a tritone apart: the telegraph that something big is about to act.
    function sting(k, pitch, amp, delay) {
      k.v(0.2, amp, { freq: pitch, type: 'square', filter: 'lowpass', cutoff: 3400, sweep: 1200, attack: 0.002 }, delay);
      k.v(0.26, amp, { freq: pitch * Math.SQRT2, type: 'square', filter: 'lowpass', cutoff: 3600, sweep: 1200, attack: 0.002 }, delay + 0.075);
      k.v(0.012, amp * 0.9, { noise: true, filter: 'highpass', cutoff: 4800 }, delay);
    }

    function droplet(k, pitch, delay, pan) {
      k.v(0.06, 0.07, { freq: pitch, to: pitch * 2, glide: 0.04, pan: pan }, delay);
    }

    const sounds = {
      shot: k => { k.tone(870, 0.065, 0.085, 'triangle', 190); k.noise(0.025, 0.085, 4600, 900); },
      bonk: k => knock(k, 1),
      finisher: k => {
        knock(k, 1.15);
        k.v(0.36, 0.25, { freq: 150, to: 44, glide: 0.09, attack: 0.002 });
        k.v(0.28, 0.15, { noise: true, pink: true, filter: 'lowpass', cutoff: 900, sweep: 120, attack: 0.002 });
        k.v(0.09, 0.13, { noise: true, filter: 'bandpass', cutoff: 5400, sweep: 1700, q: 1.2 });
        // The bright edge of the cleave.
        k.v(0.24, 0.05, { freq: 2960 }, 0.006);
        k.v(0.19, 0.036, { freq: 4130 }, 0.006);
        k.v(0.14, 0.026, { freq: 5270 }, 0.006);
      },
      swing: k => sweep(k, 260, 0.11, false),
      dash: k => { sweep(k, 180, 0.23, true); k.tone(85, 0.16, 0.1, 'sine', 46); },
      submerge: k => {
        k.tone(280, 0.22, 0.08, 'sine', 68);
        k.tone(160, 0.12, 0.06, 'sine', 55, 0.09);
      },
      surface: k => {
        k.noise(0.26, 0.14, 650, 3800);
        k.tone(96, 0.12, 0.1, 'triangle', 270);
      },
      splash: k => {
        k.v(0.32, 0.24, { noise: true, pink: true, filter: 'bandpass', cutoff: 500, sweep: 1800, q: 0.9, attack: 0.02 });
        k.v(0.16, 0.2, { noise: true, brown: true, filter: 'lowpass', cutoff: 420, attack: 0.004 });
        droplet(k, 760, 0.07, -0.3);
        droplet(k, 1040, 0.13, 0.3);
        droplet(k, 880, 0.21, -0.1);
      },
      flood: k => {
        k.tone(53, 0.65, 0.14, 'triangle', 76);
        k.noise(0.7, 0.12, 280, 2100, 0.04, 'lowpass', 0.17);
      },
      overpressure: k => {
        k.tone(115, 0.95, 0.085, 'sawtooth', 610, 0, 1200);
        k.tone(119, 0.92, 0.05, 'triangle', 660, 0.02);
        k.noise(0.4, 0.09, 1200, 4800, 0.6, 'highpass', 0.18);
      },
      perfectDodge: k => {
        // Time warps: a swell that runs backwards, a pitch that falls and springs up, a bell on the way out.
        k.v(0.3, 0.13, { noise: true, filter: 'bandpass', cutoff: 700, sweep: 4200, q: 1.1, swell: true });
        k.v(0.36, 0.09, { freq: 880, to: 220, glide: 0.14, to2: 1760, attack: 0.01, detune: 0 });
        k.v(0.5, 0.1, { freq: 1976 }, 0.33);
        k.v(0.22, 0.034, { freq: 1976 * 2.76 }, 0.33);
        k.v(0.012, 0.03, { noise: true, filter: 'highpass', cutoff: 6200 }, 0.33);
      },
      eliteDeath: k => {
        hit(k, 96, 0.55, 1600);
        k.tone(534, 0.23, 0.07, 'triangle', 182, 0.04);
        k.tone(800, 0.12, 0.05, 'sine', 352, 0.1);
      },
      hurt: k => { hit(k, 110, 0.5, 800); k.tone(155, 0.2, 0.06, 'sawtooth', 70, 0.02, 1000); },
      coin: k => {
        const pitch = k.rung();
        k.v(0.2, 0.07, { freq: pitch });
        k.v(0.09, 0.023, { freq: pitch * 2.76 });
        k.v(0.15, 0.05, { freq: pitch * 1.5 }, 0.045);
        k.v(0.012, 0.025, { noise: true, filter: 'bandpass', cutoff: 6200 });
      },
      xp: k => {
        const pitch = k.rung();
        k.v(0.085, 0.05, { freq: pitch * 0.94, to: pitch, glide: 0.02 });
        k.v(0.06, 0.022, { freq: pitch * 2 });
      },
      flask: k => { bell(k, 660, 0.24, 0.085); k.tone(330, 0.12, 0.045, 'sine', 490, 0.08); },
      heal: k => tune(k, [74, 81, 78], 0.06, true),
      level: k => tune(k, [62, 69, 73, 78, 81], 0.085, true),
      pick: k => { bell(k, 780, 0.13, 0.07); k.tone(1170, 0.08, 0.035, 'triangle', 0, 0.028); },
      youdied: k => { tune(k, [50, 49, 43, 38], 0.18, true); sweep(k, 92, 0.9, false); },
      boss: k => { roar(k, 55, 0.85, 0.11); sting(k, 587.3, 0.05, 0.02); hit(k, 48, 1, 600); },
      bossdie: k => { hit(k, 60, 1.8, 2200); sweep(k, 380, 0.8, false); tune(k, [50, 57, 60, 64], 0.09, true); },
      oof: k => { hit(k, 145, 0.25, 500); k.tone(240, 0.12, 0.045, 'triangle', 95); },
      boom: k => { hit(k, 48, 1.5, 450); k.noise(0.5, 0.13, 330, 80); },
      hiss: k => { k.noise(0.35, 0.095, 4900, 1700, 0, 'highpass'); k.tone(2900, 0.08, 0.013, 'sine', 2300); },
      honk: k => { horn(k, 293.7, 0.2); k.tone(349.2, 0.15, 0.06, 'sawtooth', 0, 0.065, 1300); },
      ult: k => { sweep(k, 130, 0.28, true); hit(k, 65, 1.3, 2400); tune(k, [57, 64, 71, 76, 83], 0.07, false); },
      land: k => { hit(k, 72, 0.6, 380); k.noise(0.17, 0.08, 620, 110, 0.025); },
      bus: k => { horn(k, 110, 0.48); k.noise(0.4, 0.065, 180, 1100); },
      shout: k => { horn(k, 138.6, 0.3); k.noise(0.18, 0.09, 900, 450); },
      gold: k => tune(k, [78, 85, 90], 0.05, false),
      glory: k => { hit(k, 85, 0.8, 1300); horn(k, 174.6, 0.3); },
      meeting: k => { bell(k, 698.5, 0.5, 0.09); bell(k, 523.3, 0.32, 0.06); },
      train: k => { horn(k, 164.8, 0.48); paper(k, 4, 500); },
      pipe: k => { bell(k, 240, 0.22, 0.11); k.tone(718, 0.12, 0.045, 'sine', 650); },
      fire: k => { k.noise(0.3, 0.13, 1200, 180); k.tone(95, 0.18, 0.07, 'triangle', 48); },
      bump: k => { hit(k, 165, 0.15, 600); k.tone(280, 0.09, 0.04, 'sine', 360); },
      kart: k => { k.tone(100, 0.2, 0.08, 'sawtooth', 280, 0, 1200); k.noise(0.1, 0.05, 450, 1400); },
      boost: k => { sweep(k, 100, 0.32, true); k.tone(60, 0.23, 0.07, 'sine', 140); },
      wall: k => { hit(k, 90, 0.2, 600); k.noise(0.12, 0.07, 1300, 400); },
      box: k => { hit(k, 220, 0.1, 1300); paper(k, 2, 2200); },
      ready: k => tune(k, [69, 76, 80], 0.065, false),
      power: k => { tune(k, [62, 66, 73], 0.04, false); sweep(k, 220, 0.2, true); },
      star: k => { bell(k, 1397, 0.36, 0.085); k.tone(2093, 0.2, 0.035, 'sine', 0, 0.065); },
      dinner: k => { tune(k, [65, 72, 76, 74, 81], 0.09, true); bell(k, 1046.5, 0.5, 0.05); },
      sky: k => { sweep(k, 510, 0.4, true); k.noise(0.35, 0.035, 6400, 2900, 0.05, 'highpass'); },
      dragon: k => { horn(k, 55, 0.65); k.noise(0.55, 0.15, 450, 1400); k.tone(58, 0.6, 0.055, 'sawtooth', 41, 0, 450); },
      bowl: k => { bell(k, 145, 0.42, 0.12); k.tone(210, 0.22, 0.055, 'sine', 100); },
      fuse: k => { paper(k, 4, 3600); k.noise(0.25, 0.055, 5600, 2300, 0, 'highpass'); },
      thud: k => hit(k, 67, 0.4, 250),
      refile: k => { paper(k, 3, 2500); k.tone(450, 0.09, 0.055, 'triangle', 790, 0.025); },
      shove: k => { sweep(k, 160, 0.12, false); hit(k, 105, 0.15, 350); },
      pal: k => tune(k, [78, 73, 80], 0.045, true),
      trophy: k => tune(k, [67, 74, 78, 76, 83], 0.085, true),
      oneup: k => tune(k, [71, 66, 74, 78, 73, 83], 0.08, true),
      ring: k => { bell(k, 1568, 0.5, 0.09); bell(k, 1760, 0.3, 0.045); },
      inhale: k => { sweep(k, 130, 0.45, true); k.tone(240, 0.4, 0.065, 'sine', 510); },
      split: k => { k.tone(420, 0.1, 0.07, 'triangle', 960); k.tone(630, 0.12, 0.045, 'sine', 280); k.noise(0.025, 0.06, 2800); },
      beam: k => { k.tone(145, 0.22, 0.07, 'sawtooth', 110, 0, 2100); k.tone(291, 0.2, 0.035, 'sawtooth', 220, 0, 1800); k.noise(0.14, 0.06, 2200, 800); },
      evolve: k => { tune(k, [60, 67, 71, 78, 74, 83], 0.075, true); sweep(k, 150, 0.38, true); },
      shop: k => tune(k, [65, 72, 69, 76], 0.085, true),
      stamp: k => stamp(k, 1),
      buy: k => { stamp(k, 0.8); tune(k, [78, 85], 0.065, false); },
      nope: k => { k.tone(185, 0.12, 0.065, 'triangle', 139); k.tone(196, 0.1, 0.035, 'sine', 147, 0.035); },
      reroll: k => { paper(k, 4, 2100); tune(k, [74, 70, 77], 0.045, false); },
      victory: k => tune(k, [65, 72, 76, 74, 81, 79, 84, 88], 0.13, true),
      crit: k => {
        knock(k, 1);
        k.v(0.07, 0.24, { noise: true, filter: 'bandpass', cutoff: 2400, sweep: 1500, q: 3, attack: 0.001 });
        // A fifth, 18ms behind the hit so the chime reads as its own sparkle.
        k.v(0.2, 0.065, { freq: 2349 }, 0.018);
        k.v(0.24, 0.05, { freq: 3520 }, 0.05);
      },
      cine: k => { roar(k, 46.25, 1.25, 0.1); sting(k, 415.3, 0.035, 0.05); sweep(k, 70, 1.1, true); },
      phase: k => { roar(k, 61.7, 0.6, 0.1); sting(k, 698.5, 0.05, 0); hit(k, 55, 1.1, 1600); sweep(k, 95, 0.5, true); },
      guard: k => {
        // Five partials that are not harmonics of each other ring like struck metal.
        const ratios = [1, 2.32, 2.76, 4.07, 5.4];
        const decays = [0.42, 0.33, 0.26, 0.19, 0.13];
        const levels = [0.11, 0.075, 0.06, 0.045, 0.03];
        for (let i = 0; i < 5; i++) k.v(decays[i], levels[i], { freq: 620 * ratios[i], attack: 0.001 }, i * 0.002);
        k.v(0.008, 0.17, { noise: true, filter: 'highpass', cutoff: 5000, attack: 0.0005 });
      },
      shieldbreak: k => { k.noise(0.32, 0.15, 6800, 900); tune(k, [98, 89, 81, 74], 0.027, false); },
      turret: k => { k.noise(0.035, 0.11, 2400, 600); k.tone(230, 0.07, 0.09, 'square', 80, 0, 1800); k.tone(1100, 0.022, 0.025, 'sine'); },
      swarm: k => paper(k, 5, 1800),
      receipt: k => { paper(k, 2, 3400); k.tone(1760, 0.07, 0.04, 'sine', 0, 0.03); },
      deed: k => { stamp(k, 1); tune(k, [57, 64, 68, 73], 0.08, true); bell(k, 830.6, 0.4, 0.045); },
      dropin: k => {
        stamp(k, 1.15);
        k.v(0.3, 0.14, { freq: 96, to: 46, glide: 0.12 });
        k.v(0.2, 0.07, { noise: true, pink: true, filter: 'bandpass', cutoff: 2600, sweep: 500, q: 0.8, attack: 0.002 }, 0.01);
        tune(k, [62, 69], 0.09, true);
      },
      // Paper click: a tick of grain, a card tap and a small clear tone.
      ui: k => {
        k.v(0.006, 0.055, { noise: true, filter: 'bandpass', cutoff: 3600, q: 1.5, attack: 0.0006 });
        k.v(0.014, 0.034, { freq: 420, to: 300, type: 'triangle', glide: 0.01 });
        k.v(0.03, 0.026, { freq: 1180 });
      },
      uifocus: k => {
        k.v(0.022, 0.016, { freq: 1560 });
        k.v(0.004, 0.012, { noise: true, filter: 'bandpass', cutoff: 5200, q: 1.2, attack: 0.0006 });
      },
      uiback: k => {
        k.tone(780, 0.055, 0.035, 'sine', 520);
        k.tone(390, 0.035, 0.018, 'triangle');
        k.v(0.012, 0.02, { noise: true, filter: 'bandpass', cutoff: 2400, q: 1.2 });
      },
      // The world closes down on pause and opens back up on resume.
      pause: k => {
        k.v(0.2, 0.1, { noise: true, pink: true, filter: 'lowpass', cutoff: 3200, sweep: 260, q: 2, attack: 0.004 });
        k.v(0.13, 0.05, { freq: 660, to: 440, glide: 0.09 });
      },
      resume: k => {
        k.v(0.2, 0.1, { noise: true, pink: true, filter: 'lowpass', cutoff: 260, sweep: 3600, q: 2, attack: 0.03 });
        k.v(0.13, 0.05, { freq: 440, to: 660, glide: 0.09 });
      },
      jump: k => { sweep(k, 60, 0.5, true); k.tone(48, 0.28, 0.14, 'sine', 110); },
      slam: k => { hit(k, 40, 1.8, 700); k.noise(0.65, 0.16, 480, 70, 0.025); k.tone(54, 0.55, 0.08, 'sawtooth', 28, 0, 220); },
      thorn: k => { k.tone(2100, 0.04, 0.055, 'triangle', 900); k.noise(0.025, 0.045, 4800, 1600); },
      crier: k => { bell(k, 349.2, 1.25, 0.17); k.tone(466.2, 0.8, 0.07, 'sine'); k.tone(1047.6, 0.45, 0.045, 'sine'); },
      lightning: k => { k.noise(0.055, 0.23, 6700, 1300); k.noise(0.65, 0.13, 380, 70, 0.035); k.tone(57, 0.45, 0.12, 'sine', 29); },
      deposit: k => { sweep(k, 230, 0.4, true); hit(k, 85, 0.7, 3600); tune(k, [81, 88, 93], 0.035, false); },
      tier: k => { horn(k, 82.4, 0.45); k.tone(123.5, 0.45, 0.045, 'triangle'); bell(k, 329.6, 0.25, 0.045); },
      regen: k => { k.tone(660, 0.13, 0.028, 'sine', 880); k.tone(1320, 0.1, 0.012, 'sine', 1760, 0.025); }
    };
    sounds.leap = sounds.jump;
    sounds.notice = k => { sweep(k, 620, 0.22, false); k.tone(1480, 0.07, 0.04, 'triangle', 990, 0.02); };
    sounds.rain = k => { k.noise(0.3, 0.1, 900, 160); k.tone(90, 0.25, 0.06, 'sine', 48, 0.05); };
    sounds.spiral = k => { bell(k, 880, 0.3, 0.06); bell(k, 1174.7, 0.3, 0.045); };
    sounds.tape = k => { sweep(k, 480, 0.28, true); k.noise(0.12, 0.05, 3200, 900, 0.03); };

    // Sixteen bars, AABA. `roots`/`chords`/`phrase` are the four-bar A section and `b`
    // is the bridge on bars 8-11. Phrase values pick chord tones; 4 and up reach an octave higher.
    const scores = {
      title: {
        bpm: 88, roots: [50, 57, 59, 55], chords: [[0, 4, 7, 11], [0, 4, 7, 9], [0, 3, 7, 10], [0, 4, 7, 9]],
        phrase: [2, -1, 1, 3, -1, 0, 2, 1], style: 'soft',
        b: { roots: [55, 54, 52, 57], chords: [[0, 4, 7, 11], [0, 3, 7, 10], [0, 3, 7, 10], [0, 4, 7, 10]], phrase: [4, -1, 3, 5, -1, 2, 4, 3] }
      },
      grass: {
        bpm: 116, roots: [50, 55, 59, 57], chords: [[0, 4, 7, 9], [0, 4, 7, 11], [0, 3, 7, 10], [0, 4, 7, 10]],
        phrase: [0, 2, -1, 1, 3, -1, 2, 1], style: 'bounce',
        b: { roots: [55, 54, 52, 57], chords: [[0, 4, 7, 11], [0, 3, 7, 10], [0, 3, 7, 10], [0, 4, 7, 10]], phrase: [4, 3, -1, 5, 4, -1, 2, 3] }
      },
      village: {
        bpm: 108, roots: [53, 60, 58, 55], chords: [[0, 4, 7, 9], [0, 4, 7, 10], [0, 4, 7, 11], [0, 3, 7, 10]],
        phrase: [2, 1, -1, 0, -1, 3, 1, 2], style: 'wood',
        b: { roots: [50, 58, 55, 60], chords: [[0, 3, 7, 10], [0, 4, 7, 11], [0, 3, 7, 10], [0, 4, 7, 10]], phrase: [3, 4, -1, 2, 5, -1, 4, 3] }
      },
      marsh: {
        bpm: 98, roots: [45, 48, 50, 43], chords: [[0, 3, 7, 9], [0, 4, 7, 11], [0, 3, 7, 10], [0, 4, 7, 9]],
        phrase: [0, -1, 2, -1, 3, 1, -1, 2], style: 'reed',
        b: { roots: [41, 43, 40, 40], chords: [[0, 4, 7, 11], [0, 4, 7, 9], [0, 3, 7, 10], [0, 4, 7, 10]], phrase: [4, -1, 3, -1, 5, 2, -1, 4] }
      },
      ice: {
        bpm: 94, roots: [52, 59, 61, 57], chords: [[0, 4, 7, 11], [0, 4, 7, 9], [0, 3, 7, 10], [0, 4, 7, 11]],
        phrase: [3, -1, 1, -1, 2, -1, 0, -1], style: 'glass',
        b: { roots: [57, 56, 54, 59], chords: [[0, 4, 7, 11], [0, 3, 7, 10], [0, 3, 7, 10], [0, 4, 7, 9]], phrase: [5, -1, 3, -1, 4, -1, 2, -1] }
      },
      lava: {
        bpm: 126, roots: [36, 44, 41, 43], chords: [[0, 3, 7, 10], [0, 4, 7, 11], [0, 3, 7, 10], [0, 3, 7, 10]],
        phrase: [0, -1, 0, 2, 1, 0, -1, 3], style: 'heavy',
        b: { roots: [44, 46, 39, 43], chords: [[0, 4, 7, 11], [0, 4, 7, 10], [0, 4, 7, 11], [0, 4, 7, 10]], phrase: [4, -1, 4, 2, 5, 4, -1, 3] }
      },
      boss: {
        bpm: 148, roots: [38, 38, 46, 45], chords: [[0, 3, 7, 10], [0, 3, 6, 10], [0, 4, 7, 11], [0, 3, 7, 10]],
        phrase: [0, 2, 1, 3, 2, 0, 3, 1], style: 'urgent',
        b: { roots: [43, 45, 46, 45], chords: [[0, 3, 7, 10], [0, 4, 7, 10], [0, 4, 7, 11], [0, 4, 7, 10]], phrase: [4, 2, 5, 3, 4, 2, 3, 5] }
      },
      drop: {
        bpm: 104, roots: [50, 57, 55, 59], chords: [[0, 4, 7, 9], [0, 4, 7, 10], [0, 4, 7, 11], [0, 3, 7, 10]],
        phrase: [0, -1, -1, 2, -1, 1, -1, 3], style: 'soft',
        b: { roots: [52, 54, 55, 57], chords: [[0, 3, 7, 10], [0, 3, 7, 10], [0, 4, 7, 11], [0, 4, 7, 10]], phrase: [4, -1, -1, 3, -1, 5, -1, 2] }
      },
      victory: {
        bpm: 122, roots: [53, 58, 62, 60], chords: [[0, 4, 7, 9], [0, 4, 7, 11], [0, 3, 7, 10], [0, 4, 7, 10]],
        phrase: [0, 2, 3, 1, 2, 0, 1, 3], style: 'bright',
        b: { roots: [58, 57, 55, 60], chords: [[0, 4, 7, 11], [0, 3, 7, 10], [0, 3, 7, 10], [0, 4, 7, 10]], phrase: [4, 2, 5, 3, 4, 5, 3, 2] }
      },
      cine: { bpm: 100, roots: [38], chords: [[0, 1, 7]], phrase: [], style: 'drone' },
      dead: { bpm: 64, roots: [38], chords: [[0, 7]], phrase: [], style: 'drone' }
    };
    const biomes = { grass: 1, village: 1, marsh: 1, ice: 1, lava: 1 };
    // Turnarounds for the last bar of each four: chord tones played as sixteenths.
    const runs = { 3: [0, 1, 2, 3], 7: [1, 2, 3, 4], 11: [4, 3, 2, 1], 15: [2, 3, 4, 5] };

    function makeMood(key, night) {
      return { key: key, score: scores[key], night: night, id: key + (night ? ':night' : ':day') };
    }

    function moodFor(boss, scene) {
      const mode = scene.mode || 'play';
      let key = boss ? 'boss' : (scores[scene.biome] ? scene.biome : 'grass');
      if (['title', 'drop', 'victory', 'cine', 'dead'].indexOf(mode) !== -1) key = mode;
      return makeMood(key, clamp(scene.night, 0, 1, 0) > 0.5 && key !== 'victory');
    }

    function musicTone(layer, time, midi, duration, peak, type, options) {
      const p = Object.assign({ freq: note(midi), type: type || 'triangle' }, options || {});
      voice('music', layers[layer], null, time, duration, peak, p);
    }

    // The kick briefly pushes bass and pad down, so it lands without adding level.
    function pump(time, depth) {
      const g = sidechain.gain;
      g.setValueAtTime(1, time);
      g.linearRampToValueAtTime(depth, time + 0.008);
      g.linearRampToValueAtTime(1, time + 0.09);
    }

    function drum(time, kind, strength, pan, pitch) {
      const out = layers.drums;
      if (kind === 'kick') {
        voice('music', out, null, time, 0.24, strength * 0.36, { freq: 150, to: 43, glide: 0.075 });
        voice('music', out, null, time, 0.016, strength * 0.05, { noise: true, filter: 'lowpass', cutoff: 1800 });
        pump(time, 1 - 0.38 * strength);
      } else if (kind === 'snare') {
        voice('music', out, null, time, 0.16, strength * 0.17, { noise: true, filter: 'highpass', cutoff: 1600, pan: pan });
        voice('music', out, null, time, 0.11, strength * 0.095, { freq: 185, to: 125, type: 'triangle', glide: 0.05 });
      } else if (kind === 'tom') {
        voice('music', out, null, time, 0.2, strength * 0.2, { freq: pitch, to: pitch * 0.62, glide: 0.09, pan: pan });
        voice('music', out, null, time, 0.02, strength * 0.04, { noise: true, filter: 'bandpass', cutoff: 2200, pan: pan });
      } else if (kind === 'crash') {
        voice('music', out, null, time, 1.1, strength * 0.05, { noise: true, filter: 'highpass', cutoff: 5200, attack: 0.004, pan: pan });
      } else {
        voice('music', out, null, time, kind === 'open' ? 0.13 : 0.035, strength * 0.065, { noise: true, filter: 'highpass', cutoff: 6900, pan: pan });
      }
    }

    // The last half bar of every fourth bar hands over to the next phrase.
    function drumFill(time, form, beat, soft) {
      if (soft) {
        if (beat % 2) drum(time, 'hat', 0.5, beat === 1 ? -0.22 : 0.22);
        else if (beat === 0) drum(time, 'snare', 0.42, 0);
        return;
      }
      if (form === 3) {
        if (beat === 0) drum(time, 'snare', 0.9, 0);
        else if (beat >= 2) drum(time, 'snare', beat === 2 ? 0.4 : 0.62, 0.1);
        else drum(time, 'hat', 0.7, -0.22);
      } else if (form === 7) {
        drum(time, 'tom', 0.75 + beat * 0.06, -0.3 + beat * 0.2, [196, 165, 131, 110][beat]);
        if (beat === 3) drum(time, 'snare', 0.7, 0);
      } else if (form === 11) {
        drum(time, 'snare', 0.38 + beat * 0.16, beat % 2 ? 0.12 : -0.12);
      } else {
        if (beat === 0) drum(time, 'snare', 0.9, 0);
        else drum(time, 'tom', 0.8, -0.4 + beat * 0.25, [0, 220, 165, 123][beat]);
        if (beat === 2) drum(time, 'kick', 0.8);
        if (beat === 3) drum(time, 'snare', 0.75, 0.1);
      }
    }

    function changeMood(mood, time) {
      // Let outgoing voices release under the incoming chord. No abrupt cuts.
      for (const item of voices) if (item.kind === 'music') stopVoice(item, time, 0.2);
      // A piece interrupted by a cinematic or a boss picks its form back up afterwards.
      if (currentMood && currentMood.score.style !== 'drone') parked[currentMood.key] = { bar: bar, at: time };
      const kept = parked[mood.key];
      currentMood = mood;
      step = 0;
      bar = kept && time >= kept.at && time - kept.at < 45 ? kept.bar : 0;
      pendingKey = null;
      sidechain.gain.cancelScheduledValues(time);
      sidechain.gain.setValueAtTime(1, time);
      if (echo) {
        const beat = 60 / mood.score.bpm / 4 * 3;
        steer(echo.left.delayTime, beat, 0.15, time);
        steer(echo.right.delayTime, beat, 0.15, time);
      }
    }

    function arrange(time, scene) {
      const mood = currentMood;
      const score = mood.score;
      const unit = 60 / score.bpm / 4;
      if (score.style === 'drone') {
        if (step === 0) {
          const dead = mood.key === 'dead';
          musicTone('pad', time, 26, unit * 15, dead ? 0.075 : 0.14, 'sine', { attack: 0.25, sustain: true });
          musicTone('air', time, 38, unit * 15, dead ? 0.018 : 0.065, 'sawtooth', { detune: -9, filter: 'lowpass', cutoff: 350, sweep: dead ? 120 : 1700, attack: 0.25 });
          if (!dead) voice('music', layers.air, null, time, unit * 15, 0.05, { noise: true, filter: 'bandpass', cutoff: 250, sweep: 4200, attack: unit * 4 });
        }
        return unit;
      }
      const form = bar % 16;
      const bridge = !!score.b && form >= 8 && form < 12;
      const part = bridge ? score.b : score;
      const index = bar % part.roots.length;
      const rootNote = part.roots[index];
      const chord = part.chords[index].map(function (interval) {
        return mood.night && (interval === 4 || interval === 11) ? interval - 1 : interval;
      });
      const urgent = score.style === 'urgent';
      const heavy = score.style === 'heavy';
      const soft = score.style === 'soft';
      const glass = score.style === 'glass';
      const turnaround = bar % 4 === 3 && step >= 12;
      const lift = rootNote < 48 ? 24 : 12;
      const tone = function (choice) {
        let pitch = rootNote + chord[choice % chord.length] + 12 * Math.floor(choice / chord.length) + lift;
        while (pitch > 93) pitch -= 12;
        return pitch;
      };
      if (step === 0) {
        // The bridge adds a ninth on top and opens the pad a little.
        const tones = bridge ? chord.concat([14]) : chord;
        const count = Math.min(5, tones.length);
        for (let i = 0; i < count; i++) {
          const place = count > 1 ? -0.35 + 0.7 * i / (count - 1) : 0;
          for (let side = -1; side <= 1; side += 2) {
            musicTone('pad', time + i * 0.018, rootNote + tones[i] + 12, unit * 15.5, 0.024, 'triangle', {
              attack: glass ? 0.3 : 0.13, sustain: true, detune: side * 6,
              pan: clamp(place + side * 0.05, -0.35, 0.35, 0),
              filter: 'lowpass', cutoff: (glass ? 2800 : 1500) + (bridge ? 500 : 0)
            });
          }
        }
        if (!soft && !glass && (form === 0 || form === 8)) drum(time, 'crash', bridge ? 0.8 : 0.6, 0.15);
      }
      const bassPattern = urgent ? [0, 0, 7, 0, 12, 0, 7, 3] : heavy ? [0, 0, 7, 0, 0, 12, 7, 0] : [0, 7, 12, 7];
      if (step % (urgent || heavy ? 2 : 4) === 0 || (!soft && !glass && step === 11)) {
        const position = Math.floor(step / (urgent || heavy ? 2 : 4));
        const low = rootNote - (rootNote >= 50 ? 12 : 0) + bassPattern[position % bassPattern.length];
        const length = unit * (urgent ? 1.5 : 2.6);
        // Each note opens its filter from 300Hz and closes again: a pluck, not a drone.
        musicTone('bass', time, low, length, 0.17, heavy || urgent ? 'sawtooth' : 'triangle', {
          filter: 'lowpass', cutoff: 300, sweep: heavy ? 780 : 950, sweepTime: 0.022, settle: 300, q: 1.1
        });
        // An octave below where a speaker can still carry it, otherwise in unison.
        musicTone('bass', time, low >= 43 ? low - 12 : low, length, 0.1, 'sine', { attack: 0.006 });
      }
      if (step === 0 || (!glass && (step === 8 || (urgent && step === 6)))) drum(time, 'kick', soft ? 0.65 : 1);
      if (turnaround && !glass) {
        drumFill(time, form, step - 12, soft);
      } else {
        if (step === 4 || step === 12 || (urgent && step === 14)) drum(time, 'snare', soft ? 0.48 : 0.9, 0);
        if (step % 2 === 0 || (urgent && step > 11)) {
          const open = step === 10 && !soft;
          // Closed hats sit a little left and right in turn; the open hat answers on the right.
          drum(time, open ? 'open' : 'hat', step % 4 === 0 ? 0.55 : 0.8, open || step % 4 === 2 ? 0.22 : -0.22);
        }
      }
      if (turnaround) {
        const run = runs[form] || runs[3];
        const beat = step - 12;
        // Calm pieces play the run as two notes, the rest as four sixteenths.
        if (!(soft || glass) || beat % 2 === 0) {
          musicTone('lead', time, tone(run[beat]), unit * (glass ? 4 : 1.3), glass ? 0.1 : 0.08,
            glass ? 'sine' : 'triangle', { filter: 'lowpass', cutoff: glass ? 6500 : 3400 });
        }
      } else if (step % 2 === 0) {
        const phrase = part.phrase;
        // The second A answers the first by starting the phrase somewhere else.
        const shift = form >= 4 && form < 8 ? (bar % 2 ? 5 : 2) : (bar % 2 ? 3 : 0);
        const choice = phrase[(step / 2 + shift) % phrase.length];
        if (choice >= 0 && !(mood.night && step === 6)) {
          const pitch = tone(choice);
          musicTone('lead', time + (soft || score.style === 'wood' ? unit * 0.15 : 0), pitch,
            unit * (glass ? 4.8 : 1.8), glass ? 0.12 : 0.095, glass ? 'sine' : 'triangle', { filter: 'lowpass', cutoff: glass ? 6500 : 3100 });
          if (glass || score.style === 'bright') musicTone('lead', time + 0.008, pitch + 19, unit * 1.1, 0.023, 'sine');
          // The bridge and the last A carry an octave shimmer on the beat.
          else if ((bridge || form >= 12) && step % 4 === 0) musicTone('lead', time + 0.006, pitch + 12, unit * 1.2, 0.02, 'sine');
        }
      }
      if (score.style === 'reed' && (step === 3 || step === 9)) {
        musicTone('air', time, rootNote + chord[step === 3 ? 1 : 3] + 12,
          unit * 3, 0.065, 'square', { filter: 'bandpass', cutoff: 760, sweep: 1550, attack: 0.09 });
      }
      if (scene.lowHp && (step === 0 || step === 3 || step === 8 || step === 11)) {
        const strong = step % 8 === 0;
        musicTone('air', time, 31, 0.16, strong ? 0.15 : 0.085, 'sine', { to: 34 });
        // 49Hz is felt on headphones and lost on a phone, so 98Hz and a click carry the beat there.
        musicTone('air', time, 43, 0.13, strong ? 0.085 : 0.05, 'triangle', { filter: 'lowpass', cutoff: 700 });
        voice('music', layers.air, null, time, 0.007, strong ? 0.05 : 0.03, { noise: true, filter: 'bandpass', cutoff: 2200, q: 1.4 });
      }
      if (scene.outside && step % 8 === 0) {
        musicTone('air', time, rootNote + 13, unit * 7.5, 0.05, 'sine', { detune: -18, attack: 0.12 });
        musicTone('air', time, rootNote + 13, unit * 7.5, 0.04, 'sine', { detune: 18, attack: 0.12 });
      }
      return unit;
    }

    function controls(time, scene) {
      const mode = scene.mode || 'play';
      const covered = mode === 'shop' || mode === 'pause' || mode === 'levelup';
      const dead = mode === 'dead';
      const cine = mode === 'cine';
      const title = mode === 'title';
      const night = currentMood && currentMood.night;
      const reduction = covered ? (mode === 'pause' ? 0.28 : 0.48) : 1;
      steer(musicFilter.frequency, covered ? 1250 : scene.lowHp ? 2300 : night ? 5900 : 14000, 0.16, time);
      steer(layers.bass.gain, dead || cine ? 0 : reduction * (title ? 0.65 : 0.85), 0.16, time);
      steer(layers.drums.gain, dead || cine ? 0 : reduction * (title ? 0.45 : 0.45 + energy * 0.5), 0.16, time);
      steer(layers.pad.gain, dead ? 0.5 : reduction * (0.7 + energy * 0.2), 0.22, time);
      steer(layers.lead.gain, dead || cine ? 0 : reduction * (title ? 0.45 : 0.15 + energy * 0.8) * (night ? 0.7 : 1), 0.18, time);
      steer(layers.air.gain, dead ? 0.24 : reduction * 0.85, 0.18, time);
    }

    function closeLoop(loop) {
      for (const source of loop.sources) {
        try { source.stop(); } catch (_) { /* Never started. */ }
      }
      for (const node of loop.nodes) disconnect(node);
    }

    // Every update also schedules a fade a moment ahead, which the next update cancels.
    // With no timers, that is what silences a loop if the game stops calling tick().
    function loopLevel(loop, level, time) {
      const g = loop.out.gain;
      g.cancelScheduledValues(time);
      g.setTargetAtTime(level, time, 0.03);
      if (level > 0) g.setTargetAtTime(0, time + 0.4, 0.08);
    }

    function buildKart(time) {
      const loop = { nodes: [], sources: [], seen: time };
      try {
        const make = function (node) { loop.nodes.push(node); return node; };
        loop.out = make(ctx.createGain());
        loop.out.gain.value = 0;
        loop.filter = make(ctx.createBiquadFilter());
        loop.filter.type = 'lowpass';
        loop.filter.frequency.value = 320;
        loop.filter.Q.value = 5;
        const blend = make(ctx.createGain());
        blend.gain.value = 0.5;
        // The purr rides a gain of its own, before the fader that silences the engine.
        const tremolo = make(ctx.createGain());
        tremolo.gain.value = 0.86;
        loop.a = make(ctx.createOscillator());
        loop.b = make(ctx.createOscillator());
        loop.a.type = 'sawtooth';
        loop.b.type = 'sawtooth';
        loop.a.frequency.value = 46;
        loop.b.frequency.value = 46;
        loop.a.detune.value = -9;
        loop.b.detune.value = 11;
        const purr = make(ctx.createOscillator());
        purr.frequency.value = 14;
        const depth = make(ctx.createGain());
        depth.gain.value = 0.14;
        loop.hiss = make(ctx.createBufferSource());
        loop.hiss.buffer = white;
        loop.hiss.loop = true;
        loop.hissFilter = make(ctx.createBiquadFilter());
        loop.hissFilter.type = 'bandpass';
        loop.hissFilter.frequency.value = 2400;
        loop.hissFilter.Q.value = 7;
        loop.hissGain = make(ctx.createGain());
        loop.hissGain.gain.value = 0;
        loop.a.connect(blend);
        loop.b.connect(blend);
        blend.connect(loop.filter);
        loop.filter.connect(tremolo);
        purr.connect(depth);
        depth.connect(tremolo.gain);
        tremolo.connect(loop.out);
        loop.hiss.connect(loop.hissFilter);
        loop.hissFilter.connect(loop.hissGain);
        loop.hissGain.connect(loop.out);
        loop.out.connect(sfxGain);
        for (const source of [loop.a, loop.b, purr, loop.hiss]) {
          loop.sources.push(source);
          source.start(time);
        }
        return loop;
      } catch (_) {
        closeLoop(loop);
        loopsBroken = true;
        return null;
      }
    }

    function buildWade(time) {
      const loop = { nodes: [], sources: [], seen: time };
      try {
        const make = function (node) { loop.nodes.push(node); return node; };
        loop.out = make(ctx.createGain());
        loop.out.gain.value = 0;
        const water = make(ctx.createBufferSource());
        water.buffer = pink;
        water.loop = true;
        const filter = make(ctx.createBiquadFilter());
        filter.type = 'bandpass';
        filter.frequency.value = 420;
        filter.Q.value = 1.1;
        // A slow sway of the band is the water moving around the legs.
        const sway = make(ctx.createOscillator());
        sway.frequency.value = 0.8;
        const depth = make(ctx.createGain());
        depth.gain.value = 500;
        water.connect(filter);
        sway.connect(depth);
        if (filter.detune) depth.connect(filter.detune);
        filter.connect(loop.out);
        loop.out.connect(sfxGain);
        for (const source of [water, sway]) {
          loop.sources.push(source);
          source.start(time);
        }
        return loop;
      } catch (_) {
        closeLoop(loop);
        loopsBroken = true;
        return null;
      }
    }

    // Continuous voices, steered from tick(). They stay out of the voice pool, so a
    // change of music never cuts them and they never count against the effects.
    function loops(time, scene) {
      if (loopsBroken) return;
      const live = !muted && (scene.mode || 'play') === 'play';
      const speed = clamp(scene.kartSpeed, 0, 1, 0);
      const riding = live && (scene.riding !== undefined ? !!scene.riding
        : speed > 0.01 || !!scene.drifting || !!scene.boosting);
      if (riding && !kart) kart = buildKart(time);
      if (kart) {
        if (riding) {
          const boosting = scene.boosting ? 1 : 0;
          const pitch = 46 + speed * 74 + boosting * 14;
          kart.seen = time;
          steer(kart.a.frequency, pitch, 0.2, time);
          steer(kart.b.frequency, pitch, 0.2, time);
          steer(kart.filter.frequency, 320 + speed * 1500 + boosting * 2600, 0.27, time);
          steer(kart.hissFilter.frequency, 2200 + speed * 1600, 0.27, time);
          steer(kart.hissGain.gain, scene.drifting ? 0.05 + speed * 0.05 : 0, 0.15, time);
          loopLevel(kart, 0.05 + speed * 0.04 + boosting * 0.012, time);
        } else {
          loopLevel(kart, 0, time);
          // Silent for a while: give the oscillators back.
          if (time - kart.seen > 1.5 || time < kart.seen) { closeLoop(kart); kart = null; }
        }
      }
      const wading = live && !!scene.wading;
      if (wading && !wade) { wade = buildWade(time); nextRipple = time + 0.3; }
      if (wade) {
        if (wading) {
          wade.seen = time;
          loopLevel(wade, 0.07 * clamp(scene.wading === true ? 1 : scene.wading, 0, 1, 1), time);
          if (time >= nextRipple) {
            // A stray ripple now and then, panned to either side.
            const pitch = 620 + random() * 520;
            voice('sfx', sfxGain, null, time + 0.01, 0.07, 0.03, { freq: pitch, to: pitch * 1.9, glide: 0.045, pan: random() * 1.2 - 0.6 });
            nextRipple = time + 0.35 + random() * 0.9;
          }
        } else {
          loopLevel(wade, 0, time);
          if (time - wade.seen > 1.5 || time < wade.seen) { closeLoop(wade); wade = null; }
        }
      }
    }

    function tick(intensity, boss, suppliedScene) {
      try {
        if (!ctx || ctx.state !== 'running' || !permitted) return;
        const scene = suppliedScene && typeof suppliedScene === 'object' ? suppliedScene : {};
        const now = ctx.currentTime;
        // Reap any voices whose onended was skipped by WebKit after pre-start stops.
        for (const v of voices) {
          if ((v.cut && now > (v.cutAt || v.start) + 0.25) || now > v.end + 0.35) cleanupVoice(v);
        }
        const elapsed = clamp(now - lastTick, 0, 0.1, 0.016);
        const targetEnergy = clamp(intensity + (boss && scene.bossPhase > 1 ? 0.15 * (scene.bossPhase - 1) : 0), 0, 1, 0);
        energy += (targetEnergy - energy) * Math.min(1, elapsed * 5);
        lastTick = now;
        const desired = moodFor(!!boss, scene);
        // A tab waking after sleep starts a fresh bar instead of catching up.
        if (nextStep < now - 0.3 || nextStep > now + 0.5) {
          nextStep = now + 0.025;
          changeMood(desired, nextStep);
        }
        if (!currentMood) changeMood(desired, nextStep || now + 0.025);
        pendingMood = desired;
        // Cinematics are shorter than a bar, so crossfade into/out of them now.
        if (desired.id !== currentMood.id &&
          (desired.key === 'cine' || desired.key === 'dead' || currentMood.key === 'cine' || currentMood.key === 'dead')) {
          nextStep = now + 0.025;
          changeMood(desired, nextStep);
        }
        // How long the game has wanted a different piece without changing its mind.
        if (desired.key === currentMood.key) pendingKey = null;
        else if (pendingKey !== desired.key) { pendingKey = desired.key; pendingSince = now; }
        if (now - controlAt >= 0.045 || now < controlAt) {
          controls(now, scene);
          loops(now, scene);
          controlAt = now;
        }
        if (muted) {
          nextStep = now + 0.035;
          return;
        }
        let guard = 0;
        while (nextStep < now + 0.22 && guard++ < 8) {
          if (step === 0 && pendingMood.id !== currentMood.id) {
            const barLength = 240 / currentMood.score.bpm;
            if (pendingMood.key === currentMood.key) {
              // Day and night are the same piece recoloured: bar and step carry on.
              currentMood = pendingMood;
            } else if (!biomes[pendingMood.key] || !biomes[currentMood.key] || nextStep - pendingSince >= barLength * 2) {
              changeMood(pendingMood, nextStep);
            } else if (pendingMood.night !== currentMood.night) {
              // Still deciding on a biome, but dusk does not wait for that.
              currentMood = makeMood(currentMood.key, pendingMood.night);
            }
          }
          nextStep += arrange(nextStep, scene);
          step++;
          if (step === 16) { step = 0; bar = (bar + 1) % 64; }
        }
        if (guard >= 8 && nextStep < now) nextStep = now + 0.025;
      } catch (_) { /* Audio is optional; gameplay must never fail with it. */ }
    }

    return { play: play, resume: resume, suspend: suspend, setMuted: setMuted, setVolumes: setVolumes, tick: tick, ensure: ensure };
  }

  root.BonkAudio = { create: createAudio };
})(typeof self !== 'undefined' ? self : this);
