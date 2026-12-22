'use strict';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const registeredBoats = ['POSEIDON-3', 'MARMARA-1', 'KAPTAN-07'];

function createInitialSlots() {
  const slots = {};
  LETTERS.forEach(l => {
    for (let i = 1; i <= 5; i++) {
      slots[`${l}${i}`] = { status: 'free', boat: '' };
    }
  });
  const presetOccupied = ['A1', 'A3', 'B2', 'B4', 'C1', 'C4', 'D2', 'E5'];
  presetOccupied.forEach((id, idx) => {
    slots[id] = { status: 'occupied', boat: `TEKNE-${10 + idx}` };
  });
  slots['C2'] = { status: 'assigned', boat: 'REZERVE-01' };
  return slots;
}

let state = {
  activeTab: 'radar',
  selectedLetter: 'C',
  distance: 45,
  temp: 24.5,
  hum: 62,
  ldr: 78,
  fenerMode: 'FA',
  fenerOn: false,
  servoAngle: 0,
  buzzerMuted: false,
  audioEnabled: localStorage.getItem('smartport_audio_v1') !== 'off',
  incomingBoat: 'POSEIDON-3',
  entryApproved: false,
  assignedSlot: null,
  dockResult: null,
  slots: createInitialSlots(),
  serialPort: null,
  serialWriter: null
};

// Telefon ↔ bilgisayar canlı takip durumu (MQTT bulut köprüsü). mirroring: bu cihaz uzaktaki Ana İstasyonu izliyor.
const cloud = {
  client: null,
  connected: false,
  brokerIndex: 0,
  mirroring: false,
  remoteSource: null,
  remoteAllowed: false,
  lastRemoteAt: 0,
  lastSlotsJson: '',
  lastSlotsAt: 0,
  wasStation: false,
  wakeLock: null
};

const SLOT_STATUSES = ['free', 'occupied', 'assigned'];

function cleanText(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, max);
}

function normalizeSlots(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const slots = {};
  LETTERS.forEach(l => {
    for (let i = 1; i <= 5; i++) slots[`${l}${i}`] = { status: 'free', boat: '' };
  });
  let applied = 0;
  Object.entries(raw).forEach(([id, v]) => {
    if (!/^[A-Z][1-5]$/.test(id) || !v || typeof v !== 'object' || !SLOT_STATUSES.includes(v.status)) return;
    slots[id] = { status: v.status, boat: v.status === 'free' ? '' : cleanText(v.boat, 40) };
    applied++;
  });
  return applied ? slots : null;
}

try {
  const savedSlots = localStorage.getItem('smartport_slots_v1');
  if (savedSlots) {
    const parsed = normalizeSlots(JSON.parse(savedSlots));
    if (parsed) state.slots = parsed;
  }
} catch (e) {}

function saveSlots() {
  try {
    localStorage.setItem('smartport_slots_v1', JSON.stringify(state.slots));
  } catch (e) {}
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const LOG_KEY = 'smartport_log_v1';
const LOG_LIMIT = 20;
const LOG_STYLES = {
  step: { icon: '🧭', cls: 'border-sky-400/30 bg-sky-500/10 text-sky-100' },
  alarm: { icon: '🚨', cls: 'border-rose-400/40 bg-rose-500/10 text-rose-100' },
  command: { icon: '📡', cls: 'border-emerald-400/30 bg-emerald-500/10 text-emerald-100' },
  system: { icon: '⚙️', cls: 'border-slate-600 bg-slate-800/60 text-slate-200' }
};
let eventLog = [];
try {
  const savedLog = JSON.parse(localStorage.getItem(LOG_KEY));
  if (Array.isArray(savedLog)) {
    eventLog = savedLog
      .filter(e => e && typeof e === 'object' && Object.prototype.hasOwnProperty.call(LOG_STYLES, e.type))
      .slice(0, LOG_LIMIT)
      .map(e => ({ type: e.type, time: cleanText(e.time, 20), text: cleanText(e.text, 200) }));
  }
} catch (e) {}

function renderEventLog() {
  const list = document.getElementById('eventLogList');
  if (!eventLog.length) {
    list.innerHTML = '<li class="text-[11px] text-slate-500 px-1">Henüz kayıt yok.</li>';
    return;
  }
  list.innerHTML = eventLog.map(e => {
    const st = Object.prototype.hasOwnProperty.call(LOG_STYLES, e.type) ? LOG_STYLES[e.type] : LOG_STYLES.system;
    return `
      <li class="flex items-start gap-2 px-2.5 py-1.5 rounded-lg border text-[11px] ${st.cls}">
        <span aria-hidden="true">${st.icon}</span>
        <span class="flex-1 break-words">${escapeHtml(e.text)}</span>
        <span class="text-slate-400 tabular-nums whitespace-nowrap">${escapeHtml(e.time)}</span>
      </li>
    `;
  }).join('');
}

function logEvent(type, text) {
  eventLog.unshift({ time: new Date().toLocaleTimeString('tr-TR'), type, text: cleanText(text, 200) });
  if (eventLog.length > LOG_LIMIT) eventLog.length = LOG_LIMIT;
  try {
    localStorage.setItem(LOG_KEY, JSON.stringify(eventLog));
  } catch (e) {}
  renderEventLog();
}

const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = /android/i.test(navigator.userAgent);
function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

const NOTIFY_PREF_KEY = 'smartport_notify_v1';
let notifyPref = localStorage.getItem(NOTIFY_PREF_KEY) !== 'off';

function notificationsActive() {
  return 'Notification' in window && Notification.permission === 'granted' && notifyPref;
}

function updateNotifyButton() {
  const btn = document.getElementById('btnNotify');
  const base = 'px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer ';
  if (!('Notification' in window)) {
    btn.textContent = '🔕 Bildirim Yok';
    btn.className = base + 'bg-slate-800 text-slate-400 border-slate-700';
  } else if (Notification.permission === 'denied') {
    btn.textContent = '🔕 Bildirim Engelli';
    btn.className = base + 'bg-slate-800 text-slate-400 border-slate-700';
  } else if (notificationsActive()) {
    btn.textContent = '🔔 Bildirimler Açık';
    btn.className = base + 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border-emerald-400/40';
  } else {
    btn.textContent = '🔔 Bildirimleri Aç';
    btn.className = base + 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-600';
  }
}

async function sendSystemNotification(title, body, tag, urgent = false) {
  if (!notificationsActive()) return;
  const options = { body, tag, icon: './icon-192.png', badge: './icon-192.png', renotify: true, requireInteraction: urgent };
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.showNotification(title, options);
        return;
      }
    }
    new Notification(title, options);
  } catch (e) {}
}

function zoneOf(d) {
  if (d < 15) return 'KIRMIZI';
  if (d <= 25) return 'SARI';
  return 'YESIL';
}

function showToast(msg, type = 'info') {
  const container = document.getElementById('toastContainer');
  const colors = {
    info: 'bg-sky-950/95 border-sky-400/50 text-sky-100',
    success: 'bg-emerald-950/95 border-emerald-400/50 text-emerald-100',
    warn: 'bg-amber-950/95 border-amber-400/50 text-amber-100',
    danger: 'bg-rose-950/95 border-rose-500/60 text-rose-100'
  };
  const el = document.createElement('div');
  el.className = `px-3.5 py-2.5 rounded-xl border text-xs font-medium shadow-lg transition-all ${colors[type] || colors.info}`;
  el.textContent = msg;
  while (container.children.length >= 3) container.firstChild.remove();
  container.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

let audioCtx = null;
let beepTimer = null;

// Tarayıcılar sesi ancak bir kullanıcı dokunuşundan sonra açar; ilk dokunuşta ses motorunu hazırla.
function unlockAudio() {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch (e) {}
}
window.addEventListener('pointerdown', unlockAudio, { once: true });
window.addEventListener('keydown', unlockAudio, { once: true });

function updateAudioButton() {
  document.getElementById('btnAudioToggle').textContent = state.audioEnabled ? '🔊 Alarm Sesi: Açık' : '🔈 Alarm Sesi: Kapalı';
}

function playBeep(freq, durationMs) {
  if (!state.audioEnabled || state.buzzerMuted) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'square';
    osc.frequency.value = freq;
    gain.gain.value = 0.04;
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    setTimeout(() => osc.stop(), durationMs);
  } catch (e) {}
}

function updateBuzzerLoop() {
  if (beepTimer) {
    clearInterval(beepTimer);
    beepTimer = null;
  }
  if (!state.audioEnabled || state.buzzerMuted || state.dockResult === 'docked') return;

  const zone = zoneOf(state.distance);
  if (zone === 'SARI') {
    beepTimer = setInterval(() => playBeep(850, 90), 650);
  } else if (zone === 'KIRMIZI') {
    beepTimer = setInterval(() => playBeep(1900, 110), 200);
  }
}

document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.tab;
    state.activeTab = target;
    document.querySelectorAll('.tab-btn').forEach(b => {
      const active = b.dataset.tab === target;
      b.className = `tab-btn px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition whitespace-nowrap cursor-pointer ${
        active ? 'bg-sky-500 text-slate-950' : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700'
      }`;
    });
    document.querySelectorAll('.tab-panel').forEach(p => {
      p.classList.toggle('hidden', p.id !== `tab-${target}`);
    });
  });
});

const ARDUINO_CMD_RE = /^(F1|F0|FA|S1|S0|A([0-9]|[1-8][0-9]|90))$/;

async function sendArduinoCommand(cmd) {
  if (!ARDUINO_CMD_RE.test(cmd)) return;
  if (cloud.mirroring) {
    if (await cloudSend({ action: 'cmd', cmd })) logEvent('command', `${cmd} komutu Ana İstasyon'a gönderildi (uzaktan)`);
    return;
  }
  if (!state.serialWriter) {
    logEvent('command', `${cmd} komutu (simülasyon)`);
    return;
  }
  try {
    const encoder = new TextEncoder();
    await state.serialWriter.write(encoder.encode(cmd + '\n'));
    logEvent('command', `${cmd} komutu Arduino'ya gönderildi`);
  } catch (e) {
    showToast('Arduino komut gönderimi başarısız.', 'danger');
    logEvent('alarm', `${cmd} komutu gönderilemedi`);
  }
}

function setConnectionBadge() {
  const base = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border ';
  let cls, dot, text;
  if (state.serialPort) {
    cls = 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30';
    dot = 'bg-emerald-400';
    text = 'Arduino Bağlı (USB)';
  } else if (cloud.mirroring) {
    cls = 'bg-sky-500/20 text-sky-300 border-sky-400/40';
    dot = 'bg-sky-400 animate-pulse';
    text = cloud.remoteSource === 'arduino' ? 'Canlı İzleme (Arduino)' : 'Canlı İzleme (Demo)';
  } else {
    cls = 'bg-amber-500/15 text-amber-300 border-amber-400/30';
    dot = 'bg-amber-400';
    text = 'Simülasyon Modu';
  }
  document.getElementById('connBadge').className = base + cls;
  document.getElementById('connDot').className = 'w-2 h-2 rounded-full ' + dot;
  document.getElementById('connText').textContent = text;
}

// Beklenen paket: mesafe,sicaklik,nem,isikYuzde,fener(0/1),bolge — biçime ve fiziksel aralıklara uymayan satır yok sayılır.
const ARDUINO_LINE_RE = /^(\d{1,3}),(-?\d{1,2}(?:\.\d)?),(\d{1,3}),(\d{1,3}),([01]),(YESIL|SARI|KIRMIZI)$/;
const SERIAL_BUFFER_MAX = 512;

function handleArduinoLine(line) {
  const m = ARDUINO_LINE_RE.exec(line.trim());
  if (!m) return;
  const d = parseInt(m[1], 10);
  const t = parseFloat(m[2]);
  const h = parseInt(m[3], 10);
  const l = parseInt(m[4], 10);
  if (d > 600 || t < -40 || t > 85 || h > 100 || l > 100) return;

  const prevZone = zoneOf(state.distance);
  state.distance = d;
  document.getElementById('simDistance').value = Math.max(5, Math.min(45, d));
  state.temp = t;
  state.hum = h;
  state.ldr = l;
  state.fenerOn = m[5] === '1';

  pushChartPoint();
  renderAll();
  if (zoneOf(state.distance) !== prevZone) updateBuzzerLoop();
}

