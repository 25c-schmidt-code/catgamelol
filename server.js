const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(express.static(path.join(__dirname, 'public')));

// --- PERSISTENT SERVER SAVE ---
const SAVE_FILE = path.join(__dirname, 'saves.json');
let saves = {};
if (fs.existsSync(SAVE_FILE)) {
  try { saves = JSON.parse(fs.readFileSync(SAVE_FILE, 'utf8')); } catch (e) { saves = {}; }
}
function persistSaves() {
  fs.writeFile(SAVE_FILE, JSON.stringify(saves), () => {});
}
setInterval(persistSaves, 15000);

const WORLD_SIZE = 4000;
const TICK_RATE = 30;
const DT = 1 / TICK_RATE;

const CLASSES = {
  tabby: {
    name: 'Ninja Tabby (Poison)',
    hp: 130, speed: 315, dmg: 17,
    primaryCd: 0.24, secondaryCd: 2.0, ultCd: 8.5,
    projSpeed: 840, projLife: 0.65,
    color: '#f59e0b'
  },
  chonk: {
    name: 'Tank Chonk (Berserk)',
    hp: 240, speed: 235, dmg: 25,
    primaryCd: 0.42, secondaryCd: 2.3, ultCd: 9.0,
    projSpeed: 410, projLife: 0.48,
    color: '#94a3b8'
  },
  calico: {
    name: 'Arcane Calico (Mage/Heal)',
    hp: 145, speed: 280, dmg: 18,
    primaryCd: 0.30, secondaryCd: 2.1, ultCd: 8.0,
    projSpeed: 650, projLife: 1.35,
    color: '#fb7185'
  }
};

const ITEMS = {
  stray_hood:     { id: 'stray_hood',     slot: 'helmet', icon: '🧢', name: 'Stray Hood',        dmg: 2,  hp: 20,  speed: 5,   desc: 'Basic alley headgear.' },
  astral_goggles: { id: 'astral_goggles', slot: 'helmet', icon: '🥽', name: 'Starlight Visor',   dmg: 15, hp: 55,  speed: 10,  desc: 'Sharpens aim & crit focus.' },
  abyssal_crown:  { id: 'abyssal_crown',  slot: 'helmet', icon: '👑', name: 'Abyssal Horn Helm', dmg: 40, hp: 145, speed: -35, desc: 'Heavy endgame war helm.' },

  alley_dagger:      { id: 'alley_dagger',      slot: 'weapon', icon: '🔪', name: 'Alley Dagger',      dmg: 3,  hp: 0,  speed: 0,  desc: 'Rusty starter blade.' },
  shadow_fang:       { id: 'shadow_fang',       slot: 'weapon', icon: '🗡️', name: 'Shadow Fang',       dmg: 18, hp: 20, speed: 15, desc: 'Forged from Raccoon Scrap.' },
  hellfire_cleaver:  { id: 'hellfire_cleaver',  slot: 'weapon', icon: '🔥', name: 'Hellfire Cleaver',  dmg: 30, hp: 45, speed: 10, burn: true, desc: 'Inflicts burning DoT.' },
  starlight_astraea: { id: 'starlight_astraea', slot: 'weapon', icon: '🌌', name: 'Starlight Astraea', dmg: 38, hp: 85, speed: 20, desc: 'Galaxy blade + Yellow Eye.' },

  black_cat_pet:  { id: 'black_cat_pet',  slot: 'pet', icon: '🐈‍⬛', name: 'Shadow Cat Pet',     dmg: 12, hp: 40,  speed: 25, desc: 'Loyal companion.' },
  phoenix_pet:    { id: 'phoenix_pet',    slot: 'pet', icon: '🦅', name: 'Inferno Phoenix',     dmg: 28, hp: 95,  speed: 18, desc: 'Blazing raid companion.' },
  griffin_pet:    { id: 'griffin_pet',    slot: 'pet', icon: '🦁', name: 'Mythic Sun-Griffin',  dmg: 34, hp: 115, speed: 22, desc: 'Dug from Sun Burrows.' },

  raccoon_scrap:  { id: 'raccoon_scrap',  slot: 'mat', icon: '⚙️', name: 'Raccoon Scrap',     stackable: true, desc: 'Dropped by Alley King Raccoon.' },
  robovac_key:    { id: 'robovac_key',    slot: 'mat', icon: '🔑', name: 'Robo-Vac Keycard',  stackable: true, desc: 'Checkpoint 1 Key: Unlocks Tier 2 Boss.' },
  vacuum_core:    { id: 'vacuum_core',    slot: 'mat', icon: '🔋', name: 'Vacuum Core',       stackable: true, desc: 'Dropped by Robo-Vac 9000.' },
  cucumber_pass:  { id: 'cucumber_pass',  slot: 'mat', icon: '🪪', name: 'Bio-Lab Keycard',   stackable: true, desc: 'Checkpoint 2 Key: Unlocks Tier 3 Raid.' },
  apex_shard:     { id: 'apex_shard',     slot: 'mat', icon: '💠', name: 'Apex Crown Shard',  stackable: true, desc: 'Dropped by Apex Mega Cucumber.' },
  chimera_book:   { id: 'chimera_book',   slot: 'mat', icon: '📖', name: 'Chimera I Book',    stackable: true, desc: 'Click to enchant weapon (+50% pet stats).' }
};

const NPCS = [
  { id: 'merchant', name: 'MERCHANT WHISKERS', role: 'UPGRADES & FORGE [E]', x: 1895, y: 2300, color: '#fbbf24' },
  { id: 'slayer',   name: 'SLAYER MASTER ONYX', role: 'SLAYER QUESTS [E]',   x: 2105, y: 2300, color: '#c084fc' }
];

const UPGRADE_COSTS = {
  dmg:    (lvl) => Math.floor(45 * Math.pow(1.62, lvl)),
  hp:     (lvl) => Math.floor(40 * Math.pow(1.58, lvl)),
  speed:  (lvl) => Math.floor(60 * Math.pow(1.75, lvl)),
  shrine: (lvl) => Math.floor(25 * Math.pow(1.52, lvl))
};

const RELIC_CONFIG = {
  lifesteal: { max: 5, cost: (lvl) => 2 + lvl * 2 },
  cdr:       { max: 7, cost: (lvl) => 2 + lvl * 2 },
  multishot: { max: 2, cost: (lvl) => 6 + lvl * 8 },
  greed:     { max: 10, cost: (lvl) => 1 + lvl * 2 }
};

const players = {};
const projectiles = [];
const telegraphs = [];
const combatEvents = [];
const mobs = [];
const burrows = [];
let projIdCounter = 1;
let mobIdCounter = 1;

// --- BOSSES WITH ARENA LEASH ZONES ---
const bosses = [
  {
    id: 'raccoon',
    tier: 1,
    name: 'ALLEY KING RACCOON',
    reqKey: null,
    x: 2000, y: 3350, homeX: 2000, homeY: 3350, arenaRadius: 520,
    radius: 52,
    hp: 9500, maxHp: 9500,
    reward: 520, yarnReward: 1,
    attackTimer: 1.5, patternIdx: 0, respawnTimer: 0,
    stunTimer: 0, poisonTimer: 0, poisonDmg: 0, burnTimer: 0, burnDmg: 0,
    damageContributors: {}
  },
  {
    id: 'robovac',
    tier: 2,
    name: 'ROBO-VAC 9000',
    reqKey: 'robovac_key',
    reqKeyName: 'Robo-Vac Keycard (Drop from Raccoon Boss)',
    x: 800, y: 800, homeX: 800, homeY: 800, arenaRadius: 620,
    radius: 58,
    hp: 25000, maxHp: 25000,
    reward: 1450, yarnReward: 3,
    attackTimer: 1.5, patternIdx: 0, respawnTimer: 0,
    suctionActive: false, stunTimer: 0, poisonTimer: 0, poisonDmg: 0, burnTimer: 0, burnDmg: 0,
    damageContributors: {}
  },
  {
    id: 'cucumber',
    tier: 3,
    name: 'APEX MEGA CUCUMBER',
    reqKey: 'cucumber_pass',
    reqKeyName: 'Bio-Lab Keycard (Drop from Robo-Vac 9000)',
    x: 3200, y: 800, homeX: 3200, homeY: 800, arenaRadius: 720,
    radius: 76,
    hp: 125000, maxHp: 125000,
    reward: 5200, yarnReward: 10,
    attackTimer: 1.4, patternIdx: 0, respawnTimer: 0,
    stunTimer: 0, poisonTimer: 0, poisonDmg: 0, burnTimer: 0, burnDmg: 0,
    phase: 1,
    shielded: true,
    crystals: [
      { id: 'c1', x: 2650, y: 400, active: true, carrierId: null },
      { id: 'c2', x: 3750, y: 400, active: true, carrierId: null }
    ],
    laserPylon: { x: 3200, y: 420, charged: 0 },
    crusher: { x: 3200, y: 1150, hp: 3, active: false },
    damageContributors: {}
  }
];

