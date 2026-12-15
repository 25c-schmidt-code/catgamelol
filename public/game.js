const socket = io();
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

function resize() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
}
window.addEventListener('resize', resize);
resize();

let myId = null;
let worldSize = 4000;
let state = { players: [], bosses: [], projectiles: [], telegraphs: [] };
const input = { up: false, down: false, left: false, right: false, shooting: false, secondary: false, angle: 0 };

const particles = [];
const floatingTexts = [];
const shockRings = [];

const props = [];
for (let i = 0; i < 420; i++) {
  props.push({
    x: (i * 9973) % 3920 + 40,
    y: (i * 7919) % 3920 + 40,
    kind: i % 4
  });
}

let saveToken = localStorage.getItem('purrfect_brawl_token') || '';

// Shop Tab Switching
document.getElementById('tabPurrs').onclick = () => {
  document.getElementById('tabPurrs').classList.add('active');
  document.getElementById('tabYarn').classList.remove('active');
  document.getElementById('panelPurrs').style.display = 'block';
  document.getElementById('panelYarn').style.display = 'none';
};
document.getElementById('tabYarn').onclick = () => {
  document.getElementById('tabYarn').classList.add('active');
  document.getElementById('tabPurrs').classList.remove('active');
  document.getElementById('panelYarn').style.display = 'block';
  document.getElementById('panelPurrs').style.display = 'none';
};

document.getElementById('playBtn').onclick = () => {
  const name = document.getElementById('nameInput').value.trim() || 'StrayCat';
  const catClass = document.getElementById('classSelect').value;
  const partyCode = document.getElementById('partyInput').value.trim();
  socket.emit('join', { token: saveToken, name, catClass, partyCode });
};

socket.on('joined', (data) => {
  myId = data.id;
  worldSize = data.worldSize;
  saveToken = data.token;
  localStorage.setItem('purrfect_brawl_token', saveToken);
  document.getElementById('loginModal').style.display = 'none';
  document.getElementById('partyHud').value = document.getElementById('partyInput').value.toUpperCase();
  updateHud(data);
});

socket.on('profileUpdate', (data) => updateHud(data));

function updateHud({ profile, costs, relicCosts, pps }) {
  document.getElementById('purrsVal').textContent = profile.purrs.toLocaleString();
  document.getElementById('ppsVal').textContent = pps.toLocaleString();
  document.getElementById('yarnVal').textContent = profile.goldenYarn.toLocaleString();

  document.getElementById('lvlShrine').textContent = profile.upgrades.shrine;
  document.getElementById('costShrine').textContent = costs.shrine.toLocaleString();
  document.getElementById('lvlDmg').textContent = profile.upgrades.dmg;
  document.getElementById('costDmg').textContent = costs.dmg.toLocaleString();
  document.getElementById('lvlHp').textContent = profile.upgrades.hp;
  document.getElementById('costHp').textContent = costs.hp.toLocaleString();
  document.getElementById('lvlSpeed').textContent = profile.upgrades.speed;
  document.getElementById('costSpeed').textContent = costs.speed.toLocaleString();
  document.getElementById('prestigeBtn').disabled = profile.lifetimePurrs < 3000;

  if (profile.relics && relicCosts) {
    document.getElementById('lvlLifesteal').textContent = profile.relics.lifesteal;
    document.getElementById('costLifesteal').textContent = relicCosts.lifesteal;
    document.getElementById('lvlCdr').textContent = profile.relics.cdr;
    document.getElementById('costCdr').textContent = relicCosts.cdr;
    document.getElementById('lvlMultishot').textContent = profile.relics.multishot;
    document.getElementById('costMultishot').textContent = relicCosts.multishot;
    document.getElementById('lvlGreed').textContent = profile.relics.greed;
    document.getElementById('costGreed').textContent = relicCosts.greed;
  }
}

document.getElementById('upgShrine').onclick = () => socket.emit('buyUpgrade', 'shrine');
document.getElementById('upgDmg').onclick = () => socket.emit('buyUpgrade', 'dmg');
document.getElementById('upgHp').onclick = () => socket.emit('buyUpgrade', 'hp');
document.getElementById('upgSpeed').onclick = () => socket.emit('buyUpgrade', 'speed');
document.getElementById('prestigeBtn').onclick = () => socket.emit('prestige');