let serialReader = null;
let serialReadableClosed = null;
let serialManualDisconnect = false;

function updateConnectButton(connected) {
  const btn = document.getElementById('btnConnectSerial');
  btn.textContent = connected ? '⏏ Bağlantıyı Kes' : 'Arduino Bağlan (USB/COM)';
  btn.className = `px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
    connected ? 'bg-rose-500 hover:bg-rose-400 text-white' : 'bg-sky-500 hover:bg-sky-400 text-slate-950'
  }`;
}

// Port ancak okuyucu ve yazıcı kilitleri bırakıldıktan sonra kapatılabilir.
async function disconnectSerial() {
  const port = state.serialPort;
  const writer = state.serialWriter;
  if (!port) return;
  serialManualDisconnect = true;
  try { if (serialReader) await serialReader.cancel(); } catch (e) {}
  try { if (serialReadableClosed) await serialReadableClosed; } catch (e) {}
  try { if (writer) writer.releaseLock(); } catch (e) {}
  try { await port.close(); } catch (e) {}
}

async function connectSerial() {
  let port;
  try {
    port = await navigator.serial.requestPort();
    await port.open({ baudRate: 9600 });
  } catch (err) {
    showToast('Bağlantı iptal edildi veya port açılamadı.', 'warn');
    return;
  }

  stopDemo(true);
  if (cloud.mirroring) stopMirroring('', false);
  state.serialPort = port;
  state.serialWriter = port.writable.getWriter();
  serialManualDisconnect = false;
  setConnectionBadge(true);
  updateConnectButton(true);
  showToast('Arduino UNO bağlantısı kuruldu!', 'success');
  logEvent('system', 'Arduino bağlandı (USB, 9600 baud)');

  const decoder = new TextDecoderStream();
  serialReadableClosed = port.readable.pipeTo(decoder.writable).catch(() => {});
  serialReader = decoder.readable.getReader();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await serialReader.read();
      if (done) break;
      buffer += value;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      if (buffer.length > SERIAL_BUFFER_MAX) buffer = '';
      if (lines.length > 50) lines.splice(0, lines.length - 50);
      lines.forEach(handleArduinoLine);
    }
  } catch (err) {
  } finally {
    try { serialReader.releaseLock(); } catch (e) {}
  }

  const manual = serialManualDisconnect;
  if (!manual) {
    try { await serialReadableClosed; } catch (e) {}
    try { state.serialWriter.releaseLock(); } catch (e) {}
    try { await port.close(); } catch (e) {}
  }

  state.serialPort = null;
  state.serialWriter = null;
  serialReader = null;
  serialReadableClosed = null;
  setConnectionBadge(false);
  updateConnectButton(false);
  showToast(manual ? 'Arduino bağlantısı kesildi. Simülasyon moduna dönüldü.' : 'Arduino bağlantısı koptu!', manual ? 'info' : 'warn');
  logEvent(manual ? 'system' : 'alarm', manual ? 'Arduino bağlantısı kesildi' : 'Arduino bağlantısı koptu (kablo/port)');
}

document.getElementById('btnConnectSerial').addEventListener('click', async () => {
  if (state.serialPort) {
    await disconnectSerial();
    return;
  }
  if (!('serial' in navigator)) {
    showToast('Tarayıcınız Web Serial desteklemiyor (PC Chrome/Edge kullanın). Simülasyon modu aktif.', 'warn');
    return;
  }
  await connectSerial();
});

const STEP_COOLDOWN_MS = 10000;
const lastStepNotifyAt = {};
let stepSnapshot = null;

// Aynı aşama 10 sn içinde tekrar bildirilmez (mesafe eşik çevresinde titrerse spam olmasın).
function announceStep(key, num, title, detail, type) {
  const now = Date.now();
  if (lastStepNotifyAt[key] && now - lastStepNotifyAt[key] < STEP_COOLDOWN_MS) return;
  lastStepNotifyAt[key] = now;
  showToast(`Adım ${num}: ${title}`, type);
  setAutoStatus(`Adım ${num}/7: ${title}`);
  logEvent(type === 'danger' ? 'alarm' : 'step', `Adım ${num}: ${title}${detail ? ` (${detail})` : ''}`);
  sendSystemNotification(`SmartPort • Adım ${num}/7`, detail ? `${title} — ${detail}` : title, `smartport-step-${num}`, type === 'danger');
  if (navigator.vibrate) {
    if (type === 'danger') navigator.vibrate([300, 120, 300, 120, 300]);
    else if (type === 'warn') navigator.vibrate(200);
  }
}

function setAutoStatus(text) {
  document.getElementById('autoStatusText').textContent = text;
}

function checkStepTransitions(zone) {
  const cur = {
    approached: state.distance <= 40,
    approved: state.entryApproved,
    slot: state.assignedSlot,
    zone,
    dock: state.dockResult
  };
  cur.safeReady = zone === 'YESIL' && cur.approached && cur.approved && !!cur.slot && !cur.dock;
  const prev = stepSnapshot;
  stepSnapshot = cur;
  if (!prev) return;

  const boat = state.incomingBoat || 'Tekne';
  if (cur.approached && !prev.approached) announceStep('1', 1, 'Tekne limana yaklaştı', `${boat}, ${state.distance} cm`, 'info');
  if (cur.approved && !prev.approved) announceStep('2', 2, 'Giriş izni onaylandı', boat, 'success');
  if (cur.slot && cur.slot !== prev.slot) announceStep('3', 3, `${cur.slot} bağlama yeri atandı`, boat, 'info');
  if (cur.safeReady && !prev.safeReady) {
    announceStep('4', 4, 'Güvenli uzaklıkta (Yeşil Işık)', `${state.distance} cm`, 'success');
  }
  if (cur.zone !== prev.zone && !cur.dock) {
    if (cur.zone === 'SARI') announceStep('5', 5, 'Tekne yaklaşıyor (Sarı Işık - Az Ses)', `${state.distance} cm`, 'warn');
    if (cur.zone === 'KIRMIZI') announceStep('6', 6, 'UYARI: Tehlikeli mesafe! (Kırmızı Işık - Alarm)', `${state.distance} cm`, 'danger');
  }
  if (cur.dock && cur.dock !== prev.dock) {
    if (cur.dock === 'docked') announceStep('7-docked', 7, `Tekne ${state.assignedSlot || ''} noktasına güvenle bağlandı`, boat, 'success');
    else announceStep('7-emergency', 7, 'ACİL MÜDAHALE! İskele bariyeri kapatıldı', boat, 'danger');
  }
}

function renderRadarAndSteps() {
  const d = state.distance;
  document.getElementById('simDistanceLabel').textContent = `${d} cm`;
  document.getElementById('radarDistanceBadge').textContent = `${d} cm`;

  const clamped = Math.max(5, Math.min(45, d));
  const radius = ((clamped - 5) / 40) * 85 + 18;
  const dot = document.getElementById('radarBoatDot');
  dot.setAttribute('cy', String(120 - radius));

  const zone = zoneOf(d);

  const dotColor = zone === 'KIRMIZI' ? '#f43f5e' : (zone === 'SARI' ? '#fbbf24' : '#10b981');
  dot.setAttribute('fill', dotColor);

  const badge = document.getElementById('radarDistanceBadge');
  badge.className = `px-2.5 py-0.5 rounded-full text-xs font-bold border ${
    zone === 'KIRMIZI' ? 'bg-rose-500/20 text-rose-300 border-rose-400/40' :
    zone === 'SARI' ? 'bg-amber-500/20 text-amber-300 border-amber-400/40' :
    'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
  }`;

  document.getElementById('ledGreenBox').className = `rounded-xl p-2 text-center border ${
    zone === 'YESIL' ? 'border-emerald-500/50 bg-emerald-500/20 opacity-100' : 'border-slate-700 bg-slate-800/40 opacity-40'
  }`;
  document.getElementById('ledYellowBox').className = `rounded-xl p-2 text-center border ${
    zone === 'SARI' ? 'border-amber-500/50 bg-amber-500/20 opacity-100' : 'border-slate-700 bg-slate-800/40 opacity-40'
  }`;
  document.getElementById('ledRedBox').className = `rounded-xl p-2 text-center border ${
    zone === 'KIRMIZI' ? 'border-rose-500/50 bg-rose-500/20 opacity-100' : 'border-slate-700 bg-slate-800/40 opacity-40'
  }`;

  const isReg = registeredBoats.includes(state.incomingBoat.trim().toUpperCase());
  const regBadge = document.getElementById('boatRegBadge');
  if (isReg) {
    regBadge.textContent = 'Kayıtlı Tekne: Hızlı Onay (Telsiz)';
    regBadge.className = 'px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-400/30';
  } else {
    regBadge.textContent = 'Yeni Tekne: Telsiz İzni Gerekli';
    regBadge.className = 'px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-500/20 text-amber-300 border border-amber-400/30';
  }
  document.getElementById('assignedSlotLabel').textContent = state.assignedSlot || 'Bekleniyor';

  const steps = [
    { num: 1, title: 'Tekne limana yaklaştı', done: d <= 40, badge: d <= 40 ? 'Algılandı' : 'Bekleniyor', color: 'emerald' },
    { num: 2, title: 'Giriş yapmak için izin aşamaları onaylandı', done: state.entryApproved, badge: state.entryApproved ? (isReg ? 'Hızlı Onay' : 'Onaylandı') : 'Onay Bekliyor', color: 'emerald' },
    { num: 3, title: state.assignedSlot ? `${state.assignedSlot} bölgesine uygun tekne/yat atandı` : 'Bağlama yeri ataması bekleniyor', done: !!state.assignedSlot, badge: state.assignedSlot || '-', color: 'sky' },
    { num: 4, title: 'Güvenli uzaklıkta (Yeşil Işık)', done: zone === 'YESIL' || zone === 'SARI' || zone === 'KIRMIZI', active: zone === 'YESIL', badge: 'Yeşil LED', color: 'emerald' },
    { num: 5, title: 'Yaklaşıyor (Sarı Işık - Az Ses)', done: zone === 'SARI' || zone === 'KIRMIZI', active: zone === 'SARI', badge: 'Sarı LED', color: 'amber' },
    { num: 6, title: 'Tehlikeli mesafede (Kırmızı Işık - Yüksek Ses)', done: zone === 'KIRMIZI', active: zone === 'KIRMIZI', badge: 'Kırmızı LED', color: 'rose' },
    {
      num: 7,
      title: state.dockResult === 'docked'
        ? 'Güvenli şekilde tekne/yat limana bağlandı'
        : (state.dockResult === 'emergency' ? 'ACİL MÜDAHALE AKTİF! Bariyer kapatıldı' : 'Limana bağlanma / Acil müdahale bekleniyor'),
      done: !!state.dockResult,
      active: !!state.dockResult,
      badge: state.dockResult === 'docked' ? 'Bağlandı' : (state.dockResult === 'emergency' ? 'Acil Durum' : 'Bekliyor'),
      color: state.dockResult === 'emergency' ? 'rose' : 'emerald'
    }
  ];

  const listEl = document.getElementById('stepsList');
  listEl.innerHTML = steps.map(s => {
    const pillMap = {
      emerald: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30',
      sky: 'bg-sky-500/20 text-sky-300 border-sky-400/30',
      amber: 'bg-amber-500/20 text-amber-300 border-amber-400/30',
      rose: 'bg-rose-500/20 text-rose-300 border-rose-400/30'
    };
    const activeRing = s.active ? 'border-sky-400/60 bg-slate-800/90' : 'border-slate-700/60 bg-slate-900/50';
    const opacity = s.done || s.active ? 'opacity-100' : 'opacity-50';
    return `
      <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border ${activeRing} ${opacity}">
        <div class="flex items-center gap-2.5">
          <span class="w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center ${s.done ? 'bg-sky-500 text-slate-950' : 'bg-slate-700 text-slate-300'}">
            ${s.num}
          </span>
          <span class="text-xs font-medium text-slate-100">${escapeHtml(s.title)}</span>
        </div>
        <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold border whitespace-nowrap ${pillMap[s.color]}">
          ${escapeHtml(s.badge)}
        </span>
      </div>
    `;
  }).join('');

  checkStepTransitions(zone);
}

