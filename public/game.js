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
let itemCatalog = {};
let npcs = [];
let latestProfile = null;
let state = { players: [], bosses: [], mobs: [], burrows: [], projectiles: [], telegraphs: [] };
const input = { up: false, down: false, left: false, right: false, shooting: false, secondary: false, angle: 0 };

const particles = [];
const floatingTexts = [];
const shockRings = [];

// Modal Controls
const bagModal = document.getElementById('bagModal');
const merchantModal = document.getElementById('merchantModal');
const slayerModal = document.getElementById('slayerModal');

function closeAllModals() {
  bagModal.classList.remove('open');
  merchantModal.classList.remove('open');
  slayerModal.classList.remove('open');
}

document.getElementById('openBagBtn').onclick = () => {
  const wasOpen = bagModal.classList.contains('open');
  closeAllModals();
  if (!wasOpen) bagModal.classList.add('open');
};
document.getElementById('closeBagBtn').onclick = closeAllModals;
document.getElementById('closeMerchantBtn').onclick = closeAllModals;
document.getElementById('closeSlayerBtn').onclick = closeAllModals;

// Merchant Tabs
const tabs = ['Purrs', 'Craft', 'Yarn'];
tabs.forEach((t) => {
  document.getElementById('tab' + t).onclick = () => {
    tabs.forEach((other) => {
      document.getElementById('tab' + other).classList.toggle('active', other === t);
      document.getElementById('panel' + other).style.display = other === t ? 'block' : 'none';
    });
  };
});

document.getElementById('playBtn').onclick = () => {
  const name = document.getElementById('nameInput').value.trim() || 'StrayCat';
  const pin = document.getElementById('pinInput').value.trim();
  if (!pin) {
    document.getElementById('loginErr').textContent = 'Adj meg egy titkos PIN kodot!';
    return;
  }
  const catClass = document.getElementById('classSelect').value;
  const partyCode = document.getElementById('partyInput').value.trim();
  socket.emit('join', { name, pin, catClass, partyCode });
};

socket.on('joinError', (msg) => {
  document.getElementById('loginErr').textContent = msg;
});

socket.on('joined', (data) => {
  myId = data.id;
  worldSize = data.worldSize;
  itemCatalog = data.items || {};
  npcs = data.npcs || [];
  document.getElementById('loginModal').style.display = 'none';
  document.getElementById('partyHud').value = document.getElementById('partyInput').value.toUpperCase();
  updateHud(data);
});

socket.on('openNpc', (npcId) => {
  closeAllModals();
  if (npcId === 'merchant') merchantModal.classList.add('open');
  if (npcId === 'slayer') slayerModal.classList.add('open');
});

socket.on('profileUpdate', (data) => {
  if (data.items) itemCatalog = data.items;
  updateHud(data);
});