document.getElementById('relLifesteal').onclick = () => socket.emit('buyRelic', 'lifesteal');
document.getElementById('relCdr').onclick = () => socket.emit('buyRelic', 'cdr');
document.getElementById('relMultishot').onclick = () => socket.emit('buyRelic', 'multishot');
document.getElementById('relGreed').onclick = () => socket.emit('buyRelic', 'greed');

document.getElementById('pvpBtn').onclick = () => socket.emit('togglePvp');
document.getElementById('partyHud').onchange = (e) => socket.emit('setParty', e.target.value);

socket.on('banner', (text) => {
  const b = document.getElementById('banner');
  b.textContent = text;
  b.style.display = 'block';
  setTimeout(() => { b.style.display = 'none'; }, 4500);
});

socket.on('chat', ({ name, party, text }) => {
  const log = document.getElementById('chatLog');
  const tag = party ? `[${party}] ` : '';
  log.innerHTML += `<div><span style="color:#fbbf24;">${tag}${name}:</span> ${text}</div>`;
  log.scrollTop = log.scrollHeight;
});

const chatInput = document.getElementById('chatInput');
chatInput.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter' && chatInput.value.trim()) {
    socket.emit('chat', chatInput.value);
    chatInput.value = '';
    chatInput.blur();
  }
});

window.addEventListener('keydown', (e) => {
  if (document.activeElement === chatInput || document.activeElement.tagName === 'INPUT') return;
  const k = e.key.toLowerCase();
  if (k === 'w' || k === 'arrowup') input.up = true;
  if (k === 's' || k === 'arrowdown') input.down = true;
  if (k === 'a' || k === 'arrowleft') input.left = true;
  if (k === 'd' || k === 'arrowright') input.right = true;
  if (k === 'e') input.secondary = true;
  if (k === ' ') socket.emit('dash');
  if (k === 'q') socket.emit('ability');
});

window.addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'w' || k === 'arrowup') input.up = false;
  if (k === 's' || k === 'arrowdown') input.down = false;
  if (k === 'a' || k === 'arrowleft') input.left = false;
  if (k === 'd' || k === 'arrowright') input.right = false;
  if (k === 'e') input.secondary = false;
});

