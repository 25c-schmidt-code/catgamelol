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

// Distinct projectile speeds, ranges, and class identities
const CLASSES = {
  tabby: {
    name: 'Ninja Tabby (Poison)',
    hp: 130, speed: 315, dmg: 17,
    primaryCd: 0.24, secondaryCd: 2.0, ultCd: 8.5,
    projSpeed: 840, projLife: 0.65, // Fast, medium range
    color: '#f59e0b'
  },
  chonk: {
    name: 'Tank Chonk (Berserk)',
    hp: 240, speed: 235, dmg: 25,
    primaryCd: 0.42, secondaryCd: 2.3, ultCd: 9.0,
    projSpeed: 410, projLife: 0.48, // Slow, short range, heavy hit
    color: '#94a3b8'
  },
  calico: {
    name: 'Arcane Calico (Mage/Heal)',
    hp: 145, speed: 280, dmg: 18,
    primaryCd: 0.30, secondaryCd: 2.2, ultCd: 8.0,
    projSpeed: 640, projLife: 1.35, // Long range mage bolts + Blink + AoE Heal
    color: '#fb7185'
  }
};

// Gear, Pets & Chimera Definitions
const ITEMS = {
  // Helmets
  leather_cap:   { id: 'leather_cap',   slot: 'helmet', name: 'Stray Hood',      dmg: 2,  hp: 20,  speed: 5,   color: '#a16207' },
  shadow_goggles:{ id: 'shadow_goggles',slot: 'helmet', name: 'Wither Goggles',  dmg: 14, hp: 50,  speed: 10,  color: '#38bdf8' },
  warden_helmet: { id: 'warden_helmet', slot: 'helmet', name: 'Warden Helmet',   dmg: 38, hp: 140, speed: -35, color: '#06b6d4' }, // Classic SkyBlock tradeoff: insane dmg, -speed!

  // Weapons
  wooden_claw:   { id: 'wooden_claw',   slot: 'weapon', name: 'Alley Dagger',    dmg: 3,  hp: 0,   speed: 0,   color: '#ca8a04' },
  livid_dagger:  { id: 'livid_dagger',  slot: 'weapon', name: 'Shadow Fury',     dmg: 18, hp: 20,  speed: 15,  color: '#a855f7' },
  hyperion_claw: { id: 'hyperion_claw', slot: 'weapon', name: 'Hyperion Claw',   dmg: 34, hp: 60,  speed: 20,  color: '#f43f5e' },

  // Pets
  alley_cat_pet: { id: 'alley_cat_pet', slot: 'pet',    name: 'Lv.100 Black Cat',dmg: 12, hp: 40,  speed: 25,  color: '#1e293b' },
  ender_drag_pet:{ id: 'ender_drag_pet',slot: 'pet',    name: 'Lv.100 E-Dragon', dmg: 26, hp: 90,  speed: 15,  color: '#9333ea' },
  griffin_pet:   { id: 'griffin_pet',   slot: 'pet',    name: 'Mythic Griffin',  dmg: 32, hp: 110, speed: 20,  color: '#eab308' }
};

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
const mobs = []; // Slayer mobs
const burrows = []; // Diana event burrows
let projIdCounter = 1;
let mobIdCounter = 1;

