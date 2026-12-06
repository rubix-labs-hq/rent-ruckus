(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BonkSim = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // World is y-down. Angle 0 faces +x. W is input.y = -1 (toward -y).
  // Unwind nested damage effects immediately when a tick ends in terminal death.
  const END_TICK = Symbol('terminal death');
  const WORLD = 2400;
  const TAU = Math.PI * 2;

  const UPGRADES = [
    { id: 'tears', name: 'Extra tears', rarity: 'common', max: 5, desc: 'Fire one more shot each volley.' },
    { id: 'hammer', name: 'Bigger bonk', rarity: 'common', max: 4, desc: 'Your swing reaches farther and hits harder.' },
    { id: 'boots', name: 'Work boots', rarity: 'common', max: 5, desc: 'You move faster. The invoice follows.' },
    { id: 'shells', name: 'Orbit washers', rarity: 'common', max: 4, desc: 'Washers orbit you and smack whatever they touch.' },
    { id: 'leech', name: 'Lifesteal sandwich', rarity: 'common', max: 3, desc: 'Bonks give a little health back.' },
    { id: 'magnet', name: 'Coin radar', rarity: 'common', max: 3, desc: 'Loose loot walks toward you.' },
    { id: 'burn', name: 'Flower juice', rarity: 'rare', max: 3, desc: 'Shots leave a burn.' },
    { id: 'chain', name: 'Plug lightning', rarity: 'rare', max: 3, desc: 'Hits jump to a nearby toy.' },
    { id: 'dash', name: 'Meaner dash', rarity: 'rare', max: 3, desc: 'Dash returns faster and hurts on the way through.' },
    { id: 'flask', name: 'Another flask', rarity: 'rare', max: 3, desc: 'Carry one more sip of the good soup.' },
    { id: 'shield', name: 'Recharging shield', rarity: 'rare', max: 4, desc: 'A blue bar refills after you stop getting hit.' },
    { id: 'walls', name: 'Better bricks', rarity: 'common', max: 3, desc: 'More walls, and they stay up longer.' },
    { id: 'honk', name: 'Louder goose', rarity: 'common', max: 3, desc: 'The goose stuns longer and comes back sooner.' },
    { id: 'shout', name: 'Pocket shout', rarity: 'rare', max: 3, desc: 'Every few seconds you yell and the room moves.' },
    { id: 'bowl', name: 'League night', rarity: 'rare', max: 2, desc: 'You roll a heavy ball the way you are facing.' },
    { id: 'bomb', name: 'Round bomb', rarity: 'rare', max: 3, desc: 'A bomb drops at your feet on a timer.' },
    { id: 'furniture', name: 'Falling furniture', rarity: 'rare', max: 3, desc: 'A heavy cabinet occasionally solves an enemy.' },
    { id: 'pal', name: 'Union badge', rarity: 'rare', max: 4, desc: 'Beaten toys sometimes join your side.' },
    { id: 'box', name: 'Company-issue box', rarity: 'rare', max: 2, desc: 'Leaving the box plants a decoy.' },
    { id: 'golden', name: 'Antique gun', rarity: 'legendary', max: 3, desc: 'Every few shots, one bullet settles it.' },
    { id: 'glory', name: 'Overtime pay', rarity: 'legendary', max: 1, desc: 'A bonk finishes anything almost dead, and feeds you.' },
    { id: 'flush', name: 'Royal flush', rarity: 'legendary', max: 3, desc: 'Every fifth kill pops the pile around it.' },
    { id: 'gunship', name: 'Friendly sky lawyer', rarity: 'legendary', max: 2, desc: 'The sky files a complaint on a small area.' },
    { id: 'scrap', name: 'Scrap magnet', rarity: 'legendary', max: 3, desc: 'Bells stick. You become the problem.' },
    { id: 'chaos', name: 'Wanted poster', rarity: 'legendary', max: 2, desc: 'Stars pay extra bells. Cops take that personally.' },
    { id: 'mercy', name: 'Spare key', rarity: 'legendary', max: 1, desc: 'Honk can spare a weak toy for a pile of experience.' },
    { id: 'ice', name: 'Debt collector', rarity: 'legendary', max: 1, desc: 'A bolt hunts the strongest thing in the room. Sometimes that is you.' },
    { id: 'crit', name: 'Sharp elbows', rarity: 'common', max: 4, desc: 'More of your hits land twice as hard.' },
    { id: 'regen', name: 'Tea break', rarity: 'common', max: 3, desc: 'Go four seconds unhurt and you start to mend.' },
    { id: 'thorns', name: 'Welcome mat', rarity: 'rare', max: 3, desc: 'Anything that touches you regrets the visit.' },
    { id: 'greed', name: 'Loose floorboard', rarity: 'rare', max: 3, desc: 'Toys and crates cough up more bells.' },
  ];

  // An evolution shows up once `base` is maxed and `with` is owned.
  const EVOLUTIONS = [
    { id: 'brim', name: 'Final notice', base: 'tears', with: 'burn', desc: 'Tears become one long beam of bad news.' },
    { id: 'redshell', name: 'Hot washer storm', base: 'shells', with: 'chain', desc: 'Six hot washers. They pass the shock along.' },
    { id: 'quake', name: 'Hammer time', base: 'hammer', with: 'glory', desc: 'Every third bonk shakes the whole block.' },
    { id: 'friction', name: 'Friction notice', base: 'dash', with: 'boots', desc: 'Dash comes back at once and leaves fire behind.' },
    { id: 'lineclear', name: 'Office clearance', base: 'furniture', with: 'bomb', desc: 'A row of cabinets clears the office.' },
    { id: 'dex', name: 'Union membership', base: 'pal', with: 'magnet', desc: 'Twice the pals. They join more often and hit harder.' },
    { id: 'crier', name: 'Town crier', base: 'shout', with: 'honk', desc: 'The shout rings out in every direction and leaves the room stunned.' },
    { id: 'deposit', name: 'Security deposit', base: 'shield', with: 'thorns', desc: 'A broken shield goes off like a bank vault. It recharges sooner, too.' },
  ];

  // What the results screen calls each source of damage.
  const SOURCES = {
    bonk: 'Bonk', tears: 'Tears', golden: 'Antique gun', brim: 'Final notice', shells: 'Orbit washers',
    goose: 'Goose', dash: 'Dash', limit: 'Limit break', shout: 'Pocket shout', crier: 'Town crier',
    furniture: 'Falling furniture', row: 'Office clearance', ship: 'Sky lawyer', bowl: 'League night',
    bomb: 'Round bomb', quake: 'Hammer time', trail: 'Friction notice', ice: 'Debt collector',
    pal: 'Pals', burn: 'Flower juice', chain: 'Plug lightning', kart: 'Kart', scrap: 'Scrap magnet',
    flush: 'Royal flush', inhale: 'Inhale', thorns: 'Welcome mat', deposit: 'Security deposit',
    meeting: 'Inspection', keg: 'Powder kegs', other: 'Odds and ends',
  };

  // Permanent workshop upgrades, bought with receipts between runs.
  const DEEDS = [
    { id: 'hp', icon: 'deed-hp', name: 'Thicker soles', desc: 'Six more max health per rank.', costs: [4, 7, 11, 16, 22] },
    { id: 'dmg', icon: 'deed-dmg', name: 'Old grudge', desc: 'Three percent more damage per rank.', costs: [5, 8, 12, 17, 24] },
    { id: 'bells', icon: 'deed-bells', name: 'Tip jar', desc: 'Eight percent more bells per rank.', costs: [3, 6, 10, 15] },
    { id: 'xp', icon: 'deed-xp', name: 'Night classes', desc: 'Six percent more experience per rank.', costs: [4, 7, 11, 16] },
    { id: 'magnet', icon: 'deed-magnet', name: 'Long arms', desc: 'Loot comes to you from farther off.', costs: [3, 6, 10] },
    { id: 'reroll', icon: 'deed-reroll', name: 'Spare ticket', desc: 'One more reroll every run.', costs: [8, 18] },
    { id: 'flask', icon: 'deed-flask', name: 'Deeper flask', desc: 'Start with one more sip.', costs: [14] },
    { id: 'head', icon: 'deed-head', name: 'Head start', desc: 'Land with a toy already picked.', costs: [20] },
    { id: 'revive', icon: 'deed-revive', name: 'Second opinion', desc: 'Every hero carries one more spare life.', costs: [40] },
  ];

  // Lease terms. Harder leases pay more receipts.
  const TIERS = [
    { id: 'std', name: 'Standard lease', blurb: 'The island as advertised.', hp: 1, dmg: 1, pace: 1, pay: 1, unlock: null },
    { id: 'hike', name: 'Rent hike', blurb: 'Tougher toys, harder hits, half again the receipts.', hp: 1.4, dmg: 1.3, pace: 1.07, pay: 1.5, unlock: 'dinner' },
    { id: 'final', name: 'Final demand', blurb: 'Everything is overdue. Double receipts and change.', hp: 1.9, dmg: 1.6, pace: 1.14, pay: 2.25, unlock: 'hike' },
  ];

  // The daily lease: one island seed and one clause per calendar day. A clause
  // bends a few numbers; every field defaults to 1 (or the normal timing).
  const CLAUSES = [
    { id: 'boom', name: 'Boom market', blurb: 'Bells pay double. Toys hit a quarter harder.', bells: 2, dmg: 1.25 },
    { id: 'glass', name: 'Glass tenancy', blurb: 'You hit half again as hard. So does everything else.', out: 1.5, dmg: 1.5 },
    { id: 'premium', name: 'Premium tenants', blurb: 'Elites move in after one minute, twice as often. Receipts pay half again.', eliteAt: 60, eliteX: 2, pay: 1.5 },
    { id: 'rush', name: 'Rush hour', blurb: 'Everything moves a tenth faster. Experience pays half again.', pace: 1.1, xp: 1.5 },
    { id: 'flimsy', name: 'Flimsy fixtures', blurb: 'Toys have a third less health, and a third more of them arrive.', hp: 0.67, spawn: 1.33 },
    { id: 'audit', name: 'Surprise audit', blurb: 'Bosses come twice as fast. Receipts pay half again.', boss: 0.5, pay: 1.5 },
  ];
  const NO_CLAUSE = { id: '', name: '', blurb: '' };

  function clauseOf(run) {
    return run.clause || NO_CLAUSE;
  }
  function cl(run, key) {
    const v = clauseOf(run)[key];
    return typeof v === 'number' ? v : 1;
  }

  // Local calendar day -> the same lease for everyone on that day.
  function dailyFor(date) {
    const d = date || new Date();
    const y = d.getFullYear(); const m = d.getMonth(); const day = d.getDate();
    const n = Math.floor(Date.UTC(y, m, day) / 86400000);
    let h = (n * 2654435761) >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
    h = (h ^ (h >>> 16)) >>> 0;
    const pad = function (v) { return (v < 10 ? '0' : '') + v; };
    return {
      key: y + '-' + pad(m + 1) + '-' + pad(day),
      day: n,
      seed: h || 1,
      clause: CLAUSES[((n % CLAUSES.length) + CLAUSES.length) % CLAUSES.length],
    };
  }

  function dayBefore(key) {
    const parts = key.split('-').map(Number);
    return dailyFor(new Date(parts[0], parts[1] - 1, parts[2] - 1)).key;
  }

  function beats(a, b) {
    return !b || a.dinners > b.dinners || (a.dinners === b.dinners && a.time > b.time);
  }

  // Record a finished daily run in `save` against `day`, the day it started, so a
  // run that crosses midnight still counts. `today` is the real date now. A saved
  // day after today came from a clock that was wrong; it is dropped, not kept, or
  // it would block every daily result until that date. Returns true for a new best.
  function recordDaily(save, day, today, score) {
    if (!day) return false;
    if (save.key > today) { save.key = ''; save.best = null; save.tries = 0; }
    if (save.last > today) { save.last = ''; save.streak = 0; }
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
    return beat;
  }

  // The saved career: trophies, chosen hero and tier, receipts, workshop deeds and
  // the collection. Anything malformed falls back to an empty field.
  function cleanMeta(m) {
    if (!m || typeof m !== 'object' || Array.isArray(m)) m = {};
    const bag = function (v) { return v && typeof v === 'object' && !Array.isArray(v) ? Object.assign({}, v) : {}; };
    return {
      ach: bag(m.ach), hero: typeof m.hero === 'string' && m.hero ? m.hero : 'plumber', runs: m.runs | 0,
      deeds: bag(m.deeds), receipts: Math.max(0, m.receipts | 0), tier: m.tier | 0,
      seen: bag(m.seen), kills: bag(m.kills),
    };
  }

  // Copy `from` into `into` in place, so code holding `into` or its bags sees the change.
  function adoptMeta(into, from) {
    for (const k in from) {
      const v = from[k];
      if (v && typeof v === 'object' && into[k] && typeof into[k] === 'object') {
        for (const old in into[k]) delete into[k][old];
        Object.assign(into[k], v);
      } else {
        into[k] = v;
      }
    }
    return into;
  }

  // Keeps the in-memory career in step with saved storage. Every change re-reads the
  // save first, so a second tab (or anything else that wrote it) is not overwritten
  // by an older copy. If storage cannot be read or written, the in-memory copy still
  // holds this session's progress: changes not yet written are replayed on top of
  // any newer save before it is adopted. Changes must be safe to run again.
  // io: { read() -> text|null, write(text) -> bool, parse(text) }.
  function createMetaStore(io) {
    const parse = function (text) {
      try { return io.parse(text); } catch (e) { return null; }
    };
    const readText = function () {
      try { const t = io.read(); return typeof t === 'string' ? t : null; } catch (e) { return null; }
    };
    let seen = readText();
    const meta = cleanMeta(seen === null ? null : parse(seen));
    let pending = [];
    function refresh() {
      const text = readText();
      if (text === null || text === seen) return;
      const saved = parse(text);
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
        const next = cleanMeta(saved);
        // A replayed change that is refused now (it returns false) is dropped for good.
        pending = pending.filter(function (change) { return change(next) !== false; });
        adoptMeta(meta, next);
      }
      seen = text;
    }
    function save() {
      const text = JSON.stringify(meta);
      let ok = false;
      try { ok = io.write(text) !== false; } catch (e) { ok = false; }
      if (ok) {
        seen = text;
        pending = [];
      }
      return ok;
    }
    // Run `change(meta)` on the latest saved career, then save it. Returns what `change`
    // returns. A change that returns false made no change: it is not saved or replayed,
    // so a refused purchase never turns into a deferred one.
    function update(change) {
      refresh();
      const out = change(meta);
      if (out === false) return out;
      pending.push(change);
      save();
      return out;
    }
    return { meta: meta, refresh: refresh, update: update };
  }

  // Buy the next rank of `deed` in `meta` if the player was shown rank `shown` and
  // can pay for it. A rank changed elsewhere (another tab) refuses the sale, so a
  // click never spends more than the price on the button. Returns true if bought.
  function buyDeed(meta, deed, shown) {
    const now = Math.min(Math.max(0, meta.deeds[deed.id] | 0), deed.costs.length);
    if (now !== shown || now >= deed.costs.length || meta.receipts < deed.costs[now]) return false;
    meta.receipts -= deed.costs[now];
    meta.deeds[deed.id] = now + 1;
    return true;
  }

  // What one run has paid into the career so far. A run banks as it goes, not only
  // at the end, so a page that is closed, killed in the background or reloaded after
  // a crash still keeps what the run earned. take(run) returns a career change
  // holding only what is new since the last take, or null when there is nothing new.
  // The change carries fixed numbers, so the meta store can replay it on a newer save.
  function createRunBank() {
    let receipts = 0;
    const kills = {};
    const seen = {};
    function take(run) {
      const got = Math.max(0, receiptsFor(run) | 0);
      const add = { receipts: Math.max(0, got - receipts), kills: {}, seen: [] };
      let any = add.receipts > 0;
      const by = run.stats.killsBy || {};
      for (const kind in by) {
        const n = (by[kind] | 0) - (kills[kind] | 0);
        if (n > 0) { add.kills[kind] = n; any = true; }
      }
      const up = run.player.up || {};
      for (const id in up) {
        if (up[id] && !seen[id]) { add.seen.push(id); any = true; }
      }
      if (!any) return null;
      receipts += add.receipts;
      for (const kind in add.kills) kills[kind] = (kills[kind] | 0) + add.kills[kind];
      for (let i = 0; i < add.seen.length; i++) seen[add.seen[i]] = true;
      return function (m) {
        m.receipts += add.receipts;
        for (const kind in add.kills) m.kills[kind] = (m.kills[kind] | 0) + add.kills[kind];
        for (let i = 0; i < add.seen.length; i++) m.seen[add.seen[i]] = (m.seen[add.seen[i]] | 0) + 1;
      };
    }
    return { take: take, receipts: function () { return receipts; } };
  }

  const HEROES = [
    { id: 'plumber', name: 'Pipehand', hp: 100, speed: 1, start: {}, blurb: 'Hard hat, crowbar, no plan.', perk: 'Carries a spare life. The first death is only a rumor.', unlock: null },
    { id: 'blur', name: 'Scrap Runner', hp: 80, speed: 1.16, start: { boots: 1 }, blurb: 'Too fast to pay rent.', perk: 'Loose change: holding 10 or more bells, a hit scatters bells instead of blood.', unlock: 'boss1' },
    { id: 'puff', name: 'Gutter Goblin', hp: 90, speed: 1, start: {}, blurb: 'Eats problems whole.', perk: 'Honk inhales weak toys and heals you. Lava only tickles.', unlock: 'survive5' },
    { id: 'intern', name: 'Overtime Intern', hp: 130, speed: 0.92, start: { glory: 1, tears: 1 }, blurb: 'Clocked in. Paid in dents.', perk: 'Finishes weak toys with a bonk. Kills top up a small shield.', unlock: 'dinner' },
  ];

  const ACHIEVEMENTS = [
    { id: 'first', name: 'First bonk', desc: 'Bonk a toy.' },
    { id: 'boss1', name: 'Regicide', desc: 'Dethrone Baron Brick.' },
    { id: 'boss2', name: 'Audit complete', desc: 'Beat the auditor.' },
    { id: 'survive5', name: 'Tenant', desc: 'Survive five minutes in one run.' },
    { id: 'dinner', name: 'Rent holiday', desc: 'Beat the landlord.' },
    { id: 'sump', name: 'Dry cellar', desc: 'Shut down the Sump Pump.' },
    { id: 'perfect25', name: 'Narrow margins', desc: 'Land 25 perfect dodges in one run.' },
    { id: 'combo50', name: 'Godlike', desc: 'Reach a 50 combo.' },
    { id: 'evolve', name: 'It evolved', desc: 'Evolve a toy.' },
    { id: 'note', name: 'Debt free, briefly', desc: 'Pay off a whole note.' },
    { id: 'train', name: 'Conductor', desc: 'Ride the train.' },
    { id: 'kart', name: 'Road rage', desc: 'Ram 10 toys with the kart in one run.' },
    { id: 'stars', name: 'Most wanted', desc: 'Reach five stars.' },
    { id: 'shop', name: 'Valued customer', desc: 'Spend 150 bells at the merchant in one run.' },
    { id: 'stain', name: 'Lost property', desc: 'Get your lost property back.' },
    { id: 'spare', name: 'Mercy', desc: 'Spare a toy.' },
    { id: 'level15', name: 'Overleveled', desc: 'Reach level 15.' },
    { id: 'oneup', name: 'Extra life', desc: 'Spend a spare life.' },
    { id: 'flawless', name: 'Not a scratch', desc: 'Beat a boss without losing health to it.' },
    { id: 'kills500', name: 'Pest control', desc: 'Bonk 500 toys in one run.' },
    { id: 'hike', name: 'Sitting tenant', desc: 'Beat the landlord on a Rent hike lease.' },
    { id: 'final', name: 'Paid in full', desc: 'Beat the landlord on a Final demand lease.' },
  ];

  const WARES = [
    { id: 'soup', name: 'Good soup', desc: 'Heal half your health.', cost: 30 },
    { id: 'sip', name: 'Refill a sip', desc: 'One flask charge back.', cost: 24 },
    { id: 'heart', name: 'Lunch allowance', desc: 'Fifteen more max health, filled.', cost: 70 },
    { id: 'toy', name: 'Mystery toy', desc: 'Pick a toy right now.', cost: 55 },
    { id: 'reroll', name: 'Reroll ticket', desc: 'Reroll one hand of toy cards.', cost: 18 },
    { id: 'juice', name: 'Limit juice', desc: 'Half a limit meter.', cost: 34 },
    { id: 'bribe', name: 'Bribe', desc: 'The cops forget your face.', cost: 16 },
    { id: 'whetstone', name: 'Whetstone', desc: 'Six percent more damage, all run.', cost: 60 },
  ];

  const MERCHANT = { x: 1620, y: 2010 };

  const KINDS = {
    brickling: { hp: 30, r: 16, speed: 78, touch: 6, xp: 4, bells: 2, name: 'Brickling' },
    boo: { hp: 42, r: 15, speed: 138, touch: 8, xp: 7, bells: 3, name: 'Drifter' },
    slime: { hp: 58, r: 18, speed: 70, touch: 7, xp: 6, bells: 3, name: 'Slime' },
    slimelet: { hp: 18, r: 11, speed: 96, touch: 4, xp: 2, bells: 1, name: 'Slimelet' },
    crew: { hp: 48, r: 15, speed: 98, touch: 9, xp: 6, bells: 3, name: 'Clerk' },
    powderkeg: { hp: 34, r: 16, speed: 72, touch: 0, xp: 7, bells: 3, name: 'Powder Keg' },
    bandit: { hp: 28, r: 15, speed: 62, touch: 4, xp: 6, bells: 2, name: 'Bandit' },
    bean: { hp: 110, r: 22, speed: 56, touch: 8, xp: 11, bells: 5, name: 'Bean' },
    cop: { hp: 44, r: 15, speed: 112, touch: 5, xp: 5, bells: 4, name: 'Cop' },
    pest: { hp: 12, r: 10, speed: 150, touch: 4, xp: 2, bells: 1, name: 'Paper Pest' },
    meter: { hp: 78, r: 16, speed: 0, touch: 0, xp: 9, bells: 8, name: 'Meter' },
    bailiff: { hp: 96, r: 18, speed: 66, touch: 10, xp: 10, bells: 6, name: 'Bailiff' },
    wader: { hp: 62, r: 17, speed: 85, touch: 0, xp: 9, bells: 5, name: 'Basement Wader' },
    sump: { hp: 740, r: 35, speed: 0, touch: 9, xp: 100, bells: 80, name: 'The Sump Pump' },
    boss1: { hp: 920, r: 44, speed: 64, touch: 14, xp: 70, bells: 28, name: 'Baron Brick' },
    boss2: { hp: 1480, r: 26, speed: 100, touch: 12, xp: 90, bells: 36, name: 'The Auditor' },
    boss3: { hp: 2100, r: 36, speed: 78, touch: 14, xp: 120, bells: 48, name: 'The Landlord' },
  };

  const PROPS = [
    { kind: 'tree', x: 480, y: 1180, r: 26 },
    { kind: 'tree', x: 700, y: 1040, r: 30 },
    { kind: 'tree', x: 880, y: 1340, r: 24 },
    { kind: 'tree', x: 340, y: 1380, r: 28 },
    { kind: 'tree', x: 560, y: 1560, r: 22 },
    { kind: 'tree', x: 1040, y: 1500, r: 26 },
    { kind: 'block', x: 620, y: 1700, hw: 34, hh: 34 },
    { kind: 'block', x: 840, y: 1880, hw: 34, hh: 34 },
    { kind: 'block', x: 430, y: 1820, hw: 34, hh: 34 },
    { kind: 'block', x: 1080, y: 1760, hw: 34, hh: 34 },
    { kind: 'block', x: 1280, y: 620, hw: 34, hh: 34 },
    { kind: 'house', x: 1520, y: 1700, hw: 78, hh: 50 },
    { kind: 'house', x: 2140, y: 1760, hw: 84, hh: 48 },
    { kind: 'house', x: 1680, y: 2220, hw: 70, hh: 44 },
    { kind: 'bonfire', x: 1900, y: 1960, r: 20 },
    { kind: 'pipe', x: 320, y: 2040, dest: 1 },
    { kind: 'pipe', x: 280, y: 280, dest: 0 },
    { kind: 'kart', x: 2080, y: 2080 },
    { kind: 'sign', x: 1720, y: 1880 },
    { kind: 'merchant', x: MERCHANT.x, y: MERCHANT.y, r: 18 },
  ];

  // Reed beds are soft cover. They never block wheels, feet or a chute.
  const REEDS = [
    { x: 215, y: 1630, r: 56 }, { x: 735, y: 1605, r: 50 },
    { x: 550, y: 1895, r: 60 }, { x: 145, y: 2150, r: 54 },
    { x: 765, y: 2110, r: 64 }, { x: 450, y: 2260, r: 58 },
  ];
  const AFFIXES = ['armored', 'hasty', 'splitting', 'volatile', 'vampiric'];

  const LAVA_PADS = [
    { x: 1680, y: 280, r: 78 },
    { x: 1980, y: 520, r: 92 },
    { x: 2240, y: 240, r: 70 },
    { x: 1760, y: 720, r: 64 },
  ];

  const TUTORIAL_DWELL = 2; // Seconds of visible play per hint.
  const HINTS = [
    'WASD moves. The mouse aims. Click bonks.',
    'Space dashes through a hiss.',
    'E drinks the flask. Q drops a wall. R sends the goose.',
    'Stand still on the campfire, down-right, to deal with the landlord.',
    'The hooded merchant by the houses sells soup for bells. Stand still to shop.',
  ];

  const EPITAPHS = {
    wader: 'The basement came up to meet you.',
    sump: 'Filed under water damage.',
    volatile: 'You stood on the last spark.',
    tape: 'Tied up in red tape.',
    notice: 'Served. In person. At speed.',
    brickling: 'A brickling finished the argument.',
    crew: 'A clerk filed the incident report.',
    powderkeg: 'A powderkeg had the last hiss.',
    bandit: 'An arrow closed your case.',
    bean: 'A bean shoved you into next week.',
    cop: 'The warrant was upgraded to fatal.',
    boss1: 'Baron Brick sat on you.',
    boss2: 'The auditor was, in fact, the auditor.',
    boss3: 'The landlord collected, with interest.',
    train: 'You argued with a train.',
    storm: 'The property line moved. You did not.',
    lava: 'The floor was lava. It won.',
    shell: 'A debt collector remembered your name.',
    dragon: 'A dragon did your taxes.',
    zone: 'You stood in the painted circle.',
    boo: 'You looked away. That was the whole trick.',
    slime: 'A slime approached. It meant it.',
    slimelet: 'Death by a small blue drop.',
    pest: 'Death by a thousand paper cuts.',
    meter: 'Your time expired.',
    bailiff: 'The bailiff served you personally.',
  };

  const PHASE_MARKS = { boss1: [0.5], boss2: [0.45], boss3: [0.66, 0.33], sump: [0.5] };
  const BOSS_TITLE = {
    sump: 'Keeper of the high-water mark',
    boss1: 'Load-bearing royalty',
    boss2: 'Here about the discrepancies',
    boss3: 'Owner of the storm',
  };

  // What the collection screen says about each toy.
  const LORE = {
    wader: 'Follow the ripples. Step out of the splash and bonk the boots.',
    sump: 'Dash across its flood rings. The dial winds up before the jets turn.',
    brickling: 'Walks at you. That is the whole plan.',
    crew: 'Refiles itself next to you when you are not looking.',
    powderkeg: 'Hisses, then makes it everyone\'s problem.',
    bandit: 'Keeps its distance and its arrows coming.',
    bean: 'Winds up, then shoves. Step out of the wind-up.',
    slime: 'Splits in two when bonked. Both halves hold a grudge.',
    slimelet: 'Half a slime, twice the hurry.',
    boo: 'Freezes while you face it. Creeps when you do not.',
    cop: 'Shows up when you have stars. Leaves when you do not.',
    pest: 'Arrives by the ream. One bonk each.',
    meter: 'Stays put and charges by the second, in four directions.',
    bailiff: 'Shots bounce off the shield. Bonk it, or get behind it.',
    boss1: 'Sits where it likes. Leaps where you were.',
    boss2: 'Dashes in threes, lays red tape and calls meetings.',
    boss3: 'Owns the storm, the note and, on paper, you.',
  };

  const BOSS_BANNER = {
    sump: 'The cellar drain coughs twice.',
    boss1: 'Baron Brick sat down in the toy box.',
    boss2: 'The auditor has entered the chat.',
    boss3: 'The landlord would like a word.',
  };

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function rand() {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function clamp(v, a, b) {
    return v < a ? a : v > b ? b : v;
  }

  function biomeAt(x, y) {
    if (x > 1500 && y < 980) return 'lava';
    if (x < 860 && y < 860) return 'ice';
    if (x > 1380 && y > 1480) return 'village';
    if (x < 900 && y > 1500) return 'marsh';
    return 'grass';
  }

  function inReeds(x, y) {
    if (biomeAt(x, y) !== 'marsh') return false;
    return REEDS.some(function (bed) {
      const dx = x - bed.x, dy = y - bed.y;
      return dx * dx + dy * dy <= bed.r * bed.r;
    });
  }

  function onLavaPad(x, y) {
    for (let i = 0; i < LAVA_PADS.length; i++) {
      const p = LAVA_PADS[i];
      const dx = x - p.x;
      const dy = y - p.y;
      if (dx * dx + dy * dy < p.r * p.r) return true;
    }
    return false;
  }

  function freshStats() {
    return {
      kills: 0, bonks: 0, earned: 0, paid: 0, bosses: 0, dinners: 0, dashed: 0, rested: 0,
      spent: 0, rams: 0, evolved: 0, bestCombo: 0, shopped: 0,
      perfectDodges: 0, crits: 0, taken: 0, dealt: 0, dmg: {}, killsBy: {},
    };
  }

  function tierOf(run) {
    return TIERS[run.tier] || TIERS[0];
  }

  // 0 in daylight, 1 at night. One full day lasts five minutes.
  function nightAt(time) {
    const t = ((time % 300) + 300) % 300;
    const ease = function (v) { v = clamp(v, 0, 1); return v * v * (3 - 2 * v); };
    if (t < 70) return 0;
    if (t < 110) return ease((t - 70) / 40);
    if (t < 205) return 1;
    if (t < 245) return 1 - ease((t - 205) / 40);
    return 0;
  }

  // Receipts are the workshop currency. They are counted once, when a run ends.
  function receiptsFor(run) {
    const s = run.stats;
    const base = Math.floor(run.time / 45) + s.bosses * 3 + s.dinners * 8 + Math.floor(s.kills / 50);
    return Math.max(0, Math.round(base * tierOf(run).pay * cl(run, 'pay')));
  }

  function heroOf(id) {
    for (let i = 0; i < HEROES.length; i++) if (HEROES[i].id === id) return HEROES[i];
    return HEROES[0];
  }

  function freshClocks() {
    return { spawn: 0.45, boss: 70, train: 36, supply: 16, meeting: 48 };
  }

  function clauseClocks(run) {
    const c = freshClocks();
    c.boss *= cl(run, 'boss');
    return c;
  }

  function makePlayer(heroId) {
    const hero = heroOf(heroId);
    const shieldBase = hero.id === 'intern' ? 20 : 0;
    return {
      hero: hero.id,
      speedMul: hero.speed,
      oneUp: hero.id === 'plumber' ? 1 : 0,
      rerolls: 1,
      bonkN: 0, swingStep: 0, swingArc: null, chainIdle: 0,
      x: 1200,
      y: 1200,
      vx: 0,
      vy: 0,
      r: 16,
      facing: -Math.PI / 2,
      hp: hero.hp,
      hpMax: hero.hp,
      shield: shieldBase,
      shieldMax: shieldBase,
      shieldBase: shieldBase,
      shieldDelay: 0,
      estus: 3,
      estusMax: 3,
      bells: 0,
      earned: 0,
      xp: 0,
      xpNeed: 26,
      level: 1,
      dmgBonus: 0,
      up: {},
      cd: { shot: 0.2, bonk: 0, dash: 0, flask: 0, honk: 0, shout: 2, furniture: 3, gunship: 6, bowl: 2, bomb: 2, shell: 8 },
      wallCharges: 2,
      wallRegen: 7.2,
      iframes: 0,
      dashT: 0, perfectT: 0, dodgeBuffT: 0, inReeds: false,
      dashX: 1,
      dashY: 0,
      dashHit: {},
      boxT: 0,
      ult: 0,
      mushroomT: 0,
      hitFlash: 0,
      swing: 0,
      riding: false,
      lastHit: null,
      shotN: 0,
      combo: 0,
      comboT: 0,
      stars: 0,
      starT: 0,
      insideT: 0,
      outside: false,
      stormTick: 0.4,
      lavaT: 0.3,
      superT: 0,
      boost: 0,
      drifting: false, kartHeading: 0,
      surge: 0,
      flushK: 0,
      sinceHit: 0,
      regenAcc: 0,
      depositCd: 0,
      bellBonus: 0,
      xpBonus: 0,
      magnetBonus: 0,
      face: 1,
    };
  }

  function createRun(opts) {
    opts = opts || {};
    const seed = (opts.seed == null ? Date.now() : opts.seed) >>> 0;
    const hero = heroOf(opts.hero).id;
    const run = {
      seed: seed,
      rng: mulberry32(seed || 1),
      cosRng: mulberry32(seed ^ 0xa82f90b1),
      mode: opts.start === 'play' ? 'play' : 'title',
      hero: hero,
      known: Object.assign({}, opts.known || {}),
      perks: Object.assign({}, opts.perks || {}),
      tier: opts.clause ? 0 : clamp(opts.tier | 0, 0, TIERS.length - 1),
      clause: opts.clause ? (CLAUSES.find(function (c) { return c.id === opts.clause; }) || null) : null,
      daily: opts.clause ? String(opts.daily || '') : '',
      unlocked: [],
      time: 0,
      hitstop: 0, timeScale: 1, slowT: 0,
      get combo() { return 1 + Math.min(10, Math.max(0, this.player.combo - 1)) / 10; },
      get comboT() { return Math.max(0, this.player.comboT); },
      sumpAwake: false, sumpBeaten: false, sumpReward: false, wasInMarsh: false,
      shake: 0,
      dropT: 0,
      busX: 180,
      player: null,
      enemies: [],
      allies: [],
      projectiles: [],
      pickups: [],
      zones: [],
      walls: [],
      particles: [],
      floats: [],
      bolts: [],
      beams: [],
      impacts: [],
      props: PROPS.map(function (p) { return Object.assign({ bounce: 0, cd: 0 }, p); }),
      goose: null,
      decoy: null,
      train: null,
      supply: null,
      meeting: null,
      storm: { x: 1500, y: 1550, r: 1400 },
      note: 80,
      noteBase: 80,
      cards: null,
      banner: null,
      feed: [],
      tutorial: 0,
      tutorialDwell: 0,
      sfx: [],
      sfxAt: [],
      fx: [],
      cine: null,
      stats: freshStats(),
      nextId: 1,
      bossRoster: 0,
      clocks: freshClocks(),
      channel: 0,
      fireRest: 0,
      pipeCd: 0,
      nearFire: false,
      copCd: 1,
      buffered: { bonk: null, dash: null }, bonkHeld: false,
      input: { x: 0, y: 0, bonk: false, bonkPressed: false, dash: false, flask: false, wall: false, box: false, honk: false, kart: false, limit: false, boostHeld: false },
      aimX: 1200,
      aimY: 1000,
      haveAim: false,
      limitT: 0,
      limitTick: 0,
      ultPing: false,
      shoutFlash: 0,
      shellAng: 0,
      orbit: 0,
      stainDrop: null,
      stainCleared: false,
      justDied: false,
      bossGrace: 0,
      reduced: !!opts.reduced,
      noNumbers: !!opts.noNumbers,
      pausedFrom: null,
      cardsFrom: null,
      shop: null,
      shopT: 0,
      shopLock: false,
      nearShop: false,
      victoryT: 0,
      retired: false,
      inhaleFx: 0,
    };
    setupPlayer(run);
    const kart = run.props.find(function (p) { return p.kind === 'kart'; });
    run.kart = { x: kart.x, y: kart.y, angle: -0.4 };
    // Lost property comes from a save file. Take it only if every field is a sane number.
    const stain = opts.stain;
    if (stain && typeof stain.bells === 'number' && stain.bells > 0 && stain.bells < 1e6 &&
        typeof stain.x === 'number' && typeof stain.y === 'number' &&
        stain.x >= 0 && stain.x <= WORLD && stain.y >= 0 && stain.y <= WORLD) {
      run.pickups.push({
        x: stain.x, y: stain.y, vx: 0, vy: 0,
        kind: 'stain', value: Math.floor(stain.bells), r: 12, life: 99999, alive: true,
      });
    }
    if (run.mode === 'title') seedTitle(run);
    else restock(run);
    return run;
  }

  function setupPlayer(run) {
    const p = makePlayer(run.hero);
    run.player = p;
    const start = heroOf(run.hero).start;
    for (const id in start) {
      for (let n = 0; n < start[id]; n++) gainUpgrade(run, id);
    }
    const perk = function (id) {
      const deed = deedOf(id);
      return deed ? clamp(run.perks[id] | 0, 0, deed.costs.length) : 0;
    };
    p.hpMax += perk('hp') * 6;
    p.hp = p.hpMax;
    p.dmgBonus += perk('dmg') * 0.03;
    p.bellBonus = perk('bells') * 0.08;
    p.xpBonus = perk('xp') * 0.06;
    p.magnetBonus = perk('magnet') * 26;
    p.rerolls += perk('reroll');
    p.estusMax += perk('flask');
    p.estus = p.estusMax;
    p.oneUp += perk('revive');
    if (perk('head')) p.xp = p.xpNeed;
  }

  function deedOf(id) {
    for (let i = 0; i < DEEDS.length; i++) if (DEEDS[i].id === id) return DEEDS[i];
    return null;
  }

  function seedTitle(run) {
    const spots = [
      ['brickling', 980, 1080], ['brickling', 1460, 1120], ['brickling', 1100, 1460],
      ['crew', 1320, 980], ['bean', 1500, 1400], ['powderkeg', 860, 1200],
      ['bandit', 1680, 1200], ['brickling', 1200, 860],
    ];
    for (let i = 0; i < spots.length; i++) {
      const e = makeEnemy(run, spots[i][0], spots[i][1], spots[i][2], run.cosRng);
      e.wander = 0.4 + run.cosRng() * 1.2;
      e.vx = (run.cosRng() - 0.5) * 50;
      e.vy = (run.cosRng() - 0.5) * 50;
      run.enemies.push(e);
    }
  }

  function begin(run, heroId) {
    run.rng = mulberry32(run.seed || 1);
    run.nextId = 1;
    run.shop = null;
    clearCombatInput(run);
    if (heroId) run.hero = heroOf(heroId).id;
    run.enemies = [];
    run.allies = [];
    run.projectiles = [];
    run.zones = [];
    run.walls = [];
    run.particles = [];
    run.floats = [];
    run.bolts = [];
    run.beams = [];
    run.impacts = [];
    run.goose = null;
    run.decoy = null;
    run.train = null;
    run.supply = null;
    run.meeting = null;
    run.cards = null;
    run.cine = null;
    run.fx.length = 0;
    run.stats = freshStats();
    run.clocks = clauseClocks(run);
    run.bossRoster = 0;
    run.sumpAwake = run.sumpBeaten = run.sumpReward = run.wasInMarsh = false;
    run.timeScale = 1;
    run.slowT = run.hitstop = 0;
    run.time = 0;
    run.channel = 0;
    run.fireRest = 0;
    run.pipeCd = 0;
    run.limitT = 0;
    run.note = 80;
    run.noteBase = 80;
    run.storm = { x: 1500, y: 1550, r: 1400 };
    run.pickups = run.pickups.filter(function (p) { return p.kind === 'stain' && p.alive; });
    setupPlayer(run);
    run.player.iframes = 2;
    run.mode = 'drop';
    run.dropT = 1.65;
    run.justDied = false;
    run.retired = false;
    run.victoryT = 0;
    run.pausedFrom = null;
    run.cardsFrom = null;
    run.shopT = 0;
    run.shopLock = false;
    run.inhaleFx = 0;
    run.kart = { x: 2080, y: 2080, angle: -0.4 };
    restock(run);
    run.tutorial = 0;
    run.tutorialDwell = 0;
    run.banner = { text: 'Dropping.', life: 1.3, pri: 2 };
    sfx(run, 'bus');
  }

  function step(run, dt, hintVisible = true) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    // Subdivide so collision stays stable. Callers clamp a real frame; this
    // still accepts up to two seconds so a test can pass a longer slice.
    let left = dt > 2 ? 2 : dt;
    if (run.mode === 'play' && !run.cine) captureCombatInput(run);
    else clearCombatInput(run);
    let first = true;
    let visible = 0;
    while (left > 1e-5) {
      const d = Math.min(1 / 60, left);
      // True preserves input edges. A number is unscaled, unobscured play time.
      const result = substep(run, d, first);
      if (result !== true) first = false;
      if (typeof result === 'number') visible += result;
      left -= d;
    }
    if (hintVisible && visible > 0) {
      run.tutorialDwell = Math.min(TUTORIAL_DWELL, run.tutorialDwell + visible);
      if (run.mode === 'play' && !run.cine) advanceTutorial(run);
    }
  }

  function substep(run, dt, first) {
    try {
      if (run.hitstop > 0) {
        const scale = run.reduced ? 3 : 1;
        run.hitstop = Math.max(0, run.hitstop - dt * scale);
        ageJuice(run, dt * 0.2);
        // Keep presses for the first step after the pause.
        first = false;
        return true;
      }
      if (run.cine && run.mode === 'play') {
        // A boss is being introduced. The island holds its breath; presses wait.
        run.cine.t -= dt;
        if (run.cine.t <= 0) run.cine = null;
        ageJuice(run, dt * 0.3);
        first = false;
        return true;
      }
      if (run.mode === 'title') {
        stepWander(run, dt);
        run.busX += dt * 170;
        if (run.busX > WORLD + 240) run.busX = -240;
        ageJuice(run, dt);
        return;
      }
      if (run.mode === 'levelup' || run.mode === 'dead' || run.mode === 'pause' || run.mode === 'shop' || run.mode === 'victory') {
        ageJuice(run, dt * 0.35);
        return;
      }
      if (run.mode === 'drop') {
        run.dropT -= dt;
        movePlayer(run, dt);
        ageJuice(run, dt);
        if (run.dropT <= 0) {
          run.mode = 'play';
          run.player.iframes = 0.85;
          run.shake = run.reduced ? 0 : 9;
          welcomePile(run);
          banner(run, 'Bonk the toys. Campfire is down-right.', 2);
          fx(run, 'land', run.player.x, run.player.y, 60);
          sfx(run, 'land');
        }
        return;
      }

      const elapsed = dt;
      dt *= run.timeScale;
      run.slowT = Math.max(0, run.slowT - elapsed);
      if (!run.slowT) run.timeScale = 1;
      run.time += dt;
      const p = run.player;
      p.r = bodyR(p);
      // A cooldown crossing the end of a frame only qualifies if it was
      // actually ready within the remaining real-time buffer.
      for (const key of ['bonk', 'dash']) {
        const press = run.buffered[key];
        if (press && elapsed > press.left) {
          const wait = Math.max(p.cd[key], run.limitT, key === 'dash' ? p.dashT : 0);
          if (wait > press.left * dt / elapsed + 1e-9) run.buffered[key] = null;
        }
      }
      tickCooldowns(run, dt);
      p.facing = inputFacing(run);
      tickAbilities(run, dt);
      for (const key of ['bonk', 'dash']) {
        const press = run.buffered[key];
        if (press && (press.left -= elapsed) <= 1e-9) run.buffered[key] = null;
      }
      movePlayer(run, dt);
      p.inReeds = inReeds(p.x, p.y);
      updateGoose(run, dt);
      updateAllies(run, dt);
      updateEnemies(run, dt);
      updateProjectiles(run, dt);
      updateZones(run, dt);
      updateTrain(run, dt);
      updatePickups(run, dt);
      updateWorld(run, dt);
      const marsh = biomeAt(p.x, p.y) === 'marsh';
      if (marsh && !run.wasInMarsh) {
        fx(run, 'splash', p.x, p.y, 32);
        sfx(run, 'splash', p.x);
      }
      if (run.mode === 'play' && !run.sumpAwake && !run.wasInMarsh && marsh && run.time >= 240) {
        run.sumpAwake = true;
        spawnBoss(run, 'sump');
      }
      run.wasInMarsh = marsh;
      updateStorm(run, dt);
      contacts(run, dt);
      tickMending(run, dt);
      if (run.mode !== 'play') return;
      updateDirector(run, dt);
      ageJuice(run, dt);
      if (p.hp <= 0) die(run);
      if (run.time >= 300) achieve(run, 'survive5');
      if (run.stats.kills >= 500) achieve(run, 'kills500');
      if (run.mode === 'play' && run.victoryT > 0) {
        run.victoryT -= dt;
        if (run.victoryT <= 0) {
          run.mode = 'victory';
          sfx(run, 'victory');
        }
      }
      // A toy choice waits until a boss has finished walking on.
      if (run.mode === 'play' && !run.cine) {
        if (run.sumpReward) openSumpReward(run);
        if (run.mode === 'play') checkLevel(run);
      }
      if (run.mode === 'play' && !run.cine) return elapsed;
    } catch (err) {
      if (err !== END_TICK) throw err;
    } finally {
      if (run.mode !== 'play' || run.cine) clearCombatInput(run);
      if (first) consumeEdges(run);
    }
  }

  function tickMending(run, dt) {
    const p = run.player;
    p.sinceHit += dt;
    if (p.depositCd > 0) p.depositCd -= dt;
    const lv = p.up.regen || 0;
    if (!lv || p.sinceHit < 4 || p.hp <= 0 || p.hp >= p.hpMax) {
      p.mending = false;
      return;
    }
    if (!p.mending) sfx(run, 'regen', p.x);
    p.mending = true;
    p.hp = Math.min(p.hpMax, p.hp + lv * 0.9 * dt);
  }

  function clearCombatInput(run) {
    run.buffered.bonk = run.buffered.dash = null;
    run.input.bonkPressed = run.input.dash = false;
    run.bonkHeld = !!run.input.bonk;
  }

  function captureCombatInput(run) {
    const i = run.input;
    const bonk = i.bonkPressed || (i.bonk && !run.bonkHeld);
    run.bonkHeld = !!i.bonk;
    if (bonk || i.dash) {
      const facing = inputFacing(run);
      if (bonk) run.buffered.bonk = { angle: facing, left: 0.11 };
      if (i.dash) {
        const angle = Math.hypot(i.x, i.y) >= 0.1 ? Math.atan2(i.y, i.x) : facing;
        run.buffered.dash = { angle, left: 0.11 };
      }
    }
    i.bonkPressed = i.dash = false;
  }

  function consumeEdges(run) {
    const i = run.input;
    i.dash = false;
    i.flask = false;
    i.wall = false;
    i.box = false;
    i.honk = false;
    i.kart = false;
    i.limit = false;
  }

  // A sound with a world x is panned by the page. Tests only see names.
  function sfx(run, name, x) {
    if (run.sfx.length >= 10) return;
    run.sfx.push(name);
    run.sfxAt[run.sfx.length - 1] = x == null ? null : x;
  }

  // One-shot events for the renderer: bursts, flashes and pops it draws itself.
  function fx(run, k, x, y, a, b, dir, id) {
    if (run.fx.length >= 96) return;
    const ev = { k, x, y, a, b };
    if (id != null) { ev.id = id; ev.dir = dir; }
    run.fx.push(ev);
  }

  function achieve(run, id) {
    if (run.known[id]) return;
    run.known[id] = true;
    run.unlocked.push(id);
    sfx(run, 'trophy');
  }

  function setPaused(run, on) {
    if (on && (run.mode === 'play' || run.mode === 'drop')) {
      clearCombatInput(run);
      run.pausedFrom = run.mode;
      run.mode = 'pause';
    } else if (!on && run.mode === 'pause') {
      clearCombatInput(run);
      run.mode = run.pausedFrom || 'play';
      run.pausedFrom = null;
    }
  }

  function keepGoing(run) {
    if (run.mode !== 'victory') return;
    clearCombatInput(run);
    run.mode = 'play';
    banner(run, 'The landlord has a brother.', 3);
  }

  function cashOut(run) {
    if (run.mode !== 'victory') return;
    run.mode = 'dead';
    run.retired = true;
    run.stainDrop = null;
    run.justDied = true;
  }

  function banner(run, text, pri) {
    pri = pri || 1;
    if (run.banner && run.banner.life > 1.15 && (run.banner.pri || 1) > pri) return;
    run.banner = { text: text, life: pri >= 3 ? 3.3 : 2.6, pri: pri };
  }

  function feed(run, text) {
    run.feed.unshift({ text: text, life: 4.2 });
    if (run.feed.length > 4) run.feed.pop();
  }

  function floatText(run, x, y, text, color, big) {
    if (run.floats.length > 40) run.floats.shift();
    run.floats.push({ x: x, y: y, text: text, color: color || '#fff7ea', life: big ? 0.95 : 0.72, max: big ? 0.95 : 0.72, vy: big ? -58 : -46, big: !!big });
  }

  function burst(run, x, y, color, n, speed) {
    for (let i = 0; i < n; i++) {
      if (run.particles.length > 180) return;
      const a = run.cosRng() * TAU;
      const sp = (speed || 80) * (0.4 + run.cosRng());
      run.particles.push({
        x: x, y: y,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: 0.35 + run.cosRng() * 0.3, max: 0.55,
        r: 2 + run.cosRng() * 3, color: color,
      });
    }
  }

  function bodyR(p) {
    const grow = p.up.scrap ? Math.min(30, (p.earned || 0) / 18) : 0;
    return (p.riding ? 20 : 16) + grow;
  }

  function dmgOf(run, base) {
    return base * (1 + (run.player.dmgBonus || 0)) * cl(run, 'out');
  }

  function pace(run) {
    let n = Math.min(1.32, 0.8 + run.time / 280);
    if (run.time < 12) n *= 0.82;
    n *= 1 + run.stats.dinners * 0.05;
    return n * tierOf(run).pace * cl(run, 'pace');
  }

  function dashCdMax(run) {
    if (run.player.up.friction) return 0.28;
    return Math.max(0.4, 0.88 - (run.player.up.dash || 0) * 0.12);
  }

  function honkCdMax(run) {
    return Math.max(2.6, 6.3 - (run.player.up.honk || 0) * 0.85);
  }

  function moveSpeed(run) {
    const p = run.player;
    let s = 278 * (p.speedMul || 1);
    s *= 1 + 0.075 * (p.up.boots || 0);
    if (p.up.friction) s *= 1.1;
    if (p.mushroomT > 0) s *= 1.34;
    if (p.boxT > 0) s *= 0.42;
    if (p.riding) s *= 1.62;
    return s;
  }

  function makeEnemy(run, kind, x, y, rng = run.rng) {
    const k = KINDS[kind];
    const scale = (1 + run.time / 240) * (1 + run.stats.dinners * 0.42) * tierOf(run).hp * cl(run, 'hp');
    const hp = Math.round(k.hp * scale);
    return {
      id: run.nextId++,
      kind: kind,
      name: k.name,
      x: x, y: y, vx: 0, vy: 0,
      r: k.r,
      hp: hp, hpMax: hp,
      alive: true,
      stun: 0, burn: 0, burnTick: 0.2, fuse: 0, flash: 0,
      shotCd: 0.5 + rng() * 0.6,
      refileT: 2 + rng() * 2,
      refiling: 0, refileTo: null, dashLane: null, landingZone: null,
      touch: 0,
      elite: false, affix: null, submerged: false,
      pushX: 0, pushY: 0,
      boss: kind === 'sump' || kind.indexOf('boss') === 0,
      tag: 0,
      shellHit: 0,
      ramT: 0,
      wander: 1,
      windup: 0,
      spawnT: 0,
      thornT: 0,
      face: 0,
      phase: 1,
      age: 0,
      aiT: rng() * 1.5,
      mode: 'idle',
      cycle: rng(),
      shotN: 0,
    };
  }

  function eliteAt(run) {
    const v = clauseOf(run).eliteAt;
    return typeof v === 'number' ? v : 180;
  }

  function shine(run, e) {
    if (run.time < eliteAt(run) || e.elite) return;
    e.elite = true;
    e.affix = AFFIXES[Math.floor(run.rng() * AFFIXES.length)];
    if (e.affix === 'vampiric') e.healT = 2.5;
    e.hp = Math.round(e.hp * 2.15);
    e.hpMax = e.hp;
    e.r += 4;
    e.name = e.affix[0].toUpperCase() + e.affix.slice(1) + ' ' + e.name;
  }

  function debugSpawn(run, kind, x, y) {
    const e = makeEnemy(run, kind, x, y);
    run.enemies.push(e);
    return e;
  }

  function inputFacing(run) {
    const p = run.player;
    const input = run.input;
    if (run.haveAim) {
      const dx = run.aimX - p.x;
      const dy = run.aimY - p.y;
      if (dx * dx + dy * dy > 36) return Math.atan2(dy, dx);
    } else {
      if (input.bonk || input.bonkPressed) {
        const e = nearestEnemy(run, p.x, p.y, 480);
        if (e) return Math.atan2(e.y - p.y, e.x - p.x);
      }
      if (input.x || input.y) return Math.atan2(input.y, input.x);
    }
    return p.facing;
  }

  function tickCooldowns(run, dt) {
    const p = run.player;
    const keys = ['shot', 'bonk', 'dash', 'flask', 'honk', 'shout', 'furniture', 'gunship', 'bowl', 'bomb', 'shell'];
    for (let i = 0; i < keys.length; i++) {
      if (p.cd[keys[i]] > 0) p.cd[keys[i]] -= dt;
    }
    p.perfectT = Math.max(0, p.perfectT - dt);
    p.dodgeBuffT = Math.max(0, p.dodgeBuffT - dt);
    if (p.iframes > 0) p.iframes -= dt;
    p.chainIdle += dt;
    if (p.chainIdle >= 0.65) p.swingStep = 0;
    if (p.superT > 0) p.superT -= dt;
    if (p.mushroomT > 0) p.mushroomT -= dt;
    if (p.swing > 0) p.swing -= dt * 5.5;
    if (p.hitFlash > 0) p.hitFlash -= dt;
    if (p.comboT > 0) {
      p.comboT -= dt;
      if (p.comboT <= 0) p.combo = 0;
    }
    if (p.shieldDelay > 0) p.shieldDelay -= dt;
    if (p.shieldMax > 0 && p.shieldDelay <= 0 && p.shield < p.shieldMax) {
      p.shield = Math.min(p.shieldMax, p.shield + 16 * dt);
    }
    p.wallRegen -= dt;
    if (p.wallRegen <= 0) {
      p.wallRegen = 7.2;
      const max = 2 + (p.up.walls || 0);
      if (p.wallCharges < max) p.wallCharges++;
    }
    if (p.ult >= 100 && !run.ultPing) {
      run.ultPing = true;
      banner(run, 'Limit break is ready.', 2);
      sfx(run, 'ready');
    }
    if (p.ult < 100) run.ultPing = false;
    if (run.bossGrace > 0) run.bossGrace -= dt;
  }

  function wallSpot(run) {
    const p = run.player;
    if (p.wallCharges <= 0 || run.walls.length >= 5) return null;
    const x = p.x + Math.cos(p.facing) * 78, y = p.y + Math.sin(p.facing) * 78;
    if (x <= 40 || y <= 40 || x >= WORLD - 40 || y >= WORLD - 40 || circleBlocked(run, x, y, 30)) return null;
    return { x, y };
  }

  function tickAbilities(run, dt) {
    const p = run.player;
    const input = run.input;
    if (run.limitT > 0) {
      run.limitT -= dt;
      p.superT = Math.max(p.superT, 0.12);
      run.limitTick -= dt;
      if (run.limitTick <= 0) {
        run.limitTick = 0.065;
        const e = nearestEnemy(run, p.x, p.y, 2400);
        if (e) {
          hurtEnemy(run, e, dmgOf(run, 26), { by: 'player', src: 'limit' });
          run.impacts.push({ x: e.x, y: e.y, r: 34, life: 0.12, color: '#fff1a8' });
          const spot = landingBeside(run, e, p.r, e.r + p.r + 4, Math.atan2(p.y - e.y, p.x - e.x));
          if (spot) { p.x = spot.x; p.y = spot.y; p.vx = p.vy = 0; }
        }
      }
      if (run.limitT <= 0 && !run.reduced) run.hitstop = Math.max(run.hitstop, 0.07);
    }

    if (input.limit && p.ult >= 100 && run.limitT <= 0) {
      p.ult = 0;
      run.limitT = 1.05;
      run.limitTick = 0;
      p.superT = 1.15;
      p.iframes = Math.max(p.iframes, 1.15);
      breakBox(run);
      banner(run, 'Limit break.', 3);
      sfx(run, 'ult');
    }

    if (input.flask && p.estus > 0 && p.cd.flask <= 0 && p.hp < p.hpMax) {
      const before = p.hp;
      p.estus -= 1;
      p.cd.flask = 0.65;
      p.hp = Math.min(p.hpMax, p.hp + Math.round(p.hpMax * 0.42));
      p.iframes = Math.max(p.iframes, 0.32);
      floatText(run, p.x, p.y - 30, '+' + Math.round(p.hp - before), '#8dff9a');
      fx(run, 'heal', p.x, p.y);
      sfx(run, 'flask');
      burst(run, p.x, p.y, '#ffb703', 10, 90);
    }

    const dash = run.buffered.dash;
    if (dash && !p.riding && p.cd.dash <= 0 && p.dashT <= 0 && run.limitT <= 0) {
      const dx = Math.cos(dash.angle), dy = Math.sin(dash.angle);
      run.buffered.dash = null;
      p.trailDistance = 0;
      p.perfectT = p.iframes <= 0 && p.superT <= 0 ? 0.12 : 0;
      p.dashT = 0.13;
      p.dashX = dx;
      p.dashY = dy;
      p.cd.dash = dashCdMax(run);
      p.iframes = Math.max(p.iframes, p.up.friction ? 0.21 : 0.23 + (p.up.dash || 0) * 0.03);
      p.dashHit = {};
      breakBox(run);
      run.stats.dashed += 1;
      if (biomeAt(p.x, p.y) === 'marsh' && run.wasInMarsh) {
        fx(run, 'splash', p.x, p.y, 32);
        sfx(run, 'splash', p.x);
      }
      fx(run, 'dash', p.x, p.y, Math.atan2(dy, dx));
      sfx(run, 'dash');
    }

    const kartSpeed = Math.hypot(p.vx, p.vy);
    if (p.riding && kartSpeed > 8) p.kartHeading = Math.atan2(p.vy, p.vx);
    if (p.riding && !input.kart && input.boostHeld && (input.x || input.y)) {
      const steering = Math.atan2(input.y, input.x);
      const slip = Math.abs(Math.sin(angDiff(steering, p.kartHeading)));
      if (kartSpeed > 110) p.boost = Math.min(1, p.boost + dt * 2.8 * slip * Math.min(1, kartSpeed / 260));
      p.drifting = true;
    } else if (p.drifting && !input.kart) {
      p.drifting = false;
      if (p.boost > 0.38) {
        const sp = moveSpeed(run) * (1.15 + p.boost * 1.55);
        p.vx = Math.cos(p.kartHeading) * sp;
        p.vy = Math.sin(p.kartHeading) * sp;
        p.surge = 0.45;
        sfx(run, 'boost');
        run.shake = Math.max(run.shake, 4);
      }
      p.boost = 0;
    }

    if (input.kart) {
      if (p.riding) {
        p.riding = false;
        p.drifting = false;
        p.boost = 0;
        p.surge = 0;
        const at = dropSpot(run, p.x, p.y, 16);
        run.kart.x = at.x;
        run.kart.y = at.y;
        run.kart.angle = p.kartHeading;
      } else if (Math.hypot(p.x - run.kart.x, p.y - run.kart.y) < 76) {
        p.riding = true;
        p.kartHeading = run.kart.angle;
        breakBox(run);
        p.stars = Math.min(5, p.stars + 1);
        if (p.stars >= 5) achieve(run, 'stars');
        banner(run, p.stars === 1 ? 'Grand theft kart.' : 'The cops remember the kart.', 2);
        sfx(run, 'kart');
      }
    }

    if (input.box && !p.riding) {
      if (p.boxT > 0) breakBox(run);
      else {
        p.boxT = 999;
        sfx(run, 'box');
      }
    }

    if (input.wall) {
      const spot = wallSpot(run);
      if (spot) {
        run.walls.push({ x: spot.x, y: spot.y, hw: 34, hh: 34,
          life: 5.2 + (p.up.walls || 0) * 1.7, alive: true, kind: 'wall' });
        p.wallCharges--;
        sfx(run, 'wall');
      }
    }

    if (input.honk && p.cd.honk <= 0 && !run.goose) {
      p.cd.honk = honkCdMax(run);
      breakBox(run);
      if (p.up.mercy) spareWeak(run);
      if (p.hero === 'puff') inhale(run);
      else {
        const a = p.facing;
        run.goose = {
          x: p.x, y: p.y,
          vx: Math.cos(a) * 540, vy: Math.sin(a) * 540,
          t: 0, phase: 'out', hit: {},
        };
        sfx(run, 'honk');
      }
    }

    const bonk = run.buffered.bonk;
    if ((bonk || input.bonk) && p.cd.bonk <= 0 && run.limitT <= 0) {
      if (bonk) p.facing = bonk.angle;
      run.buffered.bonk = null;
      tryBonk(run);
    }
    tryShot(run, dt);

    const shells = shellCount(p);
    if (shells) {
      run.shellAng += dt * (p.up.redshell ? 3.8 : 3.1);
      for (let i = 0; i < shells; i++) {
        const pos = shellPos(run, i, shells);
        for (let n = 0, count = run.enemies.length; n < count; n++) {
          const e = run.enemies[n];
          if (!e.alive || e.submerged || e.shellHit > 0) continue;
          if (Math.hypot(e.x - pos.x, e.y - pos.y) < 12 + e.r) {
            e.shellHit = 0.42;
            hurtEnemy(run, e, dmgOf(run, p.up.redshell ? 18 : 9), {
              by: 'player', chain: p.up.redshell ? (p.up.chain || 1) : 0,
              angle: Math.atan2(pos.y - e.y, pos.x - e.x), src: 'shells',
            });
          }
        }
      }
    }

    if (p.up.shout) {
      if (p.cd.shout <= 0) {
        p.cd.shout = Math.max(4.2, 8.6 - p.up.shout * 1.1);
        shout(run);
      }
    }
    if (p.up.furniture && p.cd.furniture <= 0) {
      p.cd.furniture = Math.max(4.2, 7.6 - p.up.furniture * 0.8);
      dropFurniture(run);
    }
    if (p.up.gunship && p.cd.gunship <= 0) {
      p.cd.gunship = Math.max(7.5, 15 - p.up.gunship * 2.5);
      callSky(run);
    }
    if (p.up.bowl && p.cd.bowl <= 0) {
      p.cd.bowl = 7.6 - p.up.bowl * 1.5;
      rollBall(run);
    }
    if (p.up.bomb && p.cd.bomb <= 0) {
      p.cd.bomb = Math.max(3.4, 5.3 - p.up.bomb * 0.4);
      run.zones.push({
        x: p.x, y: p.y, r: 74, delay: 0.62, age: 0,
        dmg: dmgOf(run, 30 + p.up.bomb * 8), team: 'player', kind: 'bomb', hit: false,
      });
      sfx(run, 'fuse');
    }
    if (p.up.ice && p.cd.shell <= 0) {
      p.cd.shell = 10.5;
      launchBlue(run);
    }
  }

  function shellCount(p) {
    return p.up.redshell ? 6 : (p.up.shells || 0);
  }

  // Shared with the renderer so the drawn shell is the one that hits.
  function shellPos(run, i, n) {
    const p = run.player;
    const a = run.shellAng + (i * TAU) / n;
    const rad = p.up.redshell ? 66 : 48 + i * 4;
    return { x: p.x + Math.cos(a) * rad, y: p.y + Math.sin(a) * rad };
  }

  function inhale(run) {
    const p = run.player;
    run.inhaleFx = 0.32;
    sfx(run, 'inhale');
    let eaten = 0;
    for (let i = 0, count = run.enemies.length; i < count; i++) {
      const e = run.enemies[i];
      if (!e.alive || e.submerged) continue;
      const dx = e.x - p.x;
      const dy = e.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d > 200 + e.r || d === 0) continue;
      if (Math.abs(angDiff(Math.atan2(dy, dx), p.facing)) > 0.95) continue;
      const weak = !e.boss && (e.hp <= 40 || e.hp / e.hpMax <= 0.4);
      if (weak && eaten < 4) {
        eaten += 1;
        hurtEnemy(run, e, e.hp + 1, { by: 'player', quiet: true, src: 'inhale' });
        p.hp = Math.min(p.hpMax, p.hp + 3);
        burst(run, e.x, e.y, '#ff8ac4', 6, 90);
      } else {
        pushEnemy(e, -(dx / d) * 260, -(dy / d) * 260);
        e.stun = Math.max(e.stun, e.boss ? 0.1 : 0.45);
        hurtEnemy(run, e, dmgOf(run, e.boss ? 16 : 8), { by: 'player', src: 'inhale' });
      }
    }
    if (eaten) floatText(run, p.x, p.y - 32, eaten > 1 ? 'Ate ' + eaten : 'Delicious', '#ff8ac4');
  }

  function angDiff(a, b) {
    return Math.atan2(Math.sin(a - b), Math.cos(a - b));
  }

  function tryBonk(run) {
    const p = run.player;
    const step = p.swingArc && p.chainIdle < 0.65 ? (p.swingArc.step + 1) % 3 : 0;
    p.swingStep = step;
    p.chainIdle = 0;
    p.cd.bonk = [0.24, 0.27, 0.39][step];
    p.swing = 1;
    breakBox(run);
    run.stats.bonks++;
    p.bonkN++;
    const arc = p.swingArc = {
      id: p.bonkN, step, x: p.x, y: p.y, facing: p.facing,
      reach: 88 + (p.up.hammer || 0) * 15,
      span: step === 2 ? Math.PI * 1.2 : Math.PI * 0.78, dir: step === 1 ? -1 : 1,
    };
    const ox = p.x + Math.cos(p.facing) * 34;
    const oy = p.y + Math.sin(p.facing) * 34;
    if (p.up.quake && p.bonkN % 3 === 0) {
      run.zones.push({
        x: ox, y: oy, r: 150, delay: 0.06, age: 0,
        dmg: dmgOf(run, 40), team: 'player', kind: 'quake', hit: false,
      });
      run.shake = Math.max(run.shake, run.reduced ? 0 : 8);
    }
    let hits = 0, strongestStop = 0;
    for (let i = 0, count = run.enemies.length; i < count; i++) {
      const e = run.enemies[i];
      if (!e.alive || e.submerged) continue;
      if (!swingTouches(arc, e.x, e.y, e.r)) continue;
      hits += 1;
      const execute = p.up.glory && !e.boss && e.hp / e.hpMax <= 0.22;
      const bossExec = p.up.glory && e.boss && e.hp / e.hpMax <= 0.08;
      if (execute || bossExec) {
        strongestStop = Math.max(strongestStop, hurtEnemy(run, e, e.hp + 1, { by: 'player', execute: true, nocrit: true, src: 'bonk' }));
        const heal = 16;
        p.hp = Math.min(p.hpMax, p.hp + heal);
        floatText(run, p.x, p.y - 36, 'Overtime pay', '#ffd23f');
        sfx(run, 'glory');
      } else {
        const kb = (220 + (p.up.hammer || 0) * 30) * (step === 2 ? 1.65 : 1);
        const dx = e.x - p.x;
        const dy = e.y - p.y;
        const d = Math.hypot(dx, dy) || 1;
        pushEnemy(e, (dx / d) * kb, (dy / d) * kb);
        strongestStop = Math.max(strongestStop, hurtEnemy(run, e, dmgOf(run, 34 + (p.up.hammer || 0) * 8), { by: 'player', src: 'bonk' }));
        // A bonk knocks a bailiff's guard down for a moment.
        if (e.kind === 'bailiff' && e.alive) e.stun = Math.max(e.stun, 0.45);
        if (p.up.leech) p.hp = Math.min(p.hpMax, p.hp + 1 + p.up.leech * 2);
      }
    }
    for (let i = 0; i < run.props.length; i++) {
      const prop = run.props[i];
      if (prop.kind !== 'block' || prop.cd > 0) continue;
      if (swingTouches(arc, prop.x, prop.y, prop.hw)) bonkBlock(run, prop);
    }
    if (hits) {
      run.hitstop = Math.max(run.hitstop, strongestStop);
      run.shake = Math.max(run.shake, run.reduced ? 0 : Math.min(10, 3 + hits * 2));
      p.ult = Math.min(100, p.ult + 6 + hits * 2);
      sfx(run, 'bonk');
    } else {
      sfx(run, 'swing');
    }
  }

  // Exact intersection of the sweep sector and a circular enemy body.
  function swingTouches(arc, x, y, radius) {
    const dx = x - arc.x, dy = y - arc.y;
    if (Math.hypot(dx, dy) > arc.reach + radius) return false;
    const angle = angDiff(Math.atan2(dy, dx), arc.facing);
    if (Math.abs(angle) <= arc.span / 2) return true;
    const edge = arc.facing + Math.sign(angle) * arc.span / 2;
    return segDist(dx, dy, 0, 0, Math.cos(edge) * arc.reach, Math.sin(edge) * arc.reach) <= radius;
  }

  function bonkBlock(run, prop) {
    prop.cd = 4.4;
    prop.bounce = 1;
    sfx(run, 'bump');
    const r = run.rng();
    if (r < 0.58) {
      burstPickup(run, prop.x, prop.y - 10, 'bell', Math.round((6 + ((run.rng() * 6) | 0)) * bellMult(run)));
      burstPickup(run, prop.x, prop.y, 'xp', 4);
    } else if (r < 0.88) {
      burstPickup(run, prop.x, prop.y - 8, 'mushroom', 1);
    } else {
      const g = makeEnemy(run, 'brickling', prop.x, prop.y - 20);
      run.enemies.push(g);
      feed(run, 'A block had opinions.');
    }
  }

  function tryShot(run) {
    const p = run.player;
    if (p.boxT > 0 || p.cd.shot > 0 || run.limitT > 0) return;
    const target = nearestEnemy(run, p.x, p.y, 480);
    if (!target && !run.haveAim) return;
    let ang = p.facing;
    if (run.haveAim) ang = Math.atan2(run.aimY - p.y, run.aimX - p.x);
    else if (target) ang = Math.atan2(target.y - p.y, target.x - p.x);
    p.shotN += 1;
    const every = Math.max(3, 8 - (p.up.golden || 0) * 2);
    const golden = (p.up.golden || 0) > 0 && p.shotN % every === 0;
    if (p.up.brim) {
      fireBeam(run, ang, golden);
      p.cd.shot = 0.3;
      return;
    }
    const n = 1 + (p.up.tears || 0);
    for (let i = 0; i < n; i++) {
      const spread = (i - (n - 1) / 2) * 0.13;
      const a = ang + spread;
      const speed = golden ? 700 : 470;
      spawnShot(run, {
        x: p.x + Math.cos(a) * 18,
        y: p.y + Math.sin(a) * 18,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        r: golden ? 7 : 5,
        dmg: dmgOf(run, golden ? 42 : 11),
        team: 'player',
        life: golden ? 0.75 : 0.82,
        pierce: golden ? 8 : (p.up.tears > 2 ? 1 : 0),
        kind: golden ? 'gold' : (p.up.burn ? 'fire' : 'tear'),
        burn: p.up.burn || 0,
        chain: p.up.chain || 0,
        src: golden ? 'golden' : 'tears',
      });
    }
    p.cd.shot = Math.max(0.15, 0.36 - (p.up.tears || 0) * 0.012);
    sfx(run, golden ? 'gold' : 'shot');
    if (golden) floatText(run, p.x, p.y - 28, 'Antique gun', '#ffd23f');
  }

  function fireBeam(run, ang, golden) {
    const p = run.player;
    const len = 560;
    const x1 = p.x + Math.cos(ang) * 16;
    const y1 = p.y + Math.sin(ang) * 16;
    const x2 = x1 + Math.cos(ang) * len;
    const y2 = y1 + Math.sin(ang) * len;
    let chain = p.up.chain || 0;
    // One piercing beam carries the combined power of the evolved six-shot volley.
    const damage = dmgOf(run, (golden ? 42 : 11) * 6 + 8);
    for (let i = 0, count = run.enemies.length; i < count; i++) {
      const e = run.enemies[i];
      if (!e.alive || e.submerged) continue;
      if (segDist(e.x, e.y, x1, y1, x2, y2) < e.r + 14) {
        hurtEnemy(run, e, damage, { by: 'player', burn: p.up.burn || 1, chain, angle: ang + Math.PI, src: 'brim' });
        chain = 0;
      }
    }
    run.beams.push({ x1: x1, y1: y1, x2: x2, y2: y2, life: 0.16, golden });
    sfx(run, golden ? 'gold' : 'beam');
  }

  function segDist(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy || 1;
    const t = clamp(((px - x1) * dx + (py - y1) * dy) / len2, 0, 1);
    return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t));
  }

  function spawnShot(run, s) {
    if (run.projectiles.length > 90) return;
    s.alive = true;
    s.hit = null;
    run.projectiles.push(s);
  }

  function shout(run) {
    const p = run.player;
    const a0 = p.facing;
    const crier = !!p.up.crier;
    run.shoutFlash = 0.18;
    if (crier) {
      run.impacts.push({ x: p.x, y: p.y, r: 270, life: 0.32, color: '#ffd23f' });
      fx(run, 'crier', p.x, p.y, 270);
    }
    sfx(run, crier ? 'crier' : 'shout');
    for (let i = 0, count = run.enemies.length; i < count; i++) {
      const e = run.enemies[i];
      if (!e.alive || e.submerged) continue;
      const dx = e.x - p.x;
      const dy = e.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d > (crier ? 270 : 240) || d === 0) continue;
      if (crier || Math.abs(angDiff(Math.atan2(dy, dx), a0)) < 0.7) {
        hurtEnemy(run, e, dmgOf(run, crier ? 24 + p.up.shout * 6 : 14 + p.up.shout * 4), { by: 'player', src: crier ? 'crier' : 'shout' });
        e.stun = Math.max(e.stun || 0, e.boss ? 0.28 : crier ? 0.9 : 0.28);
        pushEnemy(e, (dx / d) * (crier ? 340 : 280), (dy / d) * (crier ? 340 : 280));
      }
    }
  }

  function dropFurniture(run) {
    const p = run.player;
    const e = nearestEnemy(run, p.x, p.y, 700);
    const ox = e ? e.x : p.x + Math.cos(p.facing) * 120;
    const oy = e ? e.y : p.y + Math.sin(p.facing) * 120;
    // A rectangular cabinet, rather than a falling puzzle-piece silhouette.
    run.zones.push({
      x: ox, y: oy, hw: 31, hh: 47, delay: 0.48, age: 0,
      dmg: dmgOf(run, 24 + (p.up.furniture || 1) * 8), team: 'player', kind: 'furniture', hit: false,
    });
    if (p.up.lineclear) {
      run.zones.push({
        x: ox, y: oy, hw: 360, hh: 22, delay: 0.62, age: 0,
        dmg: dmgOf(run, 64), team: 'player', kind: 'row', hit: false,
      });
    }
  }

  function callSky(run) {
    const p = run.player;
    const e = nearestEnemy(run, p.x, p.y, 900);
    const ox = e ? e.x : p.x + 60;
    const oy = e ? e.y : p.y;
    for (let i = 0; i < 3; i++) {
      run.zones.push({
        x: ox + (run.rng() - 0.5) * 90,
        y: oy + (run.rng() - 0.5) * 90,
        r: 48, delay: 0.32 + i * 0.16, age: 0,
        dmg: dmgOf(run, 26 + (p.up.gunship || 1) * 10), team: 'player', kind: 'ship', hit: false,
      });
    }
    sfx(run, 'sky');
  }

  function rollBall(run) {
    const p = run.player;
    const a = p.facing;
    spawnShot(run, {
      x: p.x + Math.cos(a) * 20, y: p.y + Math.sin(a) * 20,
      vx: Math.cos(a) * 290, vy: Math.sin(a) * 290,
      r: 11 + p.up.bowl * 4, dmg: dmgOf(run, 18 + (p.up.bowl || 1) * 8), team: 'player', life: 1.45, pierce: 8, kind: 'bowl', src: 'bowl',
    });
    sfx(run, 'bowl');
  }

  function launchBlue(run) {
    const p = run.player;
    const foe = strongestEnemy(run);
    const atPlayer = p.stars >= 3 && run.rng() < 0.35;
    if (!atPlayer && !foe) return;
    const tx = atPlayer ? p.x : foe.x;
    const ty = atPlayer ? p.y : foe.y;
    spawnShot(run, {
      x: Math.min(tx + 280, WORLD + 40), y: Math.max(ty - 220, -40), vx: -40, vy: 40,
      r: 12, dmg: atPlayer ? 18 : dmgOf(run, 82),
      team: atPlayer ? 'enemy' : 'player',
      life: 6.5, pierce: 0, kind: 'blueshell',
      homing: true, tx: tx, ty: ty, cause: 'shell', src: 'ice',
    });
    if (atPlayer) banner(run, 'A debt collector remembered you.', 2);
  }

  function spareWeak(run) {
    const p = run.player;
    const reach = 170 + (p.up.honk || 0) * 36;
    let best = null;
    for (let i = 0; i < run.enemies.length; i++) {
      const e = run.enemies[i];
      if (!e.alive || e.submerged || e.boss) continue;
      if (e.hp / e.hpMax > 0.4) continue;
      if (Math.hypot(e.x - p.x, e.y - p.y) > reach) continue;
      if (!best || e.hp < best.hp) best = e;
    }
    if (!best) return;
    best.alive = false;
    burstPickup(run, best.x, best.y, 'xp', KINDS[best.kind].xp * 6);
    feed(run, 'You spared ' + best.name + '.');
    run.stats.kills += 1;
    achieve(run, 'spare');
    p.ult = Math.min(100, p.ult + 10);
    burst(run, best.x, best.y, '#c9b6ff', 12, 100);
  }

  function breakBox(run) {
    const p = run.player;
    if (p.boxT <= 0) return;
    p.boxT = 0;
    if (p.up.box) {
      run.decoy = { x: p.x, y: p.y, life: 3.4 + p.up.box * 1.2, r: 16 };
      for (const e of run.enemies) {
        if (e.alive && !e.boss && Math.hypot(e.x - p.x, e.y - p.y) <= 300) {
          e.decoyUntil = run.time + 1 + 0.4 * p.up.box;
        }
      }
    }
  }

  function movePlayer(run, dt) {
    const p = run.player;
    const input = run.input;
    if (run.train && run.train.riding) {
      p.dashT = Math.max(0, p.dashT - dt);
      return;
    }
    if (p.dashT > 0) {
      const sp = 1080;
      p.vx = p.dashX * sp;
      p.vy = p.dashY * sp;
      const travelT = Math.min(dt, p.dashT);
      const x = p.x, y = p.y;
      p.x += p.vx * travelT;
      p.y += p.vy * travelT;
      resolveEntity(run, p, true);
      clampPlayer(p);
      if (p.up.friction) {
        const dx = p.x - x, dy = p.y - y;
        const distance = Math.hypot(dx, dy);
        let offset = 18 - p.trailDistance;
        while (offset <= distance + 1e-8 && distance > 0) {
          if (run.zones.length < 120) run.zones.push({
            x: x + dx * offset / distance, y: y + dy * offset / distance, r: 28, delay: 0.12, age: -travelT * offset / distance,
            dmg: dmgOf(run, 14), team: 'player', kind: 'trail', hit: false,
          });
          offset += 18;
        }
        p.trailDistance = Math.max(0, 18 + distance - offset);
      }
      p.dashT = Math.max(0, p.dashT - travelT);
      if (p.up.dash) {
        for (let i = 0, count = run.enemies.length; i < count; i++) {
          const e = run.enemies[i];
          if (!e.alive || e.submerged || p.dashHit[e.id]) continue;
          if (segDist(e.x, e.y, x, y, p.x, p.y) < e.r + p.r) {
            p.dashHit[e.id] = 1;
            hurtEnemy(run, e, dmgOf(run, 8 + p.up.dash * 6), { by: 'player', angle: Math.atan2(-p.dashY, -p.dashX), src: 'dash' });
            p.ult = Math.min(100, p.ult + 4);
          }
        }
      }
      if (dt - travelT > 1e-9) movePlayer(run, dt - travelT);
      return;
    }

    let ax = input.x;
    let ay = input.y;
    const am = Math.hypot(ax, ay);
    if (am > 1) { ax /= am; ay /= am; }
    const biome = biomeAt(p.x, p.y);
    const ice = biome === 'ice' && !p.riding;
    const accel = ice ? 980 : (p.drifting ? 1500 : 3800);
    const fric = ice ? 0.28 : (p.drifting ? 2.1 : 7.5);
    p.vx += ax * accel * dt;
    p.vy += ay * accel * dt;
    const damp = Math.exp(-fric * dt);
    p.vx *= damp;
    p.vy *= damp;
    let max = moveSpeed(run) * (ice ? 1.35 : 1);
    if (biome === 'marsh') max *= p.riding ? 0.65 : 0.76;
    if (p.drifting) max *= 0.72;
    const sp = Math.hypot(p.vx, p.vy);
    const cap = ice ? max * 1.45 : max;
    if (p.surge > 0) p.surge -= dt;
    if (sp > cap && (p.surge <= 0 || biome === 'marsh')) {
      p.vx = (p.vx / sp) * cap;
      p.vy = (p.vy / sp) * cap;
    }
    if (p.riding && sp > 8) p.kartHeading = Math.atan2(p.vy, p.vx);
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    resolveEntity(run, p, false);
    clampPlayer(p);
    if (am > 0.1 && run.cosRng() < dt * 8) {
      burst(run, p.x, p.y + p.r * 0.4, ice ? '#e7f7ff' : '#d8c090', 1, 30);
    }
  }

  function clampPlayer(p) {
    p.x = clamp(p.x, p.r, WORLD - p.r);
    p.y = clamp(p.y, p.r, WORLD - p.r);
  }

  function updateGoose(run, dt) {
    const g = run.goose;
    if (!g) return;
    g.t += dt;
    if (g.phase === 'out') {
      g.x += g.vx * dt;
      g.y += g.vy * dt;
      if (g.t > 0.28) g.phase = 'back';
    } else {
      const p = run.player;
      const dx = p.x - g.x;
      const dy = p.y - g.y;
      const d = Math.hypot(dx, dy) || 1;
      g.x += (dx / d) * 660 * dt;
      g.y += (dy / d) * 660 * dt;
      if (d < 22 || g.t > 1.5) {
        run.goose = null;
        return;
      }
    }
    const stun = 0.8 + (run.player.up.honk || 0) * 0.16;
    for (let i = 0, count = run.enemies.length; i < count; i++) {
      const e = run.enemies[i];
      if (!e.alive || e.submerged || g.hit[e.id]) continue;
      if (Math.hypot(e.x - g.x, e.y - g.y) < e.r + 18) {
        g.hit[e.id] = 1;
        e.stun = Math.max(e.stun, stun);
        hurtEnemy(run, e, dmgOf(run, 10), { by: 'player', angle: Math.atan2(g.y - e.y, g.x - e.x), src: 'goose' });
      }
    }
  }

  function updateAllies(run, dt) {
    const p = run.player;
    run.orbit += dt * 1.7;
    const list = run.allies;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (!a.alive) continue;
      const ang = run.orbit + (i * TAU) / Math.max(1, list.length);
      const rad = p.r + 30;
      a.x = p.x + Math.cos(ang) * rad;
      a.y = p.y + Math.sin(ang) * rad;
      a.cd -= dt;
      if (a.cd <= 0) {
        const t = nearestEnemy(run, a.x, a.y, 400);
        if (t) {
          const an = Math.atan2(t.y - a.y, t.x - a.x);
          spawnShot(run, {
            x: a.x, y: a.y,
            vx: Math.cos(an) * 420, vy: Math.sin(an) * 420,
            r: 4, dmg: dmgOf(run, p.up.dex ? 14 : 7), team: 'player', life: 0.7, pierce: 0, kind: 'pal', src: 'pal',
          });
          a.cd = 0.7;
        } else a.cd = 0.2;
      }
    }
  }

  function pushEnemy(e, vx, vy) {
    const mass = e.boss ? 14 : Math.max(0.65, e.r / 16);
    e.pushX += vx / mass;
    e.pushY += vy / mass;
  }

  function updateEnemies(run, dt) {
    for (let i = 0; i < run.enemies.length; i++) {
      const e = run.enemies[i];
      if (!e.alive) continue;
      e.chargingThisTick = e.mode === 'dash' || e.mode === 'charge';
      e.flash = Math.max(0, e.flash - dt);
      if (e.shellHit > 0) e.shellHit -= dt;
      if (e.ramT > 0) e.ramT -= dt;
      if (e.tag > 0) e.tag -= dt;
      if (e.thornT > 0) e.thornT -= dt;
      // Fresh arrivals climb out of the ground before they can act.
      if (e.spawnT > 0) { e.spawnT -= dt; continue; }
      e.age += dt;
      if (e.pushX || e.pushY) {
        e.x = clamp(e.x + e.pushX * dt, e.r, WORLD - e.r);
        e.y = clamp(e.y + e.pushY * dt, e.r, WORLD - e.r);
        const damp = Math.exp(-8 * dt);
        e.pushX = Math.abs(e.pushX) < 1 ? 0 : e.pushX * damp;
        e.pushY = Math.abs(e.pushY) < 1 ? 0 : e.pushY * damp;
        resolveEntity(run, e, false);
      }
      if (e.burn > 0) {
        e.burn -= dt;
        e.burnTick -= dt;
        if (e.burnTick <= 0) {
          e.burnTick = 0.38;
          hurtEnemy(run, e, dmgOf(run, 3 + (run.player.up.burn || 1) * 2), { by: 'player', quiet: true, src: 'burn' });
          if (!e.alive) continue;
        }
      }
      if (e.stun > 0) {
        if (e.air) cancelLeap(run, e);
        if (e.dashLane) {
          e.dashLane = null;
          if (e.mode === 'brace' || e.mode === 'tell') {
            e.mode = 'idle';
            e.windup = 0;
            e.tell = 0;
          }
        }
        e.stun -= dt;
        e.vx *= Math.exp(-6 * dt);
        e.vy *= Math.exp(-6 * dt);
        e.x = clamp(e.x + e.vx * dt, e.r, WORLD - e.r);
        e.y = clamp(e.y + e.vy * dt, e.r, WORLD - e.r);
        resolveEntity(run, e, false);
        continue;
      }
      if (e.boss) updateBoss(run, e, dt);
      else updateFodder(run, e, dt);
      if (!e.alive) continue;
      e.x = clamp(e.x, e.r, WORLD - e.r);
      e.y = clamp(e.y, e.r, WORLD - e.r);
    }
  }

  function sightTarget(run, e) {
    const p = run.player;
    if (run.decoy && run.decoy.life > 0 && e.decoyUntil > run.time) return run.decoy;
    const boxed = p.boxT > 0 && Math.hypot(e.x - p.x, e.y - p.y) > 58;
    if (!boxed && !(p.inReeds && (e.kind === 'bandit' || e.kind === 'cop'))) return p;
    if (run.decoy && run.decoy.life > 0) return run.decoy;
    return null;
  }

  function seek(e, nx, ny, speed) {
    e.vx = nx * speed;
    e.vy = ny * speed;
  }

  function updateFodder(run, e, dt) {
    const committed = e.mode === 'brace' || e.mode === 'charge' || e.refileTo;
    const tgt = sightTarget(run, e) || (committed ? run.player : null);
    const tellDt = dt;
    if (e.affix === 'hasty') dt *= 1.38;
    const sp = KINDS[e.kind].speed * pace(run) * (e.elite ? 1.08 : 1);
    if (e.affix === 'vampiric') {
      e.healT -= dt;
      if (e.healT <= 0) {
        e.healT = 2.5;
        let healed = false;
        for (const other of run.enemies) {
          if (other === e || !other.alive || other.boss || other.submerged || other.hp >= other.hpMax) continue;
          if (Math.hypot(other.x - e.x, other.y - e.y) > 140) continue;
          other.hp = Math.min(other.hpMax, other.hp + other.hpMax * 0.08);
          healed = true;
        }
        if (healed) fx(run, 'mend', e.x, e.y, 140);
      }
    }
    if (e.kind === 'wader') {
      updateWader(run, e, tgt, e.mode === 'rising' ? tellDt : dt);
      return;
    }
    if (!tgt) {
      if (e.kind === 'meter') return;
      e.wander -= dt;
      if (e.wander <= 0) {
        const a = run.rng() * TAU;
        e.vx = Math.cos(a) * 36;
        e.vy = Math.sin(a) * 36;
        e.wander = 0.8 + run.rng() * 1.4;
      }
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      resolveEntity(run, e, false);
      return;
    }
    const dx = tgt.x - e.x;
    const dy = tgt.y - e.y;
    const d = Math.hypot(dx, dy) || 1;
    const nx = dx / d;
    const ny = dy / d;
    if (e.affix === 'armored' && e.kind !== 'bailiff') {
      e.face += clamp(angDiff(Math.atan2(dy, dx), e.face), -2 * dt, 2 * dt);
    }
    if (e.kind === 'powderkeg') {
      seek(e, nx, ny, sp * (e.fuse > 0 ? 1.25 : 1));
      if (d < 86) {
        if (e.fuse <= 0) sfx(run, 'hiss');
        e.fuse += tellDt;
        if (e.fuse > 0.98) {
          killEnemy(run, e, { by: e.tag > 0 ? 'player' : 'world' });
          return;
        }
      } else e.fuse = Math.max(0, e.fuse - dt * 0.45);
    } else if (e.kind === 'bandit') {
      e.shotCd -= dt;
      if (d < 470 && d > 150) {
        seek(e, nx, ny, 24);
        if (e.shotCd <= 0) {
          shoot(run, e, Math.atan2(dy, dx), 'arrow', 8, 330, 'bandit');
          e.shotCd = 1.4;
        }
      } else seek(e, nx, ny, sp);
    } else if (e.kind === 'crew') {
      if (e.refileTo || (e.refileT <= 0 && d > 220 && tgt === run.player)) {
        if (!e.refileTo) e.refileTo = landingBeside(run, tgt, e.r, 100, run.rng() * TAU);
        e.refiling += tellDt;
        seek(e, 0, 0, 0);
        if (e.refiling > 0.34) {
          if (e.refileTo) { e.x = e.refileTo.x; e.y = e.refileTo.y; }
          e.refileTo = null;
          e.refiling = 0;
          e.refileT = 4.2;
          sfx(run, 'refile');
        }
      } else {
        e.refileT -= dt;
        e.refiling = 0;
        seek(e, nx, ny, sp);
      }
    } else if (e.kind === 'bean') {
      if (e.windup > 0) {
        e.windup -= tellDt;
        seek(e, 0, 0, 0);
        if (e.windup <= 0 && Math.hypot(tgt.x - e.x, tgt.y - e.y) < e.r + 36) {
          if (tgt === run.player) {
            if (takeDamage(run, 14, 'bean')) {
              run.player.vx += nx * 460;
              run.player.vy += ny * 460;
            }
          } else if (run.decoy) run.decoy.life -= 1.4;
          sfx(run, 'shove');
        }
      } else if (d < e.r + 48) {
        e.windup = 0.5;
        seek(e, 0, 0, 0);
      } else seek(e, nx, ny, sp);
    } else if (e.kind === 'boo') {
      // Freezes while you face it. Floats through walls when you do not.
      const look = Math.abs(angDiff(Math.atan2(-dy, -dx), run.player.facing));
      e.shy = tgt === run.player && look < 1.05 && d < 620;
      if (e.shy) seek(e, 0, 0, 0);
      else seek(e, nx, ny, sp);
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      return;
    } else if (e.kind === 'slime' || e.kind === 'slimelet') {
      const hop = Math.max(0, Math.sin(run.time * 5.2 + e.id));
      seek(e, nx, ny, sp * (0.2 + hop * 1.7));
    } else if (e.kind === 'pest') {
      // Flutters in on a weave rather than a straight line.
      const w = Math.sin(run.time * 7 + e.id * 1.7) * 0.8;
      seek(e, nx - ny * w, ny + nx * w, sp);
    } else if (e.kind === 'meter') {
      // Bolted down. Charges in four directions, then the other four.
      seek(e, 0, 0, 0);
      if (e.age > 26) {
        e.alive = false;
        fx(run, 'poof', e.x, e.y, e.r);
        return;
      }
      if (e.windup > 0) {
        e.windup -= tellDt;
        if (e.windup <= 0) {
          const base = e.shotN % 2 ? Math.PI / 4 : 0;
          e.shotN += 1;
          for (let i = 0; i < 4; i++) shoot(run, e, base + (i * Math.PI) / 2, 'coin', 7, 215, 'meter');
          sfx(run, 'turret', e.x);
          e.shotCd = 2.3;
        }
      } else {
        e.shotCd -= dt;
        if (e.shotCd <= 0 && d < 560) e.windup = 0.55;
      }
      return;
    } else if (e.kind === 'bailiff') {
      // Turns slowly to keep its shield between you and it, then charges.
      const want = Math.atan2(dy, dx);
      if (e.mode === 'charge') {
        const travelT = Math.min(dt, e.chargeT);
        e.chargeT -= dt;
        seek(e, Math.cos(e.face), Math.sin(e.face), e.chargeSpeed * travelT / dt);
        if (e.chargeT <= 0) { e.mode = 'idle'; e.aiT = 0; }
      } else if (e.mode === 'brace') {
        e.windup -= tellDt;
        seek(e, 0, 0, 0);
        if (e.dashLane) e.dashLane.u = clamp(1 - e.windup / 0.6, 0, 1);
        if (e.windup <= 0) {
          e.dashLane = null;
          e.mode = 'charge';
          e.chargeT = 0.55;
          sfx(run, 'shove', e.x);
        }
      } else {
        e.face += clamp(angDiff(want, e.face), -2.1 * dt, 2.1 * dt);
        seek(e, nx, ny, sp);
        e.aiT += dt;
        if (e.aiT > 4.4 && d < 330 && d > 90) {
          e.mode = 'brace';
          e.windup = 0.6;
          e.face = want;
          seek(e, 0, 0, 0);
          e.chargeSpeed = sp * 3.1;
          e.dashLane = { x: e.x, y: e.y, ang: want, len: e.chargeSpeed * 0.55, half: e.r, u: 0 };
        }
      }
    } else if (e.kind === 'cop') {
      e.shotCd -= dt;
      if (d < 430 && d > 140) {
        seek(e, nx, ny, 30);
        if (e.shotCd <= 0) {
          shoot(run, e, Math.atan2(dy, dx), 'bullet', 7, 360, 'cop');
          e.shotCd = 0.95;
        }
      } else seek(e, nx, ny, sp);
    } else {
      seek(e, nx, ny, sp);
    }
    e.x += e.vx * dt;
    e.y += e.vy * dt;
    resolveEntity(run, e, false);
  }

  function updateWader(run, e, target, dt) {
    e.aiT -= dt;
    if (e.mode === 'rising') {
      if (e.aiT > 0) return;
      e.submerged = false;
      e.mode = 'rest';
      e.aiT = 2;
      sfx(run, 'surface', e.x);
      fx(run, 'splash', e.x, e.y, 58);
      if (Math.hypot(run.player.x - e.x, run.player.y - e.y) < 58 + run.player.r) {
        takeDamage(run, 13, 'wader');
      }
    } else if (e.mode === 'dive') {
      if (target) {
        const dx = target.x - e.x, dy = target.y - e.y;
        const distance = Math.hypot(dx, dy) || 1;
        const travel = Math.min(dt * 260, Math.max(0, distance - 24));
        e.x += dx / distance * travel;
        e.y += dy / distance * travel;
        e.face = Math.atan2(dy, dx);
        if (distance < 44 || e.aiT <= 0) {
          e.mode = 'rising';
          e.aiT = 0.6;
          resolveEntity(run, e, false);
        }
      } else if (e.aiT <= 0) {
        e.mode = 'rising';
        e.aiT = 0.6;
      }
    } else if (e.aiT <= 0 && target) {
      e.mode = 'dive';
      e.submerged = true;
      e.pushX = e.pushY = 0;
      e.aiT = 2.2;
      sfx(run, 'submerge', e.x);
    }
  }

  function updateBoss(run, e, dt) {
    if (e.kind === 'boss1') bossBrickling(run, e, dt);
    else if (e.kind === 'boss2') bossAuditor(run, e, dt);
    else if (e.kind === 'sump') updateSump(run, e, dt);
    else bossLandlord(run, e, dt);
    if (!e.air) resolveEntity(run, e, false);
  }

  // A boss crossing a health line stops to make a scene about it.
  function bossPhase(run, e, n, line) {
    if (e.phase >= n) return false;
    e.phase = n;
    e.stun = Math.max(e.stun, 0.9);
    e.mode = 'idle';
    if (e.air) cancelLeap(run, e);
    banner(run, line, 2.6);
    sfx(run, 'phase', e.x);
    fx(run, 'phase', e.x, e.y, e.r, e.kind);
    run.shake = Math.max(run.shake || 0, 0.5);
    return true;
  }

  function cancelLeap(run, e) {
    if (e.landingZone) {
      e.landingZone.cancelled = true;
      e.landingZone = null;
    }
    e.air = false;
    e.hop = 0;
    e.vx = e.vy = 0;
  }

  function bossBrickling(run, e, dt) {
    const p = run.player;
    if (e.hp < e.hpMax * 0.5 && bossPhase(run, e, 2, 'Baron Brick stops asking nicely.')) {
      e.leapCd = 2.2;
      e.rainCd = 3.4;
      return;
    }
    if (e.air) {
      // Mid-leap: glide to the marked spot, then land on it.
      e.leapT += dt;
      e.landingZone.age = Math.min(e.leapLen, e.leapT);
      const k = Math.min(1, e.leapT / e.leapLen);
      e.x = e.fromX + (e.toX - e.fromX) * k;
      e.y = e.fromY + (e.toY - e.fromY) * k;
      e.hop = Math.sin(k * Math.PI);
      if (k >= 1) {
        const zone = e.landingZone;
        cancelLeap(run, e);
        applyZone(run, zone);
        for (let i = 0; i < 8; i++) shoot(run, e, (i / 8) * TAU + 0.2, 'brick', 8, 190, 'boss1');
        sfx(run, 'slam', e.x);
        fx(run, 'slam', e.x, e.y, zone.r);
      }
      return;
    }
    const dx = p.x - e.x;
    const dy = p.y - e.y;
    const d = Math.hypot(dx, dy) || 1;
    const fast = e.phase > 1 ? 1.3 : 1;
    seek(e, dx / d, dy / d, KINDS.boss1.speed * fast);
    e.x += e.vx * dt;
    e.y += e.vy * dt;
    e.aiT += dt;
    if (e.aiT > 2.5) {
      e.aiT = 0;
      run.zones.push({
        x: p.x, y: p.y, r: e.phase > 1 ? 120 : 100,
        delay: 0.55, age: 0, dmg: 18, team: 'enemy', cause: 'boss1', kind: 'slam', hit: false,
      });
      if (run.rng() < 0.85 && countFodder(run) < 12) {
        for (let i = 0; i < 2; i++) {
          run.enemies.push(makeEnemy(run, 'brickling', e.x + (i ? 46 : -46), e.y + 20));
        }
      }
    }
    if (e.phase < 2) return;
    e.leapCd -= dt;
    if (e.leapCd <= 0 && d > 120) {
      e.leapCd = 6.4;
      e.air = true;
      e.leapT = 0;
      e.leapLen = 0.95;
      e.fromX = e.x;
      e.fromY = e.y;
      e.toX = clamp(p.x, 80, WORLD - 80);
      e.toY = clamp(p.y, 80, WORLD - 80);
      e.landingZone = {
        ownerId: e.id, x: e.toX, y: e.toY, r: 136, delay: 0.95, age: 0, dmg: 22,
        team: 'enemy', cause: 'boss1', kind: 'leap', hit: false,
      };
      run.zones.push(e.landingZone);
      sfx(run, 'leap', e.x);
      fx(run, 'leap', e.x, e.y, e.r);
    }
    e.rainCd -= dt;
    if (e.rainCd <= 0) {
      e.rainCd = 5.2;
      // Loose masonry: a handful of marked spots around you, landing in turn.
      for (let i = 0; i < 4; i++) {
        const a = run.rng() * TAU;
        const r = 50 + run.rng() * 170;
        run.zones.push({
          x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r, r: 54,
          delay: 0.8 + i * 0.16, age: 0, dmg: 12,
          team: 'enemy', cause: 'boss1', kind: 'rain', hit: false,
        });
      }
      sfx(run, 'rain', p.x);
    }
  }

  function redTape(run, x, y, delay, diag) {
    // Two crossing strips of red tape. The gaps between them are safe.
    if (diag) {
      run.zones.push({ x: x - 130, y: y, hw: 24, hh: 430, delay: delay, age: 0, dmg: 14, team: 'enemy', cause: 'tape', kind: 'tape', hit: false });
      run.zones.push({ x: x + 130, y: y, hw: 24, hh: 430, delay: delay, age: 0, dmg: 14, team: 'enemy', cause: 'tape', kind: 'tape', hit: false });
    } else {
      run.zones.push({ x: x, y: y, hw: 430, hh: 24, delay: delay, age: 0, dmg: 14, team: 'enemy', cause: 'tape', kind: 'tape', hit: false });
      run.zones.push({ x: x, y: y, hw: 24, hh: 430, delay: delay, age: 0, dmg: 14, team: 'enemy', cause: 'tape', kind: 'tape', hit: false });
    }
    sfx(run, 'tape', x);
  }

  function bossAuditor(run, e, dt) {
    const p = run.player;
    const dx = p.x - e.x;
    const dy = p.y - e.y;
    const d = Math.hypot(dx, dy) || 1;
    if (!e.didMeet && e.hp < e.hpMax * 0.45) {
      e.didMeet = true;
      e.phase = 2;
      e.stun = 4.2;
      e.mode = 'meet';
      e.dashLane = null;
      banner(run, 'Surprise inspection. The auditor is chairing.', 3);
      sfx(run, 'meeting');
      fx(run, 'phase', e.x, e.y, e.r, e.kind);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU;
        const c = makeEnemy(run, 'crew', e.x + Math.cos(a) * 70, e.y + Math.sin(a) * 70);
        shine(run, c);
        run.enemies.push(c);
      }
      return;
    }
    if (e.mode === 'tell') {
      e.tell -= dt;
      if (e.dashLane) e.dashLane.u = clamp(1 - e.tell / e.tellLen, 0, 1);
      if (e.tell <= 0) {
        e.mode = 'dash';
        e.dashLeft = 0.2;
        e.dashHit = false;
        e.dashLane = null;
      }
      return;
    }
    if (e.mode === 'dash') {
      const travel = 760 * Math.min(dt, e.dashLeft);
      e.x += e.dx * travel;
      e.y += e.dy * travel;
      if (!e.dashHit && Math.hypot(p.x - e.x, p.y - e.y) < e.r + p.r + 8) {
        e.dashHit = true;
        takeDamage(run, 16, 'boss2');
      }
      e.dashLeft -= dt;
      if (e.dashLeft <= 0) {
        e.dashesLeft -= 1;
        if (e.dashesLeft > 0) {
          tellBossDash(run, e, 0.28);
        } else e.mode = 'idle';
      }
      return;
    }
    const speed = d < 190 ? -70 : KINDS.boss2.speed * 0.55;
    seek(e, dx / d, dy / d, Math.abs(speed));
    if (speed < 0) { e.vx *= -1; e.vy *= -1; }
    e.x += e.vx * dt;
    e.y += e.vy * dt;
    e.cycle += dt;
    e.shotCd -= dt;
    if (e.shotCd <= 0) {
      const a = Math.atan2(dy, dx);
      const fan = e.phase > 1 ? 2 : 1;
      for (let i = -fan; i <= fan; i++) shoot(run, e, a + i * 0.18, 'knife', 9, 340, 'boss2');
      e.shotCd = 2.05;
    }
    e.tapeCd = (e.tapeCd == null ? 4.5 : e.tapeCd) - dt;
    if (e.tapeCd <= 0) {
      e.tapeCd = e.phase > 1 ? 5.4 : 7;
      redTape(run, p.x, p.y, 0.95, false);
      if (e.phase > 1) redTape(run, p.x, p.y, 1.55, true);
    }
    if (e.cycle > 3.3) {
      e.cycle = 0;
      e.dashesLeft = 3;
      tellBossDash(run, e, 0.46);
    }
  }

  function tellBossDash(run, e, duration) {
    const ang = Math.atan2(run.player.y - e.y, run.player.x - e.x);
    e.dx = Math.cos(ang);
    e.dy = Math.sin(ang);
    e.mode = 'tell';
    e.tell = e.tellLen = duration;
    e.dashLane = { x: e.x, y: e.y, ang, len: 760 * 0.2, half: e.r + 8, u: 0 };
  }

  function bossLandlord(run, e, dt) {
    const p = run.player;
    if (e.hp < e.hpMax * 0.66 && bossPhase(run, e, 2, 'The landlord reads the small print aloud.')) {
      // Enforcement arrives with the paperwork.
      for (let i = 0; i < 2; i++) {
        const b = makeEnemy(run, 'bailiff', e.x + (i ? 80 : -80), e.y + 40);
        b.spawnT = 0.5;
        run.enemies.push(b);
        fx(run, 'spawn', b.x, b.y, b.r);
      }
      e.noticeCd = 2.4;
      e.spiral = 0;
      return;
    }
    if (e.hp < e.hpMax * 0.33 && bossPhase(run, e, 3, 'Final notice.')) {
      run.zones.push({
        x: p.x, y: WORLD / 2, hw: 36, hh: WORLD / 2, delay: 1.1, age: 0, dmg: 24,
        team: 'enemy', cause: 'dragon', kind: 'line', hit: false,
      });
      sfx(run, 'dragon');
      return;
    }
    if (e.mode === 'recover') {
      e.recoverT -= dt;
      if (e.recoverT <= 0) e.mode = 'idle';
      return;
    }
    e.hover = (e.hover || 0) + dt;
    const tx = p.x + Math.cos(e.hover * 0.65) * 230;
    const ty = p.y + Math.sin(e.hover * 0.55) * 170;
    const dx = tx - e.x;
    const dy = ty - e.y;
    const d = Math.hypot(dx, dy) || 1;
    seek(e, dx / d, dy / d, 96);
    e.x += e.vx * dt;
    e.y += e.vy * dt;
    if (e.spiral > 0) {
      // A turning stream of bells instead of a ring. Walk with the gap.
      e.spiral -= dt;
      if (e.spiral <= 0) {
        e.mode = 'recover';
        e.recoverT = 0.85;
        seek(e, 0, 0, 0);
        return;
      }
      e.spiralT -= dt;
      if (e.spiralT <= 0) {
        e.spiralT = 0.13;
        e.spiralA += 0.42;
        shoot(run, e, e.spiralA, 'bell', 8, 175, 'boss3');
        shoot(run, e, e.spiralA + Math.PI, 'bell', 8, 175, 'boss3');
      }
    } else {
      e.shotCd -= dt;
      if (e.shotCd <= 0) {
        e.shotCd = 2.25;
        e.volley = (e.volley || 0) + 1;
        if (e.phase > 1 && e.volley % 3 === 0) {
          e.spiral = 1.7;
          e.spiralT = 0;
          e.spiralA = e.hover;
          sfx(run, 'spiral', e.x);
        } else {
          const n = e.phase > 2 ? 11 : 9;
          for (let i = 0; i < n; i++) {
            shoot(run, e, e.hover + (i / n) * TAU, 'bell', 9, 165, 'boss3');
          }
        }
      }
    }
    e.feeT = (e.feeT == null ? 1.6 : e.feeT) - dt;
    if (e.feeT <= 0) {
      e.feeT = 4.3;
      run.zones.push({
        x: p.x, y: p.y, r: 82, delay: 0.7, age: 0, dmg: 16,
        team: 'enemy', cause: 'boss3', kind: 'fee', hit: false,
      });
      if (e.phase > 2) {
        // The second fee lands where you were heading.
        run.zones.push({
          x: clamp(p.x + p.vx * 0.9, 40, WORLD - 40), y: clamp(p.y + p.vy * 0.9, 40, WORLD - 40),
          r: 70, delay: 1.05, age: 0, dmg: 16,
          team: 'enemy', cause: 'boss3', kind: 'fee', hit: false,
        });
      }
    }
    if (e.phase > 1) {
      e.noticeCd -= dt;
      if (e.noticeCd <= 0) {
        e.noticeCd = e.phase > 2 ? 4.2 : 5.6;
        const a = Math.atan2(p.y - e.y, p.x - e.x);
        const n = e.phase > 2 ? 3 : 2;
        for (let i = 0; i < n; i++) shoot(run, e, a + (i - (n - 1) / 2) * 0.7, 'notice', 10, 150, 'notice');
        sfx(run, 'notice', e.x);
      }
    }
    if (!e.didDragon && e.hp < e.hpMax * 0.5) {
      e.didDragon = true;
      run.zones.push({
        x: WORLD / 2, y: p.y, hw: WORLD / 2, hh: 36, delay: 0.85, age: 0, dmg: 24,
        team: 'enemy', cause: 'dragon', kind: 'line', hit: false,
      });
      banner(run, 'A dragon is doing a flyby.', 3);
      sfx(run, 'dragon');
    }
  }

  // Each nozzle turns through the same arc, one third of a turn apart.
  const JET_LENGTH = 420, JET_RADIUS = 11;
  function updateSump(run, e, dt) {
    const p = run.player;
    if (e.phase === 1 && e.hp <= e.hpMax * 0.5) {
      bossPhase(run, e, 2, 'The needle has passed the last mark.');
      e.aiT = 0.4;
      return;
    }
    if (Math.hypot(p.x - e.x, p.y - e.y) > 620 && e.mode === 'idle') return;
    e.aiT -= dt;
    if (e.phase === 1) {
      if (e.aiT > 0) return;
      e.aiT = 5.2;
      for (let i = 0; i < 2; i++) {
        run.zones.push({ kind: 'flood', team: 'enemy', cause: 'sump', x: e.x, y: e.y,
          age: 0, delay: 0.55 + i * 1.05, r: 0, width: 10, dmg: 14, hit: false });
      }
      if (countKind(run, 'slimelet') < 4) {
        const drop = makeEnemy(run, 'slimelet', e.x + e.r + 16, e.y);
        drop.spawnT = 0.4;
        run.enemies.push(drop);
      }
      sfx(run, 'flood', e.x);
    } else if (e.mode === 'jets') {
      if (e.aiT <= 0) {
        e.mode = 'idle';
        e.aiT = 1.65;
        e.pressure = 0;
        return;
      }
      e.face += dt * 0.95;
      for (let i = 0; i < 3; i++) {
        const a = e.face + i * TAU / 3;
        if (segDist(p.x, p.y, e.x, e.y, e.x + Math.cos(a) * JET_LENGTH,
            e.y + Math.sin(a) * JET_LENGTH) < p.r + JET_RADIUS) {
          takeDamage(run, 15, 'sump');
          break;
        }
      }
    } else if (e.mode === 'pressure') {
      e.pressure = clamp(1 - e.aiT / 1.1, 0, 1);
      if (e.aiT <= 0) { e.mode = 'jets'; e.aiT = 1.6; }
    } else if (e.aiT <= 0) {
      e.mode = 'pressure';
      e.pressure = 0;
      e.aiT = 1.1;
      e.face = Math.atan2(p.y - e.y, p.x - e.x) - 0.5;
      sfx(run, 'overpressure', e.x);
    }
  }

  function shoot(run, e, ang, kind, dmg, speed, cause) {
    spawnShot(run, {
      x: e.x + Math.cos(ang) * (e.r + 8),
      y: e.y + Math.sin(ang) * (e.r + 8),
      vx: Math.cos(ang) * speed,
      vy: Math.sin(ang) * speed,
      r: kind === 'bell' || kind === 'brick' ? 8 : kind === 'notice' ? 9 : 5,
      dmg: dmg,
      team: 'enemy',
      life: kind === 'notice' ? 4.6 : 2.6,
      seek: kind === 'notice' ? 1.9 : 0,
      pierce: 0,
      kind: kind,
      cause: cause,
    });
  }

  function updateProjectiles(run, dt) {
    const p = run.player;
    for (let i = 0; i < run.projectiles.length; i++) {
      const s = run.projectiles[i];
      if (!s.alive) continue;
      if (s.homing) {
        if (s.team === 'enemy') { if (!p.inReeds) { s.tx = p.x; s.ty = p.y; } }
        else {
          const t = strongestEnemy(run);
          if (t) { s.tx = t.x; s.ty = t.y; }
        }
        const dx = s.tx - s.x;
        const dy = s.ty - s.y;
        const d = Math.hypot(dx, dy) || 1;
        const want = Math.min(520, 90 + 9000 / d);
        s.vx = (dx / d) * want;
        s.vy = (dy / d) * want;
      }
      if (s.seek && !p.inReeds) {
        // Notices curve after you at a fixed turn rate, so a dash shakes them.
        const sp = Math.hypot(s.vx, s.vy) || 1;
        const cur = Math.atan2(s.vy, s.vx);
        const turn = clamp(angDiff(Math.atan2(p.y - s.y, p.x - s.x), cur), -s.seek * dt, s.seek * dt);
        s.vx = Math.cos(cur + turn) * sp;
        s.vy = Math.sin(cur + turn) * sp;
      }
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.life -= dt;
      if (s.life <= 0 || s.x < -80 || s.y < -80 || s.x > WORLD + 80 || s.y > WORLD + 80) {
        s.alive = false;
        continue;
      }
      if (s.kind !== 'bowl' && hitsSolid(run, s.x, s.y, s.r)) {
        s.alive = false;
        continue;
      }
      if (s.team === 'player') {
        for (let n = 0, count = run.enemies.length; n < count; n++) {
          const e = run.enemies[n];
          if (!e.alive || e.submerged) continue;
          if (s.hit && s.hit[e.id]) continue;
          if (Math.hypot(e.x - s.x, e.y - s.y) < e.r + s.r) {
            if (e.kind === 'bailiff' && e.stun <= 0 && e.spawnT <= 0 && s.kind !== 'bowl' && s.kind !== 'blueshell' &&
                Math.abs(angDiff(Math.atan2(s.y - e.y, s.x - e.x), e.face)) < 1.05) {
              // The shield eats anything fired at its front.
              s.alive = false;
              sfx(run, 'guard', e.x);
              fx(run, 'guard', s.x, s.y, e.face);
              break;
            }
            s.hit = s.hit || {};
            s.hit[e.id] = 1;
            hurtEnemy(run, e, s.dmg, { by: 'player', angle: Math.atan2(-s.vy, -s.vx), burn: s.burn, chain: s.chain, src: s.src || 'tears' });
            if (s.kind === 'blueshell') {
              const br = 95;
              run.impacts.push({ x: e.x, y: e.y, r: br, life: 0.24, color: '#6dd5ff' });
              burst(run, e.x, e.y, '#6dd5ff', 14, 150);
              sfx(run, 'boom', e.x);
              for (let j = 0, total = run.enemies.length; j < total; j++) {
                const o = run.enemies[j];
                if (!o.alive || o === e || o.submerged) continue;
                if (Math.hypot(o.x - e.x, o.y - e.y) < br + o.r) {
                  hurtEnemy(run, o, Math.round(s.dmg * 0.5), { by: 'player', nocrit: true, src: 'ice' });
                }
              }
            }
            s.pierce -= 1;
            if (s.pierce < 0) { s.alive = false; break; }
          }
        }
      } else if (!p.inReeds && Math.hypot(p.x - s.x, p.y - s.y) < p.r + s.r) {
        s.alive = false;
        takeDamage(run, s.dmg, s.cause || 'zone');
      }
    }
  }

  function updateZones(run, dt) {
    for (let i = 0; i < run.zones.length; i++) {
      const z = run.zones[i];
      if (z.kind === 'leap') continue; // The leaping Baron owns this clock and impact.
      z.age += dt;
      if (z.kind === 'flood') {
        if (z.age < z.delay) continue;
        z.r = (z.age - z.delay) * 215;
        const distance = Math.hypot(run.player.x - z.x, run.player.y - z.y);
        if (!z.hit && Math.abs(distance - z.r) <= z.width + run.player.r) {
          z.hit = true;
          takeDamage(run, z.dmg, 'sump');
        }
        continue;
      }
      if (!z.hit && z.age >= z.delay) {
        z.hit = true;
        applyZone(run, z);
        if (z.team === 'enemy') sfx(run, 'boom', z.x);
        else sfx(run, 'thud', z.x);
        fx(run, 'zone', z.x, z.y, z.r || Math.max(z.hw, z.hh), z.team + ':' + z.kind);
        run.impacts.push({ x: z.x, y: z.y, r: z.r || Math.max(z.hw, z.hh), life: 0.22, color: z.team === 'player' ? '#ffd23f' : '#ff6a4a' });
      }
    }
    // drop expired without allocating a filter storm every time: mark later in sweep
  }

  function zoneContains(z, x, y, r) {
    if (z.r) return Math.hypot(x - z.x, y - z.y) < z.r + r;
    return Math.abs(x - z.x) < z.hw + r && Math.abs(y - z.y) < z.hh + r;
  }

  function applyZone(run, z) {
    const p = run.player;
    if (z.team !== 'player' && zoneContains(z, p.x, p.y, p.r)) {
      takeDamage(run, z.dmg, z.cause || 'zone');
    }
    if (z.team !== 'enemy') {
      for (let i = 0, count = run.enemies.length; i < count; i++) {
        const e = run.enemies[i];
        if (!e.alive) continue;
        if (zoneContains(z, e.x, e.y, e.r)) hurtEnemy(run, e, z.dmg, { by: 'player', angle: Math.atan2(z.y - e.y, z.x - e.x), src: SOURCES[z.kind] ? z.kind : 'other' });
      }
    }
  }

  function updateTrain(run, dt) {
    const t = run.train;
    if (!t) return;
    const p = run.player;
    if (t.warn > 0) {
      t.warn -= dt;
      return;
    }
    t.x += t.speed * dt;
    const inBand = Math.abs(p.y - t.y) < 34 && p.x > t.x - 30 && p.x < t.x + 500;
    if (!t.riding && inBand && (p.dashT > 0 || run.buffered.dash)) {
      t.riding = true;
      achieve(run, 'train');
    }
    if (t.riding) {
      p.x = t.x + 220;
      p.y = t.y;
      p.iframes = Math.max(p.iframes, 0.12);
      p.vx = t.speed;
      p.vy = 0;
    } else if (inBand) {
      takeDamage(run, 22, 'train');
    }
    if (t.x > WORLD + 180) {
      if (t.riding) {
        p.vx = Math.min(420, t.speed * 0.35);
        p.vy = 0;
      }
      run.train = null;
    }
  }

  function updatePickups(run, dt) {
    const p = run.player;
    const magnet = 128 + (p.up.magnet || 0) * 78 + (p.magnetBonus || 0);
    for (let i = 0; i < run.pickups.length; i++) {
      const item = run.pickups[i];
      if (!item.alive) continue;
      item.life -= dt;
      if (item.kind !== 'stain' && item.life <= 0) { item.alive = false; continue; }
      item.vx *= Math.exp(-3 * dt);
      item.vy *= Math.exp(-3 * dt);
      if (item.delay > 0) {
        item.delay -= dt;
        item.x += item.vx * dt;
        item.y += item.vy * dt;
        continue;
      }
      const dx = p.x - item.x;
      const dy = p.y - item.y;
      const d = Math.hypot(dx, dy) || 1;
      const pull = item.kind === 'xp' || item.kind === 'bell';
      if (pull && d < magnet) {
        const sp = 220 + (magnet - d) * 2.2;
        item.vx += (dx / d) * sp * dt * 6;
        item.vy += (dy / d) * sp * dt * 6;
      }
      item.x += item.vx * dt;
      item.y += item.vy * dt;
      // The coin radar never pulls a heart, a mushroom or lost property, so one that pops
      // out of a supply block, or slides into a tree or house, would sit there out of
      // reach. Keep it on open ground on the island, where the player can walk up to it.
      if (!pull) {
        const at = dropSpot(run, item.x, item.y, item.r);
        item.x = at.x;
        item.y = at.y;
      }
      if (d < p.r + item.r + 6) collect(run, item);
    }
  }

  function collect(run, item) {
    const p = run.player;
    item.alive = false;
    fx(run, 'pick', item.x, item.y, 0, item.kind);
    if (item.kind === 'xp') {
      p.xp += item.value * (1 + (p.xpBonus || 0)) * cl(run, 'xp');
      sfx(run, 'xp');
    } else if (item.kind === 'bell' || item.kind === 'stain') {
      p.bells += item.value;
      if (!item.ring) {
        p.earned += item.value;
        run.stats.earned += item.value;
      }
      sfx(run, 'coin');
      if (item.value >= 8 || item.kind === 'stain') floatText(run, p.x, p.y - 20, '+' + Math.round(item.value), '#ffd23f');
      if (item.kind === 'stain') {
        banner(run, 'Retrieved the lost property.', 2);
        achieve(run, 'stain');
        run.stainCleared = true;
      }
    } else if (item.kind === 'heart') {
      const before = p.hp;
      p.hp = Math.min(p.hpMax, p.hp + 24 * (item.value || 1));
      floatText(run, p.x, p.y - 22, '+' + Math.round(p.hp - before), '#8dff9a');
      sfx(run, 'heal');
    } else if (item.kind === 'mushroom') {
      p.mushroomT = 6.6 * (item.value || 1);
      banner(run, 'Boiler boost.', 1);
      sfx(run, 'power');
    }
  }

  function updateWorld(run, dt) {
    const p = run.player;
    for (let i = 0; i < run.props.length; i++) {
      const prop = run.props[i];
      if (prop.bounce > 0) prop.bounce = Math.max(0, prop.bounce - dt * 3);
      if (prop.cd > 0) prop.cd -= dt;
    }
    for (let i = 0; i < run.walls.length; i++) {
      const w = run.walls[i];
      w.life -= dt;
      if (w.life <= 0) w.alive = false;
    }
    if (run.decoy) {
      run.decoy.life -= dt;
      if (run.decoy.life <= 0) run.decoy = null;
    }
    if (run.fireRest > 0) run.fireRest -= dt;
    if (run.pipeCd > 0) run.pipeCd -= dt;

    const fire = run.props.find(function (prop) { return prop.kind === 'bonfire'; });
    run.nearFire = Math.hypot(p.x - fire.x, p.y - fire.y) < 58;
    if (run.nearFire && run.fireRest <= 0 && !run.input.x && !run.input.y && Math.hypot(p.vx, p.vy) < 36 && p.dashT <= 0 && !p.riding) {
      run.channel += dt;
      if (run.channel >= 1.05) {
        run.channel = 0;
        run.fireRest = 7;
        p.estus = p.estusMax;
        p.stars = 0;
        p.hp = Math.min(p.hpMax, p.hp + 20);
        run.stats.rested += 1;
        payLandlord(run);
        sfx(run, 'fire');
        burst(run, fire.x, fire.y, '#ffb703', 14, 80);
      }
    } else run.channel = 0;

    const shopD = Math.hypot(p.x - MERCHANT.x, p.y - MERCHANT.y);
    run.nearShop = shopD < 66;
    if (shopD > 96) run.shopLock = false;
    if (run.nearShop && !run.shopLock && Math.hypot(p.vx, p.vy) < 48 && p.dashT <= 0 && !p.riding) {
      run.shopT += dt;
      if (run.shopT >= 0.55) openShop(run);
    } else run.shopT = 0;
    if (run.shop) {
      run.shop.restockT -= dt;
      if (run.shop.restockT <= 0) restock(run);
    }

    // A train rider passes over the chutes without dropping in.
    if (run.pipeCd <= 0 && !p.riding && !(run.train && run.train.riding)) {
      const pipes = [];
      for (let i = 0; i < run.props.length; i++) if (run.props[i].kind === 'pipe') pipes.push(run.props[i]);
      for (let i = 0; i < pipes.length; i++) {
        if (Math.hypot(p.x - pipes[i].x, p.y - pipes[i].y) < 26) {
          const b = pipes[pipes[i].dest];
          p.x = b.x + 56;
          p.y = b.y + 10;
          p.vx = 0;
          p.vy = 0;
          p.iframes = Math.max(p.iframes, 0.55);
          run.pipeCd = 0.85;
          sfx(run, 'pipe');
          break;
        }
      }
    }

    if (biomeAt(p.x, p.y) === 'lava' && !onLavaPad(p.x, p.y)) {
      p.lavaT -= dt;
      if (p.lavaT <= 0) {
        p.lavaT = 0.48;
        takeDamage(run, p.hero === 'puff' ? 4 : 10, 'lava', { ignoreBrief: true });
      }
    }

    if (run.meeting) {
      run.meeting.life -= dt;
      if (Math.hypot(p.x - run.meeting.x, p.y - run.meeting.y) < p.r + 22) emergency(run);
      else if (run.meeting.life <= 0) run.meeting = null;
    }

    if (run.supply) {
      const s = run.supply;
      if (s.phase === 'fall') {
        s.y += 240 * dt;
        if (s.y >= s.land) {
          s.y = s.land;
          s.phase = 'wait';
          sfx(run, 'thud');
        }
      } else {
        s.life -= dt;
        if (Math.hypot(p.x - s.x, p.y - s.y) < p.r + 26) openSupply(run);
        else if (s.life <= 0) run.supply = null;
      }
    }
  }

  function payLandlord(run) {
    const p = run.player;
    const avail = Math.floor(p.bells);
    const owed = Math.round(run.note);
    if (avail <= 0 || owed <= 0) {
      banner(run, 'The fire refills the flask.', 2);
      return;
    }
    const pay = Math.min(avail, owed);
    p.bells = Math.max(0, Math.round(p.bells - pay));
    run.note = Math.max(0, owed - pay);
    run.stats.paid += pay;
    if (run.note <= 0) {
      achieve(run, 'note');
      run.noteBase = Math.round(run.noteBase * 2 + 50);
      run.note = run.noteBase;
      p.dmgBonus += 0.08;
      banner(run, 'The landlord capitalized the interest.', 3);
    } else {
      banner(run, 'You paid ' + pay + ' toward the note.', 2);
    }
    sfx(run, 'coin');
  }

  function wareOf(id) {
    for (let i = 0; i < WARES.length; i++) if (WARES[i].id === id) return WARES[i];
    return null;
  }

  function restock(run) {
    const bought = run.shop ? run.shop.bought : {};
    const pool = WARES.slice();
    const stock = [];
    while (stock.length < 4 && pool.length) {
      const w = pool.splice((run.rng() * pool.length) | 0, 1)[0];
      stock.push({ id: w.id, name: w.name, desc: w.desc, sold: false });
    }
    run.shop = { stock: stock, bought: bought, restockT: 75 };
  }

  function wareCost(run, id) {
    const w = wareOf(id);
    const n = run.shop.bought[id] || 0;
    return Math.round(w.cost * (1 + run.stats.dinners * 0.45) * (1 + n * 0.25));
  }

  function openShop(run) {
    if (run.mode !== 'play' || !run.shop) return;
    run.mode = 'shop';
    run.shopT = 0;
    run.shopLock = true;
    run.stats.shopped += 1;
    run.player.vx = 0;
    run.player.vy = 0;
    sfx(run, 'shop');
  }

  function leaveShop(run) {
    if (run.mode !== 'shop') return;
    clearCombatInput(run);
    run.mode = 'play';
    run.shopLock = true;
  }

  function wareReason(p, item) {
    if (item.sold) return 'Sold';
    if (item.id === 'soup' && p.hp >= p.hpMax) return 'Health full';
    if (item.id === 'sip' && p.estus >= p.estusMax) return 'Flask full';
    if (item.id === 'bribe' && p.stars <= 0) return 'No wanted stars';
    if (item.id === 'juice' && p.ult >= 100) return 'Limit full';
    return '';
  }

  function buyWare(run, index) {
    if (run.mode !== 'shop' || !run.shop) return false;
    const item = run.shop.stock[index];
    if (!item || item.sold) return false;
    const p = run.player;
    const cost = wareCost(run, item.id);
    if (p.bells < cost) {
      sfx(run, 'nope');
      return false;
    }
    if (wareReason(p, item)) return false;
    p.bells -= cost;
    run.stats.spent += cost;
    run.shop.bought[item.id] = (run.shop.bought[item.id] || 0) + 1;
    item.sold = true;
    if (run.stats.spent >= 150) achieve(run, 'shop');
    sfx(run, 'buy');
    if (item.id === 'soup') p.hp = Math.min(p.hpMax, p.hp + Math.round(p.hpMax * 0.5));
    else if (item.id === 'sip') p.estus = Math.min(p.estusMax, p.estus + 1);
    else if (item.id === 'heart') {
      p.hpMax += 15;
      p.hp = p.hpMax;
    } else if (item.id === 'reroll') p.rerolls += 1;
    else if (item.id === 'juice') p.ult = Math.min(100, p.ult + 50);
    else if (item.id === 'bribe') {
      p.stars = 0;
      p.starT = 0;
    } else if (item.id === 'whetstone') p.dmgBonus += 0.06;
    else if (item.id === 'toy') {
      const cards = rollCards(run);
      if (cards.length) {
        run.cards = cards;
        run.cardsFrom = 'shop';
        run.mode = 'levelup';
        sfx(run, 'level');
      } else {
        p.hp = Math.min(p.hpMax, p.hp + 24);
        banner(run, 'You are full of toys. Have a sandwich.', 2);
      }
    }
    return true;
  }

  function emergency(run) {
    const button = run.meeting;
    run.meeting = null;
    if (!button) return;
    const foes = [];
    for (let i = 0; i < run.enemies.length; i++) {
      const e = run.enemies[i];
      if (e.alive && !e.submerged && !e.boss) foes.push(e);
    }
    for (let i = 0; i < run.enemies.length; i++) {
      if (run.enemies[i].alive && !run.enemies[i].submerged && !run.enemies[i].boss) run.enemies[i].stun = Math.max(run.enemies[i].stun, 2.1);
    }
    sfx(run, 'meeting');
    if (!foes.length) {
      banner(run, 'Nobody came to the meeting.', 2);
      return;
    }
    foes.sort(function (a, b) { return b.hp - a.hp; });
    const target = foes[0];
    if (run.rng() < 0.74) {
      feed(run, target.name + ' failed inspection.');
      banner(run, target.name + ' failed inspection.', 2);
      hurtEnemy(run, target, target.hp + 5, { by: 'player', nocrit: true, src: 'meeting' });
    } else {
      banner(run, target.name + ' passed inspection.', 2);
      const angry = makeEnemy(run, 'crew', button.x + 40, button.y);
      shine(run, angry);
      angry.hp = Math.round(angry.hp * 1.2);
      angry.hpMax = angry.hp;
      run.enemies.push(angry);
    }
  }

  function openSupply(run) {
    const s = run.supply;
    run.supply = null;
    if (!s) return;
    const r = run.rng();
    const p = run.player;
    if (r < 0.28) burstPickup(run, s.x, s.y, 'heart', 1);
    else if (r < 0.48) {
      p.estus = Math.min(p.estusMax, p.estus + 1);
      floatText(run, p.x, p.y - 24, 'Flask', '#ffb703');
    } else if (r < 0.78) burstPickup(run, s.x, s.y, 'bell', 18);
    else if (r < 0.9) burstPickup(run, s.x, s.y, 'mushroom', 1);
    else {
      p.ult = Math.min(100, p.ult + 35);
      floatText(run, p.x, p.y - 24, 'Limit', '#fff1a8');
    }
    banner(run, 'Supply drop.', 1);
    sfx(run, 'power');
    burst(run, s.x, s.y, '#ffd23f', 12, 120);
  }

  function updateStorm(run, dt) {
    const p = run.player;
    const boss = bossAlive(run, true);
    const tx = 1900;
    const ty = 1960;
    run.storm.x += (tx - run.storm.x) * dt * 0.035;
    run.storm.y += (ty - run.storm.y) * dt * 0.035;
    const desired = Math.max(440, 1400 - run.time * 6.5 - run.stats.dinners * 36);
    const pumpOpen = run.sumpAwake && biomeAt(p.x, p.y) === 'marsh' && countKind(run, 'sump') > 0;
    if (pumpOpen) run.storm.r = Math.max(run.storm.r, Math.hypot(p.x - run.storm.x, p.y - run.storm.y) + 140);
    const goal = (pumpOpen || boss) ? run.storm.r : desired;
    run.storm.r += (goal - run.storm.r) * Math.min(1, dt * 0.45);
    const d = Math.hypot(p.x - run.storm.x, p.y - run.storm.y);
    p.outside = d > run.storm.r;
    if (p.outside) {
      p.stormTick -= dt;
      if (p.stormTick <= 0) {
        p.stormTick = 0.55;
        takeDamage(run, 7 + p.stars * 2, 'storm', { ignoreBrief: true });
      }
      p.starT += dt;
      if (p.starT > 2.5 && p.stars < 5) {
        p.stars += 1;
        p.starT = 0;
        if (p.stars >= 5) achieve(run, 'stars');
        sfx(run, 'star');
        feed(run, 'Wanted: ' + p.stars + (p.stars === 1 ? ' star.' : ' stars.'));
      }
    } else {
      p.stormTick = 0.45;
      p.insideT += dt;
      if (p.stars > 0 && p.insideT > 6.5) {
        p.stars -= 1;
        p.insideT = 0;
      }
    }
  }

  function contacts(run, dt) {
    const p = run.player;
    for (let i = 0; i < run.enemies.length; i++) {
      const e = run.enemies[i];
      if (!e.alive || e.submerged) continue;
      if (e.touch > 0) e.touch -= dt;
      // Climbing out of the ground, or a boss in mid-leap: nothing to touch yet.
      if (e.spawnT > 0 || e.air) continue;
      const d = Math.hypot(e.x - p.x, e.y - p.y);
      const reach = e.r + p.r;
      if ((p.up.thorns || 0) > 0 && e.thornT <= 0 && d < reach + 3) {
        e.thornT = 0.5;
        hurtEnemy(run, e, dmgOf(run, 6 + p.up.thorns * 6), { by: 'player', src: 'thorns' });
        sfx(run, 'thorn', e.x);
        if (!e.alive || e.submerged) continue;
      }
      if (p.riding && e.ramT <= 0 && Math.hypot(p.vx, p.vy) > 240 && d < reach + 8) {
        e.ramT = 0.45;
        const sp = Math.hypot(p.vx, p.vy);
        hurtEnemy(run, e, dmgOf(run, 12 + sp * 0.04), { by: 'player', angle: p.kartHeading + Math.PI, src: 'kart' });
        pushEnemy(e, p.vx * 0.4, p.vy * 0.4);
        run.stats.rams += 1;
        if (run.stats.rams >= 10) achieve(run, 'kart');
        sfx(run, 'bump');
        e.stun = Math.max(e.stun, e.boss ? 0.06 : 0.18);
        if (!e.alive) continue;
      }
      if (d < reach) {
        const nx = d ? (e.x - p.x) / d : 1;
        const ny = d ? (e.y - p.y) / d : 0;
        const pen = reach - d;
        const share = e.chargingThisTick || e.dashLane ? 0 : (e.boss ? 0.08 : 0.72);
        e.x += nx * pen * share;
        e.y += ny * pen * share;
        if (p.dashT <= 0 && !(run.train && run.train.riding)) {
          p.x -= nx * pen * (1 - share);
          p.y -= ny * pen * (1 - share);
        }
        if (p.boxT > 0 && d < 52) breakBox(run);
        const touch = KINDS[e.kind].touch * (e.elite ? 1.25 : 1);
        const safe = e.kind === 'bean' || e.stun > 0 || e.windup > 0 || e.refiling > 0 || e.mode === 'tell' ||
          e.mode === 'brace' || e.mode === 'dash' || e.mode === 'recover' || e.mode === 'pressure' || e.shy;
        if (!safe && touch > 0 && e.touch <= 0 && p.boxT <= 0) {
          e.touch = 0.68;
          takeDamage(run, touch, e.kind);
        }
      }
      if ((p.up.scrap || 0) > 0 && Math.hypot(p.vx, p.vy) > 90 && d < reach + 2 && e.ramT <= 0) {
        e.ramT = 0.35;
        hurtEnemy(run, e, dmgOf(run, 6 + p.up.scrap * 3), { by: 'player', src: 'scrap' });
      }
    }
    for (let i = 0; i < run.enemies.length; i++) {
      const a = run.enemies[i];
      if (!a.alive || a.submerged || a.air) continue;
      for (let j = i + 1; j < run.enemies.length; j++) {
        const b = run.enemies[j];
        if (!b.alive || b.submerged || b.air) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const min = a.r + b.r;
        const squared = dx * dx + dy * dy;
        if (squared > 0 && squared < min * min) {
          const d = Math.sqrt(squared);
          const share = a.boss === b.boss ? 0.5 : a.boss ? 0.08 : 0.92;
          const push = (min - d) / d;
          a.x -= dx * push * share;
          a.y -= dy * push * share;
          b.x += dx * push * (1 - share);
          b.y += dy * push * (1 - share);
        }
      }
    }
    // Body separation or knockback may move the origin during a tell. The
    // locked heading stays fixed and the displayed lane starts at the body.
    for (const e of run.enemies) {
      if (e.dashLane) { e.dashLane.x = e.x; e.dashLane.y = e.y; }
    }
  }

  function updateDirector(run, dt) {
    const clocks = run.clocks;
    const aliveBoss = bossAlive(run, true);
    clocks.spawn -= dt;
    const cap = aliveBoss ? 8 : Math.min(24, 5 + Math.floor(run.time / 15) + run.stats.dinners * 3);
    const slots = cap - countFodder(run);
    if (clocks.spawn <= 0 && slots > 0) {
      const kind = rollKind(run, slots);
      const elite = run.time >= eliteAt(run) && run.rng() < (0.08 + run.stats.dinners * 0.05) * cl(run, 'eliteX');
      spawnRing(run, kind, elite);
      clocks.spawn = Math.max(0.34, 1.02 - run.time * 0.003) / cl(run, 'spawn');
    }
    if (!aliveBoss) {
      clocks.boss -= dt;
      if (clocks.boss <= 0 && !run.cine) {
        const order = ['boss1', 'boss2', 'boss3'];
        const kind = order[run.bossRoster % 3];
        run.bossRoster += 1;
        spawnBoss(run, kind);
        clocks.boss = 68 * cl(run, 'boss');
      }
      clocks.train -= dt;
      if (clocks.train <= 0 && !run.train) {
        startTrain(run);
        clocks.train = 44 + run.rng() * 8;
      }
    }
    clocks.supply -= dt;
    if (clocks.supply <= 0 && !run.supply) {
      startSupply(run);
      clocks.supply = 30 + run.rng() * 8;
    }
    clocks.meeting -= dt;
    if (clocks.meeting <= 0 && !run.meeting) {
      startMeeting(run);
      clocks.meeting = 52 + run.rng() * 10;
    }
    if (run.player.stars > countKind(run, 'cop') && run.copCd <= 0 && countKind(run, 'cop') < run.player.stars) {
      spawnRing(run, 'cop', false);
      run.copCd = 3.4;
    } else run.copCd -= dt;
  }

  function rollKind(run, slots) {
    const t = run.time;
    const bag = ['brickling', 'brickling', 'brickling', 'brickling'];
    if (t > 16) bag.push('crew', 'powderkeg', 'brickling');
    if (t > 34) bag.push('bandit', 'crew');
    if (run.player.x < 1020 && run.player.y > 1380) bag.push('wader', 'wader', 'wader');
    if (t > 40) bag.push('slime');
    if (t > 56) bag.push('bean', 'powderkeg', 'bandit');
    if (t > 70) bag.push('boo', 'slime');
    if (t > 85) bag.push('bean', 'crew', 'boo');
    if (t > 78 && countKind(run, 'meter') < 2) bag.push('meter');
    if (t > 100 && slots >= 5) bag.push('pest', 'pest');
    if (t > 125) bag.push('bailiff');
    if (t > 170) bag.push('bailiff');
    if (t > 170 && slots >= 5) bag.push('pest');
    return bag[(run.rng() * bag.length) | 0];
  }

  function welcomePile(run) {
    const spots = [[130, 36], [-150, 70], [36, 150], [-70, -130], [180, 140], [90, -90]];
    const kinds = ['brickling', 'brickling', 'brickling', 'crew', 'brickling', 'powderkeg'];
    const p = run.player;
    for (let i = 0; i < spots.length; i++) {
      const x = clamp(p.x + spots[i][0], 50, WORLD - 50);
      const y = clamp(p.y + spots[i][1], 50, WORLD - 50);
      if (circleBlocked(run, x, y, 16)) continue;
      run.enemies.push(makeEnemy(run, kinds[i], x, y));
    }
  }

  function spawnRing(run, kind, elite) {
    const p = run.player;
    for (let i = 0; i < 8; i++) {
      const a = run.rng() * TAU;
      const dist = 210 + run.rng() * 120;
      const x = clamp(p.x + Math.cos(a) * dist, 60, WORLD - 60);
      const y = clamp(p.y + Math.sin(a) * dist, 60, WORLD - 60);
      if (!circleBlocked(run, x, y, 18)) {
        const e = makeEnemy(run, kind, x, y);
        if (elite) shine(run, e);
        e.spawnT = 0.45;
        e.face = Math.atan2(p.y - y, p.x - x);
        run.enemies.push(e);
        fx(run, 'spawn', x, y, e.r);
        if (kind === 'pest') {
          // Paper pests arrive by the ream.
          for (let n = 1; n < 5; n++) {
            const pa = (n / 4) * TAU;
            const mate = makeEnemy(run, 'pest', clamp(x + Math.cos(pa) * 24, 30, WORLD - 30), clamp(y + Math.sin(pa) * 24, 30, WORLD - 30));
            mate.spawnT = 0.45 + n * 0.06;
            run.enemies.push(mate);
          }
          sfx(run, 'swarm', x);
        }
        return e;
      }
    }
    return null;
  }

  function spawnBoss(run, kind) {
    const p = run.player;
    let x = p.x + 360;
    let y = p.y;
    for (let i = 0; i < 8; i++) {
      const a = run.rng() * TAU;
      x = clamp(p.x + Math.cos(a) * 380, 80, WORLD - 80);
      y = clamp(p.y + Math.sin(a) * 380, 80, WORLD - 80);
      if (kind === 'sump') {
        x = clamp(x, 80, 850);
        y = clamp(y, 1550, WORLD - 80);
        if (!circleBlocked(run, x, y, 40)) break;
        continue;
      }
      if (!circleBlocked(run, x, y, 40) && Math.hypot(x - run.storm.x, y - run.storm.y) < run.storm.r - 60) break;
    }
    // A boss makes its entrance inside the dry circle, not out in the storm.
    const sd = Math.hypot(x - run.storm.x, y - run.storm.y);
    const lim = Math.max(0, run.storm.r - 60);
    if (kind !== 'sump' && sd > lim) {
      x = run.storm.x + (x - run.storm.x) / sd * lim;
      y = run.storm.y + (y - run.storm.y) / sd * lim;
    }
    const e = makeEnemy(run, kind, x, y);
    e.boss = true;
    run.enemies.push(e);
    run.bossGrace = 0.4;
    if (kind !== 'sump') run.bossHurt = false;
    const len = run.reduced ? 0.6 : 1.9;
    run.cine = { kind: kind, name: e.name, title: BOSS_TITLE[kind], x: x, y: y, t: len, max: len };
    banner(run, BOSS_BANNER[kind], 3);
    sfx(run, 'boss');
    sfx(run, 'cine');
    return e;
  }

  function startTrain(run) {
    const y = clamp(run.player.y + (run.rng() - 0.5) * 240, 140, WORLD - 140);
    run.train = { y: y, x: -360, warn: 1.15, speed: 820, riding: false };
    banner(run, 'Mind the train.', 2);
    sfx(run, 'train');
  }

  function startSupply(run) {
    const p = run.player;
    let x = p.x;
    let y = p.y;
    for (let i = 0; i < 8; i++) {
      const a = run.rng() * TAU;
      const d = 200 + run.rng() * 200;
      x = clamp(p.x + Math.cos(a) * d, 80, WORLD - 80);
      y = clamp(p.y + Math.sin(a) * d, 80, WORLD - 80);
      if (biomeAt(x, y) !== 'lava' && !circleBlocked(run, x, y, 16)) break;
    }
    run.supply = { x: x, y: y - 380, land: y, phase: 'fall', life: 20 };
    banner(run, 'Supply inbound.', 1);
  }

  function startMeeting(run) {
    const p = run.player;
    const a = run.rng() * TAU;
    // A button rolled onto a tree, block or house is pushed out to its edge, where a
    // player can step on it. On open ground it stays exactly where it was rolled.
    const at = dropSpot(run, clamp(p.x + Math.cos(a) * 250, 80, WORLD - 80), clamp(p.y + Math.sin(a) * 250, 80, WORLD - 80), 20);
    run.meeting = { x: at.x, y: at.y, life: 16 };
    banner(run, 'Emergency button on the floor.', 1);
  }

  function countFodder(run) {
    let n = 0;
    for (let i = 0; i < run.enemies.length; i++) if (run.enemies[i].alive && !run.enemies[i].boss) n++;
    return n;
  }

  function countKind(run, kind) {
    let n = 0;
    for (let i = 0; i < run.enemies.length; i++) if (run.enemies[i].alive && run.enemies[i].kind === kind) n++;
    return n;
  }

  function bossAlive(run, scheduledOnly) {
    for (const e of run.enemies) {
      if (e.alive && e.boss && (!scheduledOnly || e.kind !== 'sump')) return true;
    }
    return false;
  }

  function nearestEnemy(run, x, y, max, visited) {
    let best = null;
    let bestD = max;
    for (let i = 0; i < run.enemies.length; i++) {
      const e = run.enemies[i];
      if (!e.alive || e.submerged || (visited && visited.has(e.id))) continue;
      const d = Math.hypot(e.x - x, e.y - y);
      if (d < bestD) { bestD = d; best = e; }
    }
    return best;
  }

  function strongestEnemy(run) {
    let best = null;
    for (let i = 0; i < run.enemies.length; i++) {
      const e = run.enemies[i];
      if (!e.alive || e.submerged) continue;
      if (!best || e.hp > best.hp) best = e;
    }
    return best;
  }

  function hurtEnemy(run, e, amount, info) {
    if (!e || !e.alive || e.submerged || amount <= 0) return 0;
    info = info || {};
    const mine = info.by === 'player';
    if (mine && run.player.dodgeBuffT > 0 && !info.isChain) amount *= 1.25;
    if (e.affix === 'armored' && mine && !info.execute && !info.quiet && info.src !== 'meeting') {
      const from = info.angle == null ? Math.atan2(run.player.y - e.y, run.player.x - e.x) : info.angle;
      if (Math.abs(angDiff(from, e.face)) < 1.05) amount *= 0.5;
    }
    let crit = false;
    if (mine && !info.nocrit && !info.quiet && !info.isChain) {
      if (run.rng() < 0.04 + (run.player.up.crit || 0) * 0.07) {
        crit = true;
        amount *= 2;
        run.stats.crits += 1;
        sfx(run, 'crit', e.x);
      }
    }
    const stop = !run.reduced && mine && (crit || info.src === 'bonk' || info.src === 'kart')
      ? clamp(amount * 0.00085, 0.012, 0.065) : 0;
    if (stop && info.src !== 'bonk') run.hitstop = Math.max(run.hitstop, stop);
    if (mine) {
      const dealt = Math.min(amount, Math.max(0, e.hp));
      const src = info.src || 'other';
      run.stats.dmg[src] = (run.stats.dmg[src] || 0) + dealt;
      run.stats.dealt += dealt;
    }
    e.hp -= amount;
    e.flash = 0.1;
    if (mine) e.tag = 2.6;
    if (!info.quiet) fx(run, crit ? 'crit' : 'hit', e.x, e.y, amount, undefined, impactAngle(run, e, info), e.id);
    if (!info.quiet && !run.noNumbers) {
      const tx = e.x + (run.cosRng() - 0.5) * 10;
      if (crit) floatText(run, tx, e.y - e.r - 6, Math.round(amount) + '!', '#ffd23f', true);
      else floatText(run, tx, e.y - e.r, String(Math.round(amount)), info.execute ? '#ffd23f' : '#fff7ea');
    }
    if (info.burn) e.burn = Math.max(e.burn, 1.7);
    if (e.hp <= 0) killEnemy(run, e, info);
    if (info.chain) {
      const visited = new Set([e.id]);
      let previous = e, damage = amount;
      for (let hop = 0; hop < Math.min(3, info.chain); hop++) {
        const next = nearestEnemy(run, previous.x, previous.y, 140, visited);
        if (!next) break;
        if (hop === 0) sfx(run, 'lightning', previous.x);
        visited.add(next.id);
        damage *= 0.55;
        const angle = Math.atan2(previous.y - next.y, previous.x - next.x);
        run.bolts.push({ x1: previous.x, y1: previous.y, x2: next.x, y2: next.y, life: 0.12 });
        hurtEnemy(run, next, damage, { by: 'player', isChain: true, angle, src: 'chain' });
        previous = next;
      }
    }
    return stop;
  }

  function impactAngle(run, e, info) {
    return info.angle == null ? Math.atan2(e.y - run.player.y, e.x - run.player.x) : angDiff(info.angle, Math.PI);
  }

  function killEnemy(run, e, info) {
    if (!e.alive) return;
    e.alive = false;
    if (e.air) cancelLeap(run, e);
    info = info || {};
    const byPlayer = info.by !== 'world';
    if (e.kind === 'powderkeg' && e.fuse > 0.16) blast(run, e);
    if (e.kind === 'slime' || e.affix === 'splitting') splitResident(run, e);
    if (e.affix === 'volatile') {
      run.zones.push({ kind: 'volatile', cause: 'volatile', team: 'enemy', x: e.x, y: e.y,
        r: 80, dmg: 16, age: 0, delay: 0.72, hit: false });
    }
    if (e.elite) sfx(run, 'eliteDeath', e.x);
    const p = run.player;
    if (byPlayer) {
      p.combo++;
      p.comboT = 2.5;
    }
    const mult = (e.elite ? 2 : 1) * (byPlayer ? run.combo : 1);
    const spec = KINDS[e.kind];
    burstPickup(run, e.x, e.y, 'xp', spec.xp * mult);
    burst(run, e.x, e.y, e.elite ? '#ffd23f' : '#fff1c9', e.boss ? 24 : 10, 140);
    fx(run, 'kill', e.x, e.y, e.r, e.kind, impactAngle(run, e, info), e.id);
    if (e.boss && !byPlayer) {
      feed(run, e.name + ' tripped over the island.');
      sfx(run, 'bossdie');
      onBossDead(run, e);
    }
    if (!byPlayer) return;
    achieve(run, 'first');
    const bells = Math.round(spec.bells * mult * bellMult(run));
    burstPickup(run, e.x, e.y, 'bell', bells);
    if ((e.boss || e.kind === 'bean' || e.elite) && run.rng() < 0.85) burstPickup(run, e.x, e.y - 8, 'heart', 1);
    run.stats.kills += 1;
    run.stats.killsBy[e.kind] = (run.stats.killsBy[e.kind] || 0) + 1;
    if (p.combo > run.stats.bestCombo) run.stats.bestCombo = p.combo;
    p.ult = Math.min(100, p.ult + (e.boss ? 28 : 8));
    if (p.hero === 'intern' && p.shieldMax > 0) p.shield = Math.min(p.shieldMax, p.shield + 4);
    if (p.combo === 10) banner(run, 'Stylish.', 1);
    if (p.combo === 25) banner(run, 'Multikill.', 1);
    if (p.combo === 50) {
      banner(run, 'Godlike.', 2);
      achieve(run, 'combo50');
    }
    if (info.execute) feed(run, 'Overtime pay. ' + e.name + ' is done.');
    else if (e.boss) feed(run, e.name + ' has left the toy box.');
    else feed(run, 'Bonked ' + e.name + '.');
    sfx(run, e.boss ? 'bossdie' : 'oof', e.x);
    if (e.boss) {
      if (!run.reduced) run.hitstop = Math.max(run.hitstop, 0.1);
      run.shake = Math.max(run.shake, run.reduced ? 0 : 14);
      onBossDead(run, e);
    }
    maybePal(run, e);
    royal(run, e.x, e.y);
  }

  function splitResident(run, e) {
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1;
      const k = makeEnemy(run, e.kind === 'slime' ? 'slimelet' : e.kind, e.x + side * 14, e.y);
      k.vx = side * 140;
      k.vy = -40;
      k.stun = 0.25;
      if (e.kind !== 'slime') {
        k.hp = k.hpMax = Math.max(1, Math.round(k.hp * 0.45));
        k.r *= 0.8;
      }
      run.enemies.push(k);
    }
    sfx(run, 'split');
  }

  function bellMult(run) {
    const p = run.player;
    const base = 1 + (p.bellBonus || 0) + (p.up.greed || 0) * 0.15;
    return (base + p.stars * 0.22 * (p.up.chaos || 0)) * cl(run, 'bells');
  }

  function blast(run, e) {
    if (e.didBlast) return;
    e.didBlast = true;
    const r = 112;
    sfx(run, 'boom', e.x);
    fx(run, 'boom', e.x, e.y, r);
    run.impacts.push({ x: e.x, y: e.y, r: r, life: 0.28, color: '#b6f25c' });
    burst(run, e.x, e.y, '#b6f25c', 16, 180);
    if (Math.hypot(run.player.x - e.x, run.player.y - e.y) < r + run.player.r) takeDamage(run, 28, 'powderkeg');
    for (let i = 0, count = run.enemies.length; i < count; i++) {
      const o = run.enemies[i];
      if (!o.alive || o === e) continue;
      if (Math.hypot(o.x - e.x, o.y - e.y) < r + o.r) {
        hurtEnemy(run, o, 36, { by: e.tag > 0 ? 'player' : 'world', nocrit: true, angle: Math.atan2(e.y - o.y, e.x - o.x), src: 'keg' });
      }
    }
  }

  function maybePal(run, e) {
    const lv = run.player.up.pal || 0;
    if (!lv || e.boss || e.kind === 'cop') return;
    const dex = !!run.player.up.dex;
    let alive = 0;
    for (let i = 0; i < run.allies.length; i++) if (run.allies[i].alive) alive++;
    if (alive >= lv * (dex ? 2 : 1)) return;
    if (run.rng() > (dex ? 0.45 : 0.18 + lv * 0.05)) return;
    const colors = ['#ffd23f', '#49d17d', '#ff8a3d', '#7ec8ff'];
    run.allies.push({
      alive: true, hp: 26, hpMax: 26, x: e.x, y: e.y, r: 10,
      cd: 0.2, color: colors[alive % colors.length], id: run.nextId++,
    });
    feed(run, 'A pal joined you.');
    sfx(run, 'pal');
  }

  function royal(run, ox, oy) {
    const lv = run.player.up.flush || 0;
    if (!lv) return;
    run.player.flushK += 1;
    if (run.player.flushK % 5 !== 0) return;
    const cx = typeof ox === 'number' ? ox : run.player.x;
    const cy = typeof oy === 'number' ? oy : run.player.y;
    fx(run, 'zone', cx, cy, 150, 'player:flush');
    run.impacts.push({ x: cx, y: cy, r: 150, life: 0.28, color: '#ffd23f' });
    burst(run, cx, cy, '#ffd23f', 16, 140);
    for (let i = 0, count = run.enemies.length; i < count; i++) {
      const e = run.enemies[i];
      if (!e.alive || e.submerged) continue;
      if (Math.hypot(e.x - cx, e.y - cy) < 150) hurtEnemy(run, e, dmgOf(run, 26 + lv * 10), { by: 'player', src: 'flush' });
    }
    banner(run, 'Royal flush.', 2);
    sfx(run, 'gold', cx);
  }

  function onBossDead(run, e) {
    if (e.kind === 'sump') {
      for (const zone of run.zones) {
        if (zone.kind === 'flood') { zone.hit = true; zone.age = zone.delay + 2.45; }
      }
      run.sumpBeaten = true;
      run.sumpReward = true;
      achieve(run, 'sump');
      fx(run, 'bossdie', e.x, e.y, e.r, e.kind);
      return;
    }
    run.stats.bosses += 1;
    run.clocks.boss = 60 * cl(run, 'boss');
    run.player.estus = Math.min(run.player.estusMax, run.player.estus + 1);
    for (let i = 0; i < 3; i++) burstPickup(run, e.x + (i - 1) * 16, e.y, 'heart', 1, true);
    restock(run);
    run.cine = null;
    fx(run, 'bossdie', e.x, e.y, e.r, e.kind);
    if (!run.bossHurt) achieve(run, 'flawless');
    if (e.kind === 'boss1') achieve(run, 'boss1');
    if (e.kind === 'boss2') achieve(run, 'boss2');
    if (e.kind === 'boss3') {
      run.stats.dinners += 1;
      achieve(run, 'dinner');
      if (run.tier >= 1) achieve(run, 'hike');
      if (run.tier >= 2) achieve(run, 'final');
      if (run.stats.dinners === 1) run.victoryT = 1.6;
      run.player.hp = run.player.hpMax;
      run.player.estus = run.player.estusMax;
      run.player.iframes = Math.max(run.player.iframes, 1.3);
      run.player.superT = Math.max(run.player.superT, 1.1);
      run.storm.r = Math.max(run.storm.r, 1200);
      banner(run, 'Rent holiday.', 4);
      sfx(run, 'dinner');
    } else {
      banner(run, 'The next toy is warming up.', 2);
    }
  }

  // Keep four slots available for boss rewards. Stacked lost rings retain their
  // collection delay and never count a second time toward earned income.
  function storePickup(run, item, guaranteed) {
    const pool = run.pickups;
    const limit = guaranteed ? 120 : 116;
    if (pool.length >= limit) compact(pool, p => p.alive);
    if (pool.length >= limit) {
      const merge = (a, b) => {
        a.value += b.value;
        a.life = Math.max(a.life, b.life);
        if (b.delay) a.delay = Math.max(a.delay || 0, b.delay);
      };
      // Consolidate older drops when a guaranteed heart or new kind needs
      // its own slot. This also restores the reserve on already-full islands.
      if (guaranteed || pool.length > 120 || !pool.some(p => p.kind === item.kind && !!p.ring === !!item.ring)) {
        const seen = new Map();
        for (let i = pool.length - 1; i >= 0 && pool.length >= (guaranteed ? 117 : limit); i--) {
          const old = pool[i], key = old.ring ? 'ring' : old.kind;
          if (key === 'stain') continue;
          if (seen.has(key)) {
            merge(seen.get(key), old);
            pool.splice(i, 1);
          } else seen.set(key, old);
        }
      }
      if (pool.length >= limit) {
        let near = null, distance = Infinity;
        for (const p of pool) {
          if (p.kind !== item.kind || !!p.ring !== !!item.ring) continue;
          const d = Math.hypot(p.x - item.x, p.y - item.y);
          if (d < distance) { near = p; distance = d; }
        }
        if (near) { merge(near, item); return; }
      }
    }
    pool.push(item);
  }

  function burstPickup(run, x, y, kind, value, guaranteed) {
    if (value <= 0) return;
    const chunks = kind === 'xp' ? Math.min(5, Math.max(1, Math.round(value / 4))) : 1;
    for (let i = 0; i < chunks; i++) {
      const a = run.rng() * TAU;
      const sp = 30 + run.rng() * 70;
      storePickup(run, {
        x: x, y: y,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 30,
        kind: kind,
        value: kind === 'xp' ? value / chunks : value,
        r: kind === 'heart' || kind === 'stain' ? 10 : 7,
        life: 16,
        alive: true,
      }, guaranteed);
    }
  }

  function takeDamage(run, amount, key, opts) {
    const p = run.player;
    if (run.mode !== 'play' || amount <= 0) return;
    if (p.perfectT > 0 && !(opts && opts.ignoreBrief)) {
      p.perfectT = 0;
      p.cd.dash = 0;
      p.dodgeBuffT = 1.3;
      run.slowT = 0.35;
      run.timeScale = 0.42;
      run.stats.perfectDodges++;
      if (run.stats.perfectDodges === 25) achieve(run, 'perfect25');
      fx(run, 'perfectDodge', p.x, p.y);
      sfx(run, 'perfectDodge', p.x);
      return;
    }
    if (p.superT > 0 || p.dashT > 0) return;
    const brief = !(opts && opts.ignoreBrief);
    if (brief && p.iframes > 0) return;
    amount = Math.max(1, Math.round(amount * (1 + run.stats.dinners * 0.08) * tierOf(run).dmg * cl(run, 'dmg')));
    p.lastHit = key || 'zone';
    run.channel = 0;
    p.sinceHit = 0;
    let left = amount;
    if (p.shield > 0) {
      const use = Math.min(p.shield, left);
      p.shield -= use;
      left -= use;
      if (p.shield <= 0) {
        sfx(run, 'shieldbreak');
        fx(run, 'shield', p.x, p.y, p.r);
        if (p.up.deposit && p.depositCd <= 0) {
          p.depositCd = 5;
          run.zones.push({
            x: p.x, y: p.y, r: 170, delay: 0.05, age: 0,
            dmg: dmgOf(run, 70), team: 'player', kind: 'deposit', hit: false,
          });
          sfx(run, 'deposit');
        }
      }
    }
    if (left > 0 && p.hero === 'blur' && p.bells >= 10) {
      p.shieldDelay = p.up.deposit ? 2.1 : 3.15;
      scatterRings(run);
      return true;
    }
    if (left > 0) {
      p.hp -= left;
      run.stats.taken += left;
      if (bossAlive(run, true)) run.bossHurt = true;
    }
    if (brief) p.iframes = 0.36;
    p.hitFlash = 0.12;
    p.shieldDelay = p.up.deposit ? 2.1 : 3.15;
    fx(run, 'hurt', p.x, p.y, amount);
    run.shake = Math.max(run.shake, run.reduced ? 0 : 6);
    sfx(run, 'hurt');
    floatText(run, p.x, p.y - 26, '-' + amount, '#ff6b6b');
    if (p.hp <= 0) die(run);
    return true;
  }

  function scatterRings(run) {
    const p = run.player;
    const lose = Math.max(10, Math.floor(p.bells / 2));
    p.bells = Math.max(0, Math.floor(p.bells) - lose);
    const n = Math.min(10, Math.max(3, Math.round(lose / 6)));
    const base = Math.floor(lose / n);
    const rem = lose - base * n;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + run.rng() * 0.4;
      const sp = 190 + run.rng() * 90;
      const val = base + (i < rem ? 1 : 0);
      if (val <= 0) continue;
      storePickup(run, {
        x: p.x, y: p.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        kind: 'bell', value: val, r: 7, life: 3.4, alive: true, ring: true, delay: 0.55,
      });
    }
    p.iframes = 0.9;
    p.hitFlash = 0.12;
    run.shake = Math.max(run.shake, run.reduced ? 0 : 5);
    floatText(run, p.x, p.y - 26, '-' + lose + ' bells', '#ffd23f');
    sfx(run, 'ring');
  }

  function die(run) {
    if (run.mode === 'dead') return;
    const p = run.player;
    if (p.oneUp > 0) {
      p.oneUp -= 1;
      p.hp = Math.round(p.hpMax * 0.5);
      p.iframes = 2.4;
      p.superT = Math.max(p.superT, 0.6);
      for (let i = 0; i < run.projectiles.length; i++) {
        if (run.projectiles[i].team === 'enemy') run.projectiles[i].alive = false;
      }
      for (let i = 0; i < run.enemies.length; i++) {
        const e = run.enemies[i];
        const d = Math.hypot(e.x - p.x, e.y - p.y) || 1;
        if (!e.alive || e.submerged || d > 200) continue;
        pushEnemy(e, ((e.x - p.x) / d) * 380, ((e.y - p.y) / d) * 380);
        e.stun = Math.max(e.stun, e.boss ? 0.3 : 1);
      }
      run.impacts.push({ x: p.x, y: p.y, r: 200, life: 0.3, color: '#49d17d' });
      burst(run, p.x, p.y, '#49d17d', 18, 160);
      fx(run, 'oneup', p.x, p.y, 200);
      run.shake = run.reduced ? 0 : 10;
      banner(run, 'Spare life.', 4);
      sfx(run, 'oneup');
      achieve(run, 'oneup');
      return;
    }
    run.mode = 'dead';
    run.player.hp = 0;
    const drop = Math.floor(run.player.bells * 0.5);
    run.player.bells -= drop;
    const at = drop > 0 ? dropSpot(run, run.player.x, run.player.y, 12) : null;
    run.stainDrop = at ? { x: at.x, y: at.y, bells: drop } : null;
    run.shake = run.reduced ? 0 : 16;
    if (!run.reduced) run.hitstop = Math.max(run.hitstop, 0.16);
    banner(run, 'You died.', 5);
    fx(run, 'dead', run.player.x, run.player.y);
    sfx(run, 'youdied');
    run.justDied = true;
    throw END_TICK;
  }

  function checkLevel(run) {
    let guard = 0;
    const p = run.player;
    while (run.mode === 'play' && p.xp >= p.xpNeed && guard < 4) {
      guard += 1;
      p.xp -= p.xpNeed;
      p.level += 1;
      p.xpNeed = Math.round(26 + p.level * 18);
      p.hp = Math.min(p.hpMax, p.hp + 12);
      if (p.level >= 15) achieve(run, 'level15');
      const cards = rollCards(run);
      if (!cards.length) {
        p.hp = Math.min(p.hpMax, p.hp + 24);
        banner(run, 'You are full of toys. Have a sandwich.', 2);
        continue;
      }
      run.cards = cards;
      run.mode = 'levelup';
      fx(run, 'level', p.x, p.y);
      sfx(run, 'level');
      return;
    }
  }

  function upgradeOf(id) {
    for (let i = 0; i < UPGRADES.length; i++) if (UPGRADES[i].id === id) return UPGRADES[i];
    return null;
  }

  function evolutionOf(id) {
    for (let i = 0; i < EVOLUTIONS.length; i++) if (EVOLUTIONS[i].id === id) return EVOLUTIONS[i];
    return null;
  }

  function readyEvolutions(run) {
    const up = run.player.up;
    const out = [];
    for (let i = 0; i < EVOLUTIONS.length; i++) {
      const v = EVOLUTIONS[i];
      if (up[v.id]) continue;
      if ((up[v.base] || 0) >= upgradeOf(v.base).max && (up[v.with] || 0) > 0) out.push(v);
    }
    return out;
  }

  function openSumpReward(run) {
    run.cards = rollCards(run, true);
    if (!run.cards.length) {
      run.cards = null;
      run.sumpReward = false;
      run.player.bells += 150;
      run.player.earned += 150;
      run.stats.earned += 150;
      banner(run, 'Every drawer is full. 150 bells instead.', 2);
      return;
    }
    run.mode = 'levelup';
    sfx(run, 'level');
  }

  function rollCards(run, legendaryOnly) {
    const bag = [];
    for (let i = 0; i < UPGRADES.length; i++) {
      const u = UPGRADES[i];
      if (legendaryOnly && u.rarity !== 'legendary') continue;
      if ((run.player.up[u.id] || 0) >= u.max) continue;
      const w = u.rarity === 'legendary' ? 1.35 : u.rarity === 'rare' ? 3.3 : 8;
      bag.push({ u: u, w: w });
    }
    const picks = [];
    const evos = readyEvolutions(run);
    if (evos.length) {
      const v = evos[(run.rng() * evos.length) | 0];
      picks.push({ id: v.id, name: v.name, desc: v.desc, rarity: 'evolution', level: 1, max: 1, hint: '', partner: v.with, partnerOwned: true });
    }
    for (let n = picks.length; n < 3 && bag.length; n++) {
      let total = 0;
      for (let i = 0; i < bag.length; i++) total += bag[i].w;
      let r = run.rng() * total;
      let idx = bag.length - 1;
      for (let i = 0; i < bag.length; i++) {
        r -= bag[i].w;
        if (r <= 0) { idx = i; break; }
      }
      const u = bag[idx].u;
      const v = EVOLUTIONS.find(v => v.base === u.id || v.with === u.id);
      const partner = v ? (v.base === u.id ? v.with : v.base) : null;
      let hint = '';
      if (v) hint = v.base === u.id ? 'Max it with ' + upgradeOf(partner).name + ' to evolve.'
        : 'Evolves ' + upgradeOf(partner).name + ' at max.';
      bag.splice(idx, 1);
      picks.push({
        id: u.id,
        name: u.name,
        desc: u.desc,
        rarity: u.rarity,
        level: (run.player.up[u.id] || 0) + 1,
        max: u.max,
        hint, partner, partnerOwned: !!run.player.up[partner],
      });
    }
    return picks;
  }

  function gainUpgrade(run, id) {
    const p = run.player;
    p.up[id] = (p.up[id] || 0) + 1;
    if (id === 'flask') {
      p.estusMax += 1;
      p.estus += 1;
    }
    if (id === 'shield') {
      p.shieldMax = p.shieldBase + 28 * p.up.shield;
      p.shield = p.shieldMax;
    }
    if (id === 'walls') {
      p.wallCharges = Math.min(2 + p.up.walls, p.wallCharges + 1);
    }
  }

  function rerollCards(run) {
    if (run.mode !== 'levelup' || !run.cards || run.player.rerolls <= 0) return false;
    run.player.rerolls -= 1;
    run.cards = rollCards(run, run.sumpReward && !run.cardsFrom);
    sfx(run, 'reroll');
    return true;
  }

  function chooseUpgrade(run, index) {
    if (run.mode !== 'levelup' || !run.cards) return;
    const card = run.cards[index];
    if (!card) return;
    if (!run.cardsFrom) run.sumpReward = false;
    gainUpgrade(run, card.id);
    run.cards = null;
    clearCombatInput(run);
    run.mode = run.cardsFrom || 'play';
    run.cardsFrom = null;
    if (card.rarity === 'evolution') {
      run.stats.evolved += 1;
      achieve(run, 'evolve');
      banner(run, card.name + '. It evolved.', 3);
      sfx(run, 'evolve');
      fx(run, 'evolve', run.player.x, run.player.y);
      burst(run, run.player.x, run.player.y, '#c86bff', 18, 160);
    } else {
      banner(run, card.name + '.', 2);
      sfx(run, 'pick');
    }
    if (run.mode === 'play') checkLevel(run);
  }

  function advanceTutorial(run) {
    if (run.tutorialDwell + 1e-9 < TUTORIAL_DWELL) return;
    const before = run.tutorial;
    const p = run.player;
    if (run.tutorial === 0 && (run.input.x || run.input.y || run.stats.bonks > 0)) run.tutorial = 1;
    else if (run.tutorial === 1 && (run.stats.kills > 0 || run.stats.dashed > 0)) run.tutorial = 2;
    else if (run.tutorial === 2 && (p.estus < p.estusMax || run.walls.length > 0 || run.stats.kills > 2 || run.time > 26)) run.tutorial = 3;
    else if (run.tutorial === 3 && (run.stats.rested > 0 || run.time > 58)) run.tutorial = 4;
    else if (run.tutorial === 4 && (run.stats.shopped > 0 || run.time > 110)) run.tutorial = 5;
    if (run.tutorial !== before) run.tutorialDwell = 0;
  }

  function ageJuice(run, dt) {
    if (run.banner) {
      run.banner.life -= dt;
      if (run.banner.life <= 0) run.banner = null;
    }
    for (let i = 0; i < run.feed.length; i++) run.feed[i].life -= dt;
    for (let i = 0; i < run.floats.length; i++) {
      const f = run.floats[i];
      f.life -= dt;
      f.y += f.vy * dt;
    }
    for (let i = 0; i < run.particles.length; i++) {
      const p = run.particles[i];
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 20 * dt;
    }
    for (let i = 0; i < run.bolts.length; i++) run.bolts[i].life -= dt;
    for (let i = 0; i < run.beams.length; i++) run.beams[i].life -= dt;
    if (run.inhaleFx > 0) run.inhaleFx -= dt;
    for (let i = 0; i < run.impacts.length; i++) run.impacts[i].life -= dt;
    if (run.shoutFlash > 0) run.shoutFlash -= dt;
    if (run.shake > 0) run.shake = Math.max(0, run.shake - dt * 28);
    sweep(run);
  }

  function sweep(run) {
    compact(run.enemies, function (e) { return e.alive; });
    compact(run.allies, function (e) { return e.alive; });
    compact(run.projectiles, function (e) { return e.alive; });
    compact(run.pickups, function (e) { return e.alive; });
    compact(run.walls, function (e) { return e.alive; });
    compact(run.zones, function (z) { return !z.cancelled && z.age < z.delay + (z.kind === 'flood' ? 2.45 : 0.28); });
    compact(run.floats, function (e) { return e.life > 0; });
    compact(run.particles, function (e) { return e.life > 0; });
    compact(run.bolts, function (e) { return e.life > 0; });
    compact(run.beams, function (e) { return e.life > 0; });
    compact(run.impacts, function (e) { return e.life > 0; });
    compact(run.feed, function (e) { return e.life > 0; });
  }

  function compact(list, keep) {
    let w = 0;
    for (let i = 0; i < list.length; i++) if (keep(list[i])) list[w++] = list[i];
    list.length = w;
  }

  function stepWander(run, dt) {
    run.time += dt;
    for (let i = 0; i < run.enemies.length; i++) {
      const e = run.enemies[i];
      e.wander -= dt;
      if (e.wander <= 0) {
        const a = run.cosRng() * TAU;
        e.vx = Math.cos(a) * (30 + run.cosRng() * 30);
        e.vy = Math.sin(a) * (30 + run.cosRng() * 30);
        e.wander = 1 + run.cosRng() * 2;
      }
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      if (e.x < 700 || e.x > 1800) e.vx *= -1;
      if (e.y < 700 || e.y > 1700) e.vy *= -1;
      e.x = clamp(e.x, 680, 1820);
      e.y = clamp(e.y, 680, 1720);
    }
  }

  function landingBeside(run, target, radius, distance, angle) {
    for (let ring = 0; ring < 4; ring++) {
      for (let n = 0; n < 16; n++) {
        const a = angle + n * TAU / 16;
        const x = target.x + Math.cos(a) * (distance + ring * 24);
        const y = target.y + Math.sin(a) * (distance + ring * 24);
        if (x < radius || y < radius || x > WORLD - radius || y > WORLD - radius) continue;
        if (!circleBlocked(run, x, y, radius)) return { x, y };
      }
    }
    return null;
  }

  function circleBlocked(run, x, y, r) {
    for (let i = 0; i < run.props.length; i++) {
      const s = run.props[i];
      if (s.kind === 'tree' || s.kind === 'merchant') {
        if (Math.hypot(x - s.x, y - s.y) < s.r + r) return true;
      } else if (s.kind === 'block' || s.kind === 'house') {
        if (Math.abs(x - s.x) < s.hw + r && Math.abs(y - s.y) < s.hh + r) return true;
      }
    }
    for (let i = 0; i < run.walls.length; i++) {
      const s = run.walls[i];
      if (s.alive && Math.abs(x - s.x) < s.hw + r && Math.abs(y - s.y) < s.hh + r) return true;
    }
    return false;
  }

  function hitsSolid(run, x, y, r) {
    return circleBlocked(run, x, y, r);
  }

  // Where to leave something the player must reach: the parked kart, lost property, a
  // heart or mushroom on the ground, or the emergency button. Pull the spot back onto the
  // island and out of any building, the way a body is pushed out. The train carries its
  // rider off both edges of the map and over the houses. On foot the player already
  // stands clear (its body is wider than r), so the spot is the player's own.
  function dropSpot(run, x, y, r) {
    const spot = { x: clamp(x, r, WORLD - r), y: clamp(y, r, WORLD - r), r: r };
    resolveEntity(run, spot, true);
    return { x: clamp(spot.x, r, WORLD - r), y: clamp(spot.y, r, WORLD - r) };
  }

  function resolveEntity(run, e, ignoreWalls) {
    const r = e.r || 16;
    for (let i = 0; i < run.props.length; i++) {
      const s = run.props[i];
      if (s.kind === 'tree' || s.kind === 'merchant') pushCircle(e, r, s.x, s.y, s.r);
      else if (s.kind === 'block' || s.kind === 'house') pushAabb(e, r, s);
    }
    if (!ignoreWalls) {
      for (let i = 0; i < run.walls.length; i++) if (run.walls[i].alive) pushAabb(e, r, run.walls[i]);
    }
  }

  function pushCircle(c, r, x, y, rad) {
    const dx = c.x - x;
    const dy = c.y - y;
    const d = Math.hypot(dx, dy);
    const min = r + rad;
    if (d > 0 && d < min) {
      c.x += (dx / d) * (min - d);
      c.y += (dy / d) * (min - d);
    } else if (d === 0) c.x += min;
  }

  function pushAabb(c, r, b) {
    const dx = c.x - b.x;
    const dy = c.y - b.y;
    const px = b.hw + r - Math.abs(dx);
    const py = b.hh + r - Math.abs(dy);
    if (px <= 0 || py <= 0) return;
    if (px < py) c.x += (dx < 0 ? -1 : 1) * px;
    else c.y += (dy < 0 ? -1 : 1) * py;
  }

  function charge(cd, max) {
    if (cd <= 0) return 1;
    return 1 - cd / max;
  }

  // Damage by source, biggest first, for the results screen.
  function damageList(run) {
    const out = [];
    const total = run.stats.dealt || 1;
    for (const id in run.stats.dmg) {
      out.push({ id: id, name: SOURCES[id] || SOURCES.other, amount: Math.round(run.stats.dmg[id]), share: run.stats.dmg[id] / total });
    }
    out.sort(function (a, b) { return b.amount - a.amount; });
    return out;
  }

  function ui(run) {
    const p = run.player;
    let boss = null, nearbyFoes = 0;
    const active = run.mode === 'play' && !run.cine;
    for (let i = 0; i < run.enemies.length; i++) {
      const e = run.enemies[i];
      if (e.alive && Math.hypot(e.x - p.x, e.y - p.y) <= 420) nearbyFoes++;
      if (e.alive && e.boss && (!boss || Math.hypot(e.x - p.x, e.y - p.y) < Math.hypot(boss.x - p.x, boss.y - p.y))) boss = e;
    }
    return {
      mode: run.mode,
      hp: Math.max(0, p.hp),
      hpMax: p.hpMax,
      shield: p.shield,
      shieldMax: p.shieldMax,
      estus: p.estus,
      estusMax: p.estusMax,
      walls: p.wallCharges,
      wallMax: 2 + (p.up.walls || 0),
      dashReady: active && !p.riding && p.cd.dash <= 0 && p.dashT <= 0 && run.limitT <= 0,
      estusReady: active && p.estus > 0 && p.cd.flask <= 0 && p.hp < p.hpMax,
      wallReady: active && !!wallSpot(run),
      honkReady: active && p.cd.honk <= 0 && !run.goose,
      limitReady: active && p.ult >= 100 && run.limitT <= 0,
      nearbyFoes, marshReady: run.time >= 240 && !run.sumpBeaten,
      campfireCost: Math.round(run.note), campfireRefill: p.estusMax - p.estus, fireRest: Math.max(0, run.fireRest || 0),
      dash: charge(p.cd.dash, dashCdMax(run)),
      honk: charge(p.cd.honk, honkCdMax(run)),
      ult: p.ult,
      bells: Math.floor(p.bells),
      note: run.note,
      stars: p.stars,
      level: p.level,
      xp: p.xp,
      xpNeed: p.xpNeed,
      combo: p.combo,
      banner: run.banner,
      feed: run.feed,
      hint: run.tutorial < HINTS.length ? HINTS[run.tutorial] : '',
      cards: run.cards,
      channel: run.nearFire ? Math.min(1, run.channel / 1.05) : 0,
      nearFire: !!run.nearFire,
      riding: !!p.riding,
      boxed: p.boxT > 0,
      boss: boss ? {
        name: boss.name, hp: Math.max(0, boss.hp), hpMax: boss.hpMax, kind: boss.kind,
        phase: boss.phase, phases: PHASE_MARKS[boss.kind].length + 1, marks: PHASE_MARKS[boss.kind], title: BOSS_TITLE[boss.kind],
      } : null,
      cine: run.cine,
      tier: run.tier,
      tierName: tierOf(run).name,
      night: nightAt(run.time),
      receipts: receiptsFor(run),
      damage: damageList(run),
      stats: run.stats,
      epitaph: EPITAPHS[p.lastHit] || 'The island collected you.',
      time: run.time,
      dinners: run.stats.dinners,
      outside: !!p.outside,
      kartNear: Math.hypot(p.x - run.kart.x, p.y - run.kart.y) < 76,
      boost: p.boost || 0,
      hero: p.hero,
      oneUp: p.oneUp,
      rerolls: p.rerolls,
      nearShop: !!run.nearShop && !run.shopLock,
      shopping: run.nearShop && !run.shopLock ? Math.min(1, run.shopT / 0.55) : 0,
      shop: run.shop ? run.shop.stock.map(function (item) {
        const cost = wareCost(run, item.id);
        const reason = wareReason(p, item);
        return { id: item.id, name: item.name, desc: item.desc, sold: item.sold, cost,
          afford: !item.sold && p.bells >= cost, usable: !reason, reason };
      }) : [],
      retired: !!run.retired,
    };
  }

  function parseDeepLink(raw) {
    if (typeof raw !== 'string') return null;
    const text = raw.trim();
    if (!text) return null;
    if (text.toLowerCase() === 'daily-lease') return 'daily-lease';
    const match = text.match(/^rentruckus:\/\/([^?#]*)/i);
    if (!match) return null;
    const authority = match[1];
    if (authority.indexOf(':') !== -1) return null;
    const body = authority.replace(/^\/+|\/+$/g, '').toLowerCase();
    return body === 'daily-lease' ? 'daily-lease' : null;
  }

  function routeDeepLink(route, run, todayKey, opts) {
    const resolved = parseDeepLink(route);
    if (resolved !== 'daily-lease') return { action: 'ignore' };
    if (opts && opts.demo) return { action: 'ignore' };
    if (opts && opts.storeBusy) return { action: 'defer' };
    if (!run || run.mode === 'title' || run.mode === 'dead') {
      return { action: 'start-daily' };
    }
    const sameDaily = !!(run.clause && todayKey && run.daily === todayKey);
    return {
      action: sameDaily ? 'already-daily' : 'mid-game',
      pause: run.mode === 'play' || run.mode === 'drop',
    };
  }

  // What a keydown may do. A key held from play (Space to boost or drift, Enter) keeps
  // repeating after a menu opens and focuses a button, and a repeat must not press it,
  // or letting go would pick a card or skip the results screen. In play a repeat only
  // restores the hold that opening the menu released; it is never a new press.
  // Returns 'press' for anything else, 'ignore' or 'hold' for such a repeat.
  function keyRepeat(code, repeat, menuOpen) {
    if (!repeat || (code !== 'Space' && code !== 'Enter' && code !== 'NumpadEnter')) return 'press';
    return menuOpen ? 'ignore' : 'hold';
  }

  // Whether a gamepad's sticks (axes 0-3) say someone picked it up. `rest` holds where
  // each axis sat when another device took over, or is null to measure from centre.
  // An axis counts once it is past the dead zone and well away from its rest, so a
  // stick that drifts, or an axis that rests off-centre, cannot take the controls back
  // on its own. An axis that comes back inside the dead zone is centred in `rest`, so
  // pushing it out again counts.
  const PAD_DEAD = 0.2;
  const PAD_STIR = 0.25;
  function padStirred(axes, rest) {
    let stirred = false;
    for (let i = 0; i < 4; i++) {
      const v = Number(axes && axes[i]) || 0;
      const r = rest ? Number(rest[i]) || 0 : 0;
      if (Math.abs(v) >= PAD_DEAD && Math.abs(v - r) > PAD_STIR) stirred = true;
      if (rest && Math.abs(v) < PAD_DEAD) rest[i] = 0;
    }
    return stirred;
  }

  return {
    WORLD: WORLD,
    UPGRADES: UPGRADES,
    EVOLUTIONS: EVOLUTIONS,
    HEROES: HEROES,
    ACHIEVEMENTS: ACHIEVEMENTS,
    WARES: WARES,
    MERCHANT: MERCHANT,
    HINTS: HINTS,
    EPITAPHS: EPITAPHS,
    PROPS: PROPS,
    JET_LENGTH: JET_LENGTH, JET_RADIUS: JET_RADIUS,
    REEDS: REEDS, inReeds: inReeds,
    LAVA_PADS: LAVA_PADS,
    KINDS: KINDS,
    DEEDS: DEEDS,
    TIERS: TIERS,
    CLAUSES: CLAUSES,
    dailyFor: dailyFor,
    dayBefore: dayBefore,
    beats: beats,
    recordDaily: recordDaily,
    cleanMeta: cleanMeta,
    adoptMeta: adoptMeta,
    createMetaStore: createMetaStore,
    buyDeed: buyDeed,
    createRunBank: createRunBank,
    clauseOf: clauseOf,
    parseDeepLink: parseDeepLink,
    routeDeepLink: routeDeepLink,
    keyRepeat: keyRepeat,
    padStirred: padStirred,
    PAD_DEAD: PAD_DEAD,
    SOURCES: SOURCES,
    LORE: LORE,
    BOSS_TITLE: BOSS_TITLE,
    PHASE_MARKS: PHASE_MARKS,
    nightAt: nightAt,
    receiptsFor: receiptsFor,
    deedOf: deedOf,
    tierOf: tierOf,
    damageList: damageList,
    createRun: createRun,
    begin: begin,
    step: step,
    chooseUpgrade: chooseUpgrade,
    rerollCards: rerollCards,
    buyWare: buyWare,
    leaveShop: leaveShop,
    setPaused: setPaused,
    keepGoing: keepGoing,
    cashOut: cashOut,
    shellPos: shellPos,
    shellCount: shellCount,
    heroOf: heroOf,
    biomeAt: biomeAt,
    onLavaPad: onLavaPad,
    debugSpawn: debugSpawn,
    ui: ui,
    bodyR: bodyR,
  };
});
