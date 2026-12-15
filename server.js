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

const SLAYER_NPC = { x: 2070, y: 2295, name: 'MASTER WHISKERS (SLAYER NPC)' };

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
  // Helmets
  stray_hood:     { id: 'stray_hood',     slot: 'helmet', name: 'Stray Hood',        dmg: 2,  hp: 20,  speed: 5,   color: '#a16207' },
  astral_goggles: { id: 'astral_goggles', slot: 'helmet', name: 'Starlight Visor',   dmg: 15, hp: 55,  speed: 10,  color: '#818cf8' },
  abyssal_crown:  { id: 'abyssal_crown',  slot: 'helmet', name: 'Abyssal Horn Helm', dmg: 40, hp: 145, speed: -35, color: '#06b6d4' },

  // Weapons
  alley_dagger:      { id: 'alley_dagger',      slot: 'weapon', name: 'Alley Dagger',      dmg: 3,  hp: 0,  speed: 0,  color: '#ca8a04' },
  shadow_fang:       { id: 'shadow_fang',       slot: 'weapon', name: 'Shadow Fang',       dmg: 18, hp: 20, speed: 15, color: '#a855f7' },
  hellfire_cleaver:  { id: 'hellfire_cleaver',  slot: 'weapon', name: 'Hellfire Cleaver',  dmg: 30, hp: 45, speed: 10, color: '#f97316', burn: true },
  starlight_astraea: { id: 'starlight_astraea', slot: 'weapon', name: 'Starlight Astraea', dmg: 38, hp: 85, speed: 20, color: '#6366f1' },

  // Pets
  black_cat_pet:  { id: 'black_cat_pet',  slot: 'pet', name: 'Lv.100 Shadow Cat',   dmg: 12, hp: 40,  speed: 25, color: '#1e293b' },
  phoenix_pet:    { id: 'phoenix_pet',    slot: 'pet', name: 'Inferno Phoenix',     dmg: 28, hp: 95,  speed: 18, color: '#f97316' },
  griffin_pet:    { id: 'griffin_pet',    slot: 'pet', name: 'Mythic Sun-Griffin',  dmg: 34, hp: 115, speed: 22, color: '#eab308' }
};

const UPGRADE_COSTS = {
  dmg:    (lvl) => Math.floor(45 * Math.pow(1.62, lvl)),
  hp:     (lvl) => Math.floor(40 * Math.pow(1.58, lvl)),
  speed:  (lvl) => Math.floor(60 * Math.pow(1.75, lvl)),
  shrine: (lvl) => Math.floor(25 * Math.pow(1.52, lvl))
};

const RELIC_CONFIG = {
  lifesteal: { max: 5,  minLife: 1, cost: (lvl) => 2 + lvl * 2 },
  cdr:       { max: 7,  minLife: 1, cost: (lvl) => 2 + lvl * 2 },
  multishot: { max: 2,  minLife: 2, cost: (lvl) => 6 + lvl * 8 },
  greed:     { max: 10, minLife: 1, cost: (lvl) => 1 + lvl * 2 },
  apexSoul:  { max: 5,  minLife: 3, cost: (lvl) => 5 + lvl * 5 }
};

const players = {};
const projectiles = [];
const telegraphs = [];
const combatEvents = [];
const mobs = [];
const slayerBosses = [];
const burrows = [];
let projIdCounter = 1;
let mobIdCounter = 1;
let sBossIdCounter = 1;