// --- F7-INSPIRED BOSSES ---
const bosses = [
  {
    id: 'raccoon',
    tier: 1,
    name: 'ALLEY KING RACCOON',
    x: 2000, y: 3350, homeX: 2000, homeY: 3350,
    radius: 52,
    hp: 9000, maxHp: 9000,
    reward: 500, yarnReward: 1,
    attackTimer: 1.5, patternIdx: 0, respawnTimer: 0,
    stunTimer: 0, poisonTimer: 0, poisonDmg: 0,
    damageContributors: {}
  },
  {
    id: 'robovac',
    tier: 2,
    name: 'ROBO-VAC 9000',
    x: 800, y: 800, homeX: 800, homeY: 800,
    radius: 58,
    hp: 24000, maxHp: 24000,
    reward: 1400, yarnReward: 3,
    attackTimer: 1.5, patternIdx: 0, respawnTimer: 0,
    suctionActive: false, stunTimer: 0, poisonTimer: 0, poisonDmg: 0,
    damageContributors: {}
  },
  {
    id: 'cucumber',
    tier: 3,
    name: 'APEX MEGA CUCUMBER (F7 RAID)',
    x: 3200, y: 800, homeX: 3200, homeY: 800,
    radius: 76,
    hp: 120000, maxHp: 120000, // Requires gear, party, and F7 mechanics!
    reward: 5000, yarnReward: 10,
    attackTimer: 1.4, patternIdx: 0, respawnTimer: 0,
    stunTimer: 0, poisonTimer: 0, poisonDmg: 0,
    // F7 Boss Mechanics State:
    phase: 1, // 1 = Crystal Laser Shield, 2 = Crusher Pillar, 3 = Enraged Final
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

// Spawn Slayer Mobs around South & West zones
function spawnSlayerMob() {
  if (mobs.length >= 14) return;
  const isVoid = Math.random() < 0.4;
  mobs.push({
    id: mobIdCounter++,
    kind: isVoid ? 'voidling' : 'alley_rat',
    name: isVoid ? 'Voidgloom Catling' : 'Mutant Alley Rat',
    x: 400 + Math.random() * 3200,
    y: 2650 + Math.random() * 1150,
    hp: isVoid ? 950 : 320,
    maxHp: isVoid ? 950 : 320,
    dmg: isVoid ? 26 : 12,
    xp: isVoid ? 45 : 15,
    purrs: isVoid ? 75 : 25,
    attackCd: 1.2,
    poisonTimer: 0,
    poisonDmg: 0
  });
}
for (let i = 0; i < 12; i++) spawnSlayerMob();
setInterval(spawnSlayerMob, 4000);

// Spawn Diana Mythological Burrows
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
      relics: { lifesteal: 0, cdr: 0, multishot: 0, greed: 0 },
      inventory: ['leather_cap', 'wooden_claw', 'alley_cat_pet'],
      equipped: { helmet: 'leather_cap', weapon: 'wooden_claw', pet: 'alley_cat_pet' },
      chimeraLevel: 0, // Copies 50% (Lv1) or 100% (Lv2) of active Pet stats onto Weapon!
      chimeraBooks: 0,
      slayer: { level: 1, xp: 0, nextXp: 150 },
      lastSeen: Date.now()
    };
    return saves[newToken];
  }
  const prof = saves[token];
  if (!prof.relics) prof.relics = { lifesteal: 0, cdr: 0, multishot: 0, greed: 0 };
  if (!prof.inventory) prof.inventory = ['leather_cap', 'wooden_claw', 'alley_cat_pet'];
  if (!prof.equipped) prof.equipped = { helmet: 'leather_cap', weapon: 'wooden_claw', pet: 'alley_cat_pet' };
  if (typeof prof.chimeraLevel !== 'number') prof.chimeraLevel = 0;
  if (typeof prof.chimeraBooks !== 'number') prof.chimeraBooks = 0;
  if (!prof.slayer) prof.slayer = { level: 1, xp: 0, nextXp: 150 };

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

function getGearStats(prof) {
  const helm = ITEMS[prof.equipped?.helmet] || { dmg: 0, hp: 0, speed: 0 };
  const wep = ITEMS[prof.equipped?.weapon] || { dmg: 0, hp: 0, speed: 0 };
  const pet = ITEMS[prof.equipped?.pet] || { dmg: 0, hp: 0, speed: 0 };
  const chimeraMult = (prof.chimeraLevel || 0) * 0.5; // 0.5 at Chimera I, 1.0 at Chimera II

  return {
    dmg: helm.dmg + wep.dmg + Math.floor(pet.dmg * (1 + chimeraMult)),
    hp: helm.hp + wep.hp + Math.floor(pet.hp * (1 + chimeraMult)),
    speed: helm.speed + wep.speed + Math.floor(pet.speed * (1 + chimeraMult))
  };
}