function resetCucumberMechanics(b) {
  b.phase = 1;
  b.shielded = true;
  b.stunTimer = 0;
  b.crystals = [
    { id: 'c1', x: 2650, y: 400, active: true, carrierId: null },
    { id: 'c2', x: 3750, y: 400, active: true, carrierId: null }
  ];
  b.laserPylon = { x: 3200, y: 420, charged: 0 };
  b.crusher = { x: 3200, y: 1150, hp: 3, active: false };
}

function resetBossFull(b) {
  b.hp = b.maxHp;
  b.x = b.homeX;
  b.y = b.homeY;
  b.damageContributors = {};
  b.suctionActive = false;
  b.stunTimer = 0;
  b.poisonTimer = 0;
  b.burnTimer = 0;
  b.patternIdx = 0;
  if (b.id === 'cucumber') resetCucumberMechanics(b);
}

function spawnSlayerMob() {
  if (mobs.length >= 16) return;
  const isInferno = Math.random() < 0.5;
  if (isInferno) {
    mobs.push({
      id: mobIdCounter++,
      slayerType: 'inferno',
      name: 'Cinder Hellhound',
      x: 2100 + Math.random() * 1650,
      y: 2650 + Math.random() * 1150,
      hp: 1100, maxHp: 1100,
      dmg: 28, xp: 45, purrs: 80,
      attackCd: 1.1, poisonTimer: 0, poisonDmg: 0, burnTimer: 0, burnDmg: 0
    });
  } else {
    mobs.push({
      id: mobIdCounter++,
      slayerType: 'shadow',
      name: 'Shadow Stalker',
      x: 250 + Math.random() * 1650,
      y: 2650 + Math.random() * 1150,
      hp: 850, maxHp: 850,
      dmg: 22, xp: 40, purrs: 70,
      attackCd: 1.2, teleportCd: 3.5, poisonTimer: 0, poisonDmg: 0, burnTimer: 0, burnDmg: 0
    });
  }
}
for (let i = 0; i < 14; i++) spawnSlayerMob();
setInterval(spawnSlayerMob, 3800);

function spawnBurrow() {
  if (burrows.length >= 6) return;
  burrows.push({
    id: crypto.randomBytes(4).toString('hex'),
    x: 350 + Math.random() * 3300,
    y: 350 + Math.random() * 3300
  });
}
for (let i = 0; i < 5; i++) spawnBurrow();
setInterval(spawnBurrow, 12000);

function giveItem(prof, itemId, count = 1) {
  if (!prof.bag) prof.bag = {};
  const it = ITEMS[itemId];
  if (!it) return;
  if (it.stackable) {
    prof.bag[itemId] = (prof.bag[itemId] || 0) + count;
  } else {
    prof.bag[itemId] = 1;
  }
}
function hasItem(prof, itemId, count = 1) {
  return (prof.bag?.[itemId] || 0) >= count;
}
function consumeItem(prof, itemId, count = 1) {
  if (!hasItem(prof, itemId, count)) return false;
  prof.bag[itemId] -= count;
  if (prof.bag[itemId] <= 0) delete prof.bag[itemId];
  return true;
}

function hashPin(pin) {
  return crypto.createHash('sha256').update(String(pin || '0000')).digest('hex');
}

function getOrCreateProfile(requestedName, pin, catClass) {
  const cleanName = (requestedName || 'StrayCat').trim().slice(0, 14);
  const key = cleanName.toLowerCase();
  const hashed = hashPin(pin);

  if (!saves[key]) {
    saves[key] = {
      name: cleanName,
      pinHash: hashed,
      catClass: CLASSES[catClass] ? catClass : 'tabby',
      purrs: 100,
      lifetimePurrs: 100,
      goldenYarn: 0,
      lives: 1,
      upgrades: { dmg: 0, hp: 0, speed: 0, shrine: 1 },
      relics: { lifesteal: 0, cdr: 0, multishot: 0, greed: 0 },
      bag: { stray_hood: 1, alley_dagger: 1, black_cat_pet: 1 },
      equipped: { helmet: 'stray_hood', weapon: 'alley_dagger', pet: 'black_cat_pet' },
      chimeraLevel: 0,
      slayers: {
        shadow:  { level: 1, xp: 0, nextXp: 150 },
        inferno: { level: 1, xp: 0, nextXp: 150 }
      },
      activeQuest: null,
      lastSeen: Date.now()
    };
    persistSaves();
    return { ok: true, prof: saves[key] };
  }

  const prof = saves[key];
  if (prof.pinHash && prof.pinHash !== hashed) {
    return { ok: false, error: 'Hibas titkos PIN kod ehhez a nevhez!' };
  }
  if (!prof.pinHash) prof.pinHash = hashed;

  if (!prof.relics) prof.relics = { lifesteal: 0, cdr: 0, multishot: 0, greed: 0 };
  if (!prof.bag) prof.bag = { stray_hood: 1, alley_dagger: 1, black_cat_pet: 1 };
  if (!prof.equipped) prof.equipped = { helmet: 'stray_hood', weapon: 'alley_dagger', pet: 'black_cat_pet' };
  if (typeof prof.chimeraLevel !== 'number') prof.chimeraLevel = 0;
  if (!prof.slayers) {
    prof.slayers = {
      shadow:  { level: 1, xp: 0, nextXp: 150 },
      inferno: { level: 1, xp: 0, nextXp: 150 }
    };
  }

  const elapsedSec = Math.min(14400, Math.max(0, (Date.now() - (prof.lastSeen || Date.now())) / 1000));
  if (elapsedSec > 10) {
    const offlineGain = Math.floor(elapsedSec * getPurrsPerSec(prof) * 0.4);
    prof.purrs += offlineGain;
    prof.lifetimePurrs += offlineGain;
  }

  prof.name = cleanName;
  if (CLASSES[catClass]) prof.catClass = catClass;
  prof.lastSeen = Date.now();
  return { ok: true, prof };
}

function getGearStats(prof) {
  const helm = ITEMS[prof.equipped?.helmet] || { dmg: 0, hp: 0, speed: 0 };
  const wep = ITEMS[prof.equipped?.weapon] || { dmg: 0, hp: 0, speed: 0 };
  const pet = ITEMS[prof.equipped?.pet] || { dmg: 0, hp: 0, speed: 0 };
  const chimeraMult = (prof.chimeraLevel || 0) * 0.5;

  return {
    dmg: helm.dmg + wep.dmg + Math.floor(pet.dmg * (1 + chimeraMult)),
    hp: helm.hp + wep.hp + Math.floor(pet.hp * (1 + chimeraMult)),
    speed: helm.speed + wep.speed + Math.floor(pet.speed * (1 + chimeraMult))
  };
}

