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
  tabby: { name: 'Ninja Tabby', hp: 120, speed: 300, dmg: 16, primaryCd: 0.26, secondaryCd: 1.8, ultCd: 8.0, color: '#f59e0b' },
  chonk: { name: 'Tank Chonk', hp: 220, speed: 235, dmg: 22, primaryCd: 0.40, secondaryCd: 2.2, ultCd: 9.0, color: '#94a3b8' },
  calico: { name: 'Mystic Calico', hp: 140, speed: 275, dmg: 15, primaryCd: 0.30, secondaryCd: 2.0, ultCd: 8.5, color: '#fb7185' }
};

// Steep, balanced upgrade curve (prevents few-tapping bosses)
const UPGRADE_COSTS = {
  dmg: (lvl) => Math.floor(40 * Math.pow(1.62, lvl)),
  hp: (lvl) => Math.floor(35 * Math.pow(1.58, lvl)),
  speed: (lvl) => Math.floor(55 * Math.pow(1.75, lvl)),
  shrine: (lvl) => Math.floor(25 * Math.pow(1.52, lvl))
};

// Golden Yarn Permanent Relic Shop (Capped so game stays skill-based)
const RELIC_CONFIG = {
  lifesteal: { max: 5, cost: (lvl) => 2 + lvl * 2 },    // +2% dmg healed per lvl
  cdr:       { max: 7, cost: (lvl) => 2 + lvl * 2 },    // -5% cooldowns per lvl
  multishot: { max: 2, cost: (lvl) => 6 + lvl * 8 },    // +1 extra primary projectile
  greed:     { max: 10, cost: (lvl) => 1 + lvl * 2 }    // +20% Purrs gained
};

const players = {};
const projectiles = [];
const telegraphs = []; // Red warning zones before boss slams/lasers
const combatEvents = [];
let projIdCounter = 1;

// Boss Hierarchy: Raccoon (Tier 1) -> Robo-Vac (Tier 2) -> MEGA CUCUMBER (Apex Tier 3)
const bosses = [
  {
    id: 'raccoon',
    tier: 1,
    name: 'ALLEY KING RACCOON',
    x: 2000, y: 3250, homeX: 2000, homeY: 3250,
    radius: 52,
    hp: 7500, maxHp: 7500,
    reward: 450, yarnReward: 1,
    attackTimer: 1.5, patternIdx: 0, respawnTimer: 0,
    damageContributors: {}
  },
  {
    id: 'robovac',
    tier: 2,
    name: 'ROBO-VAC 9000',
    x: 850, y: 850, homeX: 850, homeY: 850,
    radius: 58,
    hp: 18000, maxHp: 18000,
    reward: 1200, yarnReward: 3,
    attackTimer: 1.5, patternIdx: 0, respawnTimer: 0,
    suctionActive: false,
    damageContributors: {}
  },
  {
    id: 'cucumber',
    tier: 3,
    name: 'APEX MEGA CUCUMBER',
    x: 3150, y: 850, homeX: 3150, homeY: 850,
    radius: 72,
    hp: 45000, maxHp: 45000,
    reward: 3500, yarnReward: 7,
    attackTimer: 1.4, patternIdx: 0, respawnTimer: 0,
    damageContributors: {}
  }
];