canvas.addEventListener('mousemove', (e) => {
  input.angle = Math.atan2(e.clientY - canvas.height / 2, e.clientX - canvas.width / 2);
});
canvas.addEventListener('mousedown', (e) => {
  if (e.button === 0) input.shooting = true;
  if (e.button === 2) input.secondary = true;
});
window.addEventListener('mouseup', (e) => {
  if (e.button === 0) input.shooting = false;
  if (e.button === 2) input.secondary = false;
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

setInterval(() => {
  if (myId) socket.emit('input', input);
}, 33);

socket.on('state', (serverState) => {
  state = serverState;

  if (serverState.events) {
    serverState.events.forEach((ev) => {
      if (ev.type === 'dmg') {
        floatingTexts.push({ x: ev.x, y: ev.y, val: ev.val, color: ev.color, life: 0.75 });
        for (let i = 0; i < 5; i++) {
          const a = Math.random() * Math.PI * 2;
          particles.push({
            x: ev.x, y: ev.y, vx: Math.cos(a) * 90, vy: Math.sin(a) * 90,
            color: ev.color, life: 0.35, size: 4
          });
        }
      } else if (ev.type === 'ring') {
        shockRings.push({ x: ev.x, y: ev.y, maxR: ev.radius, color: ev.color, life: 0.4 });
      } else if (ev.type === 'burst') {
        for (let i = 0; i < 12; i++) {
          const a = (Math.PI * 2 * i) / 12;
          particles.push({
            x: ev.x, y: ev.y, vx: Math.cos(a) * 140, vy: Math.sin(a) * 140,
            color: ev.color, life: 0.4, size: 5
          });
        }
      }
    });
  }

  const me = state.players.find((p) => p.id === myId);
  if (me) {
    const btn = document.getElementById('pvpBtn');
    btn.textContent = me.pvp ? '⚔️ CLAWS OUT (PVP)' : '☮️ PEACEFUL';
    btn.style.background = me.pvp ? '#ef4444' : '#22c55e';
    btn.style.color = '#fff';

    updateSlot('slotSec', 'cdSec', me.cd.sec);
    updateSlot('slotDash', 'cdDash', me.cd.dash);
    updateSlot('slotUlt', 'cdUlt', me.cd.ult);
  }
});

function updateSlot(slotId, textId, cd) {
  const el = document.getElementById(slotId);
  const txt = document.getElementById(textId);
  if (cd > 0.05) {
    el.classList.remove('ready');
    txt.textContent = `${cd.toFixed(1)}s`;
    txt.style.color = '#94a3b8';
  } else {
    el.classList.add('ready');
    txt.textContent = 'READY';
    txt.style.color = '#4ade80';
  }
}

function drawAnimatedCat(p, isMe, myParty, time) {
  ctx.save();
  ctx.translate(p.x, p.y);

  // Slowed Toxic Vine Ring
  if (p.slowed) {
    ctx.strokeStyle = '#84cc16';
    ctx.lineWidth = 3;
    ctx.strokeRect(-22, -22, 44, 44);
  }

  if (p.dashing) {
    ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.fillRect(-22, -22, 44, 44);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 3;
    ctx.strokeRect(-24, -24, 48, 48);
  }

  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.beginPath(); ctx.ellipse(0, 18, 18, 7, 0, 0, Math.PI * 2); ctx.fill();

  const walkBob = p.moving ? Math.sin(time * 16) * 3 : Math.sin(time * 4) * 1;
  const tailWag = Math.sin(time * (p.moving ? 14 : 5)) * 6;
  const facingLeft = Math.cos(p.angle) < 0;

  ctx.fillStyle = p.catClass === 'chonk' ? '#64748b' : p.catClass === 'calico' ? '#f43f5e' : '#d97706';
  const tailDir = facingLeft ? 1 : -1;
  ctx.fillRect(tailDir * 14, 2 + walkBob, tailDir * 8, 6);
  ctx.fillRect(tailDir * 20, -4 + walkBob + tailWag * 0.4, tailDir * 6, 8);

  const stepL = p.moving ? Math.sin(time * 16) * 4 : 0;
  const stepR = p.moving ? -Math.sin(time * 16) * 4 : 0;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(-12, 12 + stepL, 7, 6);
  ctx.fillRect(5, 12 + stepR, 7, 6);

  ctx.save();
  ctx.translate(0, walkBob);

  const baseColor = p.catClass === 'chonk' ? '#94a3b8' : p.catClass === 'calico' ? '#fff7ed' : '#f59e0b';
  ctx.fillStyle = baseColor;
  ctx.fillRect(-15, -22, 9, 9);
  ctx.fillRect(6, -22, 9, 9);
  ctx.fillStyle = '#fda4af';
  ctx.fillRect(-13, -20, 5, 5);
  ctx.fillRect(8, -20, 5, 5);

  ctx.fillStyle = baseColor;
  const w = p.catClass === 'chonk' ? 36 : 32;
  ctx.fillRect(-w / 2, -15, w, 29);

  if (p.catClass === 'tabby') {
    ctx.fillStyle = '#b45309';
    ctx.fillRect(-14, -4, 5, 3); ctx.fillRect(9, -4, 5, 3);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(-16, -13, 32, 4);
  } else if (p.catClass === 'calico') {
    ctx.fillStyle = '#f97316';
    ctx.fillRect(-16, -15, 11, 10);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(6, 2, 10, 11);
  } else if (p.catClass === 'chonk') {
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(-10, 0, 20, 13);
  }

  const blinking = Math.sin(time * 2.3 + p.x) > 0.98;
  ctx.fillStyle = '#0f172a';
  if (blinking) {
    ctx.fillRect(-9, -6, 5, 2); ctx.fillRect(4, -6, 5, 2);
  } else {
    ctx.fillRect(-8, -8, 4, 5); ctx.fillRect(4, -8, 4, 5);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-8, -8, 2, 2); ctx.fillRect(4, -8, 2, 2);
  }

  ctx.fillStyle = '#f43f5e';
  ctx.fillRect(-2, -1, 4, 3);
  ctx.restore();

  // Weapon
  const weaponDist = p.swing ? 30 : 22;
  ctx.save();
  ctx.translate(Math.cos(p.angle) * weaponDist, Math.sin(p.angle) * weaponDist);
  ctx.rotate(p.angle);
  if (p.catClass === 'tabby') {
    ctx.fillStyle = '#e2e8f0'; ctx.fillRect(-4, -3, 14, 6);
    ctx.fillStyle = '#ef4444'; ctx.fillRect(-8, -2, 4, 4);
  } else if (p.catClass === 'calico') {
    ctx.fillStyle = '#92400e'; ctx.fillRect(-6, -2, 12, 4);
    ctx.fillStyle = '#f472b6'; ctx.fillRect(4, -5, 8, 10);
  } else {
    ctx.fillStyle = '#cbd5e1'; ctx.fillRect(-5, -6, 12, 12);
  }
  ctx.restore();

  ctx.font = '9px "Press Start 2P"';
  ctx.textAlign = 'center';
  const sameParty = !isMe && myParty && p.party === myParty;
  ctx.fillStyle = isMe ? '#fde047' : sameParty ? '#4ade80' : p.pvp ? '#f87171' : '#f8fafc';
  const tag = p.party ? `[${p.party}] ` : '';
  ctx.fillText(`${tag}${p.name}`, 0, -32);

  ctx.fillStyle = '#090d16';
  ctx.fillRect(-22, 23, 44, 6);
  ctx.fillStyle = sameParty || isMe ? '#22c55e' : '#ef4444';
  ctx.fillRect(-21, 24, 42 * Math.max(0, p.hp / p.maxHp), 4);

  ctx.restore();
}

function drawBoss(b, time) {
  if (b.hp <= 0) {
    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px "Press Start 2P"';
    ctx.textAlign = 'center';
    ctx.fillText(`[T${b.tier}] ${b.name} respawns in ${b.respawn}s`, b.x, b.y);
    return;
  }

  // Suction Vortex Visual for Robo-Vac
  if (b.suction) {
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(b.x, b.y, 260 - ((time * 220) % 200), 0, Math.PI * 2);
    ctx.stroke();
  }

  const hover = Math.sin(time * 5) * 4;
  ctx.save();
  ctx.translate(b.x, b.y + hover);

  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.beginPath();
  ctx.ellipse(0, b.radius + 6 - hover, b.radius * 0.9, 14, 0, 0, Math.PI * 2);
  ctx.fill();

  if (b.id === 'robovac') {
    ctx.fillStyle = '#1e293b';
    ctx.beginPath(); ctx.arc(0, 0, b.radius, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#ef4444'; ctx.lineWidth = 5; ctx.stroke();
    ctx.rotate(time * 6);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(-b.radius - 10, -4, (b.radius + 10) * 2, 8);
    ctx.fillRect(-4, -b.radius - 10, 8, (b.radius + 10) * 2);
    ctx.rotate(-time * 6);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(-16, -10, 32, 12);
  } else if (b.id === 'cucumber') {
    // APEX MEGA CUCUMBER
    ctx.fillStyle = '#15803d';
    ctx.fillRect(-42, -b.radius, 84, b.radius * 2);
    ctx.strokeStyle = '#84cc16'; ctx.lineWidth = 5;
    ctx.strokeRect(-42, -b.radius, 84, b.radius * 2);
    // Spikes & Glowing Aura
    ctx.fillStyle = '#166534';
    ctx.fillRect(-30, -40, 12, 12); ctx.fillRect(18, 22, 12, 12);
    ctx.fillStyle = '#fef08a';
    ctx.fillRect(-22, -18, 12, 12); ctx.fillRect(10, -18, 12, 12);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(-18, -14, 5, 5); ctx.fillRect(14, -14, 5, 5);
  } else {
    ctx.fillStyle = '#475569';
    ctx.fillRect(-b.radius, -b.radius + 10, b.radius * 2, b.radius * 1.7);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(-40, -16, 80, 20);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(-24, -10, 12, 8); ctx.fillRect(12, -10, 12, 8);
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(-22, -b.radius - 8, 44, 16);
  }

  ctx.restore();

  const tierColors = { 1: '#fdba74', 2: '#7dd3fc', 3: '#bef264' };
  ctx.fillStyle = tierColors[b.tier] || '#fca5a5';
  ctx.font = '11px "Press Start 2P"';
  ctx.textAlign = 'center';
  ctx.fillText(`[TIER ${b.tier}] ${b.name}`, b.x, b.y - b.radius - 26);

  ctx.fillStyle = '#090d16';
  ctx.fillRect(b.x - 75, b.y - b.radius - 18, 150, 11);
  ctx.fillStyle = '#ef4444';
  ctx.fillRect(b.x - 73, b.y - b.radius - 16, 146 * (b.hp / b.maxHp), 7);
}

function drawMinimap(me) {
  const size = 140;
  const pad = 14;
  const mx = canvas.width - size - pad;
  const my = canvas.height - size - pad;

  ctx.fillStyle = 'rgba(9, 13, 22, 0.85)';
  ctx.fillRect(mx, my, size, size);
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 3;
  ctx.strokeRect(mx, my, size, size);

  const scale = size / worldSize;

  ctx.fillStyle = 'rgba(239, 68, 68, 0.5)';
  ctx.beginPath(); ctx.arc(mx + 2000 * scale, my + 2000 * scale, 220 * scale, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(56, 189, 248, 0.5)';
  ctx.fillRect(mx + 1850 * scale, my + 2280 * scale, 300 * scale, 200 * scale);

  state.bosses.forEach((b) => {
    if (b.hp > 0) {
      ctx.fillStyle = b.tier === 3 ? '#84cc16' : b.tier === 2 ? '#38bdf8' : '#f97316';
      ctx.fillRect(mx + b.x * scale - 3, my + b.y * scale - 3, 6, 6);
    }
  });

  state.players.forEach((p) => {
    ctx.fillStyle = p.id === myId ? '#fde047' : (me.party && p.party === me.party) ? '#4ade80' : '#f8fafc';
    ctx.fillRect(mx + p.x * scale - 2, my + p.y * scale - 2, 4, 4);
  });
}

function render(now) {
  const time = now * 0.001;
  ctx.fillStyle = '#14532d';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const me = state.players.find((p) => p.id === myId) || { x: 2000, y: 2350, party: '' };
  const camX = canvas.width / 2 - me.x;
  const camY = canvas.height / 2 - me.y;

  ctx.save();
  ctx.translate(camX, camY);

  // Biomes
  ctx.fillStyle = '#1e293b'; ctx.fillRect(0, 0, 1700, 1700);
  ctx.fillStyle = '#166534'; ctx.fillRect(2300, 0, 1700, 1700);
  ctx.fillStyle = '#27272a'; ctx.fillRect(0, 2600, 4000, 1400);

  ctx.strokeStyle = '#ef4444'; ctx.lineWidth = 8; ctx.strokeRect(0, 0, worldSize, worldSize);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
  ctx.lineWidth = 2;
  const startX = Math.max(0, Math.floor((me.x - canvas.width) / 100) * 100);
  const endX = Math.min(worldSize, me.x + canvas.width);
  const startY = Math.max(0, Math.floor((me.y - canvas.height) / 100) * 100);
  const endY = Math.min(worldSize, me.y + canvas.height);

  for (let x = startX; x <= endX; x += 100) {
    ctx.beginPath(); ctx.moveTo(x, startY); ctx.lineTo(x, endY); ctx.stroke();
  }
  for (let y = startY; y <= endY; y += 100) {
    ctx.beginPath(); ctx.moveTo(startX, y); ctx.lineTo(endX, y); ctx.stroke();
  }

  props.forEach((pr) => {
    if (Math.abs(pr.x - me.x) > canvas.width || Math.abs(pr.y - me.y) > canvas.height) return;
    if (pr.kind === 0) {
      ctx.fillStyle = '#22c55e'; ctx.fillRect(pr.x, pr.y, 4, 8); ctx.fillRect(pr.x + 6, pr.y + 2, 4, 6);
    } else if (pr.kind === 1) {
      ctx.fillStyle = '#f472b6'; ctx.fillRect(pr.x, pr.y, 5, 5);
    } else if (pr.kind === 2) {
      ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fillRect(pr.x, pr.y, 14, 10);
    }
  });

  // PvP Pit & Safe Hub
  ctx.fillStyle = 'rgba(239, 68, 68, 0.16)';
  ctx.beginPath(); ctx.arc(2000, 2000, 220, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#ef4444'; ctx.lineWidth = 4; ctx.stroke();
  ctx.fillStyle = '#fca5a5'; ctx.font = '11px "Press Start 2P"'; ctx.textAlign = 'center';
  ctx.fillText('⚔️ ALLEY PVP PIT ⚔️', 2000, 2000);

  ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
  ctx.fillRect(1850, 2280, 300, 200);
  ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 3; ctx.strokeRect(1850, 2280, 300, 200);
  ctx.fillStyle = '#7dd3fc';
  ctx.fillText('SAFE SANCTUARY HUB', 2000, 2385);

  // --- TELEGRAPHED BOSS DANGER ZONES (Red Warning Indicators) ---
  (state.telegraphs || []).forEach((tg) => {
    ctx.save();
    if (tg.shape === 'circle') {
      ctx.fillStyle = `rgba(239, 68, 68, ${0.15 + tg.progress * 0.35})`;
      ctx.beginPath(); ctx.arc(tg.x, tg.y, tg.radius, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#ef4444'; ctx.lineWidth = 3; ctx.stroke();
      // Inner shrinking/growing fill indicator
      ctx.beginPath(); ctx.arc(tg.x, tg.y, tg.radius * tg.progress, 0, Math.PI * 2); ctx.stroke();
    } else if (tg.shape === 'line') {
      ctx.strokeStyle = `rgba(239, 68, 68, ${0.3 + tg.progress * 0.6})`;
      ctx.lineWidth = tg.width;
      ctx.beginPath(); ctx.moveTo(tg.x, tg.y); ctx.lineTo(tg.x2, tg.y2); ctx.stroke();
    }
    ctx.restore();
  });

  // Shockwave Rings
  for (let i = shockRings.length - 1; i >= 0; i--) {
    const r = shockRings[i];
    r.life -= 0.016;
    if (r.life <= 0) { shockRings.splice(i, 1); continue; }
    const progress = 1 - r.life / 0.4;
    ctx.strokeStyle = r.color; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(r.x, r.y, r.maxR * progress, 0, Math.PI * 2); ctx.stroke();
  }

  // Bosses
  state.bosses.forEach((b) => drawBoss(b, time));

  // Projectiles
  state.projectiles.forEach((pr) => {
    ctx.save();
    ctx.translate(pr.x, pr.y);
    ctx.fillStyle = pr.color;
    if (pr.kind === 'shuriken') {
      ctx.rotate(time * 22);
      ctx.fillRect(-8, -2, 16, 4); ctx.fillRect(-2, -8, 4, 16);
    } else if (pr.kind === 'shockwave') {
      ctx.rotate(Math.atan2(pr.vy, pr.vx));
      ctx.fillRect(-6, -16, 12, 32);
    } else if (pr.kind === 'yarn') {
      ctx.beginPath(); ctx.arc(0, 0, pr.radius, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#1e293b'; ctx.lineWidth = 2; ctx.stroke();
    } else {
      ctx.fillRect(-pr.radius, -pr.radius, pr.radius * 2, pr.radius * 2);
    }
    ctx.restore();
  });

  // Players
  state.players.forEach((p) => drawAnimatedCat(p, p.id === myId, me.party, time));

  // Particles
  for (let i = particles.length - 1; i >= 0; i--) {
    const pt = particles[i];
    pt.x += pt.vx * 0.016; pt.y += pt.vy * 0.016; pt.life -= 0.016;
    if (pt.life <= 0) { particles.splice(i, 1); continue; }
    ctx.fillStyle = pt.color;
    ctx.fillRect(pt.x, pt.y, pt.size, pt.size);
  }

  // Floating Texts
  ctx.font = '10px "Press Start 2P"';
  ctx.textAlign = 'center';
  for (let i = floatingTexts.length - 1; i >= 0; i--) {
    const ft = floatingTexts[i];
    ft.y -= 38 * 0.016; ft.life -= 0.016;
    if (ft.life <= 0) { floatingTexts.splice(i, 1); continue; }
    ctx.fillStyle = ft.color;
    ctx.fillText(ft.val, ft.x, ft.y);
  }

  ctx.restore();
  drawMinimap(me);
  requestAnimationFrame(render);
}
requestAnimationFrame(render);
