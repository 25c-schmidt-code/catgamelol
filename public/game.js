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
let worldSize = 2400;
let state = { players: [], bosses: [], projectiles: [] };
const input = { up: false, down: false, left: false, right: false, shooting: false, angle: 0 };

// Persistent Save Token (Anti-spoof identity)
let saveToken = localStorage.getItem('purrfect_brawl_token') || '';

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

function updateHud({ profile, costs, pps }) {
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

  document.getElementById('prestigeBtn').disabled = profile.lifetimePurrs < 2500;
}

// Upgrade & Action Buttons
document.getElementById('upgShrine').onclick = () => socket.emit('buyUpgrade', 'shrine');
document.getElementById('upgDmg').onclick = () => socket.emit('buyUpgrade', 'dmg');
document.getElementById('upgHp').onclick = () => socket.emit('buyUpgrade', 'hp');
document.getElementById('upgSpeed').onclick = () => socket.emit('buyUpgrade', 'speed');
document.getElementById('prestigeBtn').onclick = () => socket.emit('prestige');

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

// Controls
window.addEventListener('keydown', (e) => {
  if (document.activeElement === chatInput || document.activeElement.tagName === 'INPUT') return;
  const k = e.key.toLowerCase();
  if (k === 'w' || k === 'arrowup') input.up = true;
  if (k === 's' || k === 'arrowdown') input.down = true;
  if (k === 'a' || k === 'arrowleft') input.left = true;
  if (k === 'd' || k === 'arrowright') input.right = true;
  if (k === ' ') socket.emit('dash');
  if (k === 'q') socket.emit('ability');
});

window.addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'w' || k === 'arrowup') input.up = false;
  if (k === 's' || k === 'arrowdown') input.down = false;
  if (k === 'a' || k === 'arrowleft') input.left = false;
  if (k === 'd' || k === 'arrowright') input.right = false;
});

canvas.addEventListener('mousemove', (e) => {
  input.angle = Math.atan2(e.clientY - canvas.height / 2, e.clientX - canvas.width / 2);
});
canvas.addEventListener('mousedown', () => { input.shooting = true; });
window.addEventListener('mouseup', () => { input.shooting = false; });

setInterval(() => {
  if (myId) socket.emit('input', input);
}, 33);

socket.on('state', (serverState) => {
  state = serverState;
  const me = state.players.find((p) => p.id === myId);
  if (me) {
    const btn = document.getElementById('pvpBtn');
    btn.textContent = me.pvp ? '⚔️ CLAWS OUT (PVP)' : '☮️ PEACEFUL';
    btn.style.background = me.pvp ? '#ef4444' : '#22c55e';
    btn.style.color = '#fff';
  }
});

// --- PIXEL ART RENDERER ---
function drawPixelCat(p, isMe, myParty) {
  ctx.save();
  ctx.translate(p.x, p.y);

  // Dash ghost ring
  if (p.dashing) {
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, 24, 0, Math.PI * 2);
    ctx.stroke();
  }

  const colors = { tabby: '#f59e0b', chonk: '#94a3b8', calico: '#fb7185' };
  const bodyColor = colors[p.catClass] || '#f59e0b';

  // Pixel Cat Ears
  ctx.fillStyle = bodyColor;
  ctx.fillRect(-14, -20, 8, 8);
  ctx.fillRect(6, -20, 8, 8);

  // Head & Body
  ctx.fillRect(-16, -14, 32, 28);
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(-8, -6, 4, 4); // Left eye
  ctx.fillRect(4, -6, 4, 4);  // Right eye
  ctx.fillStyle = '#f43f5e';
  ctx.fillRect(-2, 0, 4, 3);  // Nose

  // Aim Pointer Paw
  ctx.fillStyle = '#fde68a';
  ctx.fillRect(Math.cos(p.angle) * 20 - 4, Math.sin(p.angle) * 20 - 4, 8, 8);

  // Name & Party Tag
  ctx.font = '9px "Press Start 2P"';
  ctx.textAlign = 'center';
  const sameParty = !isMe && myParty && p.party === myParty;
  ctx.fillStyle = isMe ? '#fde047' : sameParty ? '#4ade80' : p.pvp ? '#f87171' : '#e2e8f0';
  const tag = p.party ? `[${p.party}] ` : '';
  ctx.fillText(`${tag}${p.name}`, 0, -28);

  // HP Bar
  ctx.fillStyle = '#090d16';
  ctx.fillRect(-20, 20, 40, 6);
  ctx.fillStyle = sameParty || isMe ? '#22c55e' : '#ef4444';
  ctx.fillRect(-19, 21, 38 * Math.max(0, p.hp / p.maxHp), 4);

  ctx.restore();
}

function render() {
  ctx.fillStyle = '#14532d'; // Pixel grass base
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const me = state.players.find((p) => p.id === myId) || { x: 1200, y: 1200, party: '' };
  const camX = canvas.width / 2 - me.x;
  const camY = canvas.height / 2 - me.y;

  ctx.save();
  ctx.translate(camX, camY);

  // World Border & Grid Tiles
  ctx.strokeStyle = '#166534';
  ctx.lineWidth = 2;
  for (let x = 0; x <= worldSize; x += 80) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, worldSize); ctx.stroke();
  }
  for (let y = 0; y <= worldSize; y += 80) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(worldSize, y); ctx.stroke();
  }

  // Center PvP Arena Pit
  ctx.fillStyle = 'rgba(239, 68, 68, 0.18)';
  ctx.beginPath();
  ctx.arc(1200, 1200, 160, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ef4444';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = '#fca5a5';
  ctx.font = '10px "Press Start 2P"';
  ctx.textAlign = 'center';
  ctx.fillText('⚔️ ALLEY PVP PIT ⚔️', 1200, 1200);

  // Safe Spawn Zone Marker
  ctx.fillStyle = 'rgba(56, 189, 248, 0.15)';
  ctx.fillRect(1080, 1400, 240, 160);
  ctx.fillStyle = '#7dd3fc';
  ctx.fillText('SAFE SANCTUARY HUB', 1200, 1485);

  // Draw Bosses
  state.bosses.forEach((b) => {
    if (b.hp <= 0) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '9px "Press Start 2P"';
      ctx.fillText(`${b.name} respawns in ${b.respawn}s`, b.x, b.y);
      return;
    }
    ctx.fillStyle = b.id === 'robovac' ? '#334155' : '#15803d';
    ctx.fillRect(b.x - b.radius, b.y - b.radius, b.radius * 2, b.radius * 2);
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 4;
    ctx.strokeRect(b.x - b.radius, b.y - b.radius, b.radius * 2, b.radius * 2);

    ctx.fillStyle = '#fca5a5';
    ctx.font = '10px "Press Start 2P"';
    ctx.fillText(`☠️ ${b.name}`, b.x, b.y - b.radius - 16);

    ctx.fillStyle = '#090d16';
    ctx.fillRect(b.x - 50, b.y - b.radius - 10, 100, 8);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(b.x - 49, b.y - b.radius - 9, 98 * (b.hp / b.maxHp), 6);
  });

  // Draw Projectiles
  state.projectiles.forEach((pr) => {
    ctx.fillStyle = pr.color;
    const s = pr.isBoss ? 10 : 7;
    ctx.fillRect(pr.x - s / 2, pr.y - s / 2, s, s);
  });

  // Draw Players
  state.players.forEach((p) => drawPixelCat(p, p.id === myId, me.party));

  ctx.restore();
  requestAnimationFrame(render);
}
render();