function cycleSlot(id) {
  const cur = state.slots[id];
  if (!cur) return;
  if (cur.status === 'free') {
    state.slots[id] = { status: 'occupied', boat: state.incomingBoat || 'TEKNE' };
  } else if (cur.status === 'occupied') {
    state.slots[id] = { status: 'assigned', boat: state.incomingBoat || 'REZERVE' };
  } else {
    state.slots[id] = { status: 'free', boat: '' };
  }
  saveSlots();
  renderMap();
}

function renderMap() {
  let occupied = 0, free = 0, assigned = 0;
  Object.values(state.slots).forEach(s => {
    if (s.status === 'occupied') occupied++;
    else if (s.status === 'assigned') assigned++;
    else free++;
  });
  document.getElementById('totalOccupiedCount').textContent = occupied;
  document.getElementById('totalFreeCount').textContent = free;
  document.getElementById('totalAssignedCount').textContent = assigned;

  const alphaBar = document.getElementById('alphabetBar');
  alphaBar.innerHTML = LETTERS.map(l => {
    const isSel = l === state.selectedLetter;
    return `<button type="button" data-letter="${l}" class="letter-btn w-8 h-8 rounded-lg text-xs font-bold transition cursor-pointer ${
      isSel ? 'bg-sky-500 text-slate-950' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
    }">${l}</button>`;
  }).join('');

  alphaBar.querySelectorAll('.letter-btn').forEach(b => {
    b.addEventListener('click', () => {
      state.selectedLetter = b.dataset.letter;
      renderMap();
    });
  });

  document.getElementById('zoneHeading').textContent = `${state.selectedLetter} Bölgesi Bağlama Noktaları (${state.selectedLetter}1–${state.selectedLetter}5, Tıklayarak Durum Değiştir)`;

  async function toggleSlotStatus(id) {
    if (cloud.mirroring) {
      if (await cloudSend({ action: 'slot', id })) showToast(`${id} değişikliği Ana İstasyon'a gönderildi.`, 'info');
      return;
    }
    cycleSlot(id);
  }

  const grid = document.getElementById('zoneSlotsGrid');
  const items = [1, 2, 3, 4, 5].map(num => {
    const id = `${state.selectedLetter}${num}`;
    const slot = state.slots[id];
    const cfg = slot.status === 'occupied'
      ? { border: 'border-rose-500/50 bg-rose-500/15', badge: 'bg-rose-500/25 text-rose-200', label: 'Dolu', color: '#f43f5e' }
      : slot.status === 'assigned'
      ? { border: 'border-sky-400/60 bg-sky-500/20', badge: 'bg-sky-500/25 text-sky-200', label: 'Atandı', color: '#38bdf8' }
      : { border: 'border-emerald-500/40 bg-emerald-500/15', badge: 'bg-emerald-500/25 text-emerald-200', label: 'Boş', color: '#34d399' };

    const iconSvg = slot.status === 'free'
      ? `<svg viewBox="0 0 24 24" class="w-4 h-4 shrink-0" fill="none" stroke="${cfg.color}" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="3" stroke-dasharray="3 2"/></svg>`
      : `<svg viewBox="0 0 24 24" class="w-4 h-4 shrink-0" fill="${cfg.color}"><path d="M12 2L17 9V18C17 20 15 21.5 12 22C9 21.5 7 20 7 18V9L12 2Z"/></svg>`;

    return `
      <button type="button" data-slot="${id}" class="slot-card text-left p-3 rounded-xl border ${cfg.border} hover:scale-[1.02] transition cursor-pointer">
        <div class="flex items-center justify-between mb-1.5">
          <span class="inline-flex items-center gap-1.5 text-sm font-bold text-white">${iconSvg}${id}</span>
          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${cfg.badge}">${cfg.label}</span>
        </div>
        <div class="text-[11px] text-slate-300 truncate">${slot.boat ? escapeHtml(slot.boat) : 'Müsait yer'}</div>
      </button>
    `;
  }).join('');
  grid.innerHTML = items;

  grid.querySelectorAll('.slot-card').forEach(card => {
    card.addEventListener('click', () => toggleSlotStatus(card.dataset.slot));
  });

  const L = state.selectedLetter;
  const pierHeading = document.getElementById('pierMapHeading');
  if (pierHeading) pierHeading.textContent = `İskele ${L} Kuşbakışı Park Haritası`;

  const pierContainer = document.getElementById('pierMapContainer');
  if (pierContainer) {
    function renderBoatSvg(id, x, y, facingDown) {
      const slot = state.slots[id];
      const isFree = slot.status === 'free';
      const fill = slot.status === 'occupied' ? '#e11d48' : (slot.status === 'assigned' ? '#0ea5e9' : '#10b981');
      const stroke = slot.status === 'occupied' ? '#fda4af' : (slot.status === 'assigned' ? '#7dd3fc' : '#6ee7b7');
      const labelY = facingDown ? y - 10 : y + 104;
      const boatTransform = facingDown ? `translate(${x}, ${y})` : `translate(${x}, ${y + 84}) scale(1, -1)`;
      const labelText = slot.status === 'occupied' ? `${id} (Dolu)` : (slot.status === 'assigned' ? `${id} (Atandı)` : `${id} (Boş)`);

      return `
        <g class="pier-slip cursor-pointer" data-slot="${id}" role="button" tabindex="0">
          <rect x="${x - 6}" y="${y - 4}" width="64" height="92" rx="8" fill="${fill}" fill-opacity="${isFree ? '0.08' : '0.16'}" stroke="${stroke}" stroke-opacity="${isFree ? '0.65' : '0.45'}" stroke-dasharray="${isFree ? '5 4' : 'none'}" stroke-width="1.5" />
          ${isFree
            ? `<text x="${x + 26}" y="${y + 46}" text-anchor="middle" fill="${stroke}" font-size="11" font-weight="600" opacity="0.9">BOŞ</text>`
            : `<g transform="${boatTransform}">
                <path d="M26 4 C39 20, 44 42, 42 74 C42 79, 36 82, 26 82 C16 82, 10 79, 10 74 C8 42, 13 20, 26 4 Z" fill="${fill}" stroke="${stroke}" stroke-width="2" />
                <path d="M26 18 C32 28, 34 42, 33 62 L19 62 C18 42, 20 28, 26 18 Z" fill="#0b192c" fill-opacity="0.45" />
                <rect x="20" y="38" width="12" height="16" rx="2" fill="#ffffff" fill-opacity="0.22" />
              </g>`
          }
          <text x="${x + 26}" y="${labelY}" text-anchor="middle" fill="#e2e8f0" font-size="12" font-weight="700">${labelText}</text>
        </g>
      `;
    }

    pierContainer.innerHTML = `
      <svg viewBox="0 0 680 300" class="w-full h-auto block select-none">
        <defs>
          <linearGradient id="seaGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#0b2545" />
            <stop offset="50%" stop-color="#0e3159" />
            <stop offset="100%" stop-color="#071b33" />
          </linearGradient>
          <linearGradient id="woodPier" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#c49a6c" />
            <stop offset="50%" stop-color="#a67c52" />
            <stop offset="100%" stop-color="#8b6541" />
          </linearGradient>
        </defs>
        <rect x="0" y="0" width="680" height="300" rx="14" fill="url(#seaGrad)" />
        <path d="M120 40 Q180 30 240 40 T360 40" stroke="#38bdf8" stroke-opacity="0.12" fill="none" stroke-width="2" />
        <path d="M400 265 Q460 255 520 265 T640 265" stroke="#38bdf8" stroke-opacity="0.12" fill="none" stroke-width="2" />
        <rect x="0" y="0" width="110" height="300" fill="#1e293b" />
        <line x1="110" y1="0" x2="110" y2="300" stroke="#475569" stroke-width="4" />
        <rect x="18" y="34" width="70" height="72" rx="6" fill="#334155" stroke="#64748b" stroke-opacity="0.4" />
        <rect x="18" y="194" width="70" height="72" rx="6" fill="#334155" stroke="#64748b" stroke-opacity="0.4" />
        <text x="53" y="154" text-anchor="middle" fill="#cbd5e1" font-size="13" font-weight="700">RIHTIM</text>
        <rect x="110" y="136" width="465" height="28" rx="4" fill="url(#woodPier)" stroke="#5c4028" stroke-width="1.5" />
        <text x="615" y="157" text-anchor="middle" fill="#38bdf8" font-size="24" font-weight="800">${L}</text>
        <text x="615" y="176" text-anchor="middle" fill="#94a3b8" font-size="11" font-weight="600">İSKELESİ</text>
        <rect x="150" y="42" width="10" height="96" rx="2" fill="url(#woodPier)" stroke="#5c4028" stroke-width="1" />
        <rect x="275" y="42" width="10" height="96" rx="2" fill="url(#woodPier)" stroke="#5c4028" stroke-width="1" />
        <rect x="400" y="42" width="10" height="96" rx="2" fill="url(#woodPier)" stroke="#5c4028" stroke-width="1" />
        <rect x="525" y="42" width="10" height="96" rx="2" fill="url(#woodPier)" stroke="#5c4028" stroke-width="1" />
        <rect x="212" y="162" width="10" height="96" rx="2" fill="url(#woodPier)" stroke="#5c4028" stroke-width="1" />
        <rect x="337" y="162" width="10" height="96" rx="2" fill="url(#woodPier)" stroke="#5c4028" stroke-width="1" />
        <rect x="462" y="162" width="10" height="96" rx="2" fill="url(#woodPier)" stroke="#5c4028" stroke-width="1" />
        ${renderBoatSvg(`${L}1`, 192, 44, true)}
        ${renderBoatSvg(`${L}2`, 317, 44, true)}
        ${renderBoatSvg(`${L}3`, 442, 44, true)}
        ${renderBoatSvg(`${L}4`, 254, 172, false)}
        ${renderBoatSvg(`${L}5`, 379, 172, false)}
      </svg>
    `;

    pierContainer.querySelectorAll('.pier-slip').forEach(el => {
      el.addEventListener('click', () => toggleSlotStatus(el.dataset.slot));
    });
  }
}

const chartCtx = document.getElementById('dhtChart').getContext('2d');
const dhtChart = new Chart(chartCtx, {
  type: 'line',
  data: {
    labels: ['10:00', '11:00', '12:00', '13:00', '14:00', 'Şimdi'],
    datasets: [
      { label: 'Sıcaklık (°C)', data: [22.1, 22.8, 23.4, 24.0, 24.3, 24.5], borderColor: '#38bdf8', tension: 0.35 },
      { label: 'Nem (%)', data: [58, 59, 61, 60, 63, 62], borderColor: '#34d399', tension: 0.35 }
    ]
  },
  options: {
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { labels: { color: '#cbd5e1', font: { size: 11 } } } },
    scales: {
      x: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(148,163,184,0.1)' } },
      y: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(148,163,184,0.1)' } }
    }
  }
});

let lastChartPush = 0;
let chartHasLiveData = false;