function updateHud({ profile, costs, relicCosts, pps }) {
  latestProfile = profile;
  document.getElementById('purrsVal').textContent = profile.purrs.toLocaleString();
  document.getElementById('ppsVal').textContent = pps.toLocaleString();
  document.getElementById('yarnVal').textContent = profile.goldenYarn.toLocaleString();

  if (profile.slayers) {
    document.getElementById('shdLvl').textContent = profile.slayers.shadow.level;
    document.getElementById('infLvl').textContent = profile.slayers.inferno.level;
  }

  const qTracker = document.getElementById('questTracker');
  if (profile.activeQuest) {
    const q = profile.activeQuest;
    const done = q.kills >= q.goal;
    qTracker.style.display = 'block';
    qTracker.style.borderColor = done ? '#4ade80' : '#c084fc';
    qTracker.innerHTML = done
      ? `<b style="color:#4ade80;">✅ QUEST DONE!</b><br>Talk to Onyx in Hub!`
      : `<b style="color:#c084fc;">⚔️ SLAYER QUEST</b><br>${q.targetName}: ${q.kills}/${q.goal}`;
  } else {
    qTracker.style.display = 'none';
  }

  const slayerBody = document.getElementById('slayerNpcBody');
  if (profile.activeQuest) {
    const q = profile.activeQuest;
    const done = q.kills >= q.goal;
    slayerBody.innerHTML = `
      <div style="background:#0f172a;border:2px solid #c084fc;padding:10px;font-size:8px;line-height:1.6;">
        <b>ACTIVE CONTRACT:</b> Hunt ${q.goal} ${q.targetName}s<br>
        Progress: <span style="color:#fde047;">${q.kills} / ${q.goal}</span><br>
        Reward: +${q.purrReward} Purrs &amp; +${q.xpReward} XP<br>
        <button class="upgBtn" id="claimQuestBtn" ${done ? '' : 'disabled'}>
          ${done ? '🎉 CLAIM QUEST REWARD' : 'IN PROGRESS...'}
        </button>
      </div>
    `;
    document.getElementById('claimQuestBtn').onclick = () => socket.emit('slayerQuestAction', q.type);
  } else {
    slayerBody.innerHTML = `
      <button class="upgBtn" id="startShdQuest" style="border-color:#a855f7;">
        🌑 SHADOW PAW CONTRACT (Lv.${profile.slayers.shadow.level})<br>
        Hunt ${4 + profile.slayers.shadow.level} Shadow Stalkers
      </button>
      <button class="upgBtn" id="startInfQuest" style="border-color:#f97316;">
        🔥 FLAMING INFERNO CONTRACT (Lv.${profile.slayers.inferno.level})<br>
        Hunt ${4 + profile.slayers.inferno.level} Cinder Hellhounds
      </button>
    `;
    document.getElementById('startShdQuest').onclick = () => socket.emit('slayerQuestAction', 'shadow');
    document.getElementById('startInfQuest').onclick = () => socket.emit('slayerQuestAction', 'inferno');
  }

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

  document.getElementById('chimeraLvl').textContent = profile.chimeraLevel || 0;
  if (profile.equipped) {
    document.getElementById('eqHelmetIcon').textContent = itemCatalog[profile.equipped.helmet]?.icon || '🧢';
    document.getElementById('eqWeaponIcon').textContent = itemCatalog[profile.equipped.weapon]?.icon || '🔪';
    document.getElementById('eqPetIcon').textContent = itemCatalog[profile.equipped.pet]?.icon || '🐈‍⬛';
  }

  const grid = document.getElementById('mcBagGrid');
  grid.innerHTML = '';
  const bagEntries = Object.entries(profile.bag || {});

  for (let i = 0; i < 16; i++) {
    const slotDiv = document.createElement('div');
    slotDiv.className = 'mcSlot';

    if (i < bagEntries.length) {
      const [itemId, qty] = bagEntries[i];
      const it = itemCatalog[itemId];
      if (it) {
        const isEq = profile.equipped && profile.equipped[it.slot] === itemId;
        if (isEq) slotDiv.classList.add('equipped');
        slotDiv.innerHTML = `
          <span>${it.icon || '📦'}</span>
          ${qty > 1 ? `<span class="slotQty">${qty}</span>` : ''}
        `;
        slotDiv.onclick = () => {
          document.getElementById('itemInspectTitle').textContent = `${it.icon} ${it.name} ${isEq ? '[EQUIPPED]' : ''}`;
          const statLine = it.slot === 'mat'
            ? it.desc
            : `DMG +${it.dmg} | HP +${it.hp} | SPD ${it.speed >= 0 ? '+' : ''}${it.speed} — ${it.desc}`;
          document.getElementById('itemInspectStats').textContent = statLine;
          socket.emit('useBagItem', itemId);
        };
      }
    }
    grid.appendChild(slotDiv);
  }
}

document.getElementById('upgShrine').onclick = () => socket.emit('buyUpgrade', 'shrine');
document.getElementById('upgDmg').onclick = () => socket.emit('buyUpgrade', 'dmg');
document.getElementById('upgHp').onclick = () => socket.emit('buyUpgrade', 'hp');
document.getElementById('upgSpeed').onclick = () => socket.emit('buyUpgrade', 'speed');
document.getElementById('prestigeBtn').onclick = () => socket.emit('prestige');

