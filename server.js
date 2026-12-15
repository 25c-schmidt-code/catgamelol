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

// --- PERSISTENT SERVER SAVE (Anti-Cheat Authoritative) ---
const SAVE_FILE = path.join(__dirname, 'saves.json');
let saves = {};
if (fs.existsSync(SAVE_FILE)) {
  try { saves = JSON.parse(fs.readFileSync(SAVE_FILE, 'utf8')); } catch (e) { saves = {}; }
}
function persistSaves() {
  fs.writeFile(SAVE_FILE, JSON.stringify(saves), () => {});
}
setInterval(persistSaves, 15000);

// --- GAME CONSTANTS ---
const WORLD_SIZE = 2400;
const TICK_RATE = 30;
const DT = 1 / TICK_RATE;

const CLASSES = {
  tabby: { name: 'Ninja Tabby', hp: 100, speed: 290, dmg: 18, fireRate: 0.28, color: '#f59e0b' },
  chonk: { name: 'Tank Chonk', hp: 170, speed: 220, dmg: 26, fireRate: 0.42, color: '#94a3b8' },
  calico: { name: 'Mystic Calico', hp: 120, speed: 260, dmg: 15, fireRate: 0.32, color: '#fb7185' }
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
let projIdCounter = 1;

const bosses = [
  {
    id: 'robovac',
    name: 'ROBO-VAC 9000',
    x: 600, y: 600,
    homeX: 600, homeY: 600,
    radius: 44,
    hp: 2500, maxHp: 2500,
    reward: 600,
    yarnReward: 2,
    attackTimer: 0,
    respawnTimer: 0,
    damageContributors: {}
  },
  {
    id: 'cucumber',
    name: 'MEGA CUCUMBER',
    x: 1800, y: 1800,
    homeX: 1800, homeY: 1800,
    radius: 52,
    hp: 6000, maxHp: 6000,
    reward: 1800,
    yarnReward: 5,
    attackTimer: 0,
    respawnTimer: 0,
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
      purrs: 50,
      lifetimePurrs: 50,
      goldenYarn: 0,
      lives: 1,
      upgrades: { dmg: 0, hp: 0, speed: 0, shrine: 1 },
      lastSeen: Date.now()
    };
    return saves[newToken];
  }
  const prof = saves[token];
  // Calculate capped offline idle Purrs (up to 4 hours)
  const elapsedSec = Math.min(14400, Math.max(0, (Date.now() - (prof.lastSeen || Date.now())) / 1000));
  const pps = getPurrsPerSec(prof);
  if (elapsedSec > 10) {
    const offlineGain = Math.floor(elapsedSec * pps * 0.5);
    prof.purrs += offlineGain;
    prof.lifetimePurrs += offlineGain;
  }
  if (requestedName) prof.name = requestedName.slice(0, 14);
  if (CLASSES[catClass]) prof.catClass = catClass;
  prof.lastSeen = Date.now();
  return prof;
}

function getPurrsPerSec(prof) {
  const prestigeMult = 1 + (prof.goldenYarn * 0.25);
  return Math.floor((prof.upgrades.shrine * 4) * prestigeMult);
}

function getPlayerMaxHp(prof) {
  const base = CLASSES[prof.catClass].hp;
  const prestigeMult = 1 + (prof.goldenYarn * 0.1);
  return Math.floor((base + prof.upgrades.hp * 22) * prestigeMult);
}

function getPlayerDmg(prof) {
  const base = CLASSES[prof.catClass].dmg;
  const prestigeMult = 1 + (prof.goldenYarn * 0.15);
  return Math.floor((base + prof.upgrades.dmg * 6) * prestigeMult);
}

function getPlayerSpeed(prof) {
  const base = CLASSES[prof.catClass].speed;
  return Math.min(480, base + prof.upgrades.speed * 12);
}