function pushChartPoint() {
  const now = Date.now();
  if (now - lastChartPush < 5000) return;
  lastChartPush = now;

  if (!chartHasLiveData) {
    chartHasLiveData = true;
    dhtChart.data.labels = [];
    dhtChart.data.datasets.forEach(ds => { ds.data = []; });
  }

  dhtChart.data.labels.push(new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
  dhtChart.data.datasets[0].data.push(state.temp);
  dhtChart.data.datasets[1].data.push(state.hum);

  if (dhtChart.data.labels.length > 20) {
    dhtChart.data.labels.shift();
    dhtChart.data.datasets.forEach(ds => ds.data.shift());
  }
  dhtChart.update('none');
}

function renderSensors() {
  document.getElementById('tempValue').textContent = `${state.temp.toFixed(1)}°C`;
  document.getElementById('humValue').textContent = `%${state.hum}`;
  document.getElementById('ldrBadge').textContent = `%${state.ldr} ${state.ldr < 35 ? 'Karanlık (Gece)' : 'Aydınlık (Gündüz)'}`;
  document.getElementById('ldrBar').style.width = `${state.ldr}%`;

  const autoOn = state.fenerMode === 'FA' ? (state.ldr < 35) : state.fenerOn;
  document.getElementById('lighthouseStatusText').textContent =
    state.fenerMode === 'FA' ? 'Mod: Otomatik (LDR)' : (autoOn ? 'Mod: Manuel Açık' : 'Mod: Manuel Kapalı');
  const pill = document.getElementById('lighthouseStatePill');
  pill.textContent = autoOn ? 'AKTİF' : 'KAPALI';
  pill.className = `px-2.5 py-1 rounded-full text-xs font-bold ${
    autoOn ? 'bg-amber-400/20 text-amber-300 border border-amber-400/40' : 'bg-slate-700 text-slate-300'
  }`;

  document.getElementById('servoSlider').value = state.servoAngle;
  document.getElementById('servoAngleBadge').textContent = `${state.servoAngle}° (${state.servoAngle > 20 ? 'Açık' : 'Kapalı'})`;

  const muteBtn = document.getElementById('btnMuteBuzzer');
  muteBtn.textContent = state.buzzerMuted ? '🔊 BUZZER SESİNİ AÇ' : '🔇 ACİL BUZZER SUSTUR';
  muteBtn.className = `w-full py-2.5 rounded-xl text-xs font-bold transition cursor-pointer ${
    state.buzzerMuted ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950' : 'bg-rose-500 hover:bg-rose-400 text-white'
  }`;
}

function renderAll() {
  renderRadarAndSteps();
  renderMap();
  renderSensors();
}

document.getElementById('simDistance').addEventListener('input', e => {
  stopDemo();
  state.distance = parseInt(e.target.value, 10);
  renderRadarAndSteps();
  updateBuzzerLoop();
});

document.getElementById('btnAudioToggle').addEventListener('click', () => {
  state.audioEnabled = !state.audioEnabled;
  try {
    localStorage.setItem('smartport_audio_v1', state.audioEnabled ? 'on' : 'off');
  } catch (e) {}
  unlockAudio();
  updateAudioButton();
  updateBuzzerLoop();
});

document.getElementById('registeredSelect').addEventListener('change', e => {
  document.getElementById('boatNameInput').value = e.target.value;
  state.incomingBoat = e.target.value;
  renderRadarAndSteps();
});

document.getElementById('boatNameInput').addEventListener('input', e => {
  state.incomingBoat = sanitizeBoatName(e.target.value);
  renderRadarAndSteps();
});

function approveEntry(auto = false) {
  state.entryApproved = true;
  const freeEntry = Object.entries(state.slots).find(([, v]) => v.status === 'free');
  if (freeEntry) {
    const [slotId] = freeEntry;
    state.assignedSlot = slotId;
    state.slots[slotId] = { status: 'assigned', boat: state.incomingBoat || 'TEKNE' };
    saveSlots();
  } else {
    showToast('Limanda boş yer kalmadı!', 'danger');
    logEvent('alarm', 'Limanda boş bağlama yeri kalmadı');
  }
  if (auto) {
    state.servoAngle = 90;
    sendArduinoCommand('A90');
  }
  renderAll();
}

function completeDock() {
  state.dockResult = 'docked';
  if (state.assignedSlot && state.slots[state.assignedSlot]) {
    state.slots[state.assignedSlot] = { status: 'occupied', boat: state.incomingBoat || 'TEKNE' };
    saveSlots();
  }
  state.servoAngle = 0;
  sendArduinoCommand('A0');
  if (!state.buzzerMuted) {
    state.buzzerMuted = true;
    sendArduinoCommand('S1');
  }
  updateBuzzerLoop();
  renderAll();
}

function triggerEmergency() {
  state.dockResult = 'emergency';
  state.servoAngle = 0;
  sendArduinoCommand('A0');
  renderAll();
}

function selectNextBoat() {
  const select = document.getElementById('registeredSelect');
  select.selectedIndex = (select.selectedIndex + 1) % select.options.length;
  document.getElementById('boatNameInput').value = select.value;
  state.incomingBoat = select.value;
}

function resetFlow(auto = false) {
  state.dockResult = null;
  state.entryApproved = false;
  state.assignedSlot = null;
  if (!auto) {
    state.distance = 45;
    document.getElementById('simDistance').value = 45;
  } else {
    selectNextBoat();
  }
  Object.keys(lastStepNotifyAt).forEach(k => delete lastStepNotifyAt[k]);
  if (state.buzzerMuted) {
    state.buzzerMuted = false;
    sendArduinoCommand('S0');
  }
  updateBuzzerLoop();
  renderAll();
  setAutoStatus(auto ? `Tekne ayrıldı. Sıradaki tekne bekleniyor: ${state.incomingBoat}` : 'Akış sıfırlandı. Tekne bekleniyor…');
  logEvent('system', auto ? 'Tekne ayrıldı, akış otomatik sıfırlandı' : 'Giriş & yanaşma akışı sıfırlandı');
}

function remoteOr(action, localFn) {
  return async () => {
    if (cloud.mirroring) {
      if (await cloudSend({ action })) showToast('Komut Ana İstasyon\'a gönderildi.', 'info');
      return;
    }
    localFn();
  };
}

document.getElementById('btnApproveEntry').addEventListener('click', remoteOr('approve', () => approveEntry(false)));
document.getElementById('btnCompleteDock').addEventListener('click', remoteOr('dock', completeDock));
document.getElementById('btnEmergencyAction').addEventListener('click', remoteOr('emergency', triggerEmergency));
document.getElementById('btnResetFlow').addEventListener('click', remoteOr('reset', () => resetFlow(false)));

// Otomatik akış: mesafe (Arduino veya demo) değiştikçe 2, 3 ve 7. adımlar kendiliğinden tetiklenir.
// 7. adım: tekne 5 sn boyunca sabit kalırsa "bağlandı", 6 cm'den yakına gelirse "acil müdahale".
// Tekne 40 cm'den uzağa çıkıp 5 sn orada kalırsa akış sıradaki tekne için sıfırlanır.
const AUTO_APPROACH_CM = 40;
const AUTO_EMERGENCY_CM = 6;
const AUTO_DOCK_STABLE_MS = 5000;
const AUTO_LEAVE_MS = 5000;
let autoApproveTimer = null;
let stableRef = { d: state.distance, since: Date.now() };
let farSince = null;

function runAutomation() {
  if (cloud.mirroring) return;
  const d = state.distance;
  const now = Date.now();
  if (Math.abs(d - stableRef.d) >= 2) stableRef = { d, since: now };

  if (d <= AUTO_APPROACH_CM && !state.entryApproved && !state.dockResult && !autoApproveTimer) {
    const isReg = registeredBoats.includes(state.incomingBoat.trim().toUpperCase());
    setAutoStatus(isReg ? `${state.incomingBoat} kayıtlı tekne: hızlı onay veriliyor…` : `${state.incomingBoat} yeni tekne: telsiz izni bekleniyor…`);
    autoApproveTimer = setTimeout(() => {
      autoApproveTimer = null;
      if (state.distance <= AUTO_APPROACH_CM && !state.entryApproved && !state.dockResult) approveEntry(true);
    }, isReg ? 1500 : 3500);
  }

  if (!state.dockResult && state.entryApproved && d < AUTO_EMERGENCY_CM) {
    triggerEmergency();
  } else if (!state.dockResult && state.assignedSlot && d <= 25 && now - stableRef.since >= AUTO_DOCK_STABLE_MS) {
    completeDock();
  }

  if (d > AUTO_APPROACH_CM) {
    if (farSince === null) farSince = now;
    if ((state.entryApproved || state.dockResult) && now - farSince >= AUTO_LEAVE_MS) resetFlow(true);
  } else {
    farSince = null;
  }
}
setInterval(runAutomation, 500);

function setDistance(v) {
  const prevZone = zoneOf(state.distance);
  state.distance = v;
  document.getElementById('simDistance').value = Math.max(5, Math.min(45, v));
  renderRadarAndSteps();
  if (zoneOf(v) !== prevZone) updateBuzzerLoop();
}

// Arduino yokken sunum için: tekne 45 cm'den yaklaşır, bağlanır, ayrılır; her 3. turda acil durum senaryosu.
const DEMO_TICK_MS = 400;
const demo = { timer: null, phase: 'approach', target: 12, hold: 0, afterDock: 0, cycle: 0 };

function updateDemoButton() {
  const btn = document.getElementById('btnAutoDemo');
  const running = !!demo.timer;
  if (cloud.mirroring) {
    btn.textContent = '📡 Ana İstasyon canlı izleniyor — akış otomatik';
    btn.className = 'w-full py-2.5 rounded-xl text-xs font-bold transition cursor-default bg-sky-500/15 text-sky-300 border border-sky-400/40';
    return;
  }
  btn.textContent = running ? '⏹ Otomatik Demoyu Durdur' : '▶ Otomatik Tekne Yanaşma Demosunu Başlat';
  btn.className = `w-full py-2.5 rounded-xl text-xs font-bold transition cursor-pointer ${
    running ? 'bg-rose-500 hover:bg-rose-400 text-white' : 'bg-sky-500 hover:bg-sky-400 text-slate-950'
  }`;
}

function demoTick() {
  if (demo.phase === 'approach') {
    if (state.distance > demo.target) setDistance(state.distance - 1);
    else {
      demo.phase = 'hold';
      demo.hold = 0;
      demo.afterDock = 0;
    }
  } else if (demo.phase === 'hold') {
    demo.hold += DEMO_TICK_MS;
    if (state.dockResult) demo.afterDock += DEMO_TICK_MS;
    if (demo.afterDock >= 3500 || demo.hold >= 15000) demo.phase = 'leave';
  } else if (demo.phase === 'leave') {
    if (state.distance < 45) setDistance(Math.min(45, state.distance + 2));
    else {
      demo.phase = 'wait';
      demo.hold = 0;
    }
  } else if (demo.phase === 'wait') {
    demo.hold += DEMO_TICK_MS;
    if (!state.entryApproved && !state.dockResult && demo.hold >= 3000) {
      demo.cycle++;
      demo.target = demo.cycle % 3 === 2 ? 5 : 12;
      demo.phase = 'approach';
    }
  }
}

function startDemo() {
  if (state.serialPort) {
    showToast('Arduino bağlıyken gerçek sensör verisi kullanılır, demo gerekmez.', 'info');
    return;
  }
  if (cloud.mirroring) {
    showToast('Ana İstasyon zaten yayında; bu cihaz onu canlı izliyor.', 'info');
    return;
  }
  unlockAudio();
  resetFlow(false);
  Object.assign(demo, { phase: 'approach', target: 12, hold: 0, afterDock: 0, cycle: 0 });
  demo.timer = setInterval(demoTick, DEMO_TICK_MS);
  updateDemoButton();
  setAutoStatus(`Demo başladı: ${state.incomingBoat} limana yaklaşıyor…`);
  logEvent('system', 'Otomatik yanaşma demosu başlatıldı');
}

function stopDemo(silent = false) {
  if (!demo.timer) return;
  clearInterval(demo.timer);
  demo.timer = null;
  updateDemoButton();
  if (!silent) logEvent('system', 'Otomatik yanaşma demosu durduruldu');
}

document.getElementById('btnAutoDemo').addEventListener('click', () => {
  if (demo.timer) stopDemo();
  else startDemo();
});

document.querySelectorAll('.fener-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const cmd = btn.dataset.fener;
    state.fenerMode = cmd;
    if (cmd === 'F1') state.fenerOn = true;
    if (cmd === 'F0') state.fenerOn = false;
    sendArduinoCommand(cmd);
    updateFenerButtons();
    renderSensors();
  });
});