function getGreedMult(prof) { return 1 + (prof.relics?.greed || 0) * 0.20; }
function getPurrsPerSec(prof) { return Math.floor((prof.upgrades.shrine * 3) * getGreedMult(prof)); }
function getPlayerMaxHp(prof) { return CLASSES[prof.catClass].hp + prof.upgrades.hp * 22 + getGearStats(prof).hp; }
function getPlayerDmg(prof) { return CLASSES[prof.catClass].dmg + prof.upgrades.dmg * 4 + getGearStats(prof).dmg; }
function getPlayerSpeed(prof) { return Math.max(150, Math.min(460, CLASSES[prof.catClass].speed + prof.upgrades.speed * 7 + getGearStats(prof).speed)); }
function getCdrMult(prof) { return 1 - (prof.relics?.cdr || 0) * 0.05; }

function spawnProj(opts) {
  projectiles.push({
    id: projIdCounter++,
    ownerId: opts.ownerId,
    party: opts.party || '',
    pvp: !!opts.pvp,
    isBoss: !!opts.isBoss,
    kind: opts.kind || 'yarn',
    x: opts.x, y: opts.y,
    vx: opts.vx, vy: opts.vy,
    radius: opts.radius || 7,
    dmg: opts.dmg,
    life: opts.life || 1.0,
    color: opts.color || '#fbbf24',
    pierce: !!opts.pierce,
    slow: !!opts.slow,
    poison: !!opts.poison,
    burn: !!opts.burn,
    hitIds: new Set()
  });
}