function getOrCreateProfile(token, requestedName, catClass) {
  if (!token || !saves[token]) {
    const newToken = token && token.length >= 16 ? token : crypto.randomBytes(16).toString('hex');
    saves[newToken] = {
      token: newToken,
      name: (requestedName || 'StrayCat').slice(0, 14),
      catClass: CLASSES[catClass] ? catClass : 'tabby',
      purrs: 60,
      lifetimePurrs: 60,
      goldenYarn: 0,
      lives: 1,
      upgrades: { dmg: 0, hp: 0, speed: 0, shrine: 1 },
      relics: { lifesteal: 0, cdr: 0, multishot: 0, greed: 0 },
      lastSeen: Date.now()
    };
    return saves[newToken];
  }
  const prof = saves[token];
  if (!prof.relics) prof.relics = { lifesteal: 0, cdr: 0, multishot: 0, greed: 0 };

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

function getGreedMult(prof) {
  return 1 + (prof.relics?.greed || 0) * 0.20;
}
function getPurrsPerSec(prof) {
  return Math.floor((prof.upgrades.shrine * 3) * getGreedMult(prof));
}
function getPlayerMaxHp(prof) {
  return CLASSES[prof.catClass].hp + prof.upgrades.hp * 22;
}
function getPlayerDmg(prof) {
  // Controlled linear scaling (+4 dmg per level) so bosses remain challenging
  return CLASSES[prof.catClass].dmg + prof.upgrades.dmg * 4;
}
function getPlayerSpeed(prof) {
  return Math.min(440, CLASSES[prof.catClass].speed + prof.upgrades.speed * 8);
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
    hitIds: new Set() // Prevents piercing shots from hitting the same target 30x per second!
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
      y: 2350 + (Math.random() * 120 - 60),
      angle: 0,
      hp: maxHp,
      maxHp,
      radius: 18,
      pvp: false,
      party: (partyCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6),
      dashCd: 0, dashTime: 0,
      primaryCd: 0, secondaryCd: 0, ultCd: 0,
      slowTimer: 0,
      swingAnim: 0,
      moving: false,
      input: { up: false, down: false, left: false, right: false, shooting: false, secondary: false, angle: 0 }
    };

    socket.emit('joined', {
      id: socket.id,
      token: prof.token,
      profile: prof,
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
    p.slowTimer = 0; // Dash cleanses slows!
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
      combatEvents.push({ type: 'ring', x: p.x, y: p.y, radius: 240, color: '#4ade80' });
      Object.values(players).forEach((ally) => {
        const sameParty = ally.id === p.id || (p.party && ally.party === p.party);
        if (sameParty && Math.hypot(ally.x - p.x, ally.y - p.y) <= 240) {
          const healAmt = Math.floor(ally.maxHp * 0.45);
          ally.hp = Math.min(ally.maxHp, ally.hp + healAmt);
          ally.slowTimer = 0;
          combatEvents.push({ type: 'dmg', x: ally.x, y: ally.y - 24, val: `+${healAmt}`, color: '#4ade80' });
        }
      });
    } else if (p.catClass === 'chonk') {
      p.hp = Math.min(p.maxHp, p.hp + Math.floor(p.maxHp * 0.25));
      combatEvents.push({ type: 'ring', x: p.x, y: p.y, radius: 210, color: '#94a3b8' });
      for (let i = 0; i < 12; i++) {
        const a = (Math.PI * 2 * i) / 12;
        spawnProj({
          ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'shockwave',
          x: p.x, y: p.y, vx: Math.cos(a) * 440, vy: Math.sin(a) * 440,
          radius: 12, dmg: Math.floor(dmg * 1.15), life: 0.5, color: '#cbd5e1', pierce: true
        });
      }
    } else {
      combatEvents.push({ type: 'burst', x: p.x, y: p.y, color: '#f59e0b' });
      for (let i = 0; i < 16; i++) {
        const a = p.angle + (Math.PI * 2 * i) / 16;
        spawnProj({
          ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'shuriken',
          x: p.x, y: p.y, vx: Math.cos(a) * 680, vy: Math.sin(a) * 680,
          radius: 8, dmg: Math.floor(dmg * 0.9), life: 0.65, color: '#fbbf24'
        });
      }
    }
  });

  socket.on('togglePvp', () => {
    const p = players[socket.id];
    if (!p) return;
    if (Math.hypot(p.x - 2000, p.y - 2000) >= 230) p.pvp = !p.pvp;
  });

  socket.on('setParty', (code) => {
    const p = players[socket.id];
    if (!p) return;
    p.party = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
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
    prof.purrs = 60;
    prof.lifetimePurrs = 60;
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
    if (!clean) return;
    io.emit('chat', { name: p.name, party: p.party, text: clean });
  });

  socket.on('disconnect', () => {
    const p = players[socket.id];
    if (p && saves[p.token]) saves[p.token].lastSeen = Date.now();
    delete players[socket.id];
  });
});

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
    costs: getCostsFor(prof),
    relicCosts: getRelicCostsFor(prof),
    pps: getPurrsPerSec(prof)
  });
}

// --- IDLE SHRINE TICK ---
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
}, 1000);

