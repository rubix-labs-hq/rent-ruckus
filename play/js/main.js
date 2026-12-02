(function () {
  'use strict';

  const Sim = window.BonkSim;
  const Render = window.BonkRender;
  const Icons = window.BonkIcons;
  const canvas = document.getElementById('view');
  const ctx = canvas.getContext('2d');
  const canvas3d = document.getElementById('view3d');
  const R3 = window.BonkRender3D;
  const audio = window.BonkAudio.create();
  const params = new URLSearchParams(location.search);
  const demo = params.has('demo');
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const el = {};
  ['stage', 'hud', 'modal', 'title', 'dead', 'pause', 'level', 'cards', 'banner', 'hint', 'feed', 'combo',
    'combotext', 'combobar', 'channel', 'hp', 'hpmax', 'hpfill', 'hpghost', 'shieldrow', 'shieldfill', 'lv',
    'xpfill', 'clock', 'bells', 'note', 'stars', 'boss', 'bossname', 'bossfill', 'bossghost', 'epitaph',
    'stats', 'best', 'mute', 'titlemute', 'oneup', 'heroes', 'perk', 'trophycount', 'deadtitle', 'newbest',
    'build', 'shop', 'shopbells', 'wares', 'victory', 'winstats', 'reroll', 'toasts', 'drop', 'retry',
    'resume', 'leave', 'keepgoing', 'workshop', 'codex', 'help', 'deeds', 'receipts', 'receiptcount', 'tiers',
    'codexbody', 'codextabs', 'dmglist', 'earned', 'bosstitle', 'bossmarks', 'daychip', 'tierchip', 'lease', 'openlease', 'leasebuy', 'leaserestore', 'leasestatus', 'leaseprice',
    'pausesub', 'pausebuild', 'deadworkshop', 'deadreceiptcount', 'daily', 'dailyname', 'dailyblurb', 'dailymeta'].forEach(function (id) {
    el[id] = document.getElementById(id);
  });
  el.test = document.getElementById('test-out');
  el.acts = {};
  document.querySelectorAll('.ability').forEach(function (btn) {
    btn.setAttribute('tabindex', '-1');
    el.acts[btn.dataset.act] = btn;
  });

  // Icons are drawn, not downloaded. A missing set leaves plain text behind.
  function icon(id, size) {
    if (Icons && Icons.has(id)) return Icons.toCanvas(id, size);
    const blank = document.createElement('canvas');
    blank.width = blank.height = 1;
    blank.setAttribute('aria-hidden', 'true');
    return blank;
  }
  function setIcon(holder, id, size) {
    if (!holder) return;
    const sz = Number(holder.dataset.size) || size || (holder.classList.contains('pico') ? 18 : 24);
    if (holder.dataset.shown === id + '@' + sz) return;
    holder.dataset.shown = id + '@' + sz;
    holder.replaceChildren(icon(id, sz));
  }
  document.querySelectorAll('[data-icon]').forEach(function (holder) {
    setIcon(holder, holder.dataset.icon, holder.classList.contains('pico') ? 18 : 24);
  });

  const PHASE_MARKS = { boss1: [0.5], boss2: [0.45], boss3: [0.66, 0.33], sump: [0.5] };
  let panel = '';
  let codexTab = 'trophies';

  const TOUCH_HINTS = [
    'Drag lower left to move. Hold Bonk to target nearby toys.',
    'Dash through a hiss.',
    'Flask, Wall and Honk live on the buttons.',
  ];

  const PAD_HINTS = [
    'Left stick moves. Right stick aims. RT bonks.',
    'A dashes through a hiss.',
    'B drinks the flask. X drops a wall. Y sends the goose.',
  ];

  const KEYS = {
    keys: { bonk: 'click', dash: 'space', flask: 'E', wall: 'Q', box: 'F', honk: 'R', kart: 'shift', limit: 'C' },
    pad: { bonk: 'RT', dash: 'A', flask: 'B', wall: 'X', box: 'RB', honk: 'Y', kart: 'LB', limit: 'LT' },
  };

  const FIXED_DT = 1 / 60;
  const held = {};
  const edge = {};
  let run = null;
  let muted = false;
  let settings = loadSettings();
  let meta = loadMeta();
  let cardToken = '';
  let shopToken = '';
  let deathShown = false;
  let banked = false;
  let winShown = false;
  let reviewRunCounted = false;
  let view = { w: 800, h: 600, dpr: 1 };
  let stickId = null;
  let stick = null;
  let bonkHold = false;
  let bonkEdge = false;
  const bonkPointers = new Set();
  let aimScreen = null;
  let aimPointerId = null;
  let padActive = false;
  let padConnected = false;
  let padPrev = [];
  let padStickDir = '';
  let padStickRepeat = 0;
  let keyMode = '';
  let last = performance.now();
  let simAcc = 0;
  let inputMode = coarse ? 'touch' : 'keys';
  const dashPointers = new Set();
  const stickEl = document.getElementById('stick');
  let lastCombo = 0;
  let lastHpFrac = -1;
  let lastBossFrac = -1;
  let lastBossId = null;
  let prevReady = Object.create(null);
  let pressTimers = Object.create(null);
  let lastMapKey = '';
  let lastHapticAt = 0;
  let lastCineRef = null;
  let cineStamped = false;
  let pauseBuildToken = '';
  document.body.dataset.input = inputMode;

  function haptic(style) {
    if (!nativeApp || reducedMotion || !settings.shake) return;
    const now = performance.now();
    if (style === 'light' && now - lastHapticAt < 55) return;
    if (style === 'medium' && now - lastHapticAt < 40) return;
    lastHapticAt = now;
    postNative({ type: 'haptic', style: style });
  }

  function setInput(mode) {
    if (mode !== inputMode) releaseAll();
    inputMode = mode;
    document.body.dataset.input = mode;
    padActive = mode === 'pad';
  }

  function loadJSON(key) {
    try {
      return JSON.parse(localStorage.getItem(key) || 'null', function (k, value) {
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          // Read old local builds without losing their upgrade summary.
          ['tetris:furniture', 'sonic:friction', 'katamari:scrap'].forEach(function (pair) {
            const ids = pair.split(':');
            if (Object.prototype.hasOwnProperty.call(value, ids[0])) {
              value[ids[1]] = value[ids[0]];
              delete value[ids[0]];
            }
          });
        }
        return value;
      });
    } catch (e) { return null; }
  }
  function saveJSON(key, value) {
    const text = JSON.stringify(value);
    try { localStorage.setItem(key, text); } catch (e) { /* private mode */ }
    postNative({ type: 'save', key: key, value: text });
  }
  function dropSave(key) {
    try { localStorage.removeItem(key); } catch (e) { /* private mode */ }
    postNative({ type: 'save', key: key, value: null });
  }

  // The App Store build runs inside a native shell that mirrors saves and owns the
  // Full Lease purchase. Without that shell (web, dpad) every hero and lease is open.
  function postNative(msg) {
    const handlers = window.webkit && window.webkit.messageHandlers;
    if (!window.RRNative || !handlers || !handlers.rr) return;
    try { handlers.rr.postMessage(msg); } catch (e) { /* shell gone */ }
  }
  const nativeApp = !!(window.RRNative && window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.rr);
  const PAID = { puff: true, intern: true, hike: true, final: true };
  const store = { owned: !nativeApp, price: null, busy: false, error: null, known: !nativeApp };
  function paidLocked(id) { return !!PAID[id] && !store.owned; }

  function loadSettings() {
    const s = loadJSON('bonk-settings-v1') || {};
    return {
      music: typeof s.music === 'number' ? s.music : 70,
      sfx: typeof s.sfx === 'number' ? s.sfx : 80,
      shake: s.shake !== false,
      numbers: s.numbers !== false,
      light: s.light !== false,
      world3d: s.world3d !== false,
    };
  }

  function loadMeta() {
    const m = loadJSON('bonk-meta-v1') || {};
    const bag = function (v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; };
    return {
      ach: bag(m.ach), hero: m.hero || 'plumber', runs: m.runs | 0,
      deeds: bag(m.deeds), receipts: Math.max(0, m.receipts | 0), tier: m.tier | 0,
      seen: bag(m.seen), kills: bag(m.kills),
    };
  }

  function saveMeta() { saveJSON('bonk-meta-v1', meta); }

  function tierUnlocked(i) {
    const t = Sim.TIERS[i];
    return !!t && !paidLocked(t.id) && (!t.unlock || !!meta.ach[t.unlock]);
  }

  function tierLockText(t) {
    if (paidLocked(t.id)) return 'Part of the Full Lease.';
    const a = achievementOf(t.unlock);
    return a ? a.desc : '';
  }

  function selectedTier() {
    return tierUnlocked(meta.tier) ? meta.tier : 0;
  }

  // In the app the Full Lease opens its two heroes at once, trophy or not.
  // In a browser they keep their trophy unlocks.
  function heroUnlocked(hero) {
    if (PAID[hero.id] && nativeApp) return store.owned;
    return !hero.unlock || !!meta.ach[hero.unlock];
  }

  function heroLockText(hero) {
    if (paidLocked(hero.id)) return 'Comes with the Full Lease.';
    const a = achievementOf(hero.unlock);
    return a ? a.desc : 'Earn the trophy to unlock.';
  }

  function selectedHero() {
    const hero = Sim.heroOf(meta.hero);
    return heroUnlocked(hero) ? hero.id : 'plumber';
  }

  // The daily lease: today's seed and clause, a best for the day and a streak
  // of days played. Saved under its own key; it never touches the overall best.
  function loadDaily() {
    const d = loadJSON('bonk-daily-v1') || {};
    return {
      key: typeof d.key === 'string' ? d.key : '',
      best: d.best && typeof d.best === 'object' ? d.best : null,
      tries: d.tries | 0,
      streak: d.streak | 0,
      last: typeof d.last === 'string' ? d.last : '',
    };
  }

  function dayBefore(key) {
    const parts = key.split('-').map(Number);
    const d = new Date(parts[0], parts[1] - 1, parts[2] - 1);
    return Sim.dailyFor(d).key;
  }

  // The daily as of `key` (default today): its best, tries and live streak.
  function dailyView(key) {
    const today = Sim.dailyFor(new Date());
    const day = key || today.key;
    const save = loadDaily();
    const fresh = save.key === day;
    const alive = save.last === today.key || save.last === dayBefore(today.key);
    return {
      today: today,
      best: fresh ? save.best : null,
      tries: fresh ? save.tries : 0,
      streak: alive ? save.streak : 0,
    };
  }

  function beats(a, b) {
    return !b || a.dinners > b.dinners || (a.dinners === b.dinners && a.time > b.time);
  }

  // Record a finished daily run against the day it started, so a run that
  // crosses midnight still counts. Returns true for a new best that day.
  function recordDaily(score) {
    const day = run.daily;
    if (!day) return false;
    const save = loadDaily();
    // A newer day already has results: keep them.
    if (save.key && save.key > day) return false;
    if (save.key !== day) { save.key = day; save.best = null; save.tries = 0; }
    if (save.last !== day) {
      save.streak = save.last === dayBefore(day) ? save.streak + 1 : 1;
      save.last = day;
    }
    save.tries += 1;
    const beat = beats(score, save.best);
    if (beat) save.best = score;
    saveJSON('bonk-daily-v1', save);
    return beat;
  }

  function buildDaily() {
    if (!el.daily) return;
    const v = dailyView();
    el.dailyname.textContent = v.today.clause.name;
    el.dailyblurb.textContent = v.today.clause.blurb;
    const bits = [];
    bits.push(v.best ? 'Today ' + clock(v.best.time) : 'Not played today');
    if (v.streak > 1) bits.push(v.streak + '-day streak');
    el.dailymeta.textContent = bits.join(' · ');
    el.daily.setAttribute('aria-label', 'Daily lease: ' + v.today.clause.name + '. ' + v.today.clause.blurb + ' ' + bits.join('. ') + '.');
  }

  function freshRun(stain, daily) {
    const today = daily ? Sim.dailyFor(new Date()) : null;
    const seed = today ? today.seed
      : demo && params.get('seed') ? Number(params.get('seed')) : (Date.now() ^ (Math.random() * 1e9)) >>> 0;
    run = Sim.createRun({
      seed: seed,
      clause: today ? today.clause.id : null,
      daily: today ? today.key : '',
      stain: today ? null : stain,
      hero: selectedHero(),
      perks: meta.deeds,
      tier: selectedTier(),
      known: meta.ach,
      reduced: reducedMotion || !settings.shake,
      noNumbers: !settings.numbers,
    });
    deathShown = false;
    banked = false;
    winShown = false;
    reviewRunCounted = false;
    cardToken = '';
    shopToken = '';
    panel = '';
    simAcc = 0;
    lastCombo = 0;
    lastHpFrac = -1;
    lastBossFrac = -1;
    lastBossId = null;
    prevReady = Object.create(null);
    showBest();
    buildHeroes();
    buildTiers();
    buildDaily();
    menuCounts();
  }

  function showBest() {
    const best = loadJSON('bonk-best-v1');
    if (!best) {
      el.best.textContent = '';
      return;
    }
    let line = 'Best run ' + clock(best.time) + ', ' + best.kills + ' bonked, ' + best.bosses + (best.bosses === 1 ? ' boss' : ' bosses');
    if (best.dinners) line += ', ' + best.dinners + (best.dinners === 1 ? ' rent holiday' : ' rent holidays');
    el.best.textContent = line + '.';
  }

  function clock(t) {
    const s = Math.max(0, Math.floor(t));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  function achievementOf(id) {
    for (let i = 0; i < Sim.ACHIEVEMENTS.length; i++) if (Sim.ACHIEVEMENTS[i].id === id) return Sim.ACHIEVEMENTS[i];
    return null;
  }

  function showHeroPerk(hero, open) {
    if (open) {
      el.perk.textContent = hero.name + '. ' + hero.perk;
    } else {
      el.perk.textContent = (paidLocked(hero.id) ? hero.name + '. ' : 'Locked hero. ') + heroLockText(hero);
    }
  }

  function buildHeroes(focusId) {
    el.heroes.replaceChildren();
    const chosen = selectedHero();
    for (let i = 0; i < Sim.HEROES.length; i++) {
      const hero = Sim.HEROES[i];
      const open = heroUnlocked(hero);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hero';
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', hero.id === chosen ? 'true' : 'false');
      if (!open && !paidLocked(hero.id)) btn.setAttribute('aria-disabled', 'true');
      btn.dataset.hero = hero.id;
      const ic = document.createElement('canvas');
      ic.width = 112;
      ic.height = 112;
      ic.setAttribute('aria-hidden', 'true');
      Render.drawHeroIcon(ic.getContext('2d'), hero.id, 112, !open);
      const name = document.createElement('strong');
      name.textContent = open || paidLocked(hero.id) ? hero.name : 'Locked';
      const sub = document.createElement('span');
      sub.textContent = open ? hero.blurb : heroLockText(hero);
      if (paidLocked(hero.id)) btn.dataset.paid = '1';
      btn.append(ic, name, sub);
      btn.addEventListener('focus', function () { showHeroPerk(hero, open); });
      btn.addEventListener('click', function () {
        audio.resume();
        if (!open) {
          showHeroPerk(hero, false);
          if (paidLocked(hero.id) && nativeApp) { openPanel('lease'); return; }
          audio.play('nope');
          return;
        }
        meta.hero = hero.id;
        saveMeta();
        run.hero = hero.id;
        audio.play('pick');
        buildHeroes(hero.id);
      });
      el.heroes.appendChild(btn);
      if (focusId && focusId === hero.id) btn.focus();
    }
    const hero = Sim.heroOf(chosen);
    showHeroPerk(hero, true);
  }

  function buildTiers(focusIdx) {
    el.tiers.replaceChildren();
    const chosen = selectedTier();
    for (let i = 0; i < Sim.TIERS.length; i++) {
      const t = Sim.TIERS[i];
      const open = tierUnlocked(i);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tier';
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', i === chosen ? 'true' : 'false');
      if (!open && !paidLocked(t.id)) btn.setAttribute('aria-disabled', 'true');
      btn.dataset.tier = String(i);
      const name = document.createElement('strong');
      name.textContent = t.name;
      const sub = document.createElement('span');
      sub.textContent = open ? t.blurb : 'Locked. ' + tierLockText(t);
      if (paidLocked(t.id)) btn.dataset.paid = '1';
      btn.append(name, sub);
      btn.addEventListener('focus', function () {
        if (!open) el.perk.textContent = t.name + ' (Locked). ' + tierLockText(t);
      });
      btn.addEventListener('click', function () {
        audio.resume();
        if (!open) {
          el.perk.textContent = t.name + ' (Locked). ' + tierLockText(t);
          if (paidLocked(t.id) && nativeApp) { openPanel('lease'); return; }
          audio.play('nope');
          return;
        }
        meta.tier = i;
        saveMeta();
        run.tier = i;
        audio.play(i ? 'tier' : 'pick');
        buildTiers(i);
      });
      el.tiers.appendChild(btn);
      if (focusIdx === i) btn.focus();
    }
  }

  function trophyCount() {
    let got = 0;
    for (let i = 0; i < Sim.ACHIEVEMENTS.length; i++) if (meta.ach[Sim.ACHIEVEMENTS[i].id]) got += 1;
    return got;
  }

  function menuCounts() {
    el.trophycount.textContent = trophyCount() + '/' + Sim.ACHIEVEMENTS.length;
    el.receiptcount.textContent = String(meta.receipts);
    el.receipts.textContent = String(meta.receipts);
    if (el.deadreceiptcount) el.deadreceiptcount.textContent = String(meta.receipts);
  }

  function deedRank(id) {
    return Math.max(0, meta.deeds[id] | 0);
  }

  function buildWorkshop(focusId) {
    el.deeds.replaceChildren();
    menuCounts();
    for (let i = 0; i < Sim.DEEDS.length; i++) {
      const d = Sim.DEEDS[i];
      const rank = Math.min(deedRank(d.id), d.costs.length);
      const maxed = rank >= d.costs.length;
      const cost = maxed ? 0 : d.costs[rank];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'deed';
      btn.dataset.deed = d.id;
      btn.dataset.max = maxed ? '1' : '0';
      btn.dataset.afford = maxed || meta.receipts >= cost ? '1' : '0';
      const name = document.createElement('strong');
      name.textContent = d.name;
      const desc = document.createElement('span');
      desc.textContent = d.desc;
      const pips = document.createElement('span');
      pips.className = 'pips';
      for (let n = 0; n < d.costs.length; n++) {
        const pip = document.createElement('i');
        pip.dataset.on = n < rank ? '1' : '0';
        pips.appendChild(pip);
      }
      const price = document.createElement('b');
      price.textContent = maxed ? 'Fitted' : cost + (cost === 1 ? ' receipt' : ' receipts');
      pips.appendChild(price);
      btn.append(icon(d.icon, 48), name, desc, pips);
      btn.setAttribute('aria-label', d.name + '. ' + d.desc + ' ' + (maxed ? 'Fitted.' : 'Rank ' + rank + ' of ' + d.costs.length + '. Costs ' + cost + ' receipts.'));
      btn.addEventListener('click', function () {
        audio.resume();
        if (maxed || meta.receipts < cost) {
          audio.play('nope');
          return;
        }
        meta.receipts -= cost;
        meta.deeds[d.id] = rank + 1;
        saveMeta();
        run.perks = meta.deeds;
        audio.play('deed');
        buildWorkshop(d.id);
      });
      el.deeds.appendChild(btn);
      if (focusId === d.id) btn.focus();
    }
  }

  function entry(ic, name, desc, note, have, rarity) {
    const li = document.createElement('li');
    li.className = 'entry';
    li.dataset.have = have ? '1' : '0';
    if (rarity) li.dataset.rarity = rarity;
    const box = document.createElement('div');
    const b = document.createElement('b');
    b.textContent = name;
    const span = document.createElement('span');
    span.textContent = desc;
    box.append(b, span);
    if (note) {
      const small = document.createElement('small');
      small.textContent = note;
      box.appendChild(small);
    }
    li.append(ic, box);
    return li;
  }

  function buildCodex() {
    const tabs = el.codextabs.querySelectorAll('button');
    for (let i = 0; i < tabs.length; i++) tabs[i].setAttribute('aria-selected', tabs[i].dataset.tab === codexTab ? 'true' : 'false');
    const list = document.createElement('ul');
    list.className = 'codexgrid';
    if (codexTab === 'trophies') {
      for (let i = 0; i < Sim.ACHIEVEMENTS.length; i++) {
        const a = Sim.ACHIEVEMENTS[i];
        const have = !!meta.ach[a.id];
        list.appendChild(entry(icon(have ? 'ui-trophy' : 'ui-lock', 48), a.name, a.desc, '', have));
      }
    } else if (codexTab === 'toys') {
      const all = Sim.UPGRADES.concat(Sim.EVOLUTIONS);
      for (let i = 0; i < all.length; i++) {
        const u = all[i];
        const have = !!meta.seen[u.id];
        const evo = !u.rarity || u.rarity === 'evolution' || !!u.base;
        list.appendChild(entry(icon(have ? u.id : 'ui-lock', 48), have ? u.name : 'Not found yet',
          have ? u.desc : (evo ? 'An evolution. Max a toy and own its partner.' : 'Pick it in a run to file it here.'),
          have && meta.seen[u.id] > 1 ? 'Picked in ' + meta.seen[u.id] + ' runs' : '', have, evo ? 'evolution' : u.rarity));
      }
    } else {
      for (const kind in Sim.KINDS) {
        const n = meta.kills[kind] | 0;
        const have = n > 0;
        const c = document.createElement('canvas');
        c.width = c.height = 96;
        c.setAttribute('aria-hidden', 'true');
        Render.drawEnemyIcon(c.getContext('2d'), kind, 96, !have);
        list.appendChild(entry(c, have ? Sim.KINDS[kind].name : 'Not met yet', have ? (Sim.LORE[kind] || '') : 'Bonk one to open its file.',
          have ? 'Bonked ' + n : '', have, kind.indexOf('boss') === 0 || kind === 'sump' ? 'legendary' : ''));
      }
    }
    el.codexbody.replaceChildren(list);
    el.codexbody.scrollTop = 0;
  }

  function openPanel(name) {
    if (run.mode !== 'title') return;
    audio.resume();
    audio.play('ui');
    panel = name;
    if (name === 'workshop') buildWorkshop();
    if (name === 'codex') buildCodex();
    if (name === 'lease') { buildLease(); postNative({ type: 'store', action: 'refresh' }); }
    sync();
    const back = document.getElementById('close' + name);
    if (back) back.focus();
  }

  function closePanel() {
    if (!panel) return;
    const from = panel;
    panel = '';
    audio.play('uiback');
    buildTiers();
    menuCounts();
    sync();
    const opener = document.getElementById('open' + from);
    if (opener) opener.focus();
  }

  function buildLease() {
    el.openlease.hidden = !nativeApp || store.owned;
    if (!nativeApp) return;
    el.lease.dataset.owned = store.owned ? '1' : '0';
    el.leaseprice.textContent = store.price || '';
    el.leasebuy.hidden = store.owned;
    el.leasebuy.disabled = store.busy || !store.price;
    el.leasebuy.textContent = store.busy ? 'Signing…' : store.price ? 'Sign for ' + store.price : 'Waiting for the App Store…';
    el.leaserestore.hidden = store.owned;
    el.leaserestore.disabled = store.busy;
    el.leasestatus.textContent = store.owned ? 'The Full Lease is yours. Gutter Goblin and Overtime Intern are on the roster.'
      : store.error || 'One purchase. No ads, no timers, no subscriptions.';
  }

  window.addEventListener('rr-store', function (e) {
    const d = e.detail || {};
    const was = store.owned;
    store.owned = !!d.owned;
    store.price = typeof d.price === 'string' && d.price ? d.price : store.price;
    store.busy = !!d.busy;
    store.error = typeof d.error === 'string' && d.error ? d.error : null;
    store.known = true;
    if (store.owned && !was && run) {
      postNative({ type: 'haptic', style: 'success' });
      audio.play('tier');
      toast('Full Lease', 'Signed', 'Gutter Goblin, Overtime Intern and the harder leases are yours.');
    }
    buildLease();
    if (run && run.mode === 'title' && store.owned !== was) {
      // The run was set up before the App Store answered; pick up the saved choice now.
      run.hero = selectedHero();
      run.tier = selectedTier();
      buildHeroes();
      buildTiers();
    }
  });
  window.addEventListener('rr-background', function () {
    releaseAll();
    simAcc = 0;
    audio.suspend();
    if (run && !demo) Sim.setPaused(run, true);
  });
  window.addEventListener('rr-foreground', function () {
    if (!muted) audio.resume();
  });
  window.addEventListener('rr-deeplink', function (e) {
    const d = e.detail || {};
    handleDeepLink(d.route || d.url || '');
  });

  function toast(kind, name, desc) {
    const li = document.createElement('li');
    li.className = 'toast';
    const k = document.createElement('em');
    k.textContent = kind;
    const b = document.createElement('b');
    b.textContent = name;
    const span = document.createElement('span');
    span.textContent = desc;
    li.append(k, b, span);
    el.toasts.appendChild(li);
    const maxToasts = (inputMode === 'touch' || view.h > view.w || view.h < 500) ? 1 : 3;
    while (el.toasts.children.length > maxToasts) el.toasts.firstChild.remove();
    setTimeout(function () { li.remove(); }, 4200);
  }

  function drainTrophies() {
    if (!run.unlocked.length) return;
    for (let i = 0; i < run.unlocked.length; i++) {
      const id = run.unlocked[i];
      if (meta.ach[id]) continue;
      meta.ach[id] = true;
      const a = achievementOf(id);
      if (a) {
        toast('Trophy', a.name, a.desc);
        haptic('success');
      }
      for (let h = 0; h < Sim.HEROES.length; h++) {
        if (Sim.HEROES[h].unlock === id && !paidLocked(Sim.HEROES[h].id)) toast('New hero', Sim.HEROES[h].name, Sim.HEROES[h].blurb);
      }
    }
    run.unlocked.length = 0;
    saveMeta();
    menuCounts();
  }

  function drainStainSave() {
    if (!run.stainCleared) return;
    run.stainCleared = false;
    dropSave('bonk-stain-v1');
  }

  function applySettings() {
    audio.setVolumes(settings.music / 100, settings.sfx / 100);
    if (run) {
      run.reduced = reducedMotion || !settings.shake;
      run.noNumbers = !settings.numbers;
    }
    Render.configure({ lighting: settings.light });
    if (R3 && R3.configure) R3.configure({ lighting: settings.light });
    document.getElementById('opt-light').checked = settings.light;
    document.getElementById('opt-3d').checked = settings.world3d;
    document.getElementById('opt-3d').disabled = !(R3 && R3.supported());
    use3d();
    document.getElementById('vol-music').value = String(settings.music);
    document.getElementById('vol-sfx').value = String(settings.sfx);
    document.getElementById('opt-shake').checked = settings.shake;
    document.getElementById('opt-numbers').checked = settings.numbers;
  }

  // The 3D world draws under the 2D canvas, which then only carries the HUD.
  // ?renderer=2d, a missing WebGL2 or the settings toggle keep the flat renderer.
  let gfx3d = false;
  function use3d() {
    let want = settings.world3d && params.get('renderer') !== '2d' && !!R3 && R3.supported();
    if (want && !R3.ready() && !(R3.state && R3.state.lost)) {
      const q = params.get('quality');
      want = R3.init(canvas3d, { quality: q === 'low' || q === 'medium' || q === 'high' ? q : undefined });
      if (want && R3.onContextChange) {
        R3.onContextChange(function (lost) {
          gfx3d = !lost && settings.world3d && params.get('renderer') !== '2d';
          document.body.dataset.gfx = gfx3d ? '3d' : '2d';
          canvas3d.hidden = !gfx3d;
        });
      }
    }
    gfx3d = want && R3.ready();
    document.body.dataset.gfx = gfx3d ? '3d' : '2d';
    canvas3d.hidden = !gfx3d;
  }

  function syncMuteLabels() {
    const label = muted ? 'Sound off' : 'Sound on';
    el.mute.textContent = label;
    if (el.titlemute) el.titlemute.textContent = label;
  }

  function toggleMute() {
    muted = !muted;
    audio.setMuted(muted);
    audio.resume();
    if (!muted) audio.play('ui');
    syncMuteLabels();
    saveJSON('bonk-mute', muted);
  }

  function safeFocus(node) {
    if (!node || typeof node.focus !== 'function') return;
    const activated = !navigator.userActivation || navigator.userActivation.hasBeenActive;
    if (!activated && window.self !== window.top) return;
    try { node.focus(); } catch (_) {}
  }

  function boot() {
    muted = loadJSON('bonk-mute') === true;
    audio.setMuted(muted);
    syncMuteLabels();
    freshRun(loadJSON('bonk-stain-v1'));
    applySettings();
    resize();
    if (demo) Sim.begin(run);
    else safeFocus(el.drop);
    requestAnimationFrame(frame);
  }

  function updateMapBox() {
    if (!Render || !Render.setMapBox || !el.stage) return;
    const sr = el.stage.getBoundingClientRect();
    const w = sr.width || view.w;
    const h = sr.height || view.h;
    if (w < 10 || h < 10) return;
    const portrait = h > w;
    const shortLand = !portrait && h < 500;
    const pad = portrait || shortLand ? 10 : 14;
    let size = shortLand ? 78 : portrait ? Math.min(96, Math.max(76, Math.round(w * 0.22))) : Math.max(92, Math.min(132, Math.round(w * 0.13)));
    let x = w - size - pad;
    let y = h - size - pad;

    const purse = document.querySelector('.purse');
    const bar = document.getElementById('bar');
    const pr = purse && purse.offsetParent ? purse.getBoundingClientRect() : null;
    const br = bar && bar.offsetParent ? bar.getBoundingClientRect() : null;
    const purseBottom = pr ? (pr.bottom - sr.top) : 0;
    const barTop = br ? (br.top - sr.top) : h;
    const barRight = br ? (br.right - sr.left) : 0;

    if (portrait) {
      // Sit right above the right-thumb ability grid, below the purse.
      const availTop = Math.max(purseBottom + 10, 120);
      const availBot = (br ? barTop : h - 220) - 10;
      const room = availBot - availTop;
      if (room < size) size = Math.max(64, Math.floor(room));
      y = Math.max(availTop, availBot - size);
      x = w - size - pad;
    } else if (shortLand) {
      // Short landscape phones: tuck between purse bottom and bar top on right.
      const availTop = purseBottom + 8;
      const availBot = (br && barRight > w - size - pad - 8 ? barTop : h) - 8;
      const room = availBot - availTop;
      if (room < size) size = Math.max(60, Math.floor(room));
      y = Math.max(availTop, Math.min(availBot - size, availTop + 4));
      x = w - size - pad;
    } else {
      // Desktop / tablet landscape: anchor bottom-right cleanly beside or above the bar.
      if (br && barRight > x - 12) {
        y = Math.max(purseBottom + 12, barTop - size - 12);
      } else {
        y = h - size - 14;
      }
      if (y < purseBottom + 10) y = purseBottom + 10;
    }
    Render.setMapBox({ x: Math.round(x), y: Math.round(y), size: Math.round(size) });
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    const pw = Math.floor(w * dpr);
    const ph = Math.floor(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    const portrait = h > w;
    if (document.body.dataset.layout && portrait !== (document.body.dataset.layout === 'portrait')) {
      releaseAll();
      aimScreen = null;
      aimPointerId = null;
      simAcc = 0;
      if (run) { run.haveAim = false; Sim.setPaused(run, true); }
    }
    document.body.dataset.layout = portrait ? 'portrait' : 'landscape';
    view = { w: w, h: h, dpr: dpr };
    updateMapBox();
  }

  // Standard mapping: 0 A, 1 B, 2 X, 3 Y, 4 LB, 5 RB, 6 LT, 7 RT, 9 Start, 12-15 d-pad.
  function readPad() {
    let pads;
    try {
      pads = navigator.getGamepads ? navigator.getGamepads() : [];
    } catch (_) {
      return null;
    }
    let pad = null;
    for (let i = 0; i < pads.length; i++) if (pads[i] && pads[i].connected) { pad = pads[i]; break; }
    if (!pad) {
      if (padConnected) {
        padConnected = false;
        held.PadA = false;
        padPrev = [];
        padStickDir = '';
        if (padActive && run) run.haveAim = false;
      }
      return null;
    }
    padConnected = true;
    const down = [];
    for (let i = 0; i < pad.buttons.length; i++) down[i] = pad.buttons[i].pressed || pad.buttons[i].value > 0.5;
    const prev = padPrev;
    const pressed = function (i) { return !!down[i] && !prev[i]; };
    const dead = function (v) { return Math.abs(v) < 0.2 ? 0 : v; };
    const out = {
      lx: dead(pad.axes[0] || 0), ly: dead(pad.axes[1] || 0),
      rx: dead(pad.axes[2] || 0), ry: dead(pad.axes[3] || 0),
      down: down, pressed: pressed,
    };
    if (out.lx || out.ly || out.rx || out.ry || down.some(Boolean)) setInput('pad');
    padPrev = down;
    return out;
  }

  function modalButtons() {
    return Array.prototype.filter.call(el.modal.querySelectorAll('button, input, summary'), function (b) {
      return !b.disabled && b.offsetParent !== null;
    });
  }

  function navigateMenu(dir, list) {
    if (!list || !list.length) return;
    const cur = document.activeElement;
    const i = list.indexOf(cur);
    if (i < 0) {
      list[0].focus();
      audio.play('uifocus');
      return;
    }
    const dx = dir === 'right' ? 1 : dir === 'left' ? -1 : 0;
    const dy = dir === 'down' ? 1 : dir === 'up' ? -1 : 0;
    const cr = cur.getBoundingClientRect();
    const cx = cr.left + cr.width * 0.5;
    const cy = cr.top + cr.height * 0.5;
    let best = null;
    let bestScore = Infinity;
    for (let k = 0; k < list.length; k++) {
      if (k === i) continue;
      const r = list[k].getBoundingClientRect();
      const tx = r.left + r.width * 0.5;
      const ty = r.top + r.height * 0.5;
      const vx = tx - cx;
      const vy = ty - cy;
      const along = vx * dx + vy * dy;
      if (along <= 6) continue;
      const perp = Math.abs(vx * dy - vy * dx);
      // Prefer items roughly aligned along the pressed axis.
      if (perp > along * 2.2 + 48) continue;
      const score = along + perp * 2.6;
      if (score < bestScore) { bestScore = score; best = list[k]; }
    }
    if (!best) {
      const step = (dir === 'up' || dir === 'left') ? -1 : 1;
      best = list[(i + step + list.length) % list.length];
    }
    if (best) {
      best.focus();
      audio.play('uifocus');
    }
  }

  function padMenu(pad, dt) {
    const list = modalButtons();
    if (!list.length) return;
    let dir = '';
    if (pad.pressed(12)) dir = 'up';
    else if (pad.pressed(13)) dir = 'down';
    else if (pad.pressed(14)) dir = 'left';
    else if (pad.pressed(15)) dir = 'right';
    else {
      // Left stick navigation with repeat delay.
      let stickD = '';
      if (Math.abs(pad.lx) > 0.55 || Math.abs(pad.ly) > 0.55) {
        stickD = Math.abs(pad.lx) > Math.abs(pad.ly) ? (pad.lx > 0 ? 'right' : 'left') : (pad.ly > 0 ? 'down' : 'up');
      }
      if (stickD) {
        if (stickD !== padStickDir) {
          padStickDir = stickD;
          padStickRepeat = 0.32;
          dir = stickD;
        } else {
          padStickRepeat -= dt || 0.016;
          if (padStickRepeat <= 0) {
            padStickRepeat = 0.14;
            dir = stickD;
          }
        }
      } else {
        padStickDir = '';
        padStickRepeat = 0;
      }
    }
    if (dir) {
      const active = document.activeElement;
      if (active && active.type === 'range' && (dir === 'left' || dir === 'right')) {
        active.value = String(Math.max(Number(active.min), Math.min(Number(active.max), Number(active.value) + (dir === 'right' ? 1 : -1) * Number(active.step || 1))));
        active.dispatchEvent(new Event('input', { bubbles: true }));
        active.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        navigateMenu(dir, list);
      }
    }
    if (pad.pressed(0)) {
      audio.resume();
      const idx = list.indexOf(document.activeElement);
      (idx >= 0 ? list[idx] : list[0]).click();
    }
    if (pad.pressed(1)) {
      if (panel) closePanel();
      else if (run.mode === 'shop') Sim.leaveShop(run);
      else if (run.mode === 'pause') { Sim.setPaused(run, false); audio.play('resume'); }
    }
    if (pad.pressed(9)) {
      if (run.mode === 'pause') { Sim.setPaused(run, false); audio.play('resume'); }
      else if (panel) closePanel();
      else if (run.mode === 'title') start();
    }
  }

  function flashActPress(act) {
    const btn = el.acts[act];
    if (!btn) return;
    btn.classList.add('pressed');
    if (pressTimers[act]) clearTimeout(pressTimers[act]);
    pressTimers[act] = setTimeout(function () { btn.classList.remove('pressed'); }, 110);
  }

  function clearLatchedActions() {
    const input = run.input;
    input.bonkPressed = false;
    input.dash = false;
    input.flask = false;
    input.wall = false;
    input.box = false;
    input.honk = false;
    input.kart = false;
    input.limit = false;
  }

  function sampleInputs(dt) {
    const input = run.input;
    const pad = readPad();
    const live = run.mode === 'play' || run.mode === 'drop';
    if (demo && live) bot(dt);
    input.x = (held.KeyD || held.ArrowRight ? 1 : 0) - (held.KeyA || held.ArrowLeft ? 1 : 0);
    input.y = (held.KeyS || held.ArrowDown ? 1 : 0) - (held.KeyW || held.ArrowUp ? 1 : 0);
    if (stick) {
      input.x = stick.x;
      input.y = stick.y;
    }
    // Re-aim at the cursor every frame, since the camera keeps moving under it.
    if (aimScreen && !padActive && !demo && live) aimAt(aimScreen.x, aimScreen.y);
    let padBonk = false;
    if (pad && live) {
      if (pad.lx || pad.ly) {
        input.x = pad.lx;
        input.y = pad.ly;
      }
      if (Math.hypot(pad.rx, pad.ry) > 0.35) {
        run.haveAim = true;
        run.aimX = run.player.x + pad.rx * 160;
        run.aimY = run.player.y + pad.ry * 160;
      } else if (padActive) run.haveAim = false;
      padBonk = !!pad.down[7];
      if (pad.pressed(7)) bonkEdge = true;
      if (pad.pressed(0)) edge.Space = true;
      held.PadA = !!pad.down[0];
      if (pad.pressed(1)) edge.KeyE = true;
      if (pad.pressed(2)) edge.KeyQ = true;
      if (pad.pressed(3)) edge.KeyR = true;
      if (pad.pressed(4)) edge.ShiftLeft = true;
      if (pad.pressed(5)) edge.KeyF = true;
      if (pad.pressed(6)) edge.KeyC = true;
      if (pad.pressed(9)) edge.Escape = true;
    } else if (pad) padMenu(pad, dt);

    if (demo && live) {
      input.x = Math.cos(run.time * 1.3);
      input.y = Math.sin(run.time * 0.8);
    }

    if (live) {
      if (edge.KeyJ) bonkEdge = true;
      input.bonk = bonkHold || padBonk || !!held.KeyJ || (demo && run.mode === 'play');
      input.bonkPressed = !!(input.bonkPressed || bonkEdge);
      bonkEdge = false;
      input.boostHeld = !!held.Space || !!held.PadA || dashPointers.size > 0;
      if (edge.Space) flashActPress('dash');
      if (edge.KeyE) flashActPress('flask');
      if (edge.KeyQ || edge.KeyX) flashActPress('wall');
      if (edge.KeyF) flashActPress('box');
      if (edge.KeyR) flashActPress('honk');
      if (edge.ShiftLeft || edge.ShiftRight) flashActPress('kart');
      if (edge.KeyC) flashActPress('limit');
      if (input.bonkPressed) flashActPress('bonk');
      // The sim clears a press once it spends it, so a press made in hit pause waits.
      input.dash = input.dash || !!edge.Space;
      input.flask = input.flask || !!edge.KeyE;
      input.wall = input.wall || !!edge.KeyQ || !!edge.KeyX;
      input.box = input.box || !!edge.KeyF;
      input.honk = input.honk || !!edge.KeyR;
      input.kart = input.kart || !!(edge.ShiftLeft || edge.ShiftRight);
      input.limit = input.limit || !!edge.KeyC;
    } else {
      bonkEdge = false;
      input.bonk = false;
      input.boostHeld = false;
      clearLatchedActions();
    }

    if (edge.Escape || edge.KeyP) {
      if (live) { Sim.setPaused(run, true); audio.play('pause'); }
      else if (run.mode === 'pause') { Sim.setPaused(run, false); audio.play('resume'); }
      else if (run.mode === 'shop') Sim.leaveShop(run);
    }
    // One key press answers one menu, even when a pick sends you back to the shop.
    const menu = run.mode;
    if (menu === 'levelup') {
      if (edge.Digit1) Sim.chooseUpgrade(run, 0);
      else if (edge.Digit2) Sim.chooseUpgrade(run, 1);
      else if (edge.Digit3) Sim.chooseUpgrade(run, 2);
      else if (edge.KeyR) Sim.rerollCards(run);
    }
    if (menu === 'shop') {
      for (let i = 0; i < 4; i++) if (edge['Digit' + (i + 1)]) Sim.buyWare(run, i);
    }
    if (demo && run.mode === 'levelup') Sim.chooseUpgrade(run, 0);
    if (demo && run.mode === 'shop') Sim.leaveShop(run);
    if (demo && run.mode === 'victory') Sim.keepGoing(run);
    for (const k in edge) edge[k] = false;
  }

  function tickAudio() {
    playSounds();
    drainTrophies();
    drainStainSave();
    const ui = Sim.ui(run);
    const p = run.player;
    const live = run.mode === 'play' || run.mode === 'drop';
    const speed = Math.hypot(p.vx || 0, p.vy || 0);
    const biome = Sim.biomeAt(p.x, p.y);
    let intensity = 0.15;
    if (run.mode === 'play') {
      const foes = Math.min(1, (ui.nearbyFoes || 0) / 10);
      const streak = Math.min(1, (p.combo || 0) / 14);
      const timeFloor = Math.min(0.45, run.time / 180);
      intensity = Math.min(1, Math.max(timeFloor, foes * 0.65 + streak * 0.35 + (ui.boss ? 0.35 : 0)));
    } else if (run.mode === 'dead') {
      intensity = 0;
    }
    audio.tick(intensity, run.mode === 'play' && !!ui.boss, {
      mode: run.cine ? 'cine' : run.mode,
      biome: biome,
      night: ui.night,
      bossPhase: ui.boss ? (ui.boss.phase || 1) : 0,
      lowHp: p.hpMax > 0 && p.hp < p.hpMax * 0.3,
      outside: !!p.outside,
      riding: live && !!p.riding,
      kartSpeed: live && p.riding ? Math.min(1, speed / 380) : 0,
      drifting: live && !!p.riding && !!p.drifting,
      boosting: live && !!p.riding && (p.surge || 0) > 0,
      wading: live && !p.riding && biome === 'marsh' ? Math.min(1, speed / 150) : 0,
      combo: p.combo | 0,
    });
    if (run.cine) {
      if (run.cine !== lastCineRef) { lastCineRef = run.cine; cineStamped = false; }
      const u = run.cine.max > 0 ? 1 - run.cine.t / run.cine.max : 0;
      if (!cineStamped && u >= 0.26) {
        cineStamped = true;
        audio.play('stamp');
        haptic('heavy');
      }
    } else {
      lastCineRef = null;
      cineStamped = false;
    }
  }

  const SFX_HAPTIC = {
    bonk: 'light', pick: 'light', coin: 'light',
    finisher: 'medium', crit: 'medium', dash: 'medium', hurt: 'medium', slam: 'medium', boom: 'medium', boost: 'medium',
    perfectDodge: 'heavy', shieldbreak: 'heavy', bossdie: 'heavy', deposit: 'heavy', limit: 'heavy',
    levelup: 'success', evolve: 'success', dinner: 'success', receipt: 'success', deed: 'success',
  };

  // Sounds that happen off to one side are heard off to that side.
  function playSounds() {
    const px = run.player.x;
    const combo = run.player.combo | 0;
    const isFinisher = !!(run.player.swingArc && run.player.swingArc.step === 2);
    for (let i = 0; i < run.sfx.length; i++) {
      let name = run.sfx[i];
      if (name === 'bonk' && isFinisher) name = 'finisher';
      const at = run.sfxAt ? run.sfxAt[i] : null;
      const pan = typeof at === 'number' ? Math.max(-1, Math.min(1, (at - px) / 420)) : 0;
      audio.play(name, pan, { combo: combo });
      if (SFX_HAPTIC[name]) haptic(SFX_HAPTIC[name]);
    }
    run.sfx.length = 0;
    if (run.sfxAt) run.sfxAt.length = 0;
  }

  let botMark = 0;
  function bot() {
    if (Math.floor(run.time / 1.3) !== botMark) {
      botMark = Math.floor(run.time / 1.3);
      edge.Space = true;
    }
    if (run.player.hp < 50) edge.KeyE = true;
    run.haveAim = true;
    run.aimX = run.player.x + Math.cos(run.time * 2.2) * 90;
    run.aimY = run.player.y + Math.sin(run.time * 2.2) * 90;
  }

  function frame(now) {
    const rawDt = Math.max(0, Math.min(0.1, (now - last) / 1000 || 0));
    last = now;
    resize();
    if (run.mode !== 'title') {
      sampleInputs(rawDt);
      const live = run.mode === 'play' || run.mode === 'drop';
      if (live) {
        simAcc += rawDt;
        let steps = 0;
        while (simAcc >= FIXED_DT - 1e-4 && steps < 6) {
          simAcc = Math.max(0, simAcc - FIXED_DT);
          Sim.step(run, FIXED_DT);
          steps++;
          if (run.mode !== 'play' && run.mode !== 'drop') {
            simAcc = 0;
            break;
          }
        }
        // Release touch aim after a quick tap has been sampled and stepped.
        if (steps > 0 && inputMode === 'touch' && aimPointerId === null && !bonkHold && !bonkEdge) {
          aimScreen = null;
          run.haveAim = false;
        }
      } else {
        simAcc = 0;
        Sim.step(run, Math.min(rawDt, FIXED_DT));
      }
      tickAudio();
    } else {
      simAcc = 0;
      const pad = readPad();
      if (pad) padMenu(pad, rawDt);
      Sim.step(run, Math.min(rawDt, 0.05));
      run.sfx.length = 0;
      if (run.sfxAt) run.sfxAt.length = 0;
      audio.tick(0.15, false, { mode: 'title', biome: 'grass', night: Sim.nightAt(run.time) });
    }
    if (gfx3d) R3.draw(run, view.w, view.h, view.dpr, ctx);
    else Render.draw(ctx, run, view.w, view.h, view.dpr);
    sync();
    if (demo) report();
    requestAnimationFrame(frame);
  }

  const MODAL = { levelup: 'level', title: 'title', dead: 'dead', pause: 'pause', shop: 'shop', victory: 'victory' };

  function sync() {
    if (document.body.dataset.mode !== run.mode && MODAL[run.mode]) {
      releaseAll();
      simAcc = 0;
    }
    document.body.dataset.mode = run.mode;
    const ui = Sim.ui(run);
    if (run.mode !== 'title') panel = '';
    const open = panel || MODAL[run.mode] || '';
    document.body.dataset.cine = run.cine ? '1' : '0';
    document.body.dataset.boss = ui.boss ? '1' : '0';
    const lowHp = run.mode === 'play' && ui.hpMax > 0 && ui.hp / ui.hpMax < 0.3;
    if (lowHp) document.body.dataset.hp = 'low';
    else delete document.body.dataset.hp;

    el.modal.hidden = !open;
    el.modal.dataset.open = open;
    if (el.hud) el.hud.inert = !!open;
    el.title.hidden = open !== 'title';
    el.workshop.hidden = open !== 'workshop';
    el.codex.hidden = open !== 'codex';
    el.help.hidden = open !== 'help';
    el.lease.hidden = open !== 'lease';
    el.dead.hidden = open !== 'dead';
    el.pause.hidden = open !== 'pause';
    el.level.hidden = open !== 'level';
    el.shop.hidden = open !== 'shop';
    el.victory.hidden = open !== 'victory';

    const hpFrac = Math.max(0, Math.min(1, ui.hp / Math.max(1, ui.hpMax)));
    el.hp.textContent = String(Math.ceil(ui.hp));
    el.hpmax.textContent = String(ui.hpMax);
    el.hpfill.style.width = (100 * hpFrac) + '%';
    if (el.hpghost && hpFrac !== lastHpFrac) {
      if (lastHpFrac < 0 || hpFrac > lastHpFrac) {
        // Healing snaps the ghost up immediately without lagging behind.
        el.hpghost.style.transition = 'none';
        el.hpghost.style.transform = 'scaleX(' + hpFrac + ')';
        void el.hpghost.offsetWidth;
        el.hpghost.style.transition = '';
      } else {
        el.hpghost.style.transform = 'scaleX(' + hpFrac + ')';
      }
      lastHpFrac = hpFrac;
    }

    el.shieldrow.hidden = ui.shield <= 0;
    el.shieldfill.style.width = ui.shieldMax ? (100 * Math.min(1, ui.shield / ui.shieldMax)) + '%' : '0%';
    el.oneup.hidden = !ui.oneUp;
    el.lv.textContent = String(ui.level);
    el.xpfill.style.width = (100 * Math.min(1, ui.xp / Math.max(1, ui.xpNeed))) + '%';
    el.clock.textContent = clock(ui.time);
    el.daychip.dataset.night = ui.night > 0.5 ? '1' : '0';
    el.tierchip.hidden = !ui.tier && !run.clause;
    if (run.clause) {
      el.tierchip.dataset.tier = 'daily';
      el.tierchip.textContent = 'Daily';
    } else if (ui.tier) {
      el.tierchip.dataset.tier = String(ui.tier);
      el.tierchip.textContent = ui.tier > 1 ? 'Final' : 'Hike';
    }
    el.bells.textContent = String(ui.bells);
    el.note.textContent = String(ui.note);
    el.stars.textContent = String(ui.stars);
    el.banner.textContent = ui.banner ? ui.banner.text : '';
    const hintAt = Sim.HINTS.indexOf(ui.hint);
    el.hint.textContent = inputMode === 'touch' && TOUCH_HINTS[hintAt] ? TOUCH_HINTS[hintAt]
      : inputMode === 'pad' && PAD_HINTS[hintAt] ? PAD_HINTS[hintAt] : (ui.hint || '');

    let channel = '';
    if (ui.channel > 0) {
      const parts = [];
      const pay = Math.min(ui.bells || 0, ui.campfireCost || 0);
      if (pay > 0) parts.push('pay ' + pay);
      if (ui.campfireRefill > 0) parts.push('+' + ui.campfireRefill + (ui.campfireRefill === 1 ? ' sip' : ' sips'));
      channel = parts.length ? ('The fire is catching · ' + parts.join(', ')) : 'The fire is catching.';
    } else if (ui.nearFire && run.mode === 'play') {
      if (ui.fireRest > 0) {
        channel = 'Fire cooling down (' + Math.ceil(ui.fireRest) + 's).';
      } else {
        const pay = Math.min(ui.bells || 0, ui.campfireCost || 0);
        channel = pay > 0 ? ('Hold still to rest · pay ' + pay + ' toward note.') : 'Hold still to rest and refill flask.';
      }
    } else if (ui.shopping > 0) {
      channel = 'The merchant is listening.';
    } else if (ui.nearShop && run.mode === 'play') {
      channel = 'Hold still to shop.';
    }
    el.channel.hidden = !channel;
    el.channel.textContent = channel;

    el.combo.hidden = ui.combo < 2;
    if (ui.combo >= 2) {
      if (el.combotext) el.combotext.textContent = 'x' + ui.combo;
      const mult = run.combo > 1.01 && run.comboT > 0 ? ('drops x' + run.combo.toFixed(1)) : '';
      el.combo.dataset.bonus = mult;
      el.combo.dataset.tier = ui.combo >= 20 ? '3' : ui.combo >= 10 ? '2' : ui.combo >= 5 ? '1' : '0';
      if (el.combobar) el.combobar.style.transform = 'scaleX(' + Math.max(0, Math.min(1, (run.comboT || 0) / 2.5)) + ')';
      if (ui.combo > lastCombo) {
        el.combo.classList.remove('bump');
        void el.combo.offsetWidth;
        el.combo.classList.add('bump');
      }
    }
    lastCombo = ui.combo;

    if (ui.boss) {
      el.boss.hidden = false;
      el.bossname.textContent = ui.boss.name;
      el.bosstitle.textContent = ui.boss.title || '';
      el.boss.dataset.phase = String(ui.boss.phase || 1);
      const bFrac = Math.max(0, Math.min(1, ui.boss.hp / Math.max(1, ui.boss.hpMax)));
      el.bossfill.style.width = (100 * bFrac) + '%';
      if (el.bossghost) {
        if (lastBossId !== ui.boss.kind || bFrac > lastBossFrac) {
          el.bossghost.style.transition = 'none';
          el.bossghost.style.transform = 'scaleX(' + bFrac + ')';
          void el.bossghost.offsetWidth;
          el.bossghost.style.transition = '';
        } else if (bFrac !== lastBossFrac) {
          el.bossghost.style.transform = 'scaleX(' + bFrac + ')';
        }
        lastBossId = ui.boss.kind;
        lastBossFrac = bFrac;
      }
      if (el.bossmarks.dataset.kind !== ui.boss.kind) {
        el.bossmarks.dataset.kind = ui.boss.kind;
        el.bossmarks.replaceChildren();
        const marks = ui.boss.marks || PHASE_MARKS[ui.boss.kind] || [];
        for (let i = 0; i < marks.length; i++) {
          const tick = document.createElement('i');
          tick.style.left = (marks[i] * 100) + '%';
          el.bossmarks.appendChild(tick);
        }
      }
    } else {
      el.boss.hidden = true;
      lastBossId = null;
      lastBossFrac = -1;
    }

    const mapKey = document.body.dataset.layout + ':' + (ui.boss ? 1 : 0) + ':' + inputMode + ':' + run.mode;
    if (mapKey !== lastMapKey) {
      lastMapKey = mapKey;
      updateMapBox();
    }

    const feedKey = ui.feed.map(function (f) { return f.text; }).join('|');
    if (el.feed.dataset.key !== feedKey) {
      el.feed.dataset.key = feedKey;
      el.feed.replaceChildren();
      for (let i = 0; i < ui.feed.length; i++) {
        const li = document.createElement('li');
        li.textContent = ui.feed[i].text;
        el.feed.appendChild(li);
      }
    }

    const mode = padActive ? 'pad' : 'keys';
    if (mode !== keyMode) {
      keyMode = mode;
      for (const actName in el.acts) {
        const key = el.acts[actName].querySelector('.key');
        if (key) key.textContent = KEYS[mode][actName];
      }
    }

    setAct('bonk', 'Bonk', 1, true, false);
    setAct('dash', 'Dash', ui.dash, ui.dashReady != null ? ui.dashReady : ui.dash > 0.98, true);
    setAct('flask', 'Flask', ui.estus > 0 ? 1 : 0, ui.estusReady != null ? ui.estusReady : (ui.estus > 0 && ui.hp < ui.hpMax), false);
    setPips('flask', ui.estus, ui.estusMax || Math.max(3, ui.estus));
    setAct('wall', 'Wall', ui.walls > 0 ? 1 : 0, ui.wallReady != null ? ui.wallReady : ui.walls > 0, false);
    setPips('wall', ui.walls, ui.wallMax || Math.max(2, ui.walls));
    setAct('box', ui.boxed ? 'Boxed' : 'Box', 1, true, false);
    setAct('honk', ui.hero === 'puff' ? 'Inhale' : 'Honk', ui.honk, ui.honkReady != null ? ui.honkReady : ui.honk > 0.98, true);
    setIcon(el.acts.honk.querySelector('.aicon'), ui.hero === 'puff' ? 'act-inhale' : 'act-honk', 24);
    setAct('kart', ui.riding ? 'Bail' : 'Kart', ui.kartNear || ui.riding ? 1 : 0.35, ui.kartNear || ui.riding, false);
    const limReady = ui.limitReady != null ? ui.limitReady : ui.ult >= 100;
    setAct('limit', 'Limit', ui.ult / 100, limReady, true);
    el.acts.limit.classList.toggle('hot', limReady);

    if (run.mode === 'levelup' && run.cards) {
      const token = run.player.level + ':' + ui.rerolls + ':' + run.cards.map(function (c) { return c.id + c.level; }).join(',');
      if (token !== cardToken) {
        cardToken = token;
        buildCards(run.cards);
      }
      el.reroll.hidden = ui.rerolls <= 0;
      el.reroll.textContent = 'Reroll (' + ui.rerolls + ')';
    } else cardToken = '';

    if (run.mode === 'shop') {
      const token = ui.bells + ':' + ui.shop.map(function (w) { return w.id + w.sold + w.cost + (w.usable === false ? '0' : '1'); }).join(',');
      if (token !== shopToken) {
        const first = !shopToken;
        shopToken = token;
        buildShop(ui, first);
      }
    } else shopToken = '';

    if (run.mode === 'victory' && !winShown) {
      winShown = true;
      fillList(document.getElementById('winstats'), [
        clock(run.time) + ' on the island',
        run.stats.kills + ' toys bonked',
        run.stats.bosses + ' bosses',
        'Level ' + run.player.level,
        ui.receipts + ' receipts so far on ' + (run.clause ? 'the daily lease' : 'a ' + ui.tierName.toLowerCase()),
      ]);
      el.keepgoing && safeFocus(el.keepgoing);
      if (!demo) {
        const countRun = !reviewRunCounted;
        reviewRunCounted = true;
        postNative({ type: 'review', event: 'victory', countRun: countRun });
      }
    } else if (run.mode !== 'victory') winShown = false;

    if (run.mode === 'pause' && el.pausebuild) {
      const up = run.player.up;
      const token = Math.floor(run.time) + ':' + run.stats.kills + ':' + ui.receipts + ':' + Object.keys(up).map(function (k) { return k + up[k]; }).join(',');
      if (token !== pauseBuildToken) {
        pauseBuildToken = token;
        if (el.pausesub) {
          el.pausesub.textContent = (run.clause ? run.clause.name + ' · ' : '') + clock(run.time) + ' · ' + run.stats.kills + ' bonked · Lv ' + ui.level + (ui.receipts > 0 ? ' · +' + ui.receipts + (ui.receipts === 1 ? ' receipt' : ' receipts') : '');
        }
        el.pausebuild.replaceChildren();
        const all = Sim.EVOLUTIONS.concat(Sim.UPGRADES);
        for (let i = 0; i < all.length; i++) {
          const u = all[i];
          if (!up[u.id]) continue;
          const li = document.createElement('li');
          li.dataset.rarity = u.rarity || 'evolution';
          li.textContent = u.max > 1 ? u.name + ' ' + up[u.id] : u.name;
          el.pausebuild.appendChild(li);
        }
        el.pausebuild.hidden = el.pausebuild.children.length === 0;
      }
    } else if (run.mode !== 'pause') {
      pauseBuildToken = '';
    }

    if (run.mode === 'dead' && !deathShown) {
      deathShown = true;
      showDeath(ui);
    }
  }

  function fillList(list, lines) {
    list.replaceChildren();
    for (let i = 0; i < lines.length; i++) {
      const li = document.createElement('li');
      li.textContent = lines[i];
      list.appendChild(li);
    }
  }

  function fillReceipt(list, rows) {
    list.replaceChildren();
    for (let i = 0; i < rows.length; i++) {
      const li = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = rows[i][0];
      const val = document.createElement('b');
      val.textContent = rows[i][1];
      li.append(label, val);
      list.appendChild(li);
    }
  }

  // Bank a run once: receipts for the workshop, sightings for the collection.
  function bankRun() {
    if (banked) return 0;
    banked = true;
    const got = Sim.receiptsFor(run) | 0;
    meta.receipts += got;
    const by = run.stats.killsBy;
    for (const kind in by) meta.kills[kind] = (meta.kills[kind] | 0) + by[kind];
    for (const id in run.player.up) if (run.player.up[id]) meta.seen[id] = (meta.seen[id] | 0) + 1;
    saveMeta();
    menuCounts();
    return got;
  }

  function showDeath(ui) {
    const best = loadJSON('bonk-best-v1');
    const stats = run.stats;
    const score = { time: run.time, kills: stats.kills, bosses: stats.bosses, dinners: stats.dinners, earned: Math.floor(stats.earned), hero: run.player.hero };
    // Daily runs keep their own best; the overall best stays a plain lease.
    const beat = run.clause ? recordDaily(score) : beats(score, best);
    if (beat && !run.clause) saveJSON('bonk-best-v1', score);
    el.newbest.textContent = run.clause ? 'New best today.' : 'New best run.';
    el.newbest.hidden = !beat || run.time < 20;
    if (beat && run.time >= 20) audio.play('stamp');
    haptic(run.retired ? 'success' : 'warning');
    if (!run.retired && !run.clause) saveJSON('bonk-stain-v1', run.stainDrop || null);
    meta.runs += 1;
    const got = bankRun();
    if (!demo && !reviewRunCounted && run.time >= 20) {
      reviewRunCounted = true;
      postNative({ type: 'review', event: 'run_complete' });
    }
    el.earned.replaceChildren();
    if (got > 0) {
      const line = document.createElement('span');
      line.textContent = '+' + got + (got === 1 ? ' receipt' : ' receipts') + ' for the workshop. You hold ' + meta.receipts + '.';
      el.earned.append(icon('ui-receipt', 28), line);
      audio.play('receipt');
    }
    el.dmglist.replaceChildren();
    const top = ui.damage.slice(0, 6);
    const lead = top.length ? Math.max(1, top[0].amount) : 1;
    for (let i = 0; i < top.length; i++) {
      if (top[i].amount <= 0) continue;
      const li = document.createElement('li');
      const nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = top[i].name;
      const amount = document.createElement('b');
      amount.textContent = String(top[i].amount);
      const bar = document.createElement('span');
      bar.className = 'bar';
      const fill = document.createElement('i');
      fill.style.width = Math.max(3, Math.round(100 * top[i].amount / lead)) + '%';
      bar.appendChild(fill);
      li.append(nm, amount, bar);
      el.dmglist.appendChild(li);
    }
    el.deadtitle.textContent = run.retired ? 'Cashed out.' : 'Evicted.';
    el.dead.dataset.retired = run.retired ? '1' : '0';
    el.epitaph.textContent = run.retired ? 'You retired to a nicer island. The note followed you there.' : ui.epitaph;
    el.retry.textContent = run.retired ? 'Drop in again' : 'Sign a new lease';

    const rows = [];
    if (run.clause) {
      const dv = dailyView(run.daily);
      rows.push(['Daily lease', run.clause.name]);
      if (dv.best) rows.push([run.daily === dv.today.key ? 'Best today' : 'Best that day', clock(dv.best.time)]);
      if (dv.streak > 1) rows.push(['Streak', dv.streak + ' days']);
    }
    rows.push(
      ['Time survived', clock(run.time)],
      ['Residents bonked', String(stats.kills)]
    );
    if (stats.bestCombo >= 2) rows.push(['Best combo', 'x' + stats.bestCombo]);
    if ((stats.perfectDodges | 0) > 0) rows.push(['Perfect dodges', String(stats.perfectDodges | 0)]);
    if (stats.bosses > 0) rows.push(['Bosses felled', String(stats.bosses)]);
    if (stats.dinners > 0) rows.push(['Rent holidays', String(stats.dinners)]);
    rows.push(['Damage dealt', Math.round(stats.dealt) + (stats.crits > 0 ? ' (' + stats.crits + (stats.crits === 1 ? ' crit)' : ' crits)') : '')]);
    rows.push(['Damage taken', String(Math.round(stats.taken))]);
    if (Math.floor(stats.paid) > 0) rows.push(['Paid on note', Math.floor(stats.paid) + ' bells']);
    if (Math.floor(stats.spent) > 0) rows.push(['Spent at shop', Math.floor(stats.spent) + ' bells']);
    fillReceipt(el.stats, rows);

    el.build.replaceChildren();
    const up = run.player.up;
    const all = Sim.EVOLUTIONS.concat(Sim.UPGRADES);
    for (let i = 0; i < all.length; i++) {
      const u = all[i];
      if (!up[u.id]) continue;
      const li = document.createElement('li');
      li.dataset.rarity = u.rarity || 'evolution';
      li.textContent = u.max > 1 ? u.name + ' ' + up[u.id] : u.name;
      el.build.appendChild(li);
    }
    safeFocus(el.retry);
  }

  function setAct(actName, label, fill, ready, radial) {
    const btn = el.acts[actName];
    if (!btn) return;
    const text = btn.querySelector('.alabel');
    if (text && text.textContent !== label) text.textContent = label;
    const rFlag = ready ? '1' : '0';
    if (prevReady[actName] === '0' && rFlag === '1' && run && run.mode === 'play') {
      btn.classList.remove('pop');
      void btn.offsetWidth;
      btn.classList.add('pop');
    }
    prevReady[actName] = rFlag;
    btn.dataset.ready = rFlag;
    const clamped = Math.max(0, Math.min(1, fill));
    if (radial) {
      btn.style.setProperty('--cd', (1 - clamped).toFixed(3));
    } else {
      btn.style.removeProperty('--cd');
      const bar = btn.querySelector('i');
      if (bar) bar.style.transform = 'scaleX(' + clamped + ')';
    }
  }

  function setPips(actName, count, max) {
    const btn = el.acts[actName];
    if (!btn) return;
    const holder = btn.querySelector('.pips');
    if (!holder) return;
    const n = Math.max(0, Math.min(8, max | 0));
    const c = Math.max(0, Math.min(n, count | 0));
    const key = c + '/' + n;
    if (holder.dataset.key === key) return;
    holder.dataset.key = key;
    holder.replaceChildren();
    for (let i = 0; i < n; i++) {
      const pip = document.createElement('i');
      pip.dataset.on = i < c ? '1' : '0';
      holder.appendChild(pip);
    }
  }

  function buildCards(cards) {
    el.cards.replaceChildren();
    const allowTilt = !coarse && !reducedMotion;
    for (let i = 0; i < cards.length; i++) {
      const c = cards[i];
      const evo = c.rarity === 'evolution';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pick';
      btn.dataset.rarity = c.rarity || 'common';
      btn.style.setProperty('--i', String(i));
      const band = document.createElement('div');
      band.className = 'band';
      const body = document.createElement('div');
      body.className = 'body';

      const metaRow = document.createElement('div');
      metaRow.className = 'meta';
      const keycap = document.createElement('kbd');
      keycap.className = 'keycap';
      keycap.textContent = String(i + 1);
      const rarity = document.createElement('i');
      rarity.className = 'rarity';
      rarity.textContent = evo ? 'Evolution' : (c.rarity || 'Common');
      metaRow.append(keycap, rarity);
      if (!evo && c.level === 1) {
        const nt = document.createElement('b');
        nt.className = 'newtag';
        nt.textContent = 'New';
        metaRow.appendChild(nt);
      }

      const art = document.createElement('div');
      art.className = 'art';
      const title = document.createElement('strong');
      title.textContent = c.name;
      art.append(icon(c.id, 52), title);
      body.append(metaRow, art);

      if (!evo && c.max > 1) {
        const ranks = document.createElement('div');
        ranks.className = 'ranks';
        ranks.setAttribute('aria-hidden', 'true');
        for (let r = 1; r <= c.max; r++) {
          const pip = document.createElement('i');
          pip.dataset.on = r < c.level ? '1' : r === c.level ? 'next' : '0';
          ranks.appendChild(pip);
        }
        body.appendChild(ranks);
      }

      const desc = document.createElement('span');
      desc.className = 'desc';
      desc.textContent = c.desc;
      body.appendChild(desc);

      if (!evo && c.partnerOwned) {
        const syn = document.createElement('mark');
        syn.className = 'synergy';
        syn.textContent = 'Partner owned';
        body.appendChild(syn);
      }

      if (c.hint) {
        const small = document.createElement('small');
        small.textContent = c.hint;
        body.appendChild(small);
      }

      btn.append(band, body);
      btn.setAttribute('aria-label', (i + 1) + '. ' + c.name + ', ' + (evo ? 'evolution' : (c.rarity || 'common') + ' rank ' + c.level + ' of ' + c.max) + '. ' + c.desc + (c.partnerOwned ? ' Partner owned.' : '') + (c.hint ? ' ' + c.hint : ''));

      if (allowTilt) {
        btn.addEventListener('pointermove', function (e) {
          const r = btn.getBoundingClientRect();
          const mx = ((e.clientX - r.left) / Math.max(1, r.width) - 0.5) * 2;
          const my = ((e.clientY - r.top) / Math.max(1, r.height) - 0.5) * 2;
          btn.style.setProperty('--mx', mx.toFixed(2));
          btn.style.setProperty('--my', my.toFixed(2));
        });
        btn.addEventListener('pointerleave', function () {
          btn.style.setProperty('--mx', '0');
          btn.style.setProperty('--my', '0');
        });
      }

      btn.addEventListener('click', function () {
        audio.resume();
        Sim.chooseUpgrade(run, i);
      });
      el.cards.appendChild(btn);
    }
    const first = el.cards.querySelector('button');
    safeFocus(first);
  }

  function buildShop(ui, focusFirst) {
    el.shopbells.textContent = String(ui.bells);
    const focusedIndex = Array.prototype.indexOf.call(el.wares.children, document.activeElement);
    el.wares.replaceChildren();
    for (let i = 0; i < ui.shop.length; i++) {
      const w = ui.shop[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ware';
      btn.disabled = w.sold;
      btn.dataset.afford = w.afford ? '1' : '0';
      btn.dataset.usable = (w.sold || w.usable === false) ? '0' : '1';
      btn.innerHTML = '<em></em><strong></strong><span></span><b class="num"></b><small class="why"></small>';
      btn.prepend(icon(w.id, 40));
      btn.querySelector('em').textContent = String(i + 1);
      btn.querySelector('strong').textContent = w.name;
      btn.querySelector('span').textContent = w.desc;
      btn.querySelector('b').textContent = w.sold ? 'Sold' : w.cost + ' bells';
      btn.querySelector('.why').textContent = !w.sold && w.reason ? w.reason : '';
      btn.addEventListener('click', function () {
        audio.resume();
        Sim.buyWare(run, i);
      });
      el.wares.appendChild(btn);
    }
    const buttons = modalButtons();
    if (focusFirst) {
      const firstWare = el.wares.querySelector('button:not(:disabled)');
      safeFocus(firstWare || el.leave);
    } else if (focusedIndex >= 0) {
      const again = el.wares.children[focusedIndex];
      if (again && !again.disabled) safeFocus(again);
      else if (buttons.length) safeFocus(el.leave);
    }
  }

  function holdBonk(id) {
    bonkPointers.add(id);
    bonkHold = true;
    bonkEdge = true;
  }
  function dropBonk(id) {
    bonkPointers.delete(id);
    bonkHold = bonkPointers.size > 0;
  }

  function act(name) {
    audio.resume();
    if (name === 'dash') edge.Space = true;
    if (name === 'flask') edge.KeyE = true;
    if (name === 'wall') edge.KeyQ = true;
    if (name === 'box') edge.KeyF = true;
    if (name === 'honk') edge.KeyR = true;
    if (name === 'kart') edge.ShiftLeft = true;
    if (name === 'limit') edge.KeyC = true;
  }

  document.getElementById('bar').addEventListener('pointerdown', function (e) {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (e.pointerType === 'touch') setInput('touch');
    try { btn.setPointerCapture(e.pointerId); } catch (_) {}
    if (btn.dataset.act === 'bonk') {
      aimScreen = null; aimPointerId = null; run.haveAim = false; holdBonk(e.pointerId);
    }
    if (btn.dataset.act === 'dash') dashPointers.add(e.pointerId);
    act(btn.dataset.act);
  });

  window.addEventListener('keydown', function (e) {
    setInput('keys');
    const typing = e.target && e.target.tagName === 'INPUT';
    const menuOpen = !!(panel || MODAL[run.mode]);
    if (menuOpen && e.target && e.target.type === 'range' && ['ArrowLeft', 'ArrowRight'].includes(e.code)) {
      e.preventDefault();
      const t = e.target;
      t.value = String(Math.max(Number(t.min), Math.min(Number(t.max), Number(t.value) + (e.code === 'ArrowRight' ? 1 : -1) * Number(t.step || 1))));
      t.dispatchEvent(new Event('input', { bubbles: true }));
      t.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    if (menuOpen && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
      e.preventDefault();
      const list = modalButtons();
      const dir = e.code === 'ArrowUp' ? 'up' : e.code === 'ArrowDown' ? 'down' : e.code === 'ArrowLeft' ? 'left' : 'right';
      navigateMenu(dir, list);
      return;
    }
    const onControl = e.target && ['BUTTON', 'SUMMARY', 'INPUT'].includes(e.target.tagName);
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code) && !typing) e.preventDefault();
    if (e.code === 'Space' && !typing && !(menuOpen && onControl)) e.preventDefault();
    audio.resume();
    if (menuOpen && onControl && e.code === 'Space') return;
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      if (e.repeat) return;
      // Explicit activation also works for the iOS controller's synthetic keys.
      if (menuOpen && document.activeElement && ['BUTTON', 'SUMMARY', 'INPUT'].includes(document.activeElement.tagName)) {
        e.preventDefault(); document.activeElement.click(); return;
      }
      if (run.mode === 'title') { if (panel) closePanel(); else start(); }
      else if (run.mode === 'dead') retry();
      else if (run.mode === 'pause') { Sim.setPaused(run, false); audio.play('resume'); }
      else if (run.mode === 'victory') Sim.keepGoing(run);
    }
    if (e.code === 'Escape' && panel) { closePanel(); return; }
    if (!held[e.code]) edge[e.code] = true;
    held[e.code] = true;
  });
  window.addEventListener('keyup', function (e) { held[e.code] = false; });

  function releaseAll() {
    for (const k in held) held[k] = false;
    for (const k in edge) edge[k] = false;
    dashPointers.clear();
    bonkPointers.clear();
    bonkHold = false;
    bonkEdge = false;
    aimPointerId = null;
    stick = null;
    stickId = null;
    stickEl.classList.remove('active');
    stickEl.style.cssText = '';
    stickEl.querySelector('span').style.transform = '';
    if (run) {
      for (const k of ['x', 'y', 'bonk', 'bonkPressed', 'boostHeld', 'dash', 'flask', 'wall', 'box', 'honk', 'kart', 'limit']) run.input[k] = 0;
    }
  }

  window.addEventListener('blur', function () {
    releaseAll();
    simAcc = 0;
    if (run && !demo) Sim.setPaused(run, true);
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      releaseAll();
      simAcc = 0;
      audio.suspend();
      if (run && !demo) Sim.setPaused(run, true);
    } else if (!muted) {
      audio.resume();
    }
  });

  function beginStick(e) {
    if (stickId !== null) return;
    e.preventDefault();
    stickId = e.pointerId;
    stick = { x: 0, y: 0, ox: e.clientX, oy: e.clientY };
    if (aimPointerId === null) {
      aimScreen = null;
      run.haveAim = false;
    }
    const rect = canvas.getBoundingClientRect();
    stickEl.style.left = (e.clientX - rect.left) + 'px';
    stickEl.style.top = (e.clientY - rect.top) + 'px';
    stickEl.style.bottom = 'auto';
    stickEl.classList.add('active');
    try { e.target.setPointerCapture(e.pointerId); } catch (_) {}
  }
  document.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'touch') setInput('touch');
    else if (e.pointerType === 'mouse') setInput('keys');
  }, true);
  stickEl.addEventListener('pointerdown', function (e) {
    audio.resume(); setInput('touch'); beginStick(e);
  });
  canvas.addEventListener('pointerdown', function (e) {
    audio.resume();
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    const portrait = view.h > view.w;
    if (e.pointerType === 'touch' && x < rect.width * 0.46 && (!portrait || y > rect.height * 0.6)) {
      beginStick(e); return;
    }
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    holdBonk(e.pointerId);
    if (e.pointerType === 'touch') aimPointerId = e.pointerId;
    aimEvent(e);
  });
  window.addEventListener('pointermove', function (e) {
    if (stick && e.pointerId === stickId) {
      const dx = e.clientX - stick.ox;
      const dy = e.clientY - stick.oy;
      const m = Math.hypot(dx, dy) || 1;
      const k = Math.min(1, m / 48);
      stick.x = (dx / m) * k;
      stick.y = (dy / m) * k;
      stickEl.querySelector('span').style.transform = 'translate(' + (stick.x * 36) + 'px,' + (stick.y * 36) + 'px)';
      return;
    }
    if (e.pointerType === 'touch' && e.pointerId === aimPointerId) {
      aimEvent(e);
      return;
    }
    if (e.target === canvas) {
      if (e.pointerType === 'mouse') setInput('keys');
      aimEvent(e);
    }
  });
  function liftPointer(e) {
    if (e.pointerId === stickId) {
      stickId = null; stick = null; stickEl.classList.remove('active'); stickEl.style.cssText = '';
      stickEl.querySelector('span').style.transform = '';
    }
    if (e.pointerId === aimPointerId) {
      aimPointerId = null;
      if (!bonkEdge) {
        aimScreen = null;
        if (run) run.haveAim = false;
      }
    }
    dashPointers.delete(e.pointerId);
    dropBonk(e.pointerId);
  }
  window.addEventListener('pointerup', liftPointer);
  window.addEventListener('pointercancel', liftPointer);
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  function aimEvent(e) {
    aimScreen = { x: e.clientX, y: e.clientY };
    aimAt(e.clientX, e.clientY);
  }
  function aimAt(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    if (gfx3d) {
      const p = R3.screenToWorld(clientX - rect.left, clientY - rect.top, rect.width, rect.height, 14);
      if (p) { run.aimX = p.x; run.aimY = p.y; run.haveAim = true; }
      return;
    }
    const cam = Render.cameraFor(run, rect.width, rect.height);
    run.aimX = cam.x + (clientX - rect.left) / cam.zoom;
    run.aimY = cam.y + (clientY - rect.top) / cam.zoom;
    run.haveAim = true;
  }

  function start() {
    if (run.mode !== 'title') return;
    audio.resume();
    audio.play('dropin');
    panel = '';
    simAcc = 0;
    // Keys tapped on the menus do not carry into the run.
    for (const code in edge) edge[code] = false;
    run.tier = selectedTier();
    run.perks = meta.deeds;
    Sim.begin(run, selectedHero());
    el.drop.blur();
  }
  function retry() {
    audio.resume();
    audio.play('dropin');
    const stain = run.retired ? loadJSON('bonk-stain-v1') : run.stainDrop;
    freshRun(stain, !!run.clause);
    Sim.begin(run, selectedHero());
  }
  // Drop straight into today's lease with the chosen hero.
  function startDaily() {
    if (run.mode !== 'title') return;
    audio.resume();
    audio.play('dropin');
    panel = '';
    for (const code in edge) edge[code] = false;
    freshRun(null, true);
    Sim.begin(run, selectedHero());
    el.daily.blur();
  }
  function handleDeepLink(route) {
    if (!run) return false;
    const today = Sim.dailyFor(new Date());
    const decision = Sim.routeDeepLink(route, run, today.key, { demo: demo, storeBusy: panel === 'lease' && store.busy });
    if (decision.action === 'start-daily') {
      if (run.mode === 'dead' && !deathShown) {
        deathShown = true;
        showDeath(Sim.ui(run));
      }
      audio.resume();
      audio.play('dropin');
      panel = '';
      releaseAll();
      simAcc = 0;
      for (const code in edge) edge[code] = false;
      freshRun(null, true);
      Sim.begin(run, selectedHero());
      if (el.daily) el.daily.blur();
      return true;
    }
    if (decision.action === 'already-daily') {
      if (decision.pause) {
        releaseAll();
        simAcc = 0;
        Sim.setPaused(run, true);
      }
      toast('Daily lease', 'Already in progress', 'Resume your run to keep playing today\'s daily lease.');
      return false;
    }
    if (decision.action === 'mid-game') {
      if (decision.pause) {
        releaseAll();
        simAcc = 0;
        Sim.setPaused(run, true);
      }
      toast('Daily lease', 'Run in progress', 'Finish this run or quit to title to drop into today\'s daily lease.');
      return false;
    }
    return false;
  }
  function toTitle() {
    // Walking out mid-run still keeps what the run earned.
    const got = run.mode === 'pause' || run.mode === 'victory' ? bankRun() : 0;
    freshRun(loadJSON('bonk-stain-v1'));
    if (got > 0) toast('Receipts', '+' + got + ' banked', 'The workshop holds ' + meta.receipts + '.');
    el.drop.focus();
  }

  el.drop.addEventListener('click', start);
  if (el.daily) {
    el.daily.addEventListener('click', startDaily);
    // Midnight turns the lease over even while the title card sits open.
    let shownDay = Sim.dailyFor(new Date()).key;
    setInterval(function () {
      const key = Sim.dailyFor(new Date()).key;
      if (key !== shownDay && run && run.mode === 'title') { shownDay = key; buildDaily(); }
    }, 20000);
    const explain = function () {
      const c = Sim.dailyFor(new Date()).clause;
      el.perk.textContent = 'Daily lease. ' + c.name + ': ' + c.blurb + ' One island seed for everyone today, on standard terms.';
    };
    el.daily.addEventListener('focus', explain);
    el.daily.addEventListener('mouseenter', explain);
    el.daily.addEventListener('mouseleave', function () { showHeroPerk(Sim.heroOf(selectedHero()), true); });
  }
  ['workshop', 'codex', 'help', 'lease'].forEach(function (name) {
    document.getElementById('open' + name).addEventListener('click', function () { openPanel(name); });
    document.getElementById('close' + name).addEventListener('click', closePanel);
  });
  el.leasebuy.addEventListener('click', function () {
    audio.resume();
    audio.play('ui');
    store.busy = true;
    buildLease();
    postNative({ type: 'store', action: 'buy' });
  });
  el.leaserestore.addEventListener('click', function () {
    audio.resume();
    audio.play('ui');
    store.busy = true;
    buildLease();
    postNative({ type: 'store', action: 'restore' });
  });
  buildLease();
  postNative({ type: 'store', action: 'refresh' });
  el.codextabs.addEventListener('click', function (e) {
    const tab = e.target.closest('button');
    if (!tab) return;
    codexTab = tab.dataset.tab;
    audio.play('ui');
    buildCodex();
  });
  el.retry.addEventListener('click', retry);
  if (el.deadworkshop) {
    el.deadworkshop.addEventListener('click', function () {
      toTitle();
      openPanel('workshop');
    });
  }
  document.getElementById('totitle').addEventListener('click', toTitle);
  el.resume.addEventListener('click', function () { Sim.setPaused(run, false); audio.play('resume'); });
  document.getElementById('quit').addEventListener('click', toTitle);
  el.leave.addEventListener('click', function () { Sim.leaveShop(run); });
  el.keepgoing.addEventListener('click', function () { Sim.keepGoing(run); });
  document.getElementById('cashout').addEventListener('click', function () { Sim.cashOut(run); });
  el.reroll.addEventListener('click', function () {
    audio.resume();
    Sim.rerollCards(run);
  });
  document.getElementById('pausebtn').addEventListener('click', function () {
    audio.resume();
    Sim.setPaused(run, true);
    audio.play('pause');
  });
  el.mute.addEventListener('click', toggleMute);
  if (el.titlemute) el.titlemute.addEventListener('click', toggleMute);

  function bindSetting(id, key, read, previewSfx) {
    const input = document.getElementById(id);
    const isRange = input.type === 'range';
    input.addEventListener('input', function (e) {
      settings[key] = read(e.target);
      if (!isRange) saveJSON('bonk-settings-v1', settings);
      applySettings();
      if (previewSfx) { audio.resume(); audio.play(previewSfx); }
    });
    if (isRange) {
      input.addEventListener('change', function (e) {
        settings[key] = read(e.target);
        saveJSON('bonk-settings-v1', settings);
      });
    }
  }
  bindSetting('vol-music', 'music', function (t) { return Number(t.value); });
  bindSetting('vol-sfx', 'sfx', function (t) { return Number(t.value); }, 'ui');
  bindSetting('opt-shake', 'shake', function (t) { return t.checked; }, 'ui');
  bindSetting('opt-numbers', 'numbers', function (t) { return t.checked; }, 'ui');
  bindSetting('opt-light', 'light', function (t) { return t.checked; }, 'ui');
  bindSetting('opt-3d', 'world3d', function (t) { return t.checked; }, 'ui');

  window.addEventListener('resize', resize);
  if (window.ResizeObserver) new ResizeObserver(resize).observe(el.stage);
  window.addEventListener('error', function (e) {
    if (!demo) return;
    el.test.hidden = false;
    el.test.textContent += (e.message || 'error') + '\n';
  });

  function report() {
    el.test.hidden = false;
    const ui = Sim.ui(run);
    el.test.textContent = [
      'mode ' + run.mode,
      't ' + run.time.toFixed(1),
      'hp ' + Math.round(ui.hp),
      'kills ' + run.stats.kills,
      'lv ' + ui.level,
      'bosses ' + run.stats.bosses,
    ].join(' · ');
  }

  window.__BONK = {
    get run() { return run; },
    start: start,
    retry: retry,
    toTitle: toTitle,
    handleDeepLink: handleDeepLink,
  };

  boot();
})();