// --- SOCKET CONNECTIONS ---
io.on('connection', (socket) => {
  socket.on('join', ({ name, pin, catClass, partyCode }) => {
    const res = getOrCreateProfile(name, pin, catClass);
    if (!res.ok) {
      socket.emit('joinError', res.error);
      return;
    }
    const prof = res.prof;
    const accountKey = prof.name.toLowerCase();
    const maxHp = getPlayerMaxHp(prof);

    Object.values(players).forEach((existing) => {
      if (existing.token === accountKey) {
        const oldSock = io.sockets.sockets.get(existing.id);
        if (oldSock) oldSock.disconnect();
        delete players[existing.id];
      }
    });

    players[socket.id] = {
      id: socket.id,
      token: accountKey,
      name: prof.name,
      catClass: prof.catClass,
      x: 2000 + (Math.random() * 140 - 70),
      y: 2350 + (Math.random() * 80 - 40),
      angle: 0,
      hp: maxHp,
      maxHp,
      radius: 18,
      pvp: false,
      party: (partyCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6),
      dashCd: 0, dashTime: 0,
      primaryCd: 0, secondaryCd: 0, ultCd: 0,
      slowTimer: 0, swingAnim: 0, moving: false,
      carryingCrystal: null, warnCd: 0,
      input: { up: false, down: false, left: false, right: false, shooting: false, secondary: false, angle: 0 }
    };

    socket.emit('joined', {
      id: socket.id,
      profile: prof,
      items: ITEMS,
      npcs: NPCS,
      worldSize: WORLD_SIZE,
      costs: getCostsFor(prof),
      relicCosts: getRelicCostsFor(prof),
      pps: getPurrsPerSec(prof)
    });
  });

  socket.on('input', (input) => {
    const p = players[socket.id];
    if (!p || typeof input !== 'object') return;
    p.input.up = !!input.up;
    p.input.down = !!input.down;
    p.input.left = !!input.left;
    p.input.right = !!input.right;
    p.input.shooting = !!input.shooting;
    p.input.secondary = !!input.secondary;
    if (typeof input.angle === 'number' && isFinite(input.angle)) {
      p.input.angle = input.angle;
      p.angle = input.angle;
    }
  });

  socket.on('dash', () => {
    const p = players[socket.id];
    if (!p || p.dashCd > 0) return;
    const prof = saves[p.token];
    p.dashTime = 0.22;
    p.dashCd = 1.6 * getCdrMult(prof);
    p.slowTimer = 0;
    combatEvents.push({ type: 'burst', x: p.x, y: p.y, color: '#38bdf8' });
  });

  socket.on('ability', () => {
    const p = players[socket.id];
    if (!p || p.ultCd > 0) return;
    const prof = saves[p.token];
    const dmg = getPlayerDmg(prof);
    p.ultCd = CLASSES[p.catClass].ultCd * getCdrMult(prof);
    p.swingAnim = 0.35;

    if (p.catClass === 'calico') {
      combatEvents.push({ type: 'ring', x: p.x, y: p.y, radius: 260, color: '#4ade80' });
      Object.values(players).forEach((ally) => {
        const sameParty = ally.id === p.id || (p.party && ally.party === p.party);
        if (sameParty && Math.hypot(ally.x - p.x, ally.y - p.y) <= 260) {
          const healAmt = Math.floor(ally.maxHp * 0.45);
          ally.hp = Math.min(ally.maxHp, ally.hp + healAmt);
          ally.slowTimer = 0;
          combatEvents.push({ type: 'dmg', x: ally.x, y: ally.y - 24, val: `+${healAmt}`, color: '#4ade80' });
        }
      });
    } else if (p.catClass === 'chonk') {
      p.hp = Math.min(p.maxHp, p.hp + Math.floor(p.maxHp * 0.25));
      combatEvents.push({ type: 'ring', x: p.x, y: p.y, radius: 220, color: '#94a3b8' });
      for (let i = 0; i < 12; i++) {
        const a = (Math.PI * 2 * i) / 12;
        spawnProj({
          ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'shockwave',
          x: p.x, y: p.y, vx: Math.cos(a) * 440, vy: Math.sin(a) * 440,
          radius: 12, dmg: Math.floor(dmg * 1.15), life: 0.5, color: '#cbd5e1', pierce: true
        });
      }
    } else {
      combatEvents.push({ type: 'burst', x: p.x, y: p.y, color: '#22c55e' });
      for (let i = 0; i < 16; i++) {
        const a = p.angle + (Math.PI * 2 * i) / 16;
        spawnProj({
          ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'shuriken',
          x: p.x, y: p.y, vx: Math.cos(a) * 760, vy: Math.sin(a) * 760,
          radius: 8, dmg: Math.floor(dmg * 0.8), life: 0.65, color: '#4ade80', poison: true
        });
      }
    }
  });

  socket.on('interact', () => {
    const p = players[socket.id];
    if (!p) return;
    const prof = saves[p.token];

    for (const npc of NPCS) {
      if (Math.hypot(p.x - npc.x, p.y - npc.y) < 70) {
        socket.emit('openNpc', npc.id);
        return;
      }
    }

    for (let i = burrows.length - 1; i >= 0; i--) {
      const b = burrows[i];
      if (Math.hypot(p.x - b.x, p.y - b.y) < 55) {
        burrows.splice(i, 1);
        const roll = Math.random();
        if (roll < 0.22 && prof.chimeraLevel < 2) {
          giveItem(prof, 'chimera_book', 1);
          socket.emit('banner', '📖 ANCIENT RELIC! Found a CHIMERA I ENCHANT BOOK in your Bag!');
        } else if (roll < 0.42 && !hasItem(prof, 'griffin_pet')) {
          giveItem(prof, 'griffin_pet', 1);
          socket.emit('banner', '🦁 ANCIENT RELIC! Mythic Sun-Griffin Pet added to Bag!');
        } else {
          const purrLoot = Math.floor((260 + Math.random() * 350) * getGreedMult(prof));
          prof.purrs += purrLoot;
          prof.lifetimePurrs += purrLoot;
          combatEvents.push({ type: 'dmg', x: p.x, y: p.y - 25, val: `+${purrLoot} Purrs!`, color: '#fbbf24' });
        }
        syncProfile(socket, prof);
        return;
      }
    }

    const cuc = bosses.find((b) => b.id === 'cucumber');
    if (cuc && cuc.hp > 0 && cuc.phase === 1 && !p.carryingCrystal) {
      for (const c of cuc.crystals) {
        if (c.active && !c.carrierId && Math.hypot(p.x - c.x, p.y - c.y) < 60) {
          c.carrierId = p.id;
          p.carryingCrystal = c.id;
          socket.emit('banner', '💎 CRYSTAL PICKED UP! Bring it to the LASER PYLON!');
          return;
        }
      }
    }
  });

  socket.on('slayerQuestAction', (slayerType) => {
    const p = players[socket.id];
    if (!p || !['shadow', 'inferno'].includes(slayerType)) return;
    const prof = saves[p.token];

    if (prof.activeQuest && prof.activeQuest.kills >= prof.activeQuest.goal) {
      const q = prof.activeQuest;
      const purrReward = Math.floor(q.purrReward * getGreedMult(prof));
      prof.purrs += purrReward;
      prof.lifetimePurrs += purrReward;

      const sObj = prof.slayers[q.type];
      sObj.xp += q.xpReward;
      if (sObj.xp >= sObj.nextXp) {
        sObj.xp -= sObj.nextXp;
        sObj.level += 1;
        sObj.nextXp = Math.floor(sObj.nextXp * 1.45);
        socket.emit('banner', `⚔️ SLAYER LEVEL UP! ${q.type.toUpperCase()} is now Lv.${sObj.level}!`);
      } else {
        socket.emit('banner', `✅ QUEST COMPLETE! +${purrReward} Purrs & +${q.xpReward} Slayer XP!`);
      }
      prof.activeQuest = null;
      syncProfile(socket, prof);
      return;
    }

    if (!prof.activeQuest) {
      const lvl = prof.slayers[slayerType].level;
      const goal = 4 + lvl;
      prof.activeQuest = {
        type: slayerType,
        targetName: slayerType === 'shadow' ? 'Shadow Stalker' : 'Cinder Hellhound',
        kills: 0,
        goal,
        xpReward: 110 + lvl * 35,
        purrReward: 320 + lvl * 120
      };
      syncProfile(socket, prof);
      socket.emit('banner', `📜 SLAYER CONTRACT ACCEPTED: Hunt ${goal} ${prof.activeQuest.targetName}s!`);
    }
  });

  socket.on('useBagItem', (itemId) => {
    const p = players[socket.id];
    const item = ITEMS[itemId];
    if (!p || !item) return;
    const prof = saves[p.token];
    if (!hasItem(prof, itemId)) return;

    if (itemId === 'chimera_book') {
      if (prof.chimeraLevel >= 2) return;
      consumeItem(prof, 'chimera_book', 1);
      prof.chimeraLevel += 1;
      p.maxHp = getPlayerMaxHp(prof);
      syncProfile(socket, prof);
      socket.emit('banner', `✨ APPLIED CHIMERA ${prof.chimeraLevel === 1 ? 'I' : 'II'} TO WEAPON!`);
      return;
    }

    if (['helmet', 'weapon', 'pet'].includes(item.slot)) {
      prof.equipped[item.slot] = itemId;
      p.maxHp = getPlayerMaxHp(prof);
      p.hp = Math.min(p.maxHp, p.hp);
      syncProfile(socket, prof);
    }
  });

  socket.on('craftItem', (itemId) => {
    const p = players[socket.id];
    if (!p) return;
    const prof = saves[p.token];
    if (hasItem(prof, itemId)) return;

    const recipes = {
      astral_goggles:    { purrs: 950,  slayer: 'shadow',  lvl: 2, mat: 'raccoon_scrap', qty: 2 },
      shadow_fang:       { purrs: 1450, slayer: 'shadow',  lvl: 2, mat: 'raccoon_scrap', qty: 3 },
      hellfire_cleaver:  { purrs: 3800, slayer: 'inferno', lvl: 3, mat: 'vacuum_core',   qty: 2 },
      phoenix_pet:       { purrs: 5200, slayer: 'inferno', lvl: 4, mat: 'vacuum_core',   qty: 3 },
      abyssal_crown:     { purrs: 4800, slayer: 'shadow',  lvl: 4, mat: 'apex_shard',    qty: 1 },
      starlight_astraea: { purrs: 7000, slayer: 'shadow',  lvl: 5, mat: 'apex_shard',    qty: 2 }
    };
    const rec = recipes[itemId];
    if (!rec || prof.purrs < rec.purrs) return;
    if ((prof.slayers?.[rec.slayer]?.level || 1) < rec.lvl) return;
    if (!hasItem(prof, rec.mat, rec.qty)) return;

    prof.purrs -= rec.purrs;
    consumeItem(prof, rec.mat, rec.qty);
    giveItem(prof, itemId, 1);
    prof.equipped[ITEMS[itemId].slot] = itemId;
    p.maxHp = getPlayerMaxHp(prof);
    p.hp = p.maxHp;
    syncProfile(socket, prof);
    socket.emit('banner', `🔨 FORGED & EQUIPPED: ${ITEMS[itemId].name}!`);
  });

  socket.on('togglePvp', () => {
    const p = players[socket.id];
    if (p) p.pvp = !p.pvp;
  });

  socket.on('setParty', (code) => {
    const p = players[socket.id];
    if (p) p.party = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  });

  socket.on('buyUpgrade', (type) => {
    const p = players[socket.id];
    if (!p || !UPGRADE_COSTS[type]) return;
    const prof = saves[p.token];
    const cost = UPGRADE_COSTS[type](prof.upgrades[type]);
    if (prof.purrs < cost) return;
    prof.purrs -= cost;
    prof.upgrades[type] += 1;
    p.maxHp = getPlayerMaxHp(prof);
    p.hp = Math.min(p.maxHp, p.hp + 25);
    syncProfile(socket, prof);
  });

  socket.on('buyRelic', (relicKey) => {
    const p = players[socket.id];
    const cfg = RELIC_CONFIG[relicKey];
    if (!p || !cfg) return;
    const prof = saves[p.token];
    const curLvl = prof.relics[relicKey] || 0;
    if (curLvl >= cfg.max) return;
    const cost = cfg.cost(curLvl);
    if (prof.goldenYarn < cost) return;
    prof.goldenYarn -= cost;
    prof.relics[relicKey] = curLvl + 1;
    syncProfile(socket, prof);
  });

  socket.on('prestige', () => {
    const p = players[socket.id];
    if (!p) return;
    const prof = saves[p.token];
    if (prof.lifetimePurrs < 3000) return;
    const earnedYarn = Math.max(1, Math.floor(Math.sqrt(prof.lifetimePurrs / 1500)));
    prof.goldenYarn += earnedYarn;
    prof.lives += 1;
    prof.purrs = 100;
    prof.lifetimePurrs = 100;
    prof.upgrades = { dmg: 0, hp: 0, speed: 0, shrine: 1 };
    p.maxHp = getPlayerMaxHp(prof);
    p.hp = p.maxHp;
    syncProfile(socket, prof);
    socket.emit('banner', `9 LIVES ASCENSION! +${earnedYarn} Golden Yarn!`);
  });

  socket.on('chat', (msg) => {
    const p = players[socket.id];
    if (!p || typeof msg !== 'string') return;
    const clean = msg.trim().slice(0, 80);
    if (clean) io.emit('chat', { name: p.name, party: p.party, text: clean });
  });

  socket.on('disconnect', () => {
    const p = players[socket.id];
    if (p) {
      dropCrystalIfCarrying(p);
      if (saves[p.token]) saves[p.token].lastSeen = Date.now();
    }
    delete players[socket.id];
  });
});

function dropCrystalIfCarrying(p) {
  if (!p.carryingCrystal) return;
  const cuc = bosses.find((b) => b.id === 'cucumber');
  if (cuc) {
    const c = cuc.crystals.find((cr) => cr.id === p.carryingCrystal);
    if (c) { c.carrierId = null; c.x = p.x; c.y = p.y; }
  }
  p.carryingCrystal = null;
}

function getCostsFor(prof) {
  return {
    dmg: UPGRADE_COSTS.dmg(prof.upgrades.dmg),
    hp: UPGRADE_COSTS.hp(prof.upgrades.hp),
    speed: UPGRADE_COSTS.speed(prof.upgrades.speed),
    shrine: UPGRADE_COSTS.shrine(prof.upgrades.shrine)
  };
}