// --- SOCKET.IO CONNECTIONS ---
io.on('connection', (socket) => {
  socket.on('join', ({ token, name, catClass, partyCode }) => {
    const prof = getOrCreateProfile(token, name, catClass);
    const maxHp = getPlayerMaxHp(prof);

    players[socket.id] = {
      id: socket.id,
      token: prof.token,
      name: prof.name,
      catClass: prof.catClass,
      x: 1200 + (Math.random() * 160 - 80),
      y: 1200 + (Math.random() * 160 - 80),
      vx: 0, vy: 0,
      angle: 0,
      hp: maxHp,
      maxHp,
      radius: 18,
      pvp: false,
      party: (partyCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6),
      dashCooldown: 0,
      dashTime: 0,
      fireCooldown: 0,
      healCooldown: 0,
      input: { up: false, down: false, left: false, right: false, shooting: false, angle: 0 }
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
    if (typeof input.angle === 'number' && isFinite(input.angle)) {
      p.input.angle = input.angle;
      p.angle = input.angle;
    }
  });

  socket.on('dash', () => {
    const p = players[socket.id];
    if (!p || p.dashCooldown > 0) return;
    p.dashTime = 0.18;
    p.dashCooldown = 1.6;
  });

  socket.on('ability', () => {
    const p = players[socket.id];
    if (!p || p.healCooldown > 0) return;
    p.healCooldown = 6.0;
    // Calico heals nearby party/self; others do a radial hairball nova
    if (p.catClass === 'calico') {
      Object.values(players).forEach((ally) => {
        const sameParty = ally.id === p.id || (p.party && ally.party === p.party);
        if (sameParty && Math.hypot(ally.x - p.x, ally.y - p.y) < 220) {
          ally.hp = Math.min(ally.maxHp, ally.hp + Math.floor(ally.maxHp * 0.35));
        }
      });
    } else {
      const prof = saves[p.token];
      const dmg = Math.floor(getPlayerDmg(prof) * 0.8);
      for (let i = 0; i < 8; i++) {
        const a = (Math.PI * 2 * i) / 8;
        projectiles.push({
          id: projIdCounter++,
          ownerId: p.id,
          party: p.party,
          pvp: p.pvp,
          isBoss: false,
          x: p.x, y: p.y,
          vx: Math.cos(a) * 520,
          vy: Math.sin(a) * 520,
          dmg,
          life: 0.65,
          color: CLASSES[p.catClass].color
        });
      }
    }
  });

  socket.on('togglePvp', () => {
    const p = players[socket.id];
    if (!p) return;
    // Prevent toggling off in the center PvP Arena pit
    const inPit = Math.hypot(p.x - 1200, p.y - 1200) < 170;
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
    prof.purrs = 50;
    prof.lifetimePurrs = 50;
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

// --- IDLE SHRINE TICK (Every 1 second) ---
setInterval(() => {
  Object.values(players).forEach((p) => {
    const prof = saves[p.token];
    if (!prof) return;
    const gain = getPurrsPerSec(prof);
    prof.purrs += gain;
    prof.lifetimePurrs += gain;
    prof.lastSeen = Date.now();
    // Passive out-of-combat regen
    if (p.hp < p.maxHp) p.hp = Math.min(p.maxHp, p.hp + Math.ceil(p.maxHp * 0.02));
    const sock = io.sockets.sockets.get(p.id);
    if (sock) syncProfile(sock, prof);
  });
}, 1000);

// --- AUTHORITATIVE 30 TPS PHYSICS & COMBAT LOOP ---
setInterval(() => {
  // 1. Update Players
  Object.values(players).forEach((p) => {
    const prof = saves[p.token];
    if (!prof) return;

    p.dashCooldown = Math.max(0, p.dashCooldown - DT);
    p.dashTime = Math.max(0, p.dashTime - DT);
    p.fireCooldown = Math.max(0, p.fireCooldown - DT);
    p.healCooldown = Math.max(0, p.healCooldown - DT);

    let dx = (p.input.right ? 1 : 0) - (p.input.left ? 1 : 0);
    let dy = (p.input.down ? 1 : 0) - (p.input.up ? 1 : 0);
    const len = Math.hypot(dx, dy);
    if (len > 0) { dx /= len; dy /= len; }

    const speed = getPlayerSpeed(prof) * (p.dashTime > 0 ? 2.6 : 1);
    p.x = Math.max(30, Math.min(WORLD_SIZE - 30, p.x + dx * speed * DT));
    p.y = Math.max(30, Math.min(WORLD_SIZE - 30, p.y + dy * speed * DT));

    // Auto-flag PvP inside central Alley Pit
    if (Math.hypot(p.x - 1200, p.y - 1200) < 160) p.pvp = true;

    // Shooting
    if (p.input.shooting && p.fireCooldown <= 0) {
      p.fireCooldown = CLASSES[p.catClass].fireRate;
      projectiles.push({
        id: projIdCounter++,
        ownerId: p.id,
        party: p.party,
        pvp: p.pvp,
        isBoss: false,
        x: p.x + Math.cos(p.angle) * 24,
        y: p.y + Math.sin(p.angle) * 24,
        vx: Math.cos(p.angle) * 620,
        vy: Math.sin(p.angle) * 620,
        dmg: getPlayerDmg(prof),
        life: 0.9,
        color: CLASSES[p.catClass].color
      });
    }
  });

  // 2. Update World Bosses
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

    // Find nearest player within aggro range
    let target = null;
    let bestDist = 480;
    Object.values(players).forEach((p) => {
      const d = Math.hypot(p.x - b.x, p.y - b.y);
      if (d < bestDist) { bestDist = d; target = p; }
    });

    if (target) {
      const a = Math.atan2(target.y - b.y, target.x - b.x);
      if (bestDist > 120) {
        b.x += Math.cos(a) * 95 * DT;
        b.y += Math.sin(a) * 95 * DT;
      }
      b.attackTimer -= DT;
      if (b.attackTimer <= 0) {
        b.attackTimer = 1.6;
        // Ring attack
        for (let i = 0; i < 10; i++) {
          const shotAngle = a + (Math.PI * 2 * i) / 10;
          projectiles.push({
            id: projIdCounter++,
            ownerId: b.id,
            party: '',
            pvp: true,
            isBoss: true,
            x: b.x, y: b.y,
            vx: Math.cos(shotAngle) * 310,
            vy: Math.sin(shotAngle) * 310,
            dmg: b.id === 'cucumber' ? 34 : 20,
            life: 1.8,
            color: '#ef4444'
          });
        }
      }
    } else {
      // Return home slowly
      const hd = Math.hypot(b.homeX - b.x, b.homeY - b.y);
      if (hd > 10) {
        const ha = Math.atan2(b.homeY - b.y, b.homeX - b.x);
        b.x += Math.cos(ha) * 70 * DT;
        b.y += Math.sin(ha) * 70 * DT;
      }
    }
  });

  // 3. Update Projectiles & Check Collisions
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const pr = projectiles[i];
    pr.x += pr.vx * DT;
    pr.y += pr.vy * DT;
    pr.life -= DT;

    if (pr.life <= 0 || pr.x < 0 || pr.x > WORLD_SIZE || pr.y < 0 || pr.y > WORLD_SIZE) {
      projectiles.splice(i, 1);
      continue;
    }

    let hit = false;

    // Hit Bosses
    if (!pr.isBoss) {
      for (const b of bosses) {
        if (b.hp > 0 && Math.hypot(pr.x - b.x, pr.y - b.y) < b.radius + 8) {
          b.hp = Math.max(0, b.hp - pr.dmg);
          b.damageContributors[pr.ownerId] = (b.damageContributors[pr.ownerId] || 0) + pr.dmg;
          hit = true;

          if (b.hp === 0) {
            b.respawnTimer = 20;
            // Reward all players who damaged the boss
            Object.keys(b.damageContributors).forEach((pid) => {
              const killer = players[pid];
              if (killer && saves[killer.token]) {
                const prof = saves[killer.token];
                const mult = 1 + prof.goldenYarn * 0.25;
                const purrGain = Math.floor(b.reward * mult);
                prof.purrs += purrGain;
                prof.lifetimePurrs += purrGain;
                prof.goldenYarn += b.yarnReward;
                const sock = io.sockets.sockets.get(pid);
                if (sock) {
                  syncProfile(sock, prof);
                  sock.emit('banner', `BOSS DEFEATED! +${purrGain} Purrs & +${b.yarnReward} Golden Yarn!`);
                }
              }
            });
          }
          break;
        }
      }
    }

    // Hit Players (PvP or Boss projectiles)
    if (!hit) {
      for (const target of Object.values(players)) {
        if (target.id === pr.ownerId) continue;
        if (target.dashTime > 0) continue; // I-frames during Zoomies Dash!

        const isFriendly = !pr.isBoss && pr.party && target.party && pr.party === target.party;
        const canPvp = pr.isBoss || (pr.pvp && target.pvp && !isFriendly);

        if (canPvp && Math.hypot(pr.x - target.x, pr.y - target.y) < target.radius + 6) {
          target.hp -= pr.dmg;
          hit = true;

          if (target.hp <= 0) {
            // Respawn target at Safe Hub
            target.hp = target.maxHp;
            target.x = 1200 + (Math.random() * 140 - 70);
            target.y = 1480;
            target.pvp = false;

            // Bounty reward for PvP kill
            const attacker = players[pr.ownerId];
            if (attacker && saves[attacker.token] && saves[target.token]) {
              const victimProf = saves[target.token];
              const bounty = Math.min(500, Math.floor(victimProf.purrs * 0.15));
              victimProf.purrs = Math.max(0, victimProf.purrs - bounty);
              saves[attacker.token].purrs += bounty + 75;
              saves[attacker.token].lifetimePurrs += bounty + 75;
              io.emit('chat', { name: 'ARENA', party: '', text: `${attacker.name} defeated ${target.name} (+${bounty + 75} Purrs)!` });
            }
          }
          break;
        }
      }
    }

    if (hit) projectiles.splice(i, 1);
  }

  // 4. Broadcast World Snapshot
  io.emit('state', {
    players: Object.values(players).map((p) => ({
      id: p.id, name: p.name, catClass: p.catClass,
      x: Math.round(p.x), y: Math.round(p.y), angle: p.angle,
      hp: p.hp, maxHp: p.maxHp, pvp: p.pvp, party: p.party,
      dashing: p.dashTime > 0
    })),
    bosses: bosses.map((b) => ({
      id: b.id, name: b.name, x: Math.round(b.x), y: Math.round(b.y),
      hp: b.hp, maxHp: b.maxHp, radius: b.radius, respawn: Math.ceil(b.respawnTimer)
    })),
    projectiles: projectiles.map((pr) => ({
      x: Math.round(pr.x), y: Math.round(pr.y), color: pr.color, isBoss: pr.isBoss
    }))
  });
}, 1000 / TICK_RATE);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Purr-fect Brawl server running on port ${PORT}`));