function getGreedMult(prof) { return 1 + (prof.relics?.greed || 0) * 0.20; }
function getPurrsPerSec(prof) { return Math.floor((prof.upgrades.shrine * 3) * getGreedMult(prof)); }
function getPlayerMaxHp(prof) {
  return CLASSES[prof.catClass].hp + prof.upgrades.hp * 22 + getGearStats(prof).hp;
}
function getPlayerDmg(prof) {
  return CLASSES[prof.catClass].dmg + prof.upgrades.dmg * 4 + getGearStats(prof).dmg;
}
function getPlayerSpeed(prof) {
  return Math.max(150, Math.min(460, CLASSES[prof.catClass].speed + prof.upgrades.speed * 7 + getGearStats(prof).speed));
}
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
    hitIds: new Set()
  });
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
      x: 2000 + (Math.random() * 180 - 90),
      y: 2320 + (Math.random() * 120 - 60),
      angle: 0,
      hp: maxHp,
      maxHp,
      radius: 18,
      pvp: false,
      party: (partyCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6),
      dashCd: 0, dashTime: 0,
      primaryCd: 0, secondaryCd: 0, ultCd: 0,
      slowTimer: 0, poisonTimer: 0, poisonDmg: 0,
      swingAnim: 0, moving: false,
      carryingCrystal: null,
      input: { up: false, down: false, left: false, right: false, shooting: false, secondary: false, angle: 0 }
    };

    socket.emit('joined', {
      id: socket.id,
      token: prof.token,
      profile: prof,
      items: ITEMS,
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

  // ULTIMATE ABILITY (Q)
  socket.on('ability', () => {
    const p = players[socket.id];
    if (!p || p.ultCd > 0) return;
    const prof = saves[p.token];
    const dmg = getPlayerDmg(prof);
    p.ultCd = CLASSES[p.catClass].ultCd * getCdrMult(prof);
    p.swingAnim = 0.35;

    if (p.catClass === 'calico') {
      // Mage/Healer: Purrification AoE Heal + Cleanse + Arcane Shockwave
      combatEvents.push({ type: 'ring', x: p.x, y: p.y, radius: 260, color: '#4ade80' });
      Object.values(players).forEach((ally) => {
        const sameParty = ally.id === p.id || (p.party && ally.party === p.party);
        if (sameParty && Math.hypot(ally.x - p.x, ally.y - p.y) <= 260) {
          const healAmt = Math.floor(ally.maxHp * 0.45);
          ally.hp = Math.min(ally.maxHp, ally.hp + healAmt);
          ally.slowTimer = 0;
          ally.poisonTimer = 0;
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
      // Tabby: Venomous Shadow Barrage (Applies heavy Poison!)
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

  // INTERACT KEY (E / F) — Diana Burrow Digging & F7 Crystal Pickup
  socket.on('interact', () => {
    const p = players[socket.id];
    if (!p) return;
    const prof = saves[p.token];

    // 1. Check Diana Mythological Burrows
    for (let i = burrows.length - 1; i >= 0; i--) {
      const b = burrows[i];
      if (Math.hypot(p.x - b.x, p.y - b.y) < 55) {
        burrows.splice(i, 1);
        const roll = Math.random();
        if (roll < 0.22 && prof.chimeraBooks < 2) {
          prof.chimeraBooks += 1;
          socket.emit('banner', '📖 DIANA TREASURE! Found a CHIMERA I ENCHANT BOOK!');
        } else if (roll < 0.42 && !prof.inventory.includes('griffin_pet')) {
          prof.inventory.push('griffin_pet');
          socket.emit('banner', '🦅 DIANA TREASURE! Unlocked MYTHIC GRIFFON PET!');
        } else {
          const purrLoot = Math.floor((250 + Math.random() * 350) * getGreedMult(prof));
          prof.purrs += purrLoot;
          prof.lifetimePurrs += purrLoot;
          combatEvents.push({ type: 'dmg', x: p.x, y: p.y - 25, val: `+${purrLoot} Purrs!`, color: '#fbbf24' });
        }
        syncProfile(socket, prof);
        return;
      }
    }

    // 2. Check F7 Cucumber Energy Crystals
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

  // Equip Gear / Pet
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

  // Craft Gear using Purrs + Slayer Level
  socket.on('craftItem', (itemId) => {
    const p = players[socket.id];
    if (!p) return;
    const prof = saves[p.token];
    if (prof.inventory.includes(itemId)) return;

    const recipes = {
      shadow_goggles: { purrs: 900,  slayer: 2 },
      livid_dagger:   { purrs: 1400, slayer: 2 },
      warden_helmet:  { purrs: 4500, slayer: 4 },
      hyperion_claw:  { purrs: 6500, slayer: 5 },
      ender_drag_pet: { purrs: 5000, slayer: 3 }
    };
    const rec = recipes[itemId];
    if (!rec || prof.purrs < rec.purrs || prof.slayer.level < rec.slayer) return;

    prof.purrs -= rec.purrs;
    prof.inventory.push(itemId);
    prof.equipped[ITEMS[itemId].slot] = itemId;
    p.maxHp = getPlayerMaxHp(prof);
    p.hp = p.maxHp;
    syncProfile(socket, prof);
    socket.emit('banner', `🔨 CRAFTED & EQUIPPED: ${ITEMS[itemId].name}!`);
  });

  // Apply Chimera Book to Weapon
  socket.on('applyChimera', () => {
    const p = players[socket.id];
    if (!p) return;
    const prof = saves[p.token];
    if (prof.chimeraBooks <= 0 || prof.chimeraLevel >= 2) return;
    prof.chimeraBooks -= 1;
    prof.chimeraLevel += 1;
    p.maxHp = getPlayerMaxHp(prof);
    syncProfile(socket, prof);
    socket.emit('banner', `✨ APPLIED CHIMERA ${prof.chimeraLevel === 1 ? 'I' : 'II'} TO WEAPON!`);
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

// --- 1s TICK: SHRINE INCOME & POISON TICKS ---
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

  // Apply Poison DoT to Bosses & Mobs
  bosses.forEach((b) => {
    if (b.hp > 0 && b.poisonTimer > 0) {
      b.poisonTimer -= 1;
      const mult = (b.id === 'cucumber' && b.shielded) ? 0.05 : 1.0;
      const pDmg = Math.max(1, Math.floor(b.poisonDmg * mult));
      b.hp = Math.max(1, b.hp - pDmg);
      combatEvents.push({ type: 'dmg', x: b.x + 15, y: b.y - 20, val: `☠️ -${pDmg}`, color: '#4ade80' });
    }
  });
  mobs.forEach((m) => {
    if (m.hp > 0 && m.poisonTimer > 0) {
      m.poisonTimer -= 1;
      m.hp = Math.max(1, m.hp - m.poisonDmg);
      combatEvents.push({ type: 'dmg', x: m.x, y: m.y - 16, val: `☠️ -${m.poisonDmg}`, color: '#4ade80' });
    }
  });
}, 1000);

// --- 30 TPS AUTHORITATIVE PHYSICS & F7 MECHANICS LOOP ---
setInterval(() => {
  combatEvents.length = 0;

  // 1. Update Players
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

    // PRIMARY ATTACK (Different Projectile Speeds & Ranges per Class!)
    if (p.input.shooting && p.primaryCd <= 0) {
      p.primaryCd = cls.primaryCd * cdr;
      p.swingAnim = 0.16;

      const totalShots = 1 + extraShots;
      for (let s = 0; s < totalShots; s++) {
        const offset = (s - (totalShots - 1) / 2) * 0.12;
        const a = p.angle + offset;

        if (p.catClass === 'tabby') {
          // Fast Shuriken with Poison
          spawnProj({
            ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'shuriken',
            x: p.x + Math.cos(a) * 24, y: p.y + Math.sin(a) * 24,
            vx: Math.cos(a) * cls.projSpeed, vy: Math.sin(a) * cls.projSpeed,
            radius: 7, dmg, life: cls.projLife, color: '#4ade80', poison: true
          });
        } else if (p.catClass === 'chonk') {
          // Short-range, slow, heavy piercing wave
          spawnProj({
            ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'shockwave',
            x: p.x + Math.cos(a) * 26, y: p.y + Math.sin(a) * 26,
            vx: Math.cos(a) * cls.projSpeed, vy: Math.sin(a) * cls.projSpeed,
            radius: 17, dmg: Math.floor(dmg * 1.3), life: cls.projLife, color: '#cbd5e1', pierce: true
          });
        } else {
          // Long-range Arcane Mage Bolt
          spawnProj({
            ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'orb',
            x: p.x + Math.cos(a) * 24, y: p.y + Math.sin(a) * 24,
            vx: Math.cos(a) * cls.projSpeed, vy: Math.sin(a) * cls.projSpeed,
            radius: 9, dmg, life: cls.projLife, color: '#e879f9'
          });
        }
      }
    }

    // SECONDARY ATTACK (RMB)
    if (p.input.secondary && p.secondaryCd <= 0) {
      p.secondaryCd = cls.secondaryCd * cdr;
      p.swingAnim = 0.25;

      if (p.catClass === 'tabby') {
        // 5-Venom Kunai Fan
        for (let s = -2; s <= 2; s++) {
          const a = p.angle + s * 0.14;
          spawnProj({
            ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'shuriken',
            x: p.x + Math.cos(a) * 24, y: p.y + Math.sin(a) * 24,
            vx: Math.cos(a) * 780, vy: Math.sin(a) * 780,
            radius: 7, dmg: Math.floor(dmg * 0.65), life: 0.65, color: '#22c55e', poison: true
          });
        }
      } else if (p.catClass === 'chonk') {
        // Giant Rolling Yarn Boulder
        spawnProj({
          ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'yarn',
          x: p.x + Math.cos(p.angle) * 30, y: p.y + Math.sin(p.angle) * 30,
          vx: Math.cos(p.angle) * 340, vy: Math.sin(p.angle) * 340,
          radius: 23, dmg: Math.floor(dmg * 2.2), life: 1.15, color: '#64748b', pierce: true
        });
      } else {
        // MAGE BLINK / IMPLOSION (Hyperion Wither Impact style!)
        combatEvents.push({ type: 'burst', x: p.x, y: p.y, color: '#c084fc' });
        p.x = Math.max(40, Math.min(WORLD_SIZE - 40, p.x + Math.cos(p.angle) * 210));
        p.y = Math.max(40, Math.min(WORLD_SIZE - 40, p.y + Math.sin(p.angle) * 210));
        combatEvents.push({ type: 'ring', x: p.x, y: p.y, radius: 130, color: '#e879f9' });
        // AoE Implosion Damage around landing spot
        bosses.forEach((b) => {
          if (b.hp > 0 && Math.hypot(b.x - p.x, b.y - p.y) < b.radius + 130) {
            damageBoss(b, p, Math.floor(dmg * 1.8));
          }
        });
        mobs.forEach((m) => {
          if (m.hp > 0 && Math.hypot(m.x - p.x, m.y - p.y) < 140) {
            damageMob(m, p, Math.floor(dmg * 1.8));
          }
        });
      }
    }
  });

  // 2. Telegraphs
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

  // 3. Slayer Mobs AI
  for (let i = mobs.length - 1; i >= 0; i--) {
    const m = mobs[i];
    if (m.hp <= 0) { mobs.splice(i, 1); continue; }
    let nearest = null, best = 360;
    Object.values(players).forEach((p) => {
      const d = Math.hypot(p.x - m.x, p.y - m.y);
      if (d < best) { best = d; nearest = p; }
    });
    if (nearest) {
      const a = Math.atan2(nearest.y - m.y, nearest.x - m.x);
      if (best > 34) {
        m.x += Math.cos(a) * 125 * DT;
        m.y += Math.sin(a) * 125 * DT;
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

  // 4. Bosses & F7 Cucumber Raid Mechanics
  bosses.forEach((b) => {
    if (b.hp <= 0) {
      b.respawnTimer -= DT;
      if (b.respawnTimer <= 0) {
        b.hp = b.maxHp;
        b.x = b.homeX; b.y = b.homeY;
        b.damageContributors = {};
        b.suctionActive = false;
        if (b.id === 'cucumber') resetCucumberMechanics(b);
      }
      return;
    }

    if (b.stunTimer > 0) {
      b.stunTimer = Math.max(0, b.stunTimer - DT);
      return; // Boss is stunned by Laser or Crusher Pillar!
    }

    // F7 CUCUMBER PHASE TRANSITIONS & MECHANICS
    if (b.id === 'cucumber') {
      // Update carried crystals
      b.crystals.forEach((c) => {
        if (c.carrierId && players[c.carrierId]) {
          c.x = players[c.carrierId].x;
          c.y = players[c.carrierId].y - 26;
          // Check delivery to Laser Pylon!
          if (Math.hypot(c.x - b.laserPylon.x, c.y - b.laserPylon.y) < 65) {
            c.active = false;
            players[c.carrierId].carryingCrystal = null;
            c.carrierId = null;
            b.laserPylon.charged += 1;
            combatEvents.push({ type: 'ring', x: b.laserPylon.x, y: b.laserPylon.y, radius: 140, color: '#38bdf8' });

            if (b.laserPylon.charged >= 2) {
              // FIRE LASER BEAM -> SHATTERS SHIELD & STUNS CUCUMBER!
              b.shielded = false;
              b.stunTimer = 6.0;
              combatEvents.push({ type: 'ring', x: b.x, y: b.y, radius: 240, color: '#38bdf8' });
              io.emit('chat', { name: 'F7 RAID', party: '', text: '⚡ LASER FIRED! Cucumber Shield SHATTERED & STUNNED for 6s!' });
            }
          }
        }
      });

      // Transition to Phase 2 (Crusher Pillar) at 65% HP
      if (b.phase === 1 && b.hp <= b.maxHp * 0.65) {
        b.phase = 2;
        b.shielded = true;
        b.crusher.active = true;
        b.crusher.hp = 3;
        io.emit('chat', { name: 'F7 RAID', party: '', text: '🟢 PHASE 2: Lure Cucumber under the CRUSHER PILLAR (South) & hit the pillar!' });
      }
      // Transition to Phase 3 (Enraged) at 30% HP
      if (b.phase === 2 && b.hp <= b.maxHp * 0.30) {
        b.phase = 3;
        b.shielded = false;
        b.crusher.active = false;
        io.emit('chat', { name: 'F7 RAID', party: '', text: '🔥 PHASE 3: APEX CUCUMBER ENRAGED! BURN IT DOWN!' });
      }
    }

    const nearbyPlayers = Object.values(players).filter((p) => Math.hypot(p.x - b.x, p.y - b.y) < 820);
    let target = null, bestDist = 820;
    nearbyPlayers.forEach((p) => {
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
        nearbyPlayers.forEach((p) => {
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
            nearbyPlayers.forEach((pl) => {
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
            b.x = target.x + (Math.random() * 80 - 40);
            b.y = target.y + (Math.random() * 80 - 40);
            telegraphs.push({ shape: 'circle', x: b.x, y: b.y, radius: 150, timer: 0.85, maxTimer: 0.85, dmg: 90, slow: true });
          }
        }
      }
    }
  });

  // 5. Projectiles & Collisions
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

      // Check hitting F7 Crusher Pillar!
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
            io.emit('chat', { name: 'F7 RAID', party: '', text: '💥 CRUSHED! Cucumber took 18,000 DMG & is STUNNED!' });
          } else {
            io.emit('chat', { name: 'F7 RAID', party: '', text: '❌ Missed the crush! Cucumber was too far from the pillar!' });
            setTimeout(() => { if (cuc.phase === 2 && cuc.hp > 0) { cuc.crusher.active = true; cuc.crusher.hp = 3; } }, 6000);
          }
        }
      }

      // Hit Bosses
      if (!removeProj) {
        for (const b of bosses) {
          if (b.hp > 0 && !pr.hitIds.has(b.id) && Math.hypot(pr.x - b.x, pr.y - b.y) < b.radius + pr.radius) {
            pr.hitIds.add(b.id);
            if (pr.poison) { b.poisonTimer = 4; b.poisonDmg = Math.max(8, Math.floor(pr.dmg * 0.45)); }
            if (attacker) damageBoss(b, attacker, pr.dmg, pr.x, pr.y);
            if (!pr.pierce) removeProj = true;
            break;
          }
        }
      }

      // Hit Slayer Mobs
      if (!removeProj) {
        for (const m of mobs) {
          if (m.hp > 0 && !pr.hitIds.has('m' + m.id) && Math.hypot(pr.x - m.x, pr.y - m.y) < 22 + pr.radius) {
            pr.hitIds.add('m' + m.id);
            if (pr.poison) { m.poisonTimer = 4; m.poisonDmg = Math.max(6, Math.floor(pr.dmg * 0.45)); }
            if (attacker) damageMob(m, attacker, pr.dmg);
            if (!pr.pierce) removeProj = true;
            break;
          }
        }
      }
    }

    // Hit Players (PvP or Boss projectiles)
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

  // 6. Broadcast World State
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
      hp: b.hp, maxHp: b.maxHp, radius: b.radius, respawn: Math.ceil(b.respawnTimer),
      suction: !!b.suctionActive,
      shielded: !!b.shielded,
      stunned: b.stunTimer > 0,
      phase: b.phase || 1,
      crystals: b.crystals || [],
      laserPylon: b.laserPylon || null,
      crusher: b.crusher || null
    })),
    mobs: mobs.map((m) => ({ x: Math.round(m.x), y: Math.round(m.y), kind: m.kind, name: m.name, hp: m.hp, maxHp: m.maxHp })),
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

function damageBoss(b, attacker, rawDmg, hx = b.x, hy = b.y) {
  const isCrit = Math.random() < 0.2;
  let finalDmg = isCrit ? Math.floor(rawDmg * 1.5) : rawDmg;

  // F7 Shield reduces damage by 95% until broken!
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

  const prof = saves[attacker.token];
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
        const sock = io.sockets.sockets.get(pid);
        if (sock) {
          syncProfile(sock, kProf);
          sock.emit('banner', `${b.name} DEFEATED! +${purrGain} Purrs & +${b.yarnReward} Golden Yarn!`);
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
    if (prof) {
      const purrGain = Math.floor(m.purrs * getGreedMult(prof));
      prof.purrs += purrGain;
      prof.lifetimePurrs += purrGain;
      prof.slayer.xp += m.xp;
      if (prof.slayer.xp >= prof.slayer.nextXp) {
        prof.slayer.xp -= prof.slayer.nextXp;
        prof.slayer.level += 1;
        prof.slayer.nextXp = Math.floor(prof.slayer.nextXp * 1.45);
        const sock = io.sockets.sockets.get(attacker.id);
        if (sock) sock.emit('banner', `⚔️ SLAYER LEVEL UP! Now Slayer Lv.${prof.slayer.level}!`);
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
  p.y = 2320;
  p.pvp = false;
  p.slowTimer = 0;
  p.poisonTimer = 0;
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Purr-fect Brawl v4 (CatBlock Edition) running on port ${PORT}`));