function getRelicCostsFor(prof) {
  const out = {};
  for (const k of Object.keys(RELIC_CONFIG)) {
    const lvl = prof.relics?.[k] || 0;
    out[k] = lvl >= RELIC_CONFIG[k].max ? 'MAX' : RELIC_CONFIG[k].cost(lvl);
  }
  return out;
}

function syncProfile(socket, prof) {
  socket.emit('profileUpdate', {
    profile: prof,
    items: ITEMS,
    costs: getCostsFor(prof),
    relicCosts: getRelicCostsFor(prof),
    pps: getPurrsPerSec(prof)
  });
}

// --- 1s TICK ---
setInterval(() => {
  Object.values(players).forEach((p) => {
    const prof = saves[p.token];
    if (!prof) return;
    const gain = getPurrsPerSec(prof);
    prof.purrs += gain;
    prof.lifetimePurrs += gain;
    prof.lastSeen = Date.now();
    if (p.hp < p.maxHp) p.hp = Math.min(p.maxHp, p.hp + Math.ceil(p.maxHp * 0.015));
    const sock = io.sockets.sockets.get(p.id);
    if (sock) syncProfile(sock, prof);
  });

  bosses.forEach((b) => {
    if (b.hp <= 0) return;
    const mult = (b.id === 'cucumber' && b.shielded) ? 0.05 : 1.0;
    if (b.poisonTimer > 0) {
      b.poisonTimer -= 1;
      const pDmg = Math.max(1, Math.floor(b.poisonDmg * mult));
      b.hp = Math.max(1, b.hp - pDmg);
      combatEvents.push({ type: 'dmg', x: b.x + 15, y: b.y - 20, val: `☠️ -${pDmg}`, color: '#4ade80' });
    }
    if (b.burnTimer > 0) {
      b.burnTimer -= 1;
      const bDmg = Math.max(1, Math.floor(b.burnDmg * mult));
      b.hp = Math.max(1, b.hp - bDmg);
      combatEvents.push({ type: 'dmg', x: b.x - 15, y: b.y - 28, val: `🔥 -${bDmg}`, color: '#fb923c' });
    }
  });

  mobs.forEach((m) => {
    if (m.hp <= 0) return;
    if (m.poisonTimer > 0) {
      m.poisonTimer -= 1;
      m.hp = Math.max(1, m.hp - m.poisonDmg);
      combatEvents.push({ type: 'dmg', x: m.x, y: m.y - 16, val: `☠️ -${m.poisonDmg}`, color: '#4ade80' });
    }
    if (m.burnTimer > 0) {
      m.burnTimer -= 1;
      m.hp = Math.max(1, m.hp - m.burnDmg);
      combatEvents.push({ type: 'dmg', x: m.x + 10, y: m.y - 22, val: `🔥 -${m.burnDmg}`, color: '#fb923c' });
    }
  });
}, 1000);