document.getElementById('craftGoggles').onclick = () => socket.emit('craftItem', 'astral_goggles');
document.getElementById('craftShadowFang').onclick = () => socket.emit('craftItem', 'shadow_fang');
document.getElementById('craftHellfire').onclick = () => socket.emit('craftItem', 'hellfire_cleaver');
document.getElementById('craftPhoenix').onclick = () => socket.emit('craftItem', 'phoenix_pet');
document.getElementById('craftAbyssal').onclick = () => socket.emit('craftItem', 'abyssal_crown');
document.getElementById('craftAstraea').onclick = () => socket.emit('craftItem', 'starlight_astraea');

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
  setTimeout(() => { b.style.display = 'none'; }, 5000);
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

// --- DESKTOP KEYBOARD & MOUSE ---
window.addEventListener('keydown', (e) => {
  if (document.activeElement === chatInput || document.activeElement.tagName === 'INPUT') return;
  const k = e.key.toLowerCase();
  if (k === 'escape') { closeAllModals(); return; }
  if (k === 'i' || k === 'b') { document.getElementById('openBagBtn').click(); return; }
  if (k === 'w' || k === 'arrowup') input.up = true;
  if (k === 's' || k === 'arrowdown') input.down = true;
  if (k === 'a' || k === 'arrowleft') input.left = true;
  if (k === 'd' || k === 'arrowright') input.right = true;
  if (k === ' ') socket.emit('dash');
  if (k === 'q') socket.emit('ability');
  if (k === 'e' || k === 'f') socket.emit('interact');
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
canvas.addEventListener('mousedown', (e) => {
  if (e.button === 0) input.shooting = true;
  if (e.button === 2) input.secondary = true;
});
window.addEventListener('mouseup', (e) => {
  if (e.button === 0) input.shooting = false;
  if (e.button === 2) input.secondary = false;
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// --- MOBILE MULTI-TOUCH TWIN-STICKS ---
function setupJoystick(baseId, knobId, onMove, onEnd) {
  const base = document.getElementById(baseId);
  const knob = document.getElementById(knobId);
  let activeTouchId = null;
  const maxDist = 42;

  function updateStick(clientX, clientY) {
    const rect = base.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxDist) {
      dx = (dx / dist) * maxDist;
      dy = (dy / dist) * maxDist;
    }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    onMove(dx, dy, dist);
  }

  base.addEventListener('touchstart', (e) => {
    e.preventDefault();
    if (activeTouchId !== null) return;
    const t = e.changedTouches[0];
    activeTouchId = t.identifier;
    updateStick(t.clientX, t.clientY);
  }, { passive: false });

  window.addEventListener('touchmove', (e) => {
    if (activeTouchId === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === activeTouchId) {
        updateStick(t.clientX, t.clientY);
        break;
      }
    }
  }, { passive: false });

  function handleEnd(e) {
    if (activeTouchId === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === activeTouchId) {
        activeTouchId = null;
        knob.style.transform = 'translate(0px, 0px)';
        onEnd();
        break;
      }
    }
  }
  window.addEventListener('touchend', handleEnd);
  window.addEventListener('touchcancel', handleEnd);
}

setupJoystick('moveBase', 'moveKnob', (dx, dy, dist) => {
  const deadzone = 10;
  input.left = dx < -deadzone;
  input.right = dx > deadzone;
  input.up = dy < -deadzone;
  input.down = dy > deadzone;
  if (!input.shooting && dist > deadzone) input.angle = Math.atan2(dy, dx);
}, () => {
  input.up = input.down = input.left = input.right = false;
});

setupJoystick('aimBase', 'aimKnob', (dx, dy, dist) => {
  if (dist > 8) {
    input.angle = Math.atan2(dy, dx);
    input.shooting = true;
  }
}, () => {
  input.shooting = false;
});

const mBtnSec = document.getElementById('mBtnSec');
mBtnSec.addEventListener('touchstart', (e) => { e.preventDefault(); input.secondary = true; }, { passive: false });
mBtnSec.addEventListener('touchend', (e) => { e.preventDefault(); input.secondary = false; }, { passive: false });

document.getElementById('mBtnDash').addEventListener('touchstart', (e) => { e.preventDefault(); socket.emit('dash'); }, { passive: false });
document.getElementById('mBtnUlt').addEventListener('touchstart', (e) => { e.preventDefault(); socket.emit('ability'); }, { passive: false });
document.getElementById('mBtnDig').addEventListener('touchstart', (e) => { e.preventDefault(); socket.emit('interact'); }, { passive: false });

setInterval(() => {
  if (myId) socket.emit('input', input);
}, 33);

socket.on('state', (serverState) => {
  state = serverState;

  if (serverState.events) {
    serverState.events.forEach((ev) => {
      if (ev.type === 'dmg') {
        floatingTexts.push({ x: ev.x, y: ev.y, val: ev.val, color: ev.color, life: 0.75 });
        for (let i = 0; i < 4; i++) {
          const a = Math.random() * Math.PI * 2;
          particles.push({ x: ev.x, y: ev.y, vx: Math.cos(a) * 85, vy: Math.sin(a) * 85, color: ev.color, life: 0.35, size: 4 });
        }
      } else if (ev.type === 'ring') {
        shockRings.push({ x: ev.x, y: ev.y, maxR: ev.radius, color: ev.color, life: 0.42 });
      } else if (ev.type === 'burst') {
        for (let i = 0; i < 12; i++) {
          const a = (Math.PI * 2 * i) / 12;
          particles.push({ x: ev.x, y: ev.y, vx: Math.cos(a) * 140, vy: Math.sin(a) * 140, color: ev.color, life: 0.4, size: 5 });
        }
      }
    });
  }

  const me = state.players.find((p) => p.id === myId);
  if (me) {
    const btn = document.getElementById('pvpBtn');
    btn.textContent = me.pvp ? '⚔️ PVP ON' : '☮️ PEACE';
    btn.style.background = me.pvp ? '#ef4444' : '#22c55e';
    btn.style.color = '#fff';

    updateSlot('slotSec', 'cdSec', 'mCdSec', me.cd.sec);
    updateSlot('slotDash', 'cdDash', 'mCdDash', me.cd.dash);
    updateSlot('slotUlt', 'cdUlt', 'mCdUlt', me.cd.ult);
  }
});

function updateSlot(slotId, textId, mobileTextId, cd) {
  const el = document.getElementById(slotId);
  const txt = document.getElementById(textId);
  const mTxt = document.getElementById(mobileTextId);
  if (cd > 0.05) {
    el.classList.remove('ready');
    txt.textContent = `${cd.toFixed(1)}s`;
    txt.style.color = '#94a3b8';
    if (mTxt) mTxt.textContent = `${cd.toFixed(1)}s`;
  } else {
    el.classList.add('ready');
    txt.textContent = 'READY';
    txt.style.color = '#4ade80';
    if (mTxt) mTxt.textContent = 'OK';
  }
}

function drawNpc(npc, time) {
  const bob = Math.sin(time * 4) * 2;
  ctx.save();
  ctx.translate(npc.x, npc.y);

  ctx.strokeStyle = npc.color;
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(0, 0, 48, 0, Math.PI * 2); ctx.stroke();

  ctx.translate(0, bob);
  ctx.fillStyle = npc.id === 'merchant' ? '#d97706' : '#312e81';
  ctx.fillRect(-16, -15, 32, 29);
  ctx.fillRect(-15, -22, 9, 9);
  ctx.fillRect(6, -22, 9, 9);

  ctx.fillStyle = npc.color;
  ctx.fillRect(-18, -24, 36, 7);

  ctx.fillStyle = '#fff';
  ctx.fillRect(-8, -7, 4, 5); ctx.fillRect(4, -7, 4, 5);
  ctx.restore();

  ctx.font = '8px "Press Start 2P"';
  ctx.textAlign = 'center';
  ctx.fillStyle = npc.color;
  ctx.fillText(npc.name, npc.x, npc.y - 42);
  ctx.fillStyle = '#fde047';
  ctx.fillText(npc.role, npc.x, npc.y - 30);
}

function drawAnimatedCat(p, isMe, myParty, time) {
  ctx.save();
  ctx.translate(p.x, p.y);

  const petId = p.equipped?.pet;
  if (petId) {
    const petBob = Math.sin(time * 6) * 4;
    const px = -26, py = -22 + petBob;
    ctx.fillStyle = petId === 'griffin_pet' ? '#eab308' : petId === 'phoenix_pet' ? '#f97316' : '#1e293b';
    ctx.fillRect(px - 6, py - 6, 12, 12);
    ctx.strokeStyle = petId === 'phoenix_pet' ? '#fef08a' : '#fde047';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(px - 6, py - 6, 12, 12);
  }

  if (p.slowed) {
    ctx.strokeStyle = '#84cc16'; ctx.lineWidth = 3;
    ctx.strokeRect(-22, -22, 44, 44);
  }

  if (p.dashing) {
    ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.fillRect(-22, -22, 44, 44);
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

  const helmId = p.equipped?.helmet;
  if (helmId === 'abyssal_crown') {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(-18, -20, 36, 9);
    ctx.fillStyle = '#06b6d4';
    ctx.fillRect(-22, -28, 6, 12);
    ctx.fillRect(16, -28, 6, 12);
    ctx.fillRect(-10, -18, 20, 4);
  } else if (helmId === 'astral_goggles') {
    ctx.fillStyle = '#1e1b4b';
    ctx.fillRect(-16, -13, 32, 7);
    ctx.fillStyle = '#818cf8';
    ctx.fillRect(-11, -12, 8, 5);
    ctx.fillRect(3, -12, 8, 5);
  }

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(-8, -7, 4, 5); ctx.fillRect(4, -7, 4, 5);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(-8, -7, 2, 2); ctx.fillRect(4, -7, 2, 2);
  ctx.fillStyle = '#f43f5e';
  ctx.fillRect(-2, -1, 4, 3);
  ctx.restore();

  const wepId = p.equipped?.weapon;
  const weaponDist = p.swing ? 33 : 24;
  ctx.save();
  ctx.translate(Math.cos(p.angle) * weaponDist, Math.sin(p.angle) * weaponDist);
  ctx.rotate(p.angle);

  if (wepId === 'starlight_astraea') {
    ctx.fillStyle = '#1e1b4b';
    ctx.fillRect(-2, -5, 26, 10);
    ctx.fillStyle = '#6366f1';
    ctx.fillRect(2, -3, 20, 6);
    ctx.fillStyle = '#c084fc';
    ctx.fillRect(6, -2, 12, 4);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(5, -3, 2, 2);
    ctx.fillRect(14, 1, 2, 2);
    ctx.fillRect(19, -2, 2, 2);

    ctx.fillStyle = '#312e81';
    ctx.fillRect(-8, -8, 6, 16);
    ctx.fillRect(-14, -3, 6, 6);
    ctx.fillStyle = '#facc15';
    ctx.fillRect(-7, -3, 5, 6);
    ctx.fillStyle = '#090d16';
    ctx.fillRect(-5, -2, 2, 4);
  } else if (wepId === 'hellfire_cleaver') {
    ctx.fillStyle = '#ea580c';
    ctx.fillRect(-3, -4, 21, 8);
    ctx.fillStyle = '#fde047';
    ctx.fillRect(0, -2, 16, 4);
    ctx.fillStyle = '#451a03';
    ctx.fillRect(-8, -5, 5, 10);
  } else if (wepId === 'shadow_fang') {
    ctx.fillStyle = '#a855f7';
    ctx.fillRect(-4, -3, 18, 6);
  } else {
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(-4, -3, 13, 6);
  }
  ctx.restore();

  ctx.font = '9px "Press Start 2P"';
  ctx.textAlign = 'center';
  const sameParty = !isMe && myParty && p.party === myParty;
  ctx.fillStyle = isMe ? '#fde047' : sameParty ? '#4ade80' : p.pvp ? '#f87171' : '#f8fafc';
  const tag = p.party ? `[${p.party}] ` : '';
  ctx.fillText(`${tag}${p.name}`, 0, -36);

  ctx.fillStyle = '#090d16';
  ctx.fillRect(-22, 23, 44, 6);
  ctx.fillStyle = sameParty || isMe ? '#22c55e' : '#ef4444';
  ctx.fillRect(-21, 24, 42 * Math.max(0, p.hp / p.maxHp), 4);

  ctx.restore();
}

function drawBoss(b, time) {
  // Boss Arena Leash Circle
  if (b.arenaRadius && b.homeX) {
    ctx.save();
    ctx.strokeStyle = b.hp < b.maxHp ? 'rgba(239, 68, 68, 0.55)' : 'rgba(251, 191, 36, 0.25)';
    ctx.lineWidth = 4;
    ctx.setLineDash([16, 12]);
    ctx.beginPath();
    ctx.arc(b.homeX, b.homeY, b.arenaRadius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  if (b.hp <= 0) {
    ctx.fillStyle = '#94a3b8'; ctx.font = '10px "Press Start 2P"'; ctx.textAlign = 'center';
    ctx.fillText(`[CP ${b.tier}] ${b.name} respawns in ${b.respawn}s`, b.x, b.y);
    return;
  }

  if (b.id === 'cucumber') {
    if (b.laserPylon) {
      ctx.fillStyle = '#0284c7';
      ctx.fillRect(b.laserPylon.x - 24, b.laserPylon.y - 24, 48, 48);
      ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 3;
      ctx.strokeRect(b.laserPylon.x - 24, b.laserPylon.y - 24, 48, 48);
      ctx.fillStyle = '#7dd3fc'; ctx.font = '8px "Press Start 2P"'; ctx.textAlign = 'center';
      ctx.fillText(`LASER PYLON (${b.laserPylon.charged}/2)`, b.laserPylon.x, b.laserPylon.y - 32);
    }

    (b.crystals || []).forEach((c) => {
      if (!c.active) return;
      ctx.save();
      ctx.translate(c.x, c.y + Math.sin(time * 6) * 5);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(-12, -12, 24, 24);
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
      ctx.strokeRect(-12, -12, 24, 24);
      ctx.restore();
      if (!c.carrierId) {
        ctx.fillStyle = '#bae6fd'; ctx.font = '8px "Press Start 2P"'; ctx.textAlign = 'center';
        ctx.fillText('💎 CRYSTAL [E]', c.x, c.y - 24);
      }
    });

    if (b.crusher && b.crusher.active) {
      ctx.strokeStyle = 'rgba(74, 222, 128, 0.45)'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(b.crusher.x, b.crusher.y, 210, 0, Math.PI * 2); ctx.stroke();

      ctx.fillStyle = '#334155';
      ctx.fillRect(b.crusher.x - 32, b.crusher.y - 32, 64, 64);
      ctx.strokeStyle = '#4ade80'; ctx.lineWidth = 4;
      ctx.strokeRect(b.crusher.x - 32, b.crusher.y - 32, 64, 64);
      ctx.fillStyle = '#4ade80'; ctx.font = '9px "Press Start 2P"'; ctx.textAlign = 'center';
      ctx.fillText(`⬇️ CRUSHER (${b.crusher.hp} HITS)`, b.crusher.x, b.crusher.y - 42);
    }
  }

  if (b.suction) {
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(b.x, b.y, 260 - ((time * 220) % 200), 0, Math.PI * 2); ctx.stroke();
  }

  const hover = b.stunned ? 0 : Math.sin(time * 5) * 4;
  ctx.save();
  ctx.translate(b.x, b.y + hover);

  if (b.id === 'robovac') {
    ctx.fillStyle = '#1e293b';
    ctx.beginPath(); ctx.arc(0, 0, b.radius, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#ef4444'; ctx.lineWidth = 5; ctx.stroke();
    ctx.rotate(time * 6);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(-b.radius - 10, -4, (b.radius + 10) * 2, 8);
    ctx.fillRect(-4, -b.radius - 10, 8, (b.radius + 10) * 2);
    ctx.rotate(-time * 6);
    ctx.fillStyle = '#ef4444'; ctx.fillRect(-16, -10, 32, 12);
  } else if (b.id === 'cucumber') {
    ctx.fillStyle = '#15803d';
    ctx.fillRect(-44, -b.radius, 88, b.radius * 2);
    ctx.strokeStyle = b.shielded ? '#38bdf8' : '#84cc16';
    ctx.lineWidth = b.shielded ? 8 : 5;
    ctx.strokeRect(-44, -b.radius, 88, b.radius * 2);
    ctx.fillStyle = '#fef08a';
    ctx.fillRect(-22, -18, 12, 12); ctx.fillRect(10, -18, 12, 12);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(-18, -14, 5, 5); ctx.fillRect(14, -14, 5, 5);
  } else {
    ctx.fillStyle = '#475569';
    ctx.fillRect(-b.radius, -b.radius + 10, b.radius * 2, b.radius * 1.7);
    ctx.fillStyle = '#0f172a'; ctx.fillRect(-40, -16, 80, 20);
    ctx.fillStyle = '#ef4444'; ctx.fillRect(-24, -10, 12, 8); ctx.fillRect(12, -10, 12, 8);
    ctx.fillStyle = '#fbbf24'; ctx.fillRect(-22, -b.radius - 8, 44, 16);
  }
  ctx.restore();

  ctx.fillStyle = b.stunned ? '#38bdf8' : b.shielded && b.id === 'cucumber' ? '#7dd3fc' : '#bef264';
  ctx.font = '10px "Press Start 2P"'; ctx.textAlign = 'center';
  const statusTxt = b.stunned ? ' [STUNNED!]' : (b.id === 'cucumber' && b.shielded) ? ` [SHIELDED - P${b.phase}]` : '';
  ctx.fillText(`[CP ${b.tier}] ${b.name}${statusTxt}`, b.x, b.y - b.radius - 26);

  ctx.fillStyle = '#090d16';
  ctx.fillRect(b.x - 80, b.y - b.radius - 18, 160, 11);
  ctx.fillStyle = b.shielded && b.id === 'cucumber' ? '#38bdf8' : '#ef4444';
  ctx.fillRect(b.x - 78, b.y - b.radius - 16, 156 * (b.hp / b.maxHp), 7);
}

function drawMinimap(me) {
  const isMobile = window.innerWidth <= 900;
  const size = isMobile ? 96 : 140;
  const pad = 10;
  const mx = canvas.width - size - pad;
  const my = isMobile ? 48 : canvas.height - size - pad;
  ctx.fillStyle = 'rgba(9, 13, 22, 0.85)'; ctx.fillRect(mx, my, size, size);
  ctx.strokeStyle = '#475569'; ctx.lineWidth = 2; ctx.strokeRect(mx, my, size, size);
  const scale = size / worldSize;

  ctx.fillStyle = 'rgba(56, 189, 248, 0.5)';
  ctx.fillRect(mx + 1830 * scale, my + 2220 * scale, 340 * scale, 220 * scale);

  (state.burrows || []).forEach((br) => {
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(mx + br.x * scale - 2, my + br.y * scale - 2, 4, 4);
  });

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

  ctx.fillStyle = '#1e293b'; ctx.fillRect(0, 0, 1700, 1700);
  ctx.fillStyle = '#166534'; ctx.fillRect(2300, 0, 1700, 1700);
  ctx.fillStyle = '#1e1b4b'; ctx.fillRect(0, 2600, 2000, 1400);
  ctx.fillStyle = '#431407'; ctx.fillRect(2000, 2600, 2000, 1400);

  ctx.strokeStyle = '#ef4444'; ctx.lineWidth = 8; ctx.strokeRect(0, 0, worldSize, worldSize);

  ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
  ctx.fillRect(1830, 2220, 340, 220);
  ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 3; ctx.strokeRect(1830, 2220, 340, 220);
  ctx.fillStyle = '#7dd3fc'; ctx.font = '9px "Press Start 2P"'; ctx.textAlign = 'center';
  ctx.fillText('SAFE SANCTUARY HUB', 2000, 2245);

  npcs.forEach((npc) => drawNpc(npc, time));

  (state.burrows || []).forEach((br) => {
    ctx.fillStyle = 'rgba(251, 191, 36, 0.25)';
    ctx.beginPath(); ctx.arc(br.x, br.y, 26, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 3; ctx.stroke();
    ctx.fillStyle = '#fde047'; ctx.font = '8px "Press Start 2P"'; ctx.textAlign = 'center';
    ctx.fillText('🦁 SUN BURROW [E]', br.x, br.y - 32);
  });

  (state.mobs || []).forEach((m) => {
    const isInf = m.slayerType === 'inferno';
    ctx.fillStyle = isInf ? '#9a3412' : '#3b0764';
    ctx.fillRect(m.x - 16, m.y - 16, 32, 32);
    ctx.strokeStyle = isInf ? '#f97316' : '#c084fc';
    ctx.lineWidth = 2; ctx.strokeRect(m.x - 16, m.y - 16, 32, 32);
    ctx.fillStyle = '#e2e8f0'; ctx.font = '7px "Press Start 2P"'; ctx.textAlign = 'center';
    ctx.fillText(m.name, m.x, m.y - 24);
    ctx.fillStyle = '#090d16'; ctx.fillRect(m.x - 18, m.y + 20, 36, 5);
    ctx.fillStyle = isInf ? '#f97316' : '#a855f7';
    ctx.fillRect(m.x - 17, m.y + 21, 34 * (m.hp / m.maxHp), 3);
  });

  (state.telegraphs || []).forEach((tg) => {
    ctx.save();
    if (tg.shape === 'circle') {
      ctx.fillStyle = `rgba(239, 68, 68, ${0.15 + tg.progress * 0.35})`;
      ctx.beginPath(); ctx.arc(tg.x, tg.y, tg.radius, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#ef4444'; ctx.lineWidth = 3; ctx.stroke();
    } else if (tg.shape === 'line') {
      ctx.strokeStyle = `rgba(239, 68, 68, ${0.3 + tg.progress * 0.6})`;
      ctx.lineWidth = tg.width;
      ctx.beginPath(); ctx.moveTo(tg.x, tg.y); ctx.lineTo(tg.x2, tg.y2); ctx.stroke();
    }
    ctx.restore();
  });

  for (let i = shockRings.length - 1; i >= 0; i--) {
    const r = shockRings[i];
    r.life -= 0.016;
    if (r.life <= 0) { shockRings.splice(i, 1); continue; }
    ctx.strokeStyle = r.color; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(r.x, r.y, r.maxR * (1 - r.life / 0.42), 0, Math.PI * 2); ctx.stroke();
  }

  state.bosses.forEach((b) => drawBoss(b, time));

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
    } else {
      ctx.fillRect(-pr.radius, -pr.radius, pr.radius * 2, pr.radius * 2);
    }
    ctx.restore();
  });

  state.players.forEach((p) => drawAnimatedCat(p, p.id === myId, me.party, time));

  for (let i = particles.length - 1; i >= 0; i--) {
    const pt = particles[i];
    pt.x += pt.vx * 0.016; pt.y += pt.vy * 0.016; pt.life -= 0.016;
    if (pt.life <= 0) { particles.splice(i, 1); continue; }
    ctx.fillStyle = pt.color; ctx.fillRect(pt.x, pt.y, pt.size, pt.size);
  }

  ctx.font = '10px "Press Start 2P"'; ctx.textAlign = 'center';
  for (let i = floatingTexts.length - 1; i >= 0; i--) {
    const ft = floatingTexts[i];
    ft.y -= 38 * 0.016; ft.life -= 0.016;
    if (ft.life <= 0) { floatingTexts.splice(i, 1); continue; }
    ctx.fillStyle = ft.color; ctx.fillText(ft.val, ft.x, ft.y);
  }

  ctx.restore();
  drawMinimap(me);
  requestAnimationFrame(render);
}
requestAnimationFrame(render);
