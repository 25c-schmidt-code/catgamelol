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

// --- EXPANDED WORLD & CLASS DEFINITIONS ---
const WORLD_SIZE = 4000;
const TICK_RATE = 30;
const DT = 1 / TICK_RATE;

const CLASSES = {
  tabby: {
    name: 'Ninja Tabby',
    hp: 110, speed: 305, dmg: 18,
    primaryCd: 0.24, secondaryCd: 1.5, ultCd: 7.0,
    color: '#f59e0b'
  },
  chonk: {
    name: 'Tank Chonk',
    hp: 195, speed: 230, dmg: 26,
    primaryCd: 0.38, secondaryCd: 2.0, ultCd: 8.0,
    color: '#94a3b8'
  },
  calico: {
    name: 'Mystic Calico',
    hp: 130, speed: 275, dmg: 16,
    primaryCd: 0.28, secondaryCd: 1.8, ultCd: 7.5,
    color: '#fb7185'
  }
};

const UPGRADE_COSTS = {
  dmg: (lvl) => Math.floor(25 * Math.pow(1.45, lvl)),
  hp: (lvl) => Math.floor(25 * Math.pow(1.45, lvl)),
  speed: (lvl) => Math.floor(40 * Math.pow(1.55, lvl)),
  shrine: (lvl) => Math.floor(15 * Math.pow(1.38, lvl))
};

// --- LIVE WORLD STATE ---
const players = {};
const projectiles = [];
const combatEvents = []; // Floating damage numbers & explosions sent to clients
let projIdCounter = 1;

const bosses = [
  {
    id: 'robovac',
    name: 'ROBO-VAC 9000',
    x: 850, y: 850,
    homeX: 850, homeY: 850,
    radius: 50,
    hp: 3500, maxHp: 3500,
    reward: 800, yarnReward: 2,
    attackTimer: 0, patternIdx: 0, respawnTimer: 0,
    damageContributors: {}
  },
  {
    id: 'cucumber',
    name: 'MEGA CUCUMBER',
    x: 3150, y: 850,
    homeX: 3150, homeY: 850,
    radius: 58,
    hp: 7500, maxHp: 7500,
    reward: 2200, yarnReward: 5,
    attackTimer: 0, patternIdx: 0, respawnTimer: 0,
    damageContributors: {}
  },
  {
    id: 'raccoon',
    name: 'ALLEY KING RACCOON',
    x: 2000, y: 3250,
    homeX: 2000, homeY: 3250,
    radius: 66,
    hp: 14000, maxHp: 14000,
    reward: 5000, yarnReward: 12,
    attackTimer: 0, patternIdx: 0, respawnTimer: 0,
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
      lastSeen: Date.now()
    };
    return saves[newToken];
  }
  const prof = saves[token];
  const elapsedSec = Math.min(14400, Math.max(0, (Date.now() - (prof.lastSeen || Date.now())) / 1000));
  if (elapsedSec > 10) {
    const offlineGain = Math.floor(elapsedSec * getPurrsPerSec(prof) * 0.5);
    prof.purrs += offlineGain;
    prof.lifetimePurrs += offlineGain;
  }
  if (requestedName) prof.name = requestedName.slice(0, 14);
  if (CLASSES[catClass]) prof.catClass = catClass;
  prof.lastSeen = Date.now();
  return prof;
}

function getPurrsPerSec(prof) {
  return Math.floor((prof.upgrades.shrine * 4) * (1 + prof.goldenYarn * 0.25));
}
function getPlayerMaxHp(prof) {
  return Math.floor((CLASSES[prof.catClass].hp + prof.upgrades.hp * 24) * (1 + prof.goldenYarn * 0.1));
}
function getPlayerDmg(prof) {
  return Math.floor((CLASSES[prof.catClass].dmg + prof.upgrades.dmg * 6) * (1 + prof.goldenYarn * 0.15));
}
function getPlayerSpeed(prof) {
  return Math.min(500, CLASSES[prof.catClass].speed + prof.upgrades.speed * 12);
}