// --- 30 TPS PHYSICS LOOP ---
setInterval(() => {
  combatEvents.length = 0;

  Object.values(players).forEach((p) => {
    const prof = saves[p.token];
    if (!prof) return;

    p.dashCd = Math.max(0, p.dashCd - DT);
    p.dashTime = Math.max(0, p.dashTime - DT);
    p.primaryCd = Math.max(0, p.primaryCd - DT);
    p.secondaryCd = Math.max(0, p.secondaryCd - DT);
    p.ultCd = Math.max(0, p.ultCd - DT);
    p.slowTimer = Math.max(0, p.slowTimer - DT);
    p.swingAnim = Math.max(0, p.swingAnim - DT);
    p.warnCd = Math.max(0, p.warnCd - DT);

    let dx = (p.input.right ? 1 : 0) - (p.input.left ? 1 : 0);
    let dy = (p.input.down ? 1 : 0) - (p.input.up ? 1 : 0);
    const len = Math.hypot(dx, dy);
    p.moving = len > 0;
    if (len > 0) { dx /= len; dy /= len; }

    const slowMult = p.slowTimer > 0 ? 0.55 : 1.0;
    const speed = getPlayerSpeed(prof) * slowMult * (p.dashTime > 0 ? 2.7 : 1);
    p.x = Math.max(36, Math.min(WORLD_SIZE - 36, p.x + dx * speed * DT));
    p.y = Math.max(36, Math.min(WORLD_SIZE - 36, p.y + dy * speed * DT));

    const cls = CLASSES[p.catClass];
    const dmg = getPlayerDmg(prof);
    const cdr = getCdrMult(prof);
    const extraShots = prof.relics?.multishot || 0;
    const hasBurnWep = prof.equipped?.weapon === 'hellfire_cleaver';
    const hasAstraea = prof.equipped?.weapon === 'starlight_astraea';

    if (p.input.shooting && p.primaryCd <= 0) {
      p.primaryCd = cls.primaryCd * cdr;
      p.swingAnim = 0.16;

      const totalShots = 1 + extraShots;
      for (let s = 0; s < totalShots; s++) {
        const offset = (s - (totalShots - 1) / 2) * 0.12;
        const a = p.angle + offset;

        if (p.catClass === 'tabby') {
          spawnProj({
            ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'shuriken',
            x: p.x + Math.cos(a) * 24, y: p.y + Math.sin(a) * 24,
            vx: Math.cos(a) * cls.projSpeed, vy: Math.sin(a) * cls.projSpeed,
            radius: 7, dmg, life: cls.projLife, color: hasBurnWep ? '#f97316' : '#4ade80',
            poison: true, burn: hasBurnWep
          });
        } else if (p.catClass === 'chonk') {
          spawnProj({
            ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'shockwave',
            x: p.x + Math.cos(a) * 26, y: p.y + Math.sin(a) * 26,
            vx: Math.cos(a) * cls.projSpeed, vy: Math.sin(a) * cls.projSpeed,
            radius: 17, dmg: Math.floor(dmg * 1.3), life: cls.projLife,
            color: hasBurnWep ? '#fb923c' : '#cbd5e1', pierce: true, burn: hasBurnWep
          });
        } else {
          spawnProj({
            ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'orb',
            x: p.x + Math.cos(a) * 24, y: p.y + Math.sin(a) * 24,
            vx: Math.cos(a) * cls.projSpeed, vy: Math.sin(a) * cls.projSpeed,
            radius: hasAstraea ? 11 : 9, dmg, life: cls.projLife,
            color: hasAstraea ? '#818cf8' : hasBurnWep ? '#f97316' : '#e879f9', burn: hasBurnWep
          });
        }
      }
    }

    if (p.input.secondary && p.secondaryCd <= 0) {
      p.secondaryCd = cls.secondaryCd * cdr;
      p.swingAnim = 0.25;

      if (p.catClass === 'tabby') {
        for (let s = -2; s <= 2; s++) {
          const a = p.angle + s * 0.14;
          spawnProj({
            ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'shuriken',
            x: p.x + Math.cos(a) * 24, y: p.y + Math.sin(a) * 24,
            vx: Math.cos(a) * 780, vy: Math.sin(a) * 780,
            radius: 7, dmg: Math.floor(dmg * 0.65), life: 0.65, color: '#22c55e', poison: true, burn: hasBurnWep
          });
        }
      } else if (p.catClass === 'chonk') {
        spawnProj({
          ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'yarn',
          x: p.x + Math.cos(p.angle) * 30, y: p.y + Math.sin(p.angle) * 30,
          vx: Math.cos(p.angle) * 340, vy: Math.sin(p.angle) * 340,
          radius: 23, dmg: Math.floor(dmg * 2.2), life: 1.15, color: '#64748b', pierce: true, burn: hasBurnWep
        });
      } else {
        combatEvents.push({ type: 'burst', x: p.x, y: p.y, color: hasAstraea ? '#818cf8' : '#c084fc' });
        p.x = Math.max(40, Math.min(WORLD_SIZE - 40, p.x + Math.cos(p.angle) * 215));
        p.y = Math.max(40, Math.min(WORLD_SIZE - 40, p.y + Math.sin(p.angle) * 215));
        combatEvents.push({ type: 'ring', x: p.x, y: p.y, radius: 140, color: hasAstraea ? '#fde047' : '#e879f9' });

        if (hasAstraea) {
          p.hp = Math.min(p.maxHp, p.hp + Math.floor(p.maxHp * 0.12));
        }

        bosses.forEach((b) => {
          if (b.hp > 0 && Math.hypot(b.x - p.x, b.y - p.y) < b.radius + 140) {
            damageBoss(b, p, Math.floor(dmg * (hasAstraea ? 2.1 : 1.7)));
          }
        });
        mobs.forEach((m) => {
          if (m.hp > 0 && Math.hypot(m.x - p.x, m.y - p.y) < 145) {
            damageMob(m, p, Math.floor(dmg * (hasAstraea ? 2.1 : 1.7)));
          }
        });
      }
    }
  });

  // Telegraphs
  for (let i = telegraphs.length - 1; i >= 0; i--) {
    const tg = telegraphs[i];
    tg.timer -= DT;
    if (tg.timer <= 0) {
      combatEvents.push({ type: 'ring', x: tg.x, y: tg.y, radius: tg.radius || 90, color: '#ef4444' });
      Object.values(players).forEach((p) => {
        if (p.dashTime > 0) return;
        let hit = false;
        if (tg.shape === 'circle') {
          hit = Math.hypot(p.x - tg.x, p.y - tg.y) <= tg.radius + p.radius;
        } else if (tg.shape === 'line') {
          const lx = tg.x2 - tg.x, ly = tg.y2 - tg.y;
          const len2 = lx * lx + ly * ly || 1;
          const t = Math.max(0, Math.min(1, ((p.x - tg.x) * lx + (p.y - tg.y) * ly) / len2));
          hit = Math.hypot(p.x - (tg.x + t * lx), p.y - (tg.y + t * ly)) <= tg.width / 2 + p.radius;
        }
        if (hit) {
          p.hp -= tg.dmg;
          if (tg.slow) p.slowTimer = 2.2;
          combatEvents.push({ type: 'dmg', x: p.x, y: p.y - 20, val: `-${tg.dmg}`, color: '#ef4444' });
          if (p.hp <= 0) respawnAtHub(p);
        }
      });
      telegraphs.splice(i, 1);
    }
  }

  // Slayer Mobs AI
  for (let i = mobs.length - 1; i >= 0; i--) {
    const m = mobs[i];
    if (m.hp <= 0) { mobs.splice(i, 1); continue; }
    let nearest = null, best = 380;
    Object.values(players).forEach((p) => {
      const d = Math.hypot(p.x - m.x, p.y - m.y);
      if (d < best) { best = d; nearest = p; }
    });
    if (nearest) {
      const a = Math.atan2(nearest.y - m.y, nearest.x - m.x);
      if (m.slayerType === 'shadow') {
        m.teleportCd = (m.teleportCd || 3) - DT;
        if (m.teleportCd <= 0 && best > 80) {
          m.teleportCd = 3.5;
          m.x = nearest.x - Math.cos(a) * 45;
          m.y = nearest.y - Math.sin(a) * 45;
          combatEvents.push({ type: 'burst', x: m.x, y: m.y, color: '#a855f7' });
        }
      }
      if (best > 34) {
        m.x += Math.cos(a) * (m.slayerType === 'inferno' ? 140 : 125) * DT;
        m.y += Math.sin(a) * (m.slayerType === 'inferno' ? 140 : 125) * DT;
      } else {
        m.attackCd -= DT;
        if (m.attackCd <= 0 && nearest.dashTime <= 0) {
          m.attackCd = 1.1;
          nearest.hp -= m.dmg;
          combatEvents.push({ type: 'dmg', x: nearest.x, y: nearest.y - 18, val: `-${m.dmg}`, color: '#f87171' });
          if (nearest.hp <= 0) respawnAtHub(nearest);
        }
      }
    }
  }

  // Bosses & Arena Leash Reset
  bosses.forEach((b) => {
    if (b.hp <= 0) {
      b.respawnTimer -= DT;
      if (b.respawnTimer <= 0) {
        resetBossFull(b);
      }
      return;
    }

    const distFromHome = Math.hypot(b.x - b.homeX, b.y - b.homeY);
    const playersInArena = Object.values(players).filter(
      (p) => Math.hypot(p.x - b.homeX, p.y - b.homeY) <= b.arenaRadius
    );

    if (distFromHome > b.arenaRadius || (b.hp < b.maxHp && playersInArena.length === 0)) {
      combatEvents.push({ type: 'burst', x: b.x, y: b.y, color: '#ef4444' });
      resetBossFull(b);
      combatEvents.push({ type: 'ring', x: b.homeX, y: b.homeY, radius: 120, color: '#fbbf24' });
      return;
    }

    if (b.stunTimer > 0) {
      b.stunTimer = Math.max(0, b.stunTimer - DT);
      return;
    }

    if (b.id === 'cucumber') {
      b.crystals.forEach((c) => {
        if (c.carrierId && players[c.carrierId]) {
          c.x = players[c.carrierId].x;
          c.y = players[c.carrierId].y - 26;
          if (Math.hypot(c.x - b.laserPylon.x, c.y - b.laserPylon.y) < 65) {
            c.active = false;
            players[c.carrierId].carryingCrystal = null;
            c.carrierId = null;
            b.laserPylon.charged += 1;
            combatEvents.push({ type: 'ring', x: b.laserPylon.x, y: b.laserPylon.y, radius: 140, color: '#38bdf8' });

            if (b.laserPylon.charged >= 2) {
              b.shielded = false;
              b.stunTimer = 6.0;
              combatEvents.push({ type: 'ring', x: b.x, y: b.y, radius: 240, color: '#38bdf8' });
              io.emit('chat', { name: 'RAID', party: '', text: '⚡ LASER FIRED! Cucumber Shield SHATTERED & STUNNED for 6s!' });
            }
          }
        }
      });

      if (b.phase === 1 && b.hp <= b.maxHp * 0.65) {
        b.phase = 2;
        b.shielded = true;
        b.crusher.active = true;
        b.crusher.hp = 3;
        io.emit('chat', { name: 'RAID', party: '', text: '🟢 PHASE 2: Lure Cucumber under the CRUSHER PILLAR & shoot the pillar!' });
      }
      if (b.phase === 2 && b.hp <= b.maxHp * 0.30) {
        b.phase = 3;
        b.shielded = false;
        b.crusher.active = false;
        io.emit('chat', { name: 'RAID', party: '', text: '🔥 PHASE 3: APEX CUCUMBER ENRAGED! BURN IT DOWN!' });
      }
    }

    let target = null, bestDist = b.arenaRadius;
    playersInArena.forEach((p) => {
      const d = Math.hypot(p.x - b.x, p.y - b.y);
      if (d < bestDist) { bestDist = d; target = p; }
    });

    const enraged = b.hp < b.maxHp * 0.35;
    b.suctionActive = false;

    if (target) {
      const a = Math.atan2(target.y - b.y, target.x - b.x);
      const moveSpd = enraged ? 135 : 95;
      if (bestDist > 130) {
        b.x += Math.cos(a) * moveSpd * DT;
        b.y += Math.sin(a) * moveSpd * DT;
      }

      if (b.id === 'robovac' && b.patternIdx === 2) {
        b.suctionActive = true;
        playersInArena.forEach((p) => {
          if (p.dashTime <= 0) {
            const pullA = Math.atan2(b.y - p.y, b.x - p.x);
            p.x += Math.cos(pullA) * 145 * DT;
            p.y += Math.sin(pullA) * 145 * DT;
          }
        });
      }

      b.attackTimer -= DT;
      if (b.attackTimer <= 0) {
        b.patternIdx = (b.patternIdx + 1) % 4;

        if (b.id === 'raccoon') {
          b.attackTimer = enraged ? 1.2 : 1.7;
          if (b.patternIdx % 2 === 0) {
            for (let s = -2; s <= 2; s++) {
              const sa = a + s * 0.16;
              spawnProj({
                ownerId: b.id, isBoss: true, kind: 'trash',
                x: b.x, y: b.y, vx: Math.cos(sa) * 390, vy: Math.sin(sa) * 390,
                radius: 10, dmg: 26, life: 1.7, color: '#f97316'
              });
            }
          } else {
            telegraphs.push({ shape: 'circle', x: target.x, y: target.y, radius: 95, timer: 1.0, maxTimer: 1.0, dmg: 44 });
          }
        } else if (b.id === 'robovac') {
          b.attackTimer = enraged ? 1.3 : 1.8;
          if (b.patternIdx === 0) {
            for (const offset of [-0.28, 0.28]) {
              const la = a + offset;
              telegraphs.push({
                shape: 'line', x: b.x, y: b.y,
                x2: b.x + Math.cos(la) * 650, y2: b.y + Math.sin(la) * 650,
                width: 28, timer: 1.05, maxTimer: 1.05, dmg: 58
              });
            }
          } else {
            const count = enraged ? 14 : 10;
            for (let i = 0; i < count; i++) {
              const sa = a + (Math.PI * 2 * i) / count;
              spawnProj({
                ownerId: b.id, isBoss: true, kind: 'bossOrb',
                x: b.x, y: b.y, vx: Math.cos(sa) * 340, vy: Math.sin(sa) * 340,
                radius: 9, dmg: 34, life: 1.9, color: '#ef4444'
              });
            }
          }
        } else if (b.id === 'cucumber') {
          b.attackTimer = enraged ? 1.05 : 1.45;
          if (b.patternIdx === 0) {
            playersInArena.forEach((pl) => {
              telegraphs.push({ shape: 'circle', x: pl.x, y: pl.y, radius: 115, timer: 1.0, maxTimer: 1.0, dmg: 75, slow: true });
            });
          } else if (b.patternIdx === 1) {
            const count = enraged ? 24 : 18;
            for (let i = 0; i < count; i++) {
              const sa = a + (Math.PI * 2 * i) / count;
              spawnProj({
                ownerId: b.id, isBoss: true, kind: 'seed',
                x: b.x, y: b.y, vx: Math.cos(sa) * 430, vy: Math.sin(sa) * 430,
                radius: 8, dmg: 50, life: 2.0, color: '#84cc16', slow: true
              });
            }
          } else if (b.patternIdx === 2) {
            for (let k = 0; k < 4; k++) {
              const la = (enraged ? a : 0) + (Math.PI / 2) * k;
              telegraphs.push({
                shape: 'line', x: b.x, y: b.y,
                x2: b.x + Math.cos(la) * 800, y2: b.y + Math.sin(la) * 800,
                width: 36, timer: 1.05, maxTimer: 1.05, dmg: 85
              });
            }
          } else {
            const nextX = target.x + (Math.random() * 80 - 40);
            const nextY = target.y + (Math.random() * 80 - 40);
            if (Math.hypot(nextX - b.homeX, nextY - b.homeY) < b.arenaRadius - 60) {
              b.x = nextX;
              b.y = nextY;
            }
            telegraphs.push({ shape: 'circle', x: b.x, y: b.y, radius: 150, timer: 0.85, maxTimer: 0.85, dmg: 90, slow: true });
          }
        }
      }
    }
  });

  // Projectiles & Collisions
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const pr = projectiles[i];
    pr.x += pr.vx * DT;
    pr.y += pr.vy * DT;
    pr.life -= DT;

    if (pr.life <= 0 || pr.x < 0 || pr.x > WORLD_SIZE || pr.y < 0 || pr.y > WORLD_SIZE) {
      projectiles.splice(i, 1);
      continue;
    }

    let removeProj = false;

    if (!pr.isBoss) {
      const attacker = players[pr.ownerId];

      const cuc = bosses.find((b) => b.id === 'cucumber');
      if (cuc && cuc.hp > 0 && cuc.crusher.active && Math.hypot(pr.x - cuc.crusher.x, pr.y - cuc.crusher.y) < 48) {
        cuc.crusher.hp -= 1;
        removeProj = true;
        combatEvents.push({ type: 'dmg', x: cuc.crusher.x, y: cuc.crusher.y - 20, val: 'CRUSHER HIT!', color: '#38bdf8' });
        if (cuc.crusher.hp <= 0) {
          cuc.crusher.active = false;
          combatEvents.push({ type: 'ring', x: cuc.crusher.x, y: cuc.crusher.y, radius: 220, color: '#4ade80' });
          if (Math.hypot(cuc.x - cuc.crusher.x, cuc.y - cuc.crusher.y) < 230) {
            cuc.shielded = false;
            cuc.stunTimer = 6.5;
            cuc.hp = Math.max(1, cuc.hp - 18000);
            io.emit('chat', { name: 'RAID', party: '', text: '💥 CRUSHED! Cucumber took 18,000 DMG & is STUNNED!' });
          } else {
            io.emit('chat', { name: 'RAID', party: '', text: '❌ Missed the crush! Lure Cucumber closer to the pillar!' });
            setTimeout(() => { if (cuc.phase === 2 && cuc.hp > 0) { cuc.crusher.active = true; cuc.crusher.hp = 3; } }, 6000);
          }
        }
      }

      if (!removeProj) {
        for (const b of bosses) {
          if (b.hp > 0 && !pr.hitIds.has(b.id) && Math.hypot(pr.x - b.x, pr.y - b.y) < b.radius + pr.radius) {
            pr.hitIds.add(b.id);
            if (attacker) damageBoss(b, attacker, pr.dmg, pr.x, pr.y, pr.poison, pr.burn);
            if (!pr.pierce) removeProj = true;
            break;
          }
        }
      }

      if (!removeProj) {
        for (const m of mobs) {
          if (m.hp > 0 && !pr.hitIds.has('m' + m.id) && Math.hypot(pr.x - m.x, pr.y - m.y) < 22 + pr.radius) {
            pr.hitIds.add('m' + m.id);
            if (pr.poison) { m.poisonTimer = 4; m.poisonDmg = Math.max(6, Math.floor(pr.dmg * 0.45)); }
            if (pr.burn) { m.burnTimer = 4; m.burnDmg = Math.max(10, Math.floor(pr.dmg * 0.55)); }
            if (attacker) damageMob(m, attacker, pr.dmg);
            if (!pr.pierce) removeProj = true;
            break;
          }
        }
      }
    }

    if (!removeProj) {
      for (const target of Object.values(players)) {
        if (target.id === pr.ownerId || target.dashTime > 0 || pr.hitIds.has(target.id)) continue;
        const isFriendly = !pr.isBoss && pr.party && target.party && pr.party === target.party;
        const canHit = pr.isBoss || (pr.pvp && target.pvp && !isFriendly);

        if (canHit && Math.hypot(pr.x - target.x, pr.y - target.y) < target.radius + pr.radius) {
          pr.hitIds.add(target.id);
          target.hp -= pr.dmg;
          if (pr.slow) target.slowTimer = 1.8;
          combatEvents.push({ type: 'dmg', x: target.x, y: target.y - 20, val: `-${pr.dmg}`, color: '#f87171' });
          if (!pr.pierce) removeProj = true;

          if (target.hp <= 0) {
            respawnAtHub(target);
            const attacker = players[pr.ownerId];
            if (attacker && saves[attacker.token] && saves[target.token]) {
              const victimProf = saves[target.token];
              const bounty = Math.min(500, Math.floor(victimProf.purrs * 0.15));
              victimProf.purrs = Math.max(0, victimProf.purrs - bounty);
              saves[attacker.token].purrs += bounty + 100;
              saves[attacker.token].lifetimePurrs += bounty + 100;
              io.emit('chat', { name: 'PVP', party: '', text: `${attacker.name} defeated ${target.name} (+${bounty + 100} Purrs)!` });
            }
          }
          break;
        }
      }
    }

    if (removeProj) projectiles.splice(i, 1);
  }

  // Broadcast World State
  io.emit('state', {
    players: Object.values(players).map((p) => {
      const prof = saves[p.token];
      return {
        id: p.id, name: p.name, catClass: p.catClass,
        x: Math.round(p.x), y: Math.round(p.y), angle: p.angle,
        hp: p.hp, maxHp: p.maxHp, pvp: p.pvp, party: p.party,
        dashing: p.dashTime > 0, moving: p.moving, swing: p.swingAnim > 0,
        slowed: p.slowTimer > 0,
        equipped: prof ? prof.equipped : {},
        cd: { dash: p.dashCd, sec: p.secondaryCd, ult: p.ultCd }
      };
    }),
    bosses: bosses.map((b) => ({
      id: b.id, tier: b.tier, name: b.name, x: Math.round(b.x), y: Math.round(b.y),
      homeX: b.homeX, homeY: b.homeY, arenaRadius: b.arenaRadius,
      hp: b.hp, maxHp: b.maxHp, radius: b.radius, respawn: Math.ceil(b.respawnTimer),
      suction: !!b.suctionActive,
      shielded: !!b.shielded,
      stunned: b.stunTimer > 0,
      phase: b.phase || 1,
      crystals: b.crystals || [],
      laserPylon: b.laserPylon || null,
      crusher: b.crusher || null
    })),
    mobs: mobs.map((m) => ({
      x: Math.round(m.x), y: Math.round(m.y), slayerType: m.slayerType, name: m.name, hp: m.hp, maxHp: m.maxHp
    })),
    burrows,
    telegraphs: telegraphs.map((t) => ({
      shape: t.shape, x: Math.round(t.x), y: Math.round(t.y),
      x2: t.x2 ? Math.round(t.x2) : 0, y2: t.y2 ? Math.round(t.y2) : 0,
      radius: t.radius, width: t.width, progress: 1 - t.timer / t.maxTimer
    })),
    projectiles: projectiles.map((pr) => ({
      x: Math.round(pr.x), y: Math.round(pr.y), color: pr.color,
      kind: pr.kind, radius: pr.radius, vx: pr.vx, vy: pr.vy
    })),
    events: combatEvents
  });
}, 1000 / TICK_RATE);