// --- 30 TPS AUTHORITATIVE PHYSICS & BOSS MECHANICS LOOP ---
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

    if (Math.hypot(p.x - 2000, p.y - 2000) < 220) p.pvp = true;

    const dmg = getPlayerDmg(prof);
    const cdr = getCdrMult(prof);
    const extraShots = prof.relics?.multishot || 0;

    // PRIMARY ATTACK (With Multi-Shot Relic support)
    if (p.input.shooting && p.primaryCd <= 0) {
      p.primaryCd = CLASSES[p.catClass].primaryCd * cdr;
      p.swingAnim = 0.16;

      const totalShots = 1 + extraShots;
      for (let s = 0; s < totalShots; s++) {
        const offset = (s - (totalShots - 1) / 2) * 0.12;
        const a = p.angle + offset;

        if (p.catClass === 'tabby') {
          spawnProj({
            ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'shuriken',
            x: p.x + Math.cos(a) * 24, y: p.y + Math.sin(a) * 24,
            vx: Math.cos(a) * 720, vy: Math.sin(a) * 720,
            radius: 7, dmg, life: 0.85, color: '#fbbf24'
          });
        } else if (p.catClass === 'chonk') {
          spawnProj({
            ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'shockwave',
            x: p.x + Math.cos(a) * 26, y: p.y + Math.sin(a) * 26,
            vx: Math.cos(a) * 420, vy: Math.sin(a) * 420,
            radius: 16, dmg: Math.floor(dmg * 1.25), life: 0.42, color: '#cbd5e1', pierce: true
          });
        } else {
          spawnProj({
            ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'orb',
            x: p.x + Math.cos(a) * 24, y: p.y + Math.sin(a) * 24,
            vx: Math.cos(a) * 600, vy: Math.sin(a) * 600,
            radius: 8, dmg, life: 0.95, color: '#f472b6'
          });
        }
      }
    }

    // SECONDARY ATTACK
    if (p.input.secondary && p.secondaryCd <= 0) {
      p.secondaryCd = CLASSES[p.catClass].secondaryCd * cdr;
      p.swingAnim = 0.25;

      if (p.catClass === 'tabby') {
        for (let s = -2; s <= 2; s++) {
          const a = p.angle + s * 0.14;
          spawnProj({
            ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'shuriken',
            x: p.x + Math.cos(a) * 24, y: p.y + Math.sin(a) * 24,
            vx: Math.cos(a) * 680, vy: Math.sin(a) * 680,
            radius: 7, dmg: Math.floor(dmg * 0.65), life: 0.75, color: '#f59e0b'
          });
        }
      } else if (p.catClass === 'chonk') {
        spawnProj({
          ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'yarn',
          x: p.x + Math.cos(p.angle) * 30, y: p.y + Math.sin(p.angle) * 30,
          vx: Math.cos(p.angle) * 360, vy: Math.sin(p.angle) * 360,
          radius: 22, dmg: Math.floor(dmg * 2.1), life: 1.2, color: '#64748b', pierce: true
        });
      } else {
        for (let s = -1; s <= 1; s++) {
          const a = p.angle + s * 0.26;
          spawnProj({
            ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'orb',
            x: p.x + Math.cos(a) * 24, y: p.y + Math.sin(a) * 24,
            vx: Math.cos(a) * 540, vy: Math.sin(a) * 540,
            radius: 11, dmg: Math.floor(dmg * 1.15), life: 1.1, color: '#e879f9'
          });
        }
      }
    }
  });

  // 2. Update Telegraphed Boss Danger Zones
  for (let i = telegraphs.length - 1; i >= 0; i--) {
    const tg = telegraphs[i];
    tg.timer -= DT;
    if (tg.timer <= 0) {
      // Detonate Telegraph!
      combatEvents.push({ type: 'ring', x: tg.x, y: tg.y, radius: tg.radius, color: '#ef4444' });
      Object.values(players).forEach((p) => {
        if (p.dashTime > 0) return; // Dash dodges telegraph slams!
        let hit = false;
        if (tg.shape === 'circle') {
          hit = Math.hypot(p.x - tg.x, p.y - tg.y) <= tg.radius + p.radius;
        } else if (tg.shape === 'line') {
          // Point-to-segment distance for laser beam
          const lx = tg.x2 - tg.x, ly = tg.y2 - tg.y;
          const len2 = lx * lx + ly * ly || 1;
          const t = Math.max(0, Math.min(1, ((p.x - tg.x) * lx + (p.y - tg.y) * ly) / len2));
          const px = tg.x + t * lx, py = tg.y + t * ly;
          hit = Math.hypot(p.x - px, p.y - py) <= tg.width / 2 + p.radius;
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

  // 3. Update Multi-Phase Bosses & Mechanics
  bosses.forEach((b) => {
    if (b.hp <= 0) {
      b.respawnTimer -= DT;
      if (b.respawnTimer <= 0) {
        b.hp = b.maxHp;
        b.x = b.homeX;
        b.y = b.homeY;
        b.damageContributors = {};
        b.suctionActive = false;
      }
      return;
    }

    const nearbyPlayers = Object.values(players).filter((p) => Math.hypot(p.x - b.x, p.y - b.y) < 720);
    let target = null;
    let bestDist = 720;
    nearbyPlayers.forEach((p) => {
      const d = Math.hypot(p.x - b.x, p.y - b.y);
      if (d < bestDist) { bestDist = d; target = p; }
    });

    const enraged = b.hp < b.maxHp * 0.45;
    b.suctionActive = false;

    if (target) {
      const a = Math.atan2(target.y - b.y, target.x - b.x);
      const moveSpd = enraged ? 130 : 90;
      if (bestDist > 150) {
        b.x += Math.cos(a) * moveSpd * DT;
        b.y += Math.sin(a) * moveSpd * DT;
      }

      // ROBO-VAC MECHANIC: Vacuum Pull Suction when patternIdx === 2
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
          // TIER 1 BOSS: Alley King Raccoon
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
            // Telegraphed Trash Can Leap Slam on Target
            telegraphs.push({
              shape: 'circle', x: target.x, y: target.y, radius: 95,
              timer: 1.0, maxTimer: 1.0, dmg: 42, slow: false
            });
          }
        } else if (b.id === 'robovac') {
          // TIER 2 BOSS: Robo-Vac 9000
          b.attackTimer = enraged ? 1.3 : 1.8;
          if (b.patternIdx === 0) {
            // Telegraphed Twin Laser Sweep
            for (const offset of [-0.28, 0.28]) {
              const la = a + offset;
              telegraphs.push({
                shape: 'line', x: b.x, y: b.y,
                x2: b.x + Math.cos(la) * 650, y2: b.y + Math.sin(la) * 650,
                width: 28, timer: 1.05, maxTimer: 1.05, dmg: 55
              });
            }
          } else {
            const count = enraged ? 14 : 10;
            for (let i = 0; i < count; i++) {
              const sa = a + (Math.PI * 2 * i) / count;
              spawnProj({
                ownerId: b.id, isBoss: true, kind: 'bossOrb',
                x: b.x, y: b.y, vx: Math.cos(sa) * 340, vy: Math.sin(sa) * 340,
                radius: 9, dmg: 32, life: 1.9, color: '#ef4444'
              });
            }
          }
        } else if (b.id === 'cucumber') {
          // TIER 3 APEX BOSS: MEGA CUCUMBER
          b.attackTimer = enraged ? 1.15 : 1.55;
          if (b.patternIdx === 0) {
            // 1. Telegraphed Toxic Vine Slams under ALL nearby players (applies Slow!)
            nearbyPlayers.forEach((pl) => {
              telegraphs.push({
                shape: 'circle', x: pl.x, y: pl.y, radius: 110,
                timer: 1.05, maxTimer: 1.05, dmg: 68, slow: true
              });
            });
          } else if (b.patternIdx === 1) {
            // 2. Seed Machine-Gun Spiral (20 rapid seeds)
            const count = enraged ? 22 : 16;
            for (let i = 0; i < count; i++) {
              const sa = a + (Math.PI * 2 * i) / count;
              spawnProj({
                ownerId: b.id, isBoss: true, kind: 'seed',
                x: b.x, y: b.y, vx: Math.cos(sa) * 410, vy: Math.sin(sa) * 410,
                radius: 8, dmg: 44, life: 2.0, color: '#84cc16', slow: true
              });
            }
          } else if (b.patternIdx === 2) {
            // 3. Cross-Arena Cucumber Laser Beams
            for (let k = 0; k < 4; k++) {
              const la = (enraged ? a : 0) + (Math.PI / 2) * k;
              telegraphs.push({
                shape: 'line', x: b.x, y: b.y,
                x2: b.x + Math.cos(la) * 750, y2: b.y + Math.sin(la) * 750,
                width: 34, timer: 1.1, maxTimer: 1.1, dmg: 75
              });
            }
          } else {
            // 4. Cucumber Leap Crush directly onto target + shockwave
            b.x = target.x + (Math.random() * 80 - 40);
            b.y = target.y + (Math.random() * 80 - 40);
            telegraphs.push({
              shape: 'circle', x: b.x, y: b.y, radius: 145,
              timer: 0.85, maxTimer: 0.85, dmg: 80, slow: true
            });
          }
        }
      }
    } else {
      const hd = Math.hypot(b.homeX - b.x, b.homeY - b.y);
      if (hd > 12) {
        const ha = Math.atan2(b.homeY - b.y, b.homeX - b.x);
        b.x += Math.cos(ha) * 80 * DT;
        b.y += Math.sin(ha) * 80 * DT;
      }
    }
  });

  // 4. Projectiles & Collisions (With Crit & Lifesteal)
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
      for (const b of bosses) {
        if (b.hp > 0 && !pr.hitIds.has(b.id) && Math.hypot(pr.x - b.x, pr.y - b.y) < b.radius + pr.radius) {
          pr.hitIds.add(b.id);
          const isCrit = Math.random() < 0.18;
          const finalDmg = isCrit ? Math.floor(pr.dmg * 1.5) : pr.dmg;

          b.hp = Math.max(0, b.hp - finalDmg);
          b.damageContributors[pr.ownerId] = (b.damageContributors[pr.ownerId] || 0) + finalDmg;
          combatEvents.push({
            type: 'dmg', x: pr.x, y: pr.y,
            val: isCrit ? `CRIT -${finalDmg}!` : `-${finalDmg}`,
            color: isCrit ? '#fb923c' : '#fde047'
          });

          // Vampiric Claws Lifesteal Relic
          const attacker = players[pr.ownerId];
          if (attacker && saves[attacker.token]?.relics?.lifesteal > 0) {
            const heal = Math.max(1, Math.floor(finalDmg * (saves[attacker.token].relics.lifesteal * 0.02)));
            attacker.hp = Math.min(attacker.maxHp, attacker.hp + heal);
          }

          if (!pr.pierce) removeProj = true;

          if (b.hp === 0) {
            b.respawnTimer = 30;
            combatEvents.push({ type: 'ring', x: b.x, y: b.y, radius: 220, color: '#fbbf24' });
            Object.keys(b.damageContributors).forEach((pid) => {
              const killer = players[pid];
              if (killer && saves[killer.token]) {
                const prof = saves[killer.token];
                const purrGain = Math.floor(b.reward * getGreedMult(prof));
                prof.purrs += purrGain;
                prof.lifetimePurrs += purrGain;
                prof.goldenYarn += b.yarnReward;
                const sock = io.sockets.sockets.get(pid);
                if (sock) {
                  syncProfile(sock, prof);
                  sock.emit('banner', `${b.name} DEFEATED! +${purrGain} Purrs & +${b.yarnReward} Golden Yarn!`);
                }
              }
            });
          }
          break;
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
              io.emit('chat', { name: 'ARENA', party: '', text: `${attacker.name} defeated ${target.name} (+${bounty + 100} Purrs)!` });
            }
          }
          break;
        }
      }
    }

    if (removeProj) projectiles.splice(i, 1);
  }

  // 5. Broadcast Snapshot
  io.emit('state', {
    players: Object.values(players).map((p) => ({
      id: p.id, name: p.name, catClass: p.catClass,
      x: Math.round(p.x), y: Math.round(p.y), angle: p.angle,
      hp: p.hp, maxHp: p.maxHp, pvp: p.pvp, party: p.party,
      dashing: p.dashTime > 0, moving: p.moving, swing: p.swingAnim > 0,
      slowed: p.slowTimer > 0,
      cd: { dash: p.dashCd, sec: p.secondaryCd, ult: p.ultCd }
    })),
    bosses: bosses.map((b) => ({
      id: b.id, tier: b.tier, name: b.name, x: Math.round(b.x), y: Math.round(b.y),
      hp: b.hp, maxHp: b.maxHp, radius: b.radius, respawn: Math.ceil(b.respawnTimer),
      suction: !!b.suctionActive
    })),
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

function respawnAtHub(p) {
  p.hp = p.maxHp;
  p.x = 2000 + (Math.random() * 140 - 70);
  p.y = 2380;
  p.pvp = false;
  p.slowTimer = 0;
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Purr-fect Brawl v3 running on port ${PORT}`));