function updateFenerButtons() {
  document.querySelectorAll('.fener-btn').forEach(b => {
    const active = b.dataset.fener === state.fenerMode;
    b.className = `fener-btn py-2 rounded-lg text-xs font-semibold cursor-pointer ${
      active ? 'bg-sky-500 text-slate-950' : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
    }`;
  });
}

const servoSlider = document.getElementById('servoSlider');
servoSlider.addEventListener('input', e => {
  state.servoAngle = parseInt(e.target.value, 10);
  renderSensors();
});
servoSlider.addEventListener('change', () => {
  sendArduinoCommand(`A${state.servoAngle}`);
});

document.getElementById('btnBarrierOpen').addEventListener('click', () => {
  state.servoAngle = 90;
  sendArduinoCommand('A90');
  renderSensors();
});

document.getElementById('btnBarrierClose').addEventListener('click', () => {
  state.servoAngle = 0;
  sendArduinoCommand('A0');
  renderSensors();
});

document.getElementById('btnMuteBuzzer').addEventListener('click', () => {
  state.buzzerMuted = !state.buzzerMuted;
  sendArduinoCommand(state.buzzerMuted ? 'S1' : 'S0');
  updateBuzzerLoop();
  renderSensors();
});

document.getElementById('btnNotify').addEventListener('click', async () => {
  if (!('Notification' in window)) {
    if (isIOS && !isStandalone()) {
      showToast("iPhone'da bildirimler için önce uygulamayı Ana Ekrana ekleyin (iOS 16.4+).", 'warn');
      openInstallModal();
    } else {
      showToast('Bu tarayıcı bildirimleri desteklemiyor.', 'warn');
    }
    return;
  }
  if (Notification.permission === 'denied') {
    showToast('Bildirimler engellenmiş. Adres çubuğundaki site ayarlarından izin verin.', 'warn');
    return;
  }
  if (Notification.permission === 'default') {
    const permission = await Notification.requestPermission();
    notifyPref = permission === 'granted';
  } else {
    notifyPref = !notifyPref;
  }
  try {
    localStorage.setItem(NOTIFY_PREF_KEY, notifyPref ? 'on' : 'off');
  } catch (e) {}
  updateNotifyButton();
  if (notificationsActive()) {
    logEvent('system', 'Bildirimler açıldı');
    sendSystemNotification('SmartPort IoT', 'Bildirimler açık. 7 aşamalı yanaşma akışı burada bildirilecek.', 'smartport-test');
  } else if (Notification.permission === 'granted') {
    logEvent('system', 'Bildirimler kapatıldı');
  }
});

let deferredInstallPrompt = null;

function updateInstallButton() {
  document.getElementById('btnInstall').classList.toggle('hidden', isStandalone());
}

function currentPlatform() {
  return isIOS ? 'ios' : (isAndroid ? 'android' : 'desktop');
}

function openInstallModal(platform = currentPlatform()) {
  let steps;
  if (platform === 'ios') {
    steps = [
      'Bu sayfayı <strong class="text-white">Safari</strong> ile açın.',
      'Alt bardaki <strong class="text-white">Paylaş</strong> (kare ve yukarı ok) simgesine dokunun.',
      'Listeden <strong class="text-white">"Ana Ekrana Ekle"</strong> seçeneğine dokunun.',
      'Sağ üstteki <strong class="text-white">"Ekle"</strong> ile onaylayın.'
    ];
  } else if (platform === 'android') {
    steps = [
      'Sayfayı <strong class="text-white">Chrome</strong> ile açın.',
      'Sağ üstteki <strong class="text-white">⋮ menüsüne</strong> dokunun.',
      '<strong class="text-white">"Uygulamayı yükle"</strong> veya <strong class="text-white">"Ana ekrana ekle"</strong> seçeneğine dokunun.'
    ];
  } else {
    steps = [
      'Sayfayı <strong class="text-white">Chrome</strong> veya <strong class="text-white">Edge</strong> ile açın.',
      'Adres çubuğunun sağındaki <strong class="text-white">kur (⊕)</strong> simgesine tıklayın.',
      'Ya da menüden <strong class="text-white">"Uygulamayı yükle"</strong> seçeneğini kullanın.'
    ];
  }
  const notes = [];
  if (platform !== currentPlatform()) notes.push('Bu adımları o cihazda uygulayın. En kolayı: telefon kamerasıyla "4. Uygulamayı İndir" sekmesindeki QR kodu okutun.');
  if (platform === 'ios') notes.push('iPhone\'da bildirimler yalnızca Ana Ekrana eklenen uygulamada çalışır (iOS 16.4+).');
  notes.push('Telefonda Arduino\'ya doğrudan bağlanılamaz; Simülasyon Modu ve bildirimler tam çalışır.');
  if (location.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(location.hostname)) {
    notes.push('Kurulum için site HTTPS (GitHub Pages) adresinden açılmalıdır.');
  }

  document.getElementById('installModalBody').innerHTML = `
    <ol class="list-decimal pl-5 space-y-1.5">${steps.map(s => `<li>${s}</li>`).join('')}</ol>
    <div class="pt-2 border-t border-slate-700/60 space-y-1 text-[11px] text-slate-400">
      ${notes.map(n => `<p>ℹ️ ${escapeHtml(n)}</p>`).join('')}
    </div>
  `;
  document.getElementById('installModal').classList.remove('hidden');
}

function closeInstallModal() {
  document.getElementById('installModal').classList.add('hidden');
}

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferredInstallPrompt = e;
  updateInstallButton();
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  updateInstallButton();
  showToast('SmartPort uygulama olarak kuruldu!', 'success');
  logEvent('system', 'Uygulama cihaza kuruldu');
});

async function promptInstall() {
  deferredInstallPrompt.prompt();
  const { outcome } = await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  if (outcome !== 'accepted') showToast('Kurulum iptal edildi.', 'info');
}

document.getElementById('btnInstall').addEventListener('click', async () => {
  if (!deferredInstallPrompt) {
    openInstallModal();
    return;
  }
  await promptInstall();
});

document.querySelectorAll('.install-store-btn').forEach(btn => {
  btn.addEventListener('click', async () => {
    const target = btn.dataset.install;
    if (isStandalone()) {
      showToast('SmartPort zaten uygulama olarak açık.', 'success');
      return;
    }
    if (target === currentPlatform() && deferredInstallPrompt) {
      await promptInstall();
      return;
    }
    openInstallModal(target);
  });
});

const APP_URL = 'https://aysegul-drn.github.io/Tekne-Liman-Takip-Sistemi/';

// Paylaşılan indirme bağlantısı hiçbir liman anahtarı içermez.
function appShareUrl() {
  return location.protocol === 'https:' ? location.origin + location.pathname.replace(/index\.html$/, '') : APP_URL;
}

function renderAppTab() {
  const url = appShareUrl();
  document.getElementById('appUrlText').textContent = url;
  const box = document.getElementById('qrBox');
  if (typeof qrcode === 'undefined') {
    box.innerHTML = '<p class="text-[11px] text-slate-500 p-3">QR kod yüklenemedi (internet yok).</p>';
  } else {
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    box.innerHTML = qr.createSvgTag(5, 2);
  }
  const stateEl = document.getElementById('appInstallState');
  if (isStandalone()) {
    stateEl.textContent = '✓ Uygulama bu cihazda kurulu ve açık';
    stateEl.className = 'text-[11px] text-emerald-300 mt-1';
  }
}

document.getElementById('btnCopyLink').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(appShareUrl());
    showToast('Uygulama linki kopyalandı.', 'success');
  } catch (e) {
    showToast(appShareUrl(), 'info');
  }
});

document.getElementById('btnShareLink').addEventListener('click', async () => {
  const url = appShareUrl();
  if (navigator.share) {
    try {
      await navigator.share({ title: 'SmartPort IoT', text: 'Akıllı liman takip uygulamasını indir:', url });
    } catch (e) {}
  } else {
    try {
      await navigator.clipboard.writeText(url);
      showToast('Paylaşım desteklenmiyor; link kopyalandı.', 'info');
    } catch (e) {
      showToast(url, 'info');
    }
  }
});

document.getElementById('btnInstallModalClose').addEventListener('click', closeInstallModal);
document.getElementById('installModal').addEventListener('click', e => {
  if (e.target.id === 'installModal') closeInstallModal();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeInstallModal();
});