function damageBoss(b, attacker, rawDmg, hx = b.x, hy = b.y, applyPoison = false, applyBurn = false) {
  const prof = saves[attacker.token];

  // Must stand inside the boss arena to deal damage
  if (Math.hypot(attacker.x - b.homeX, attacker.y - b.homeY) > b.arenaRadius) {
    combatEvents.push({ type: 'dmg', x: hx, y: hy, val: `LEASHED!`, color: '#94a3b8' });
    return;
  }

  if (b.reqKey && (!prof || !hasItem(prof, b.reqKey))) {
    combatEvents.push({ type: 'dmg', x: hx, y: hy, val: `🔒 LOCKED!`, color: '#f87171' });
    if (attacker.warnCd <= 0) {
      attacker.warnCd = 3.0;
      const sock = io.sockets.sockets.get(attacker.id);
      if (sock) sock.emit('banner', `🔒 REQUIRES: ${b.reqKeyName}!`);
    }
    return;
  }

  if (applyPoison) { b.poisonTimer = 4; b.poisonDmg = Math.max(8, Math.floor(rawDmg * 0.45)); }
  if (applyBurn)   { b.burnTimer = 4;   b.burnDmg = Math.max(12, Math.floor(rawDmg * 0.55)); }

  const isCrit = Math.random() < 0.2;
  let finalDmg = isCrit ? Math.floor(rawDmg * 1.5) : rawDmg;

  if (b.id === 'cucumber' && b.shielded) {
    finalDmg = Math.max(1, Math.floor(finalDmg * 0.05));
    combatEvents.push({ type: 'dmg', x: hx, y: hy, val: `🛡️ -${finalDmg}`, color: '#94a3b8' });
  } else {
    combatEvents.push({
      type: 'dmg', x: hx, y: hy,
      val: isCrit ? `CRIT -${finalDmg}!` : `-${finalDmg}`,
      color: isCrit ? '#fb923c' : '#fde047'
    });
  }

  b.hp = Math.max(0, b.hp - finalDmg);
  b.damageContributors[attacker.id] = (b.damageContributors[attacker.id] || 0) + finalDmg;

  if (prof?.relics?.lifesteal > 0) {
    const heal = Math.max(1, Math.floor(finalDmg * (prof.relics.lifesteal * 0.02)));
    attacker.hp = Math.min(attacker.maxHp, attacker.hp + heal);
  }

  if (b.hp === 0) {
    b.respawnTimer = 35;
    combatEvents.push({ type: 'ring', x: b.x, y: b.y, radius: 240, color: '#fbbf24' });
    Object.keys(b.damageContributors).forEach((pid) => {
      const killer = players[pid];
      if (killer && saves[killer.token]) {
        const kProf = saves[killer.token];
        const purrGain = Math.floor(b.reward * getGreedMult(kProf));
        kProf.purrs += purrGain;
        kProf.lifetimePurrs += purrGain;
        kProf.goldenYarn += b.yarnReward;

        let dropText = '';
        if (b.id === 'raccoon') {
          giveItem(kProf, 'raccoon_scrap', 1);
          giveItem(kProf, 'robovac_key', 1);
          dropText = ' +1 Raccoon Scrap & 🔑 Robo-Vac Keycard!';
        } else if (b.id === 'robovac') {
          giveItem(kProf, 'vacuum_core', 1);
          giveItem(kProf, 'cucumber_pass', 1);
          dropText = ' +1 Vacuum Core & 🪪 Bio-Lab Keycard!';
        } else if (b.id === 'cucumber') {
          giveItem(kProf, 'apex_shard', 1);
          dropText = ' +1 💠 Apex Crown Shard!';
        }

        const sock = io.sockets.sockets.get(pid);
        if (sock) {
          syncProfile(sock, kProf);
          sock.emit('banner', `${b.name} DEFEATED! +${purrGain} Purrs${dropText}`);
        }
      }
    });
  }
}