function spawnProj(opts) {
  projectiles.push({
    id: projIdCounter++,
    ownerId: opts.ownerId,
    party: opts.party || '',
    pvp: !!opts.pvp,
    isBoss: !!opts.isBoss,
    kind: opts.kind || 'yarn', // 'yarn' | 'shuriken' | 'shockwave' | 'orb' | 'bossOrb' | 'trash'
    x: opts.x,
    y: opts.y,
    vx: opts.vx,
    vy: opts.vy,
    radius: opts.radius || 7,
    dmg: opts.dmg,
    life: opts.life || 1.0,
    color: opts.color || '#fbbf24',
    pierce: !!opts.pierce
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
    p.dashTime = 0.2;
    p.dashCd = 1.5;
    combatEvents.push({ type: 'burst', x: p.x, y: p.y, color: '#38bdf8' });
  });

  // ULTIMATE ABILITY (Q)
  socket.on('ability', () => {
    const p = players[socket.id];
    if (!p || p.ultCd > 0) return;
    const prof = saves[p.token];
    const dmg = getPlayerDmg(prof);
    p.ultCd = CLASSES[p.catClass].ultCd;
    p.swingAnim = 0.35;

    if (p.catClass === 'calico') {
      // Purrification Aura: AoE Heal + Knockback/Damage Ring
      combatEvents.push({ type: 'ring', x: p.x, y: p.y, radius: 240, color: '#4ade80' });
      Object.values(players).forEach((ally) => {
        const sameParty = ally.id === p.id || (p.party && ally.party === p.party);
        if (sameParty && Math.hypot(ally.x - p.x, ally.y - p.y) <= 240) {
          const healAmt = Math.floor(ally.maxHp * 0.4);
          ally.hp = Math.min(ally.maxHp, ally.hp + healAmt);
          combatEvents.push({ type: 'dmg', x: ally.x, y: ally.y - 24, val: `+${healAmt}`, color: '#4ade80' });
        }
      });
    } else if (p.catClass === 'chonk') {
      // Belly Flop Earthquake: Massive AoE shockwave + temporary shield heal
      p.hp = Math.min(p.maxHp, p.hp + Math.floor(p.maxHp * 0.2));
      combatEvents.push({ type: 'ring', x: p.x, y: p.y, radius: 210, color: '#94a3b8' });
      for (let i = 0; i < 12; i++) {
        const a = (Math.PI * 2 * i) / 12;
        spawnProj({
          ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'shockwave',
          x: p.x, y: p.y, vx: Math.cos(a) * 440, vy: Math.sin(a) * 440,
          radius: 12, dmg: Math.floor(dmg * 1.1), life: 0.5, color: '#cbd5e1', pierce: true
        });
      }
    } else {
      // Tabby Shadow Clone Barrage: 16 high-speed shurikens spiral
      combatEvents.push({ type: 'burst', x: p.x, y: p.y, color: '#f59e0b' });
      for (let i = 0; i < 16; i++) {
        const a = p.angle + (Math.PI * 2 * i) / 16;
        spawnProj({
          ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'shuriken',
          x: p.x, y: p.y, vx: Math.cos(a) * 680, vy: Math.sin(a) * 680,
          radius: 8, dmg: Math.floor(dmg * 0.85), life: 0.65, color: '#fbbf24'
        });
      }
    }
  });

  socket.on('togglePvp', () => {
    const p = players[socket.id];
    if (!p) return;
    const inPit = Math.hypot(p.x - 2000, p.y - 2000) < 230;
    if (!inPit) p.pvp = !p.pvp;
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

  socket.on('prestige', () => {
    const p = players[socket.id];
    if (!p) return;
    const prof = saves[p.token];
    if (prof.lifetimePurrs < 2500) return;
    const earnedYarn = Math.max(1, Math.floor(Math.sqrt(prof.lifetimePurrs / 1000)));
    prof.goldenYarn += earnedYarn;
    prof.lives += 1;
    prof.purrs = 60;
    prof.lifetimePurrs = 60;
    prof.upgrades = { dmg: 0, hp: 0, speed: 0, shrine: 1 };
    p.maxHp = getPlayerMaxHp(prof);
    p.hp = p.maxHp;
    syncProfile(socket, prof);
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

function syncProfile(socket, prof) {
  socket.emit('profileUpdate', {
    profile: prof,
    costs: getCostsFor(prof),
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
    if (p.hp < p.maxHp) p.hp = Math.min(p.maxHp, p.hp + Math.ceil(p.maxHp * 0.02));
    const sock = io.sockets.sockets.get(p.id);
    if (sock) syncProfile(sock, prof);
  });
}, 1000);

// --- 30 TPS AUTHORITATIVE PHYSICS & COMBAT LOOP ---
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
    p.swingAnim = Math.max(0, p.swingAnim - DT);

    let dx = (p.input.right ? 1 : 0) - (p.input.left ? 1 : 0);
    let dy = (p.input.down ? 1 : 0) - (p.input.up ? 1 : 0);
    const len = Math.hypot(dx, dy);
    p.moving = len > 0;
    if (len > 0) { dx /= len; dy /= len; }

    const speed = getPlayerSpeed(prof) * (p.dashTime > 0 ? 2.65 : 1);
    p.x = Math.max(36, Math.min(WORLD_SIZE - 36, p.x + dx * speed * DT));
    p.y = Math.max(36, Math.min(WORLD_SIZE - 36, p.y + dy * speed * DT));

    // Central Alley Pit auto-flags PvP
    if (Math.hypot(p.x - 2000, p.y - 2000) < 220) p.pvp = true;

    const dmg = getPlayerDmg(prof);

    // PRIMARY ATTACK (Left Click)
    if (p.input.shooting && p.primaryCd <= 0) {
      p.primaryCd = CLASSES[p.catClass].primaryCd;
      p.swingAnim = 0.16;

      if (p.catClass === 'tabby') {
        spawnProj({
          ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'shuriken',
          x: p.x + Math.cos(p.angle) * 24, y: p.y + Math.sin(p.angle) * 24,
          vx: Math.cos(p.angle) * 720, vy: Math.sin(p.angle) * 720,
          radius: 7, dmg, life: 0.85, color: '#fbbf24'
        });
      } else if (p.catClass === 'chonk') {
        // Heavy Paw Slam Wave (short range, big width, pierces)
        spawnProj({
          ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'shockwave',
          x: p.x + Math.cos(p.angle) * 26, y: p.y + Math.sin(p.angle) * 26,
          vx: Math.cos(p.angle) * 420, vy: Math.sin(p.angle) * 420,
          radius: 16, dmg: Math.floor(dmg * 1.25), life: 0.42, color: '#cbd5e1', pierce: true
        });
      } else {
        // Calico Starlight Bolt
        spawnProj({
          ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'orb',
          x: p.x + Math.cos(p.angle) * 24, y: p.y + Math.sin(p.angle) * 24,
          vx: Math.cos(p.angle) * 600, vy: Math.sin(p.angle) * 600,
          radius: 8, dmg, life: 0.95, color: '#f472b6'
        });
      }
    }

    // SECONDARY ATTACK (Right Click / E)
    if (p.input.secondary && p.secondaryCd <= 0) {
      p.secondaryCd = CLASSES[p.catClass].secondaryCd;
      p.swingAnim = 0.25;

      if (p.catClass === 'tabby') {
        // 5-Kunai Fan Spread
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
        // Giant Rolling Hairball Boulder
        spawnProj({
          ownerId: p.id, party: p.party, pvp: p.pvp, kind: 'yarn',
          x: p.x + Math.cos(p.angle) * 30, y: p.y + Math.sin(p.angle) * 30,
          vx: Math.cos(p.angle) * 360, vy: Math.sin(p.angle) * 360,
          radius: 22, dmg: Math.floor(dmg * 2.2), life: 1.2, color: '#64748b', pierce: true
        });
      } else {
        // Calico Twin Homing-Angle Spirit Orbs (3-way wide arc)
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

  // 2. Update Multi-Phase World Bosses
  bosses.forEach((b) => {
    if (b.hp <= 0) {
      b.respawnTimer -= DT;
      if (b.respawnTimer <= 0) {
        b.hp = b.maxHp;
        b.x = b.homeX;
        b.y = b.homeY;
        b.damageContributors = {};
      }
      return;
    }

    let target = null;
    let bestDist = 620;
    Object.values(players).forEach((p) => {
      const d = Math.hypot(p.x - b.x, p.y - b.y);
      if (d < bestDist) { bestDist = d; target = p; }
    });

    const enraged = b.hp < b.maxHp * 0.45;

    if (target) {
      const a = Math.atan2(target.y - b.y, target.x - b.x);
      const moveSpd = enraged ? 135 : 95;
      if (bestDist > 140) {
        b.x += Math.cos(a) * moveSpd * DT;
        b.y += Math.sin(a) * moveSpd * DT;
      }

      b.attackTimer -= DT;
      if (b.attackTimer <= 0) {
        b.attackTimer = enraged ? 1.15 : 1.65;
        b.patternIdx = (b.patternIdx + 1) % 3;

        if (b.patternIdx === 0) {
          // Nova Ring
          const count = enraged ? 14 : 10;
          for (let i = 0; i < count; i++) {
            const sa = a + (Math.PI * 2 * i) / count;
            spawnProj({
              ownerId: b.id, isBoss: true, kind: 'bossOrb',
              x: b.x, y: b.y, vx: Math.cos(sa) * 320, vy: Math.sin(sa) * 320,
              radius: 9, dmg: b.id === 'raccoon' ? 42 : b.id === 'cucumber' ? 32 : 20,
              life: 2.0, color: '#ef4444'
            });
          }
        } else if (b.patternIdx === 1) {
          // Aimed Shotgun Fan
          for (let s = -2; s <= 2; s++) {
            const sa = a + s * 0.16;
            spawnProj({
              ownerId: b.id, isBoss: true, kind: 'trash',
              x: b.x, y: b.y, vx: Math.cos(sa) * 410, vy: Math.sin(sa) * 410,
              radius: 11, dmg: b.id === 'raccoon' ? 48 : 28,
              life: 1.7, color: '#f97316'
            });
          }
        } else {
          // Spiral Twin Stream
          for (let k = 0; k < 6; k++) {
            const sa = a + k * 0.52;
            spawnProj({
              ownerId: b.id, isBoss: true, kind: 'bossOrb',
              x: b.x, y: b.y, vx: Math.cos(sa) * 360, vy: Math.sin(sa) * 360,
              radius: 8, dmg: 24, life: 1.9, color: '#dc2626'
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

  // 3. Projectiles & Collisions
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
        if (b.hp > 0 && Math.hypot(pr.x - b.x, pr.y - b.y) < b.radius + pr.radius) {
          b.hp = Math.max(0, b.hp - pr.dmg);
          b.damageContributors[pr.ownerId] = (b.damageContributors[pr.ownerId] || 0) + pr.dmg;
          combatEvents.push({ type: 'dmg', x: pr.x, y: pr.y, val: `-${pr.dmg}`, color: '#fde047' });
          if (!pr.pierce) removeProj = true;

          if (b.hp === 0) {
            b.respawnTimer = 25;
            combatEvents.push({ type: 'ring', x: b.x, y: b.y, radius: 180, color: '#fbbf24' });
            Object.keys(b.damageContributors).forEach((pid) => {
              const killer = players[pid];
              if (killer && saves[killer.token]) {
                const prof = saves[killer.token];
                const purrGain = Math.floor(b.reward * (1 + prof.goldenYarn * 0.25));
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
        if (target.id === pr.ownerId || target.dashTime > 0) continue;
        const isFriendly = !pr.isBoss && pr.party && target.party && pr.party === target.party;
        const canHit = pr.isBoss || (pr.pvp && target.pvp && !isFriendly);

        if (canHit && Math.hypot(pr.x - target.x, pr.y - target.y) < target.radius + pr.radius) {
          target.hp -= pr.dmg;
          combatEvents.push({ type: 'dmg', x: target.x, y: target.y - 20, val: `-${pr.dmg}`, color: '#f87171' });
          if (!pr.pierce) removeProj = true;

          if (target.hp <= 0) {
            target.hp = target.maxHp;
            target.x = 2000 + (Math.random() * 140 - 70);
            target.y = 2380;
            target.pvp = false;

            const attacker = players[pr.ownerId];
            if (attacker && saves[attacker.token] && saves[target.token]) {
              const victimProf = saves[target.token];
              const bounty = Math.min(600, Math.floor(victimProf.purrs * 0.15));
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

  // 4. Broadcast Snapshot
  io.emit('state', {
    players: Object.values(players).map((p) => ({
      id: p.id, name: p.name, catClass: p.catClass,
      x: Math.round(p.x), y: Math.round(p.y), angle: p.angle,
      hp: p.hp, maxHp: p.maxHp, pvp: p.pvp, party: p.party,
      dashing: p.dashTime > 0, moving: p.moving, swing: p.swingAnim > 0,
      cd: { dash: p.dashCd, sec: p.secondaryCd, ult: p.ultCd }
    })),
    bosses: bosses.map((b) => ({
      id: b.id, name: b.name, x: Math.round(b.x), y: Math.round(b.y),
      hp: b.hp, maxHp: b.maxHp, radius: b.radius, respawn: Math.ceil(b.respawnTimer)
    })),
    projectiles: projectiles.map((pr) => ({
      x: Math.round(pr.x), y: Math.round(pr.y), color: pr.color,
      kind: pr.kind, radius: pr.radius, vx: pr.vx, vy: pr.vy
    })),
    events: combatEvents
  });
}, 1000 / TICK_RATE);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Purr-fect Brawl v2 running on port ${PORT}`));