document.getElementById('btnExportSlots').addEventListener('click', () => {
  const data = { app: 'SmartPort IoT', version: 1, exportedAt: new Date().toISOString(), slots: state.slots };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `smartport-liman-yedek-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('Liman haritası JSON olarak indirildi.', 'success');
  logEvent('system', 'Liman haritası yedeği dışa aktarıldı');
});

document.getElementById('btnImportSlots').addEventListener('click', () => {
  if (cloud.mirroring) {
    showToast('Canlı izlemede harita Ana İstasyon\'dan yönetilir.', 'info');
    return;
  }
  document.getElementById('importSlotsFile').click();
});

document.getElementById('importSlotsFile').addEventListener('change', async e => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  if (file.size > 256 * 1024) {
    showToast('Yedek dosyası çok büyük (en fazla 256 KB).', 'danger');
    return;
  }
  try {
    const data = JSON.parse(await file.text());
    const slots = normalizeSlots(data && data.slots ? data.slots : data);
    if (!slots) throw new Error('invalid');
    state.slots = slots;
    if (state.assignedSlot && state.slots[state.assignedSlot].status !== 'assigned') state.assignedSlot = null;
    saveSlots();
    renderAll();
    showToast('Liman haritası yedekten geri yüklendi.', 'success');
    logEvent('system', `Liman haritası içe aktarıldı (${cleanText(file.name, 60)})`);
  } catch (err) {
    showToast('Geçersiz yedek dosyası. SmartPort JSON yedeği seçin.', 'danger');
  }
});

document.getElementById('btnResetSlots').addEventListener('click', () => {
  if (cloud.mirroring) {
    showToast('Canlı izlemede harita Ana İstasyon\'dan yönetilir.', 'info');
    return;
  }
  if (!confirm('Liman haritası varsayılan duruma sıfırlansın mı? Mevcut doluluk bilgileri silinecek.')) return;
  state.slots = createInitialSlots();
  state.assignedSlot = null;
  saveSlots();
  renderAll();
  showToast('Liman haritası varsayılana sıfırlandı.', 'info');
  logEvent('system', 'Liman haritası varsayılana sıfırlandı');
});

document.getElementById('btnClearLog').addEventListener('click', () => {
  eventLog = [];
  try {
    localStorage.removeItem(LOG_KEY);
  } catch (e) {}
  renderEventLog();
});

// ---- Canlı takip: uçtan uca şifreli ve imzalı MQTT köprüsü ----
// Herkese açık MQTT sunucusu yalnızca şifreli paket taşır; konu adı da anahtardan türetildiği için tahmin edilemez.
// Kontrol sırrı (C) -> izleme sırrı (V) -> konu kimliği ve AES-GCM anahtarları (HKDF-SHA256).
// Durum ve harita paketleri Ana İstasyonun ECDSA P-256 anahtarıyla imzalanır; izleme bağlantısı olan biri sahte veri üretemez.
// Komutlar yalnızca C'den türetilen anahtarla şifrelenebilir; izleme bağlantısı olan biri komut gönderemez.
const CLOUD_BROKERS = ['wss://broker.hivemq.com:8884/mqtt', 'wss://broker.emqx.io:8084/mqtt'];
const HARBOR_KEY = 'smartport_harbor_v2';
const REMOTE_ALLOW_KEY = 'smartport_allow_remote_v2';
const PROTO = 'sp2';
const STATION_TIMEOUT_MS = 6000;
const MSG_MAX_AGE_MS = 60000;
const MAX_PAYLOAD_BYTES = 16384;
const MAX_PENDING_MESSAGES = 50;
const CMD_RATE_LIMIT = 8;
const CMD_RATE_WINDOW_MS = 10000;
const SLOTS_REPUBLISH_MS = 20000;
const PAIR_LINK_VISIBLE_MS = 120000;
const SECRET_LEN = 16;
const PUBKEY_LEN = 65;
const REMOTE_CMD_RE = /^(F1|F0|FA|S1|S0|A\d{1,2})$/;
const REMOTE_ACTIONS = ['cmd', 'approve', 'dock', 'emergency', 'reset', 'slot'];
const PAIR_RE = /(?:^|[#&?])sp=([cv])\.([A-Za-z0-9_-]{108})(?:$|&)/;

try { localStorage.removeItem('smartport_harbor_code_v1'); } catch (e) {}

const cryptoReady = !!(window.isSecureContext && window.crypto && crypto.subtle);
const te = new TextEncoder();
const td = new TextDecoder();

const sec = {
  role: null,
  controlSecret: null,
  viewSecret: null,
  pubRaw: null,
  pubKey: null,
  privKey: null,
  viewAes: null,
  cmdAes: null,
  topicId: '',
  fingerprint: '',
  allowRemote: false,
  sessionId: '',
  seq: 0,
  lastStateT: 0,
  lastStateSid: '',
  lastStateSeq: 0,
  lastSlotsT: 0,
  seenNonces: new Map(),
  cmdTimes: [],
  lastRejectLogAt: 0
};

function randomBytes(n) {
  return crypto.getRandomValues(new Uint8Array(n));
}

function randomId(n = 8) {
  return Array.from(randomBytes(n), b => b.toString(16).padStart(2, '0')).join('');
}

sec.sessionId = randomId(8);

function b64urlEncode(bytes) {
  let s = '';
  bytes.forEach(b => { s += String.fromCharCode(b); });
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9_-]*$/.test(str)) throw new Error('b64');
  const s = str.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}

function concatBytes(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  parts.forEach(p => { out.set(p, off); off += p.length; });
  return out;
}

async function hkdf(ikm, info, len) {
  const base = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: te.encode('smartport-iot/v2'), info: te.encode(info) },
    base,
    len * 8
  );
  return new Uint8Array(bits);
}

async function importAes(raw) {
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' };
const ECDSA_SIGN = { name: 'ECDSA', hash: 'SHA-256' };

function cloudTopic(name) {
  return `smartport-iot/v2/${sec.topicId}/${name}`;
}

function messageAad(kind) {
  return te.encode(`${PROTO}/${sec.topicId}/${kind}`);
}

async function sealMessage(aes, kind, obj, sign) {
  const body = JSON.stringify(obj);
  const inner = { b: body };
  if (sign) {
    const sig = await crypto.subtle.sign(ECDSA_SIGN, sec.privKey, te.encode(`${kind}\n${body}`));
    inner.g = b64urlEncode(new Uint8Array(sig));
  }
  const iv = randomBytes(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: messageAad(kind) }, aes, te.encode(JSON.stringify(inner)));
  return `${PROTO}.${b64urlEncode(concatBytes(iv, new Uint8Array(ct)))}`;
}

async function openMessage(aes, kind, payload, requireSig) {
  try {
    if (!aes || typeof payload !== 'string' || payload.length > MAX_PAYLOAD_BYTES || !payload.startsWith(`${PROTO}.`)) return null;
    const raw = b64urlDecode(payload.slice(PROTO.length + 1));
    if (raw.length < 12 + 16) return null;
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12), additionalData: messageAad(kind) }, aes, raw.slice(12));
    const inner = JSON.parse(td.decode(pt));
    if (!inner || typeof inner.b !== 'string') return null;
    if (requireSig) {
      if (typeof inner.g !== 'string') return null;
      const ok = await crypto.subtle.verify(ECDSA_SIGN, sec.pubKey, b64urlDecode(inner.g), te.encode(`${kind}\n${inner.b}`));
      if (!ok) return null;
    }
    const obj = JSON.parse(inner.b);
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : null;
  } catch (e) {
    return null;
  }
}

function resetReplayState() {
  sec.lastStateT = 0;
  sec.lastStateSid = '';
  sec.lastStateSeq = 0;
  sec.lastSlotsT = 0;
  sec.seenNonces.clear();
  sec.cmdTimes = [];
}

async function activateHarbor(cfg) {
  const { role, secret, pubRaw, privJwk } = cfg;
  if (!['owner', 'control', 'view'].includes(role)) throw new Error('role');
  if (!(secret instanceof Uint8Array) || secret.length !== SECRET_LEN) throw new Error('secret');
  if (!(pubRaw instanceof Uint8Array) || pubRaw.length !== PUBKEY_LEN || pubRaw[0] !== 4) throw new Error('pub');

  const controlSecret = role === 'view' ? null : secret;
  const viewSecret = role === 'view' ? secret : await hkdf(secret, 'view', SECRET_LEN);
  const pubKey = await crypto.subtle.importKey('raw', pubRaw, ECDSA, false, ['verify']);
  const privKey = role === 'owner' ? await crypto.subtle.importKey('jwk', privJwk, ECDSA, false, ['sign']) : null;
  const topicBytes = await hkdf(viewSecret, 'topic', 16);
  const viewAes = await importAes(await hkdf(viewSecret, 'enc-view', 32));
  const cmdAes = controlSecret ? await importAes(await hkdf(controlSecret, 'enc-cmd', 32)) : null;
  const fpBytes = new Uint8Array(await crypto.subtle.digest('SHA-256', pubRaw));
  const fpHex = Array.from(fpBytes.slice(0, 6), b => b.toString(16).padStart(2, '0')).join('').toUpperCase();

  Object.assign(sec, {
    role, controlSecret, viewSecret, pubRaw, pubKey, privKey, viewAes, cmdAes,
    topicId: Array.from(topicBytes, b => b.toString(16).padStart(2, '0')).join(''),
    fingerprint: fpHex.match(/.{4}/g).join('-'),
    allowRemote: role === 'owner' && localStorage.getItem(REMOTE_ALLOW_KEY) === 'on'
  });
  resetReplayState();
}

function clearHarborKeys() {
  Object.assign(sec, {
    role: null, controlSecret: null, viewSecret: null, pubRaw: null, pubKey: null, privKey: null,
    viewAes: null, cmdAes: null, topicId: '', fingerprint: '', allowRemote: false
  });
  resetReplayState();
}

function saveHarborConfig(cfg) {
  const data = { v: 2, role: cfg.role, secret: b64urlEncode(cfg.secret), pub: b64urlEncode(cfg.pubRaw) };
  if (cfg.role === 'owner') data.priv = cfg.privJwk;
  localStorage.setItem(HARBOR_KEY, JSON.stringify(data));
}

function readHarborConfig() {
  try {
    const data = JSON.parse(localStorage.getItem(HARBOR_KEY));
    if (!data || data.v !== 2) return null;
    const cfg = { role: data.role, secret: b64urlDecode(data.secret), pubRaw: b64urlDecode(data.pub) };
    if (data.role === 'owner') {
      if (!data.priv || typeof data.priv !== 'object' || data.priv.kty !== 'EC' || data.priv.crv !== 'P-256' || !data.priv.d) return null;
      cfg.privJwk = data.priv;
    }
    return cfg;
  } catch (e) {
    return null;
  }
}

function parsePairLink(text) {
  const m = PAIR_RE.exec(String(text || '').trim());
  if (!m) return null;
  try {
    const raw = b64urlDecode(m[2]);
    if (raw.length !== SECRET_LEN + PUBKEY_LEN) return null;
    return { role: m[1] === 'c' ? 'control' : 'view', secret: raw.slice(0, SECRET_LEN), pubRaw: raw.slice(SECRET_LEN) };
  } catch (e) {
    return null;
  }
}

function appBaseUrl() {
  return location.protocol === 'https:' ? location.origin + location.pathname.replace(/index\.html$/, '') : APP_URL;
}

function pairLink(kind) {
  const secret = kind === 'control' ? sec.controlSecret : sec.viewSecret;
  return `${appBaseUrl()}#sp=${kind === 'control' ? 'c' : 'v'}.${b64urlEncode(concatBytes(secret, sec.pubRaw))}`;
}

function isStation() {
  return sec.role === 'owner' && (!!state.serialPort || !!demo.timer);
}

function roleLabel() {
  return { owner: 'Ana İstasyon (sahip)', control: 'Kontrol yetkili', view: 'Yalnızca izleme' }[sec.role] || '';
}

async function cloudSend(msg) {
  if (sec.role === 'view') {
    showToast('Bu cihazın yalnızca izleme yetkisi var; komut gönderemez.', 'warn');
    return false;
  }
  if (!cloud.remoteAllowed) {
    showToast('Ana İstasyon uzaktan kontrole izin vermiyor.', 'warn');
    return false;
  }
  if (!cloud.client || !cloud.connected || !sec.cmdAes) {
    showToast('Bulut bağlantısı yok; komut gönderilemedi.', 'warn');
    return false;
  }
  try {
    const payload = await sealMessage(sec.cmdAes, 'cmd', { ...msg, n: randomId(12), t: Date.now() }, false);
    cloud.client.publish(cloudTopic('cmd'), payload);
    return true;
  } catch (e) {
    showToast('Komut şifrelenemedi; gönderilmedi.', 'danger');
    return false;
  }
}

function nextSeq() {
  sec.seq += 1;
  return sec.seq;
}

async function cloudPublishState(online) {
  if (!cloud.client || !cloud.connected || sec.role !== 'owner') return;
  const s = {
    distance: state.distance, temp: state.temp, hum: state.hum, ldr: state.ldr,
    fenerMode: state.fenerMode, fenerOn: state.fenerOn, servoAngle: state.servoAngle,
    buzzerMuted: state.buzzerMuted, incomingBoat: state.incomingBoat,
    entryApproved: state.entryApproved, assignedSlot: state.assignedSlot, dockResult: state.dockResult
  };
  const msg = {
    sid: sec.sessionId, seq: nextSeq(), t: Date.now(), online,
    source: state.serialPort ? 'arduino' : 'demo', remote: sec.allowRemote, s
  };
  const client = cloud.client;
  const payload = await sealMessage(sec.viewAes, 'state', msg, true);
  if (cloud.client === client && cloud.connected) client.publish(cloudTopic('state'), payload, { retain: true });
}

async function cloudPublishSlots() {
  if (!cloud.client || !cloud.connected || sec.role !== 'owner') return;
  const client = cloud.client;
  const payload = await sealMessage(sec.viewAes, 'slots', { sid: sec.sessionId, seq: nextSeq(), t: Date.now(), slots: state.slots }, true);
  if (cloud.client === client && cloud.connected) client.publish(cloudTopic('slots'), payload, { retain: true });
}

function clearRetained() {
  if (!cloud.client || !cloud.connected || !sec.topicId) return;
  ['state', 'slots'].forEach(name => cloud.client.publish(cloudTopic(name), '', { retain: true }));
}

function updateCloudUi() {
  const badge = document.getElementById('cloudBadge');
  const text = document.getElementById('cloudText');
  const box = document.getElementById('cloudStatusBox');
  const base = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border ';
  const idle = base + 'bg-slate-800 text-slate-400 border-slate-700';
  const fp = escapeHtml(sec.fingerprint);
  const role = escapeHtml(roleLabel());

  document.getElementById('harborOwnerPanel').classList.toggle('hidden', sec.role !== 'owner');
  document.getElementById('harborJoinPanel').classList.toggle('hidden', !!sec.role);
  document.getElementById('btnLeaveHarbor').classList.toggle('hidden', !sec.role);
  document.getElementById('allowRemoteToggle').checked = sec.allowRemote;

  if (!cryptoReady) {
    badge.className = idle;
    text.textContent = '☁️ Bulut: Kapalı';
    box.textContent = 'Güvenli bağlantı için sayfa HTTPS adresinden (GitHub Pages) açılmalıdır.';
  } else if (!sec.role) {
    badge.className = idle;
    text.textContent = '☁️ Bulut: Kapalı';
    box.textContent = 'Canlı takip kapalı. Ana İstasyonda güvenli liman oluşturun ya da size verilen bağlantıyı açın. Liman olmadan hiçbir veri buluta gönderilmez.';
  } else if (typeof mqtt === 'undefined') {
    badge.className = idle;
    text.textContent = '☁️ Bulut: Çevrimdışı';
    box.textContent = 'Bulut kütüphanesi yüklenemedi (internet bağlantısını kontrol edin).';
  } else if (!cloud.connected) {
    badge.className = idle;
    text.textContent = '☁️ Bulut: Bağlanıyor…';
    box.textContent = 'Bulut sunucusuna bağlanılıyor…';
  } else if (isStation()) {
    badge.className = base + 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40';
    text.textContent = '🔒 Yayında (Ana İstasyon)';
    box.innerHTML = `✅ Bu cihaz <strong class="text-white">Ana İstasyon</strong>. ${state.serialPort ? 'Arduino' : 'Demo'} verileri şifreli ve imzalı yayınlanıyor.<br />Kimlik: <span class="font-mono text-white">${fp}</span> • Uzaktan kontrol: <strong class="${sec.allowRemote ? 'text-rose-300' : 'text-emerald-300'}">${sec.allowRemote ? 'AÇIK' : 'KAPALI'}</strong>`;
  } else if (cloud.mirroring) {
    badge.className = base + 'bg-sky-500/20 text-sky-300 border-sky-400/40';
    text.textContent = '🔒 Canlı İzleniyor';
    const ctrl = sec.role === 'view'
      ? 'Bu cihaz yalnızca izleyebilir.'
      : (cloud.remoteAllowed ? 'Bariyer, fener, buzzer ve harita komutları uzaktan gönderilebilir.' : 'Ana İstasyon uzaktan kontrolü kapattı.');
    box.innerHTML = `📲 <strong class="text-white">${cloud.remoteSource === 'arduino' ? 'Arduino' : 'Demo'}</strong> Ana İstasyonu şifreli olarak canlı izleniyor.<br />Kimlik: <span class="font-mono text-white">${fp}</span> • Yetki: ${role}<br />${escapeHtml(ctrl)}`;
  } else {
    badge.className = base + 'bg-slate-800 text-slate-300 border-slate-600';
    text.textContent = '🔒 Bulut: Hazır';
    box.innerHTML = sec.role === 'owner'
      ? `Güvenli liman hazır (kimlik <span class="font-mono text-white">${fp}</span>). Arduino'yu bağlayın veya Otomatik Demo'yu başlatın; yayın otomatik başlar.`
      : `Ana İstasyon yayını bekleniyor (kimlik <span class="font-mono text-white">${fp}</span>, ${role}). Kimliğin Ana İstasyondakiyle aynı olduğunu kontrol edin.`;
  }
}

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && cloud.mirroring && document.visibilityState === 'visible' && !cloud.wakeLock) {
      cloud.wakeLock = await navigator.wakeLock.request('screen');
      cloud.wakeLock.addEventListener('release', () => { cloud.wakeLock = null; });
    }
  } catch (e) {}
}