function damageMob(m, attacker, rawDmg) {
  m.hp -= rawDmg;
  combatEvents.push({ type: 'dmg', x: m.x, y: m.y - 12, val: `-${rawDmg}`, color: '#fde047' });
  if (m.hp <= 0) {
    const prof = saves[attacker.token];
    if (prof && prof.slayers) {
      const purrGain = Math.floor(m.purrs * getGreedMult(prof));
      prof.purrs += purrGain;
      prof.lifetimePurrs += purrGain;

      if (prof.activeQuest && prof.activeQuest.type === m.slayerType && prof.activeQuest.kills < prof.activeQuest.goal) {
        prof.activeQuest.kills += 1;
        if (prof.activeQuest.kills === prof.activeQuest.goal) {
          const sock = io.sockets.sockets.get(attacker.id);
          if (sock) sock.emit('banner', `📜 SLAYER QUEST COMPLETE! Return to Slayer Master Onyx in Hub!`);
        }
      }

      const sObj = prof.slayers[m.slayerType];
      if (sObj) {
        sObj.xp += m.xp;
        if (sObj.xp >= sObj.nextXp) {
          sObj.xp -= sObj.nextXp;
          sObj.level += 1;
          sObj.nextXp = Math.floor(sObj.nextXp * 1.45);
          const title = m.slayerType === 'inferno' ? 'FLAMING INFERNO SLAYER' : 'SHADOW PAW SLAYER';
          const sock = io.sockets.sockets.get(attacker.id);
          if (sock) sock.emit('banner', `⚔️ ${title} LEVEL UP! Now Lv.${sObj.level}!`);
        }
      }
      const sock = io.sockets.sockets.get(attacker.id);
      if (sock) syncProfile(sock, prof);
    }
  }
}

function respawnAtHub(p) {
  dropCrystalIfCarrying(p);
  p.hp = p.maxHp;
  p.x = 2000 + (Math.random() * 140 - 70);
  p.y = 2350;
  p.pvp = false;
  p.slowTimer = 0;
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Purr-fect Brawl v7 running on port ${PORT}`));