// --- WORLD RAID BOSSES ---
const bosses = [
  {
    id: 'raccoon',
    tier: 1,
    name: 'ALLEY KING RACCOON',
    x: 2000, y: 3350, homeX: 2000, homeY: 3350,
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
    x: 800, y: 800, homeX: 800, homeY: 800,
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
    x: 3200, y: 800, homeX: 3200, homeY: 800,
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

function spawnSlayerMob() {
  if (mobs.length >= 18) return;
  const isInferno = Math.random() < 0.5;
  if (isInferno) {
    mobs.push({
      id: mobIdCounter++,
      slayerType: 'inferno',
      name: 'Cinder Hellhound',
      x: 2100 + Math.random() * 1650,
      y: 2650 + Math.random() * 1150,
      hp: 1050, maxHp: 1050,
      dmg: 26, purrs: 80,
      attackCd: 1.1, poisonTimer: 0, poisonDmg: 0, burnTimer: 0, burnDmg: 0
    });
  } else {
    mobs.push({
      id: mobIdCounter++,
      slayerType: 'shadow',
      name: 'Shadow Stalker',
      x: 250 + Math.random() * 1650,
      y: 2650 + Math.random() * 1150,
      hp: 820, maxHp: 820,
      dmg: 21, purrs: 70,
      attackCd: 1.2, teleportCd: 3.5, poisonTimer: 0, poisonDmg: 0, burnTimer: 0, burnDmg: 0
    });
  }
}
for (let i = 0; i < 16; i++) spawnSlayerMob();
setInterval(spawnSlayerMob, 3500);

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

function getOrCreateProfile(token, requestedName, catClass) {
  if (!token || !saves[token]) {
    const newToken = token && token.length >= 16 ? token : crypto.randomBytes(16).toString('hex');
    saves[newToken] = {
      token: newToken,
      name: (requestedName || 'StrayCat').slice(0, 14),
      catClass: CLASSES[catClass] ? catClass : 'tabby',
      purrs: 100,
      lifetimePurrs: 100,
      goldenYarn: 0,
      lives: 1,
      upgrades: { dmg: 0, hp: 0, speed: 0, shrine: 1 },
      relics: { lifesteal: 0, cdr: 0, multishot: 0, greed: 0, apexSoul: 0 },
      inventory: ['stray_hood', 'alley_dagger', 'black_cat_pet'],
      equipped: { helmet: 'stray_hood', weapon: 'alley_dagger', pet: 'black_cat_pet' },
      chimeraLevel: 0,
      chimeraBooks: 0,
      slayers: {
        shadow:  { level: 1, xp: 0, nextXp: 150, bossesKilled: 0 },
        inferno: { level: 1, xp: 0, nextXp: 150, bossesKilled: 0 }
      },
      activeQuest: null, // { type: 'shadow'|'inferno', kills: 0, targetKills: 5, bossSpawned: false }
      lastSeen: Date.now()
    };
    return saves[newToken];
  }
  const prof = saves[token];
  if (!prof.relics) prof.relics = { lifesteal: 0, cdr: 0, multishot: 0, greed: 0, apexSoul: 0 };
  if (typeof prof.relics.apexSoul !== 'number') prof.relics.apexSoul = 0;
  if (!prof.inventory) prof.inventory = ['stray_hood', 'alley_dagger', 'black_cat_pet'];
  if (!prof.equipped) prof.equipped = { helmet: 'stray_hood', weapon: 'alley_dagger', pet: 'black_cat_pet' };
  if (typeof prof.chimeraLevel !== 'number') prof.chimeraLevel = 0;
  if (typeof prof.chimeraBooks !== 'number') prof.chimeraBooks = 0;
  if (!prof.slayers) {
    prof.slayers = {
      shadow:  { level: 1, xp: 0, nextXp: 150, bossesKilled: 0 },
      inferno: { level: 1, xp: 0, nextXp: 150, bossesKilled: 0 }
    };
  }
  if (typeof prof.slayers.shadow.bossesKilled !== 'number') prof.slayers.shadow.bossesKilled = 0;
  if (typeof prof.slayers.inferno.bossesKilled !== 'number') prof.slayers.inferno.bossesKilled = 0;
  if (prof.activeQuest === undefined) prof.activeQuest = null;

  const elapsedSec = Math.min(14400, Math.max(0, (Date.now() - (prof.lastSeen || Date.now())) / 1000));
  if (elapsedSec > 10) {
    const offlineGain = Math.floor(elapsedSec * getPurrsPerSec(prof) * 0.4);
    prof.purrs += offlineGain;
    prof.lifetimePurrs += offlineGain;
  }
  if (requestedName) prof.name = requestedName.slice(0, 14);
  if (CLASSES[catClass]) prof.catClass = catClass;
  prof.lastSeen = Date.now();
  return prof;
}

function hasRemoteCaller(prof) {
  return prof.slayers.shadow.level >= 2 &&
         prof.slayers.inferno.level >= 2 &&
         prof.slayers.shadow.bossesKilled >= 5 &&
         prof.slayers.inferno.bossesKilled >= 5;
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

// 9 Lives Prestige Passive Bonuses (+15% DMG, +10% Purrs, +25 HP per Life above 1!)
function getLifeBonuses(prof) {
  const extraLives = Math.max(0, (prof.lives || 1) - 1);
  return {
    dmgMult: 1 + extraLives * 0.15 + (prof.relics?.apexSoul || 0) * 0.12,
    purrMult: 1 + extraLives * 0.10,
    bonusHp: extraLives * 25
  };
}

function getGreedMult(prof) {
  return (1 + (prof.relics?.greed || 0) * 0.20) * getLifeBonuses(prof).purrMult;
}
function getPurrsPerSec(prof) {
  return Math.floor((prof.upgrades.shrine * 3) * getGreedMult(prof));
}
function getPlayerMaxHp(prof) {
  return CLASSES[prof.catClass].hp + prof.upgrades.hp * 22 + getGearStats(prof).hp + getLifeBonuses(prof).bonusHp;
}
function getPlayerDmg(prof) {
  const base = CLASSES[prof.catClass].dmg + prof.upgrades.dmg * 4 + getGearStats(prof).dmg;
  return Math.floor(base * getLifeBonuses(prof).dmgMult);
}
function getPlayerSpeed(prof) {
  return Math.max(150, Math.min(460, CLASSES[prof.catClass].speed + prof.upgrades.speed * 7 + getGearStats(prof).speed));
}
function getCdrMult(prof) {
  return 1 - (prof.relics?.cdr || 0) * 0.05;
}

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

function startSlayerQuestForPlayer(socket, p, prof, type, isRemote) {
  if (type !== 'shadow' && type !== 'inferno') return;
  if (isRemote && !hasRemoteCaller(prof)) {
    socket.emit('banner', '🔒 Remote Caller unlocks at Shadow Lv.2 (5 Bosses) & Inferno Lv.2 (5 Bosses)!');
    return;
  }
  if (!isRemote && Math.hypot(p.x - SLAYER_NPC.x, p.y - SLAYER_NPC.y) > 130) {
    socket.emit('banner', 'Walk up to Master Whiskers in the Hub (or unlock Purr-Phone)!');
    return;
  }
  if (prof.activeQuest && prof.activeQuest.bossSpawned) {
    socket.emit('banner', '⚠️ Defeat your spawned Slayer Boss first!');
    return;
  }
  const sLvl = prof.slayers[type].level;
  const targetKills = Math.min(8, 4 + Math.floor(sLvl / 2));
  prof.activeQuest = {
    type,
    kills: 0,
    targetKills,
    bossSpawned: false
  };
  syncProfile(socket, prof);
  const label = type === 'inferno' ? 'FLAMING INFERNO' : 'SHADOW PAW';
  socket.emit('banner', `📜 ${label} QUEST STARTED! Slay ${targetKills} ${type === 'inferno' ? 'Cinder Hellhounds' : 'Shadow Stalkers'}!`);
}

function spawnPersonalSlayerBoss(p, prof, quest) {
  quest.bossSpawned = true;
  const isInf = quest.type === 'inferno';
  const sLvl = prof.slayers[quest.type].level;
  const maxHp = (isInf ? 4800 : 4000) + (sLvl - 1) * 1800;

  slayerBosses.push({
    id: sBossIdCounter++,
    ownerId: p.id,
    ownerToken: p.token,
    ownerName: p.name,
    type: quest.type,
    name: isInf ? `INFERNO DEMON LORD (T${sLvl})` : `VOID SERAPH (T${sLvl})`,
    x: p.x + 110,
    y: p.y - 60,
    radius: 36,
    hp: maxHp,
    maxHp,
    dmg: (isInf ? 42 : 35) + sLvl * 6,
    xpReward: 75 + sLvl * 25,
    purrReward: 220 + sLvl * 90,
    attackTimer: 1.4,
    teleportTimer: 3.5,
    poisonTimer: 0, poisonDmg: 0,
    burnTimer: 0, burnDmg: 0
  });

  combatEvents.push({ type: 'ring', x: p.x + 110, y: p.y - 60, radius: 160, color: isInf ? '#f97316' : '#a855f7' });
  const sock = io.sockets.sockets.get(p.id);
  if (sock) sock.emit('banner', `👹 SLAYER BOSS SPAWNED! Defeat ${isInf ? 'INFERNO DEMON LORD' : 'VOID SERAPH'}!`);
}

// --- SOCKET CONNECTIONS ---
io.on('connection', (socket) => {
  socket.on('join', ({ token, name, catClass, partyCode }) => {
    const prof = getOrCreateProfile(token, name, catClass);
    const maxHp = getPlayerMaxHp(prof);

    players[socket.id] = {
      id: socket.id,
      token: prof.token,
      name: prof.name,
      catClass: prof.catClass,
      x: 1960 + (Math.random() * 80 - 40),
      y: 2340 + (Math.random() * 60 - 30),
      angle: 0,
      hp: maxHp,
      maxHp,
      radius: 18,
      pvp: false,
      party: (partyCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6),
      dashCd: 0, dashTime: 0,
      primaryCd: 0, secondaryCd: 0, ultCd: 0,
      slowTimer: 0, swingAnim: 0, moving: false,
      carryingCrystal: null,
      input: { up: false, down: false, left: false, right: false, shooting: false, secondary: false, angle: 0 }
    };

    socket.emit('joined', {
      id: socket.id,
      token: prof.token,
      profile: prof,
      items: ITEMS,
      worldSize: WORLD_SIZE,
      slayerNpc: SLAYER_NPC,
      remoteUnlocked: hasRemoteCaller(prof),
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

  // INTERACT (E / F) — Master Whiskers NPC, Sun Burrows & Cucumber Crystals
  socket.on('interact', () => {
    const p = players[socket.id];
    if (!p) return;
    const prof = saves[p.token];

    // 1. Check Slayer NPC in Hub
    if (Math.hypot(p.x - SLAYER_NPC.x, p.y - SLAYER_NPC.y) < 95) {
      socket.emit('openSlayerNpc');
      return;
    }

    // 2. Check Sun Burrows
    for (let i = burrows.length - 1; i >= 0; i--) {
      const b = burrows[i];
      if (Math.hypot(p.x - b.x, p.y - b.y) < 55) {
        burrows.splice(i, 1);
        const roll = Math.random();
        if (roll < 0.22 && prof.chimeraBooks < 2) {
          prof.chimeraBooks += 1;
          socket.emit('banner', '📖 ANCIENT RELIC! Found a CHIMERA I ENCHANT BOOK!');
        } else if (roll < 0.42 && !prof.inventory.includes('griffin_pet')) {
          prof.inventory.push('griffin_pet');
          socket.emit('banner', '🦅 ANCIENT RELIC! Unlocked MYTHIC SUN-GRIFFIN PET!');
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

    // 3. Check Cucumber Crystals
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

  socket.on('startSlayer', ({ type, remote }) => {
    const p = players[socket.id];
    if (!p) return;
    const prof = saves[p.token];
    startSlayerQuestForPlayer(socket, p, prof, type, !!remote);
  });

  socket.on('equipItem', (itemId) => {
    const p = players[socket.id];
    const item = ITEMS[itemId];
    if (!p || !item) return;
    const prof = saves[p.token];
    if (!prof.inventory.includes(itemId)) return;

    prof.equipped[item.slot] = itemId;
    p.maxHp = getPlayerMaxHp(prof);
    p.hp = Math.min(p.maxHp, p.hp);
    syncProfile(socket, prof);
  });

  socket.on('craftItem', (itemId) => {
    const p = players[socket