function startMirroring() {
  cloud.mirroring = true;
  clearTimeout(autoApproveTimer);
  autoApproveTimer = null;
  stepSnapshot = null;
  setConnectionBadge();
  updateCloudUi();
  updateDemoButton();
  showToast('🔒 Ana İstasyona bağlanıldı, liman canlı izleniyor.', 'success');
  logEvent('system', `Canlı izleme başladı (kimlik ${sec.fingerprint})`);
  requestWakeLock();
}

function stopMirroring(reason, reset = true) {
  if (!cloud.mirroring) return;
  cloud.mirroring = false;
  cloud.remoteAllowed = false;
  if (cloud.wakeLock) {
    cloud.wakeLock.release().catch(() => {});
    cloud.wakeLock = null;
  }
  setConnectionBadge();
  updateCloudUi();
  updateDemoButton();
  if (reason) {
    showToast(reason, 'warn');
    logEvent('system', reason);
  }
  if (reset) resetFlow(false);
}

const BOAT_NAME_RE = /[^A-Z0-9ÇĞİÖŞÜ .\-_]/g;

function sanitizeBoatName(v) {
  return String(v || '').toUpperCase().replace(BOAT_NAME_RE, '').slice(0, 40);
}

function clampNum(v, min, max, fallback) {
  return typeof v === 'number' && isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
}

function applyRemoteState(s) {
  if (!s || typeof s !== 'object') return;
  const prevZone = zoneOf(state.distance);
  const prevActive = state.entryApproved || !!state.dockResult;
  const prevMuted = state.buzzerMuted;
  const prevDock = state.dockResult;

  state.distance = Math.round(clampNum(s.distance, 0, 600, state.distance));
  state.temp = clampNum(s.temp, -40, 85, state.temp);
  state.hum = Math.round(clampNum(s.hum, 0, 100, state.hum));
  state.ldr = Math.round(clampNum(s.ldr, 0, 100, state.ldr));
  state.servoAngle = Math.round(clampNum(s.servoAngle, 0, 90, state.servoAngle));
  if (['FA', 'F1', 'F0'].includes(s.fenerMode)) state.fenerMode = s.fenerMode;
  state.fenerOn = s.fenerOn === true;
  state.buzzerMuted = s.buzzerMuted === true;
  state.incomingBoat = sanitizeBoatName(s.incomingBoat) || 'TEKNE';
  state.entryApproved = s.entryApproved === true;
  state.assignedSlot = typeof s.assignedSlot === 'string' && /^[A-Z][1-5]$/.test(s.assignedSlot) ? s.assignedSlot : null;
  state.dockResult = ['docked', 'emergency'].includes(s.dockResult) ? s.dockResult : null;

  if (prevActive && !state.entryApproved && !state.dockResult) {
    Object.keys(lastStepNotifyAt).forEach(k => delete lastStepNotifyAt[k]);
  }
  document.getElementById('simDistance').value = Math.max(5, Math.min(45, state.distance));
  document.getElementById('boatNameInput').value = state.incomingBoat;
  updateFenerButtons();
  pushChartPoint();
  renderAll();
  if (zoneOf(state.distance) !== prevZone || prevMuted !== state.buzzerMuted || prevDock !== state.dockResult) updateBuzzerLoop();
}

function logRejected(reason) {
  const now = Date.now();
  if (now - sec.lastRejectLogAt < 60000) return;
  sec.lastRejectLogAt = now;
  logEvent('alarm', `Güvenlik: ${reason}`);
}

function acceptCommandFreshness(msg) {
  const now = Date.now();
  if (typeof msg.t !== 'number' || Math.abs(now - msg.t) > MSG_MAX_AGE_MS) return false;
  if (typeof msg.n !== 'string' || !/^[0-9a-f]{24}$/.test(msg.n) || sec.seenNonces.has(msg.n)) return false;
  sec.seenNonces.forEach((t, n) => { if (now - t > 2 * MSG_MAX_AGE_MS) sec.seenNonces.delete(n); });
  sec.seenNonces.set(msg.n, now);
  sec.cmdTimes = sec.cmdTimes.filter(t => now - t < CMD_RATE_WINDOW_MS);
  if (sec.cmdTimes.length >= CMD_RATE_LIMIT) return false;
  sec.cmdTimes.push(now);
  return true;
}

function applyRemoteAction(msg) {
  if (!REMOTE_ACTIONS.includes(msg.action)) return;
  if (msg.action === 'cmd' && (typeof msg.cmd !== 'string' || !REMOTE_CMD_RE.test(msg.cmd))) return;
  if (msg.action === 'slot' && (typeof msg.id !== 'string' || !/^[A-Z][1-5]$/.test(msg.id))) return;
  const label = { approve: 'giriş onayı', dock: 'bağlandı', emergency: 'acil müdahale', reset: 'akış sıfırlama', slot: `yer ${msg.id}`, cmd: msg.cmd }[msg.action];

  if (msg.action === 'cmd') {
    let cmd = msg.cmd;
    if (cmd[0] === 'F') {
      state.fenerMode = cmd;
      if (cmd === 'F1') state.fenerOn = true;
      if (cmd === 'F0') state.fenerOn = false;
      updateFenerButtons();
    } else if (cmd[0] === 'S') {
      state.buzzerMuted = cmd === 'S1';
      updateBuzzerLoop();
    } else {
      state.servoAngle = Math.max(0, Math.min(90, parseInt(cmd.slice(1), 10)));
      cmd = `A${state.servoAngle}`;
    }
    sendArduinoCommand(cmd);
    renderSensors();
  } else if (msg.action === 'approve') approveEntry(false);
  else if (msg.action === 'dock') completeDock();
  else if (msg.action === 'emergency') triggerEmergency();
  else if (msg.action === 'reset') resetFlow(false);
  else if (msg.action === 'slot') cycleSlot(msg.id);
  showToast(`📲 Telefondan komut: ${label}`, 'info');
  logEvent('command', `Telefondan uzaktan komut: ${label}`);
}

async function handleCloudMessage(topic, payload) {
  if (!sec.role || !payload) return;

  if (topic === cloudTopic('cmd')) {
    if (!isStation()) return;
    const msg = await openMessage(sec.cmdAes, 'cmd', payload, false);
    if (!msg) {
      logRejected('Doğrulanamayan komut paketi reddedildi.');
      return;
    }
    if (!acceptCommandFreshness(msg)) {
      logRejected('Eski, tekrarlanan ya da çok sık gelen komut reddedildi.');
      return;
    }
    if (!sec.allowRemote) {
      logRejected('Uzaktan kontrol kapalı olduğu için telefondan gelen komut yok sayıldı.');
      return;
    }
    applyRemoteAction(msg);
    return;
  }

  if (isStation()) return;

  if (topic === cloudTopic('state')) {
    const msg = await openMessage(sec.viewAes, 'state', payload, true);
    if (!msg || typeof msg.t !== 'number' || typeof msg.sid !== 'string' || typeof msg.seq !== 'number') return;
    if (msg.sid === sec.sessionId) return;
    if (msg.t < sec.lastStateT || (msg.sid === sec.lastStateSid && msg.seq <= sec.lastStateSeq)) return;
    sec.lastStateT = msg.t;
    sec.lastStateSid = msg.sid;
    sec.lastStateSeq = msg.seq;

    const fresh = msg.online === true && Math.abs(Date.now() - msg.t) < MSG_MAX_AGE_MS;
    if (!fresh) {
      if (cloud.mirroring) stopMirroring('Ana İstasyon yayını durdurdu.');
      return;
    }
    cloud.lastRemoteAt = Date.now();
    cloud.remoteSource = msg.source === 'arduino' ? 'arduino' : 'demo';
    cloud.remoteAllowed = msg.remote === true && sec.role !== 'view';
    if (!cloud.mirroring) startMirroring();
    applyRemoteState(msg.s);
  } else if (topic === cloudTopic('slots')) {
    const msg = await openMessage(sec.viewAes, 'slots', payload, true);
    if (!msg || typeof msg.t !== 'number' || msg.sid === sec.sessionId) return;
    if (msg.t <= sec.lastSlotsT || Math.abs(Date.now() - msg.t) > MSG_MAX_AGE_MS) return;
    const slots = normalizeSlots(msg.slots);
    if (!slots) return;
    sec.lastSlotsT = msg.t;
    state.slots = slots;
    saveSlots();
    renderMap();
  }
}

let pendingMessages = 0;
let messageChain = Promise.resolve();

function cloudDisconnect() {
  if (cloud.client) {
    const old = cloud.client;
    cloud.client = null;
    try { old.end(false); } catch (e) {}
  }
  cloud.connected = false;
}

function cloudConnect() {
  cloudDisconnect();
  if (!cryptoReady || !sec.role || typeof mqtt === 'undefined') {
    updateCloudUi();
    return;
  }
  const url = CLOUD_BROKERS[cloud.brokerIndex % CLOUD_BROKERS.length];
  const client = mqtt.connect(url, {
    clientId: `sp_${randomId(10)}`,
    clean: true,
    connectTimeout: 8000,
    reconnectPeriod: 4000,
    keepalive: 30
  });
  cloud.client = client;
  cloud.lastSlotsJson = '';
  cloud.lastSlotsAt = 0;
  updateCloudUi();

  let everConnected = false;
  const failover = setTimeout(() => {
    if (!everConnected && cloud.client === client) {
      cloud.brokerIndex++;
      cloudConnect();
    }
  }, 10000);

  client.on('connect', () => {
    everConnected = true;
    clearTimeout(failover);
    if (cloud.client !== client) return;
    cloud.connected = true;
    client.subscribe([cloudTopic('state'), cloudTopic('slots'), cloudTopic('cmd')]);
    updateCloudUi();
  });
  client.on('close', () => {
    if (cloud.client !== client) return;
    cloud.connected = false;
    updateCloudUi();
  });
  client.on('message', (topic, payload) => {
    if (cloud.client !== client || !payload || payload.length === 0 || payload.length > MAX_PAYLOAD_BYTES) return;
    if (pendingMessages >= MAX_PENDING_MESSAGES) return;
    pendingMessages++;
    const text = payload.toString();
    messageChain = messageChain
      .then(() => (cloud.client === client ? handleCloudMessage(topic, text) : null))
      .catch(() => {})
      .finally(() => { pendingMessages--; });
  });
}

let publishing = false;
setInterval(async () => {
  if (!cloud.connected || publishing) return;
  publishing = true;
  try {
    if (isStation()) {
      await cloudPublishState(true);
      const slotsJson = JSON.stringify(state.slots);
      const now = Date.now();
      if (slotsJson !== cloud.lastSlotsJson || now - cloud.lastSlotsAt >= SLOTS_REPUBLISH_MS) {
        cloud.lastSlotsJson = slotsJson;
        cloud.lastSlotsAt = now;
        await cloudPublishSlots();
      }
      cloud.wasStation = true;
    } else if (cloud.wasStation) {
      cloud.wasStation = false;
      await cloudPublishState(false);
    }
  } catch (e) {
  } finally {
    publishing = false;
  }
}, 500);

setInterval(() => {
  if (cloud.mirroring && Date.now() - cloud.lastRemoteAt > STATION_TIMEOUT_MS) {
    stopMirroring('Ana İstasyon bağlantısı kesildi.');
  }
  updateCloudUi();
}, 1500);

window.addEventListener('pagehide', () => {
  if (cloud.wasStation) cloudPublishState(false).catch(() => {});
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') requestWakeLock();
});

let pairLinkTimer = null;

function hidePairLink() {
  clearTimeout(pairLinkTimer);
  pairLinkTimer = null;
  document.getElementById('pairLinkBox').classList.add('hidden');
  document.getElementById('pairQrBox').textContent = '';
  document.getElementById('pairLinkBox').dataset.kind = '';
}

function showPairLink(kind) {
  if (sec.role !== 'owner') return;
  if (kind === 'control' && !confirm('Kontrol bağlantısı, sahibine (uzaktan kontrol açıkken) bariyeri açıp kapatma yetkisi verir. Yalnızca güvendiğiniz kişilerle paylaşın. Gösterilsin mi?')) return;
  const box = document.getElementById('pairLinkBox');
  const qrBox = document.getElementById('pairQrBox');
  document.getElementById('pairLinkTitle').textContent = kind === 'control' ? '🎛 Kontrol Bağlantısı (izleme + komut)' : '👁 İzleme Bağlantısı (yalnızca izleme)';
  box.dataset.kind = kind;
  qrBox.textContent = '';
  if (typeof qrcode !== 'undefined') {
    const qr = qrcode(0, 'M');
    qr.addData(pairLink(kind));
    qr.make();
    qrBox.innerHTML = qr.createSvgTag(4, 2);
  }
  box.classList.remove('hidden');
  clearTimeout(pairLinkTimer);
  pairLinkTimer = setTimeout(hidePairLink, PAIR_LINK_VISIBLE_MS);
}

async function createHarbor() {
  const kp = await crypto.subtle.generateKey(ECDSA, true, ['sign', 'verify']);
  const cfg = {
    role: 'owner',
    secret: randomBytes(SECRET_LEN),
    pubRaw: new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)),
    privJwk: await crypto.subtle.exportKey('jwk', kp.privateKey)
  };
  await activateHarbor(cfg);
  saveHarborConfig(cfg);
}

async function retireOwnedHarbor() {
  if (sec.role !== 'owner' || !cloud.connected) return;
  try { await cloudPublishState(false); } catch (e) {}
  clearRetained();
}

async function joinHarbor(cfg) {
  if (sec.role === 'owner' && !confirm('Bu cihaz şu an Ana İstasyon. Başka limana katılırsanız bu limanın anahtarları silinir ve verdiğiniz tüm bağlantılar geçersiz olur. Devam edilsin mi?')) return false;
  if (sec.role && sec.role !== 'owner' && !confirm('Bu cihaz zaten bir limana bağlı. Yeni bağlantıyla değiştirilsin mi?')) return false;
  await retireOwnedHarbor();
  stopMirroring('', true);
  await activateHarbor(cfg);
  saveHarborConfig(cfg);
  hidePairLink();
  cloudConnect();
  showToast(`🔒 Limana katıldınız (${roleLabel()}).`, 'success');
  logEvent('system', `Limana katılındı: ${roleLabel()}, kimlik ${sec.fingerprint}`);
  return true;
}

function consumePairLinkFromUrl() {
  const hasHash = /sp=/.test(location.hash);
  const hasLegacy = new URLSearchParams(location.search).has('liman');
  if (!hasHash && !hasLegacy) return null;
  const cfg = hasHash ? parsePairLink(location.hash) : null;
  // Anahtar adres çubuğunda, geçmişte ve ekran görüntülerinde kalmasın.
  history.replaceState(null, '', location.pathname);
  if (hasHash && !cfg) showToast('Liman bağlantısı geçersiz veya bozuk.', 'danger');
  return cfg;
}

document.getElementById('btnCreateHarbor').addEventListener('click', async () => {
  if (!cryptoReady) {
    showToast('Güvenli liman için sayfa HTTPS adresinden açılmalıdır.', 'warn');
    return;
  }
  try {
    await createHarbor();
    cloudConnect();
    showToast('🔐 Güvenli liman oluşturuldu. Bu cihaz Ana İstasyon.', 'success');
    logEvent('system', `Güvenli liman oluşturuldu (kimlik ${sec.fingerprint})`);
  } catch (e) {
    showToast('Liman anahtarları oluşturulamadı.', 'danger');
  }
});

document.getElementById('btnJoinHarbor').addEventListener('click', async () => {
  const input = document.getElementById('pairLinkInput');
  const cfg = parsePairLink(input.value);
  input.value = '';
  if (!cryptoReady) {
    showToast('Güvenli bağlantı için sayfa HTTPS adresinden açılmalıdır.', 'warn');
    return;
  }
  if (!cfg) {
    showToast('Geçersiz bağlantı. Ana İstasyondaki İzleme/Kontrol bağlantısını kopyalayın.', 'danger');
    return;
  }
  try {
    await joinHarbor(cfg);
  } catch (e) {
    showToast('Bağlantıdaki anahtarlar doğrulanamadı.', 'danger');
  }
});

document.getElementById('btnLeaveHarbor').addEventListener('click', async () => {
  const msg = sec.role === 'owner'
    ? 'Liman anahtarları bu cihazdan silinsin mi? Verdiğiniz tüm İzleme/Kontrol bağlantıları kalıcı olarak geçersiz olur.'
    : 'Bu cihaz limandan çıkarılsın mı? Tekrar katılmak için yeni bağlantı gerekir.';
  if (!confirm(msg)) return;
  await retireOwnedHarbor();
  stopMirroring('', true);
  cloud.wasStation = false;
  hidePairLink();
  cloudDisconnect();
  clearHarborKeys();
  try {
    localStorage.removeItem(HARBOR_KEY);
    localStorage.removeItem(REMOTE_ALLOW_KEY);
  } catch (e) {}
  updateCloudUi();
  showToast('Liman anahtarları bu cihazdan silindi.', 'info');
  logEvent('system', 'Liman anahtarları silindi');
});

document.getElementById('btnRotateKeys').addEventListener('click', async () => {
  if (sec.role !== 'owner') return;
  if (!confirm('Anahtarlar yenilensin mi? Daha önce paylaşılan TÜM bağlantılar anında geçersiz olur; telefonlara yeni bağlantı vermeniz gerekir.')) return;
  try {
    await retireOwnedHarbor();
    stopMirroring('', false);
    hidePairLink();
    sec.seq = 0;
    sec.sessionId = randomId(8);
    try { localStorage.removeItem(REMOTE_ALLOW_KEY); } catch (e) {}
    await createHarbor();
    cloudConnect();
    showToast('♻ Anahtarlar yenilendi, eski bağlantılar iptal edildi. Uzaktan kontrol kapatıldı.', 'success');
    logEvent('system', `Liman anahtarları yenilendi (yeni kimlik ${sec.fingerprint})`);
  } catch (e) {
    showToast('Anahtarlar yenilenemedi.', 'danger');
  }
});

document.getElementById('allowRemoteToggle').addEventListener('change', e => {
  if (sec.role !== 'owner') {
    e.target.checked = false;
    return;
  }
  if (e.target.checked && !confirm('Kontrol bağlantısına sahip telefonlar bariyeri, feneri, buzzer\'ı ve haritayı uzaktan değiştirebilecek. İzin verilsin mi?')) {
    e.target.checked = false;
    return;
  }
  sec.allowRemote = e.target.checked;
  try { localStorage.setItem(REMOTE_ALLOW_KEY, sec.allowRemote ? 'on' : 'off'); } catch (err) {}
  updateCloudUi();
  showToast(sec.allowRemote ? 'Uzaktan kontrol AÇIK.' : 'Uzaktan kontrol kapatıldı.', sec.allowRemote ? 'warn' : 'success');
  logEvent('system', sec.allowRemote ? 'Uzaktan kontrol izni açıldı' : 'Uzaktan kontrol izni kapatıldı');
});

document.getElementById('btnShowViewLink').addEventListener('click', () => showPairLink('view'));
document.getElementById('btnShowControlLink').addEventListener('click', () => showPairLink('control'));
document.getElementById('btnHidePairLink').addEventListener('click', hidePairLink);
document.getElementById('btnCopyPairLink').addEventListener('click', async () => {
  const kind = document.getElementById('pairLinkBox').dataset.kind;
  if (!kind || sec.role !== 'owner') return;
  try {
    await navigator.clipboard.writeText(pairLink(kind));
    showToast('Bağlantı kopyalandı. Yalnızca güvendiğiniz kişiyle paylaşın.', 'success');
  } catch (e) {
    showToast('Kopyalanamadı; QR kodu okutun.', 'warn');
  }
});

if ('serial' in navigator) {
  navigator.serial.addEventListener('disconnect', e => {
    if (state.serialPort && e.target === state.serialPort) showToast('Arduino USB kablosu çıkarıldı.', 'warn');
  });
}

async function initCloud() {
  if (!cryptoReady) {
    updateCloudUi();
    return;
  }
  const fromUrl = consumePairLinkFromUrl();
  const saved = readHarborConfig();
  if (saved) {
    try {
      await activateHarbor(saved);
    } catch (e) {
      try { localStorage.removeItem(HARBOR_KEY); } catch (err) {}
      clearHarborKeys();
    }
  }
  if (fromUrl) {
    const same = sec.role && sec.viewSecret && b64urlEncode(sec.pubRaw) === b64urlEncode(fromUrl.pubRaw) &&
      (fromUrl.role === 'view' ? b64urlEncode(sec.viewSecret) === b64urlEncode(fromUrl.secret) : sec.controlSecret && b64urlEncode(sec.controlSecret) === b64urlEncode(fromUrl.secret));
    if (!same) {
      try {
        if (await joinHarbor(fromUrl)) return;
      } catch (e) {
        showToast('Bağlantıdaki anahtarlar doğrulanamadı.', 'danger');
      }
    }
  }
  cloudConnect();
}

updateNotifyButton();
updateInstallButton();
updateAudioButton();
renderAppTab();
renderEventLog();
renderAll();
initCloud();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
