/* ================= 상수 ================= */
const GAME_SECONDS = 30;
const FRENZY_SECONDS = 5;
const COMBO_WINDOW_MS = 1500;
const WORDS = [
  '야근',
  '잔소리',
  '카드값',
  '회의',
  '알람',
  '월세',
  '대출',
  '설거지',
  '육아',
  '시댁',
  '상사',
  '민원',
  '마감',
  '회식',
  '빨래',
  '장보기',
  '병원비',
  '학원비',
  '눈치',
  '피곤',
  '월요일',
  '교통체증',
  '댓글',
  '잔고',
];
const RIM_COLORS = [
  '#2f6fed',
  '#ff4d6d',
  '#12b886',
  '#f59f00',
  '#9775fa',
  '#15aabf',
  '#e8590c',
];
const reducedMotion = window.matchMedia(
  '(prefers-reduced-motion: reduce)',
).matches;

/* ================= DOM ================= */
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const stage = document.getElementById('stage');
const scoreVal = document.getElementById('scoreVal');
const timeVal = document.getElementById('timeVal');
const timeBox = document.getElementById('timeBox');
const timeFill = document.getElementById('timeFill');
const comboVal = document.getElementById('comboVal');
const startOverlay = document.getElementById('startOverlay');
const endOverlay = document.getElementById('endOverlay');
const frenzyBanner = document.getElementById('frenzyBanner');
const soundBtn = document.getElementById('soundBtn');

/* ================= 상태 ================= */
let W = 0,
  H = 0,
  DPR = 1;
let state = 'ready'; // ready | playing | ending | ended
let score = 0,
  broken = 0,
  goldBroken = 0;
let combo = 0,
  maxCombo = 0,
  lastShatterAt = -99999;
let timeLeft = GAME_SECONDS;
let frenzy = false,
  frenzyShown = false;
let lastWholeSecond = GAME_SECONDS;
let bestScore = 0;
let endShowAt = 0;
let readyPlate = null; // 손에 든 접시
let nextPlateAt = 0; // 다음 접시가 손에 오는 시각
let throwQueue = []; // 빠르게 연타했을 때 대기 중인 던지기
let flying = []; // 날아가는 접시들
let shards = []; // 깨진 조각
let dusts = []; // 먼지
let cracks = []; // 벽 금
let floaters = []; // 떠오르는 점수 글자
let shake = 0;
let lastWord = '';
let drag = null; // 아래쪽에서 휙 던지기 드래그

/* 벽돌 색 흔들림 (미리 계산) */
const brickJitter = [];
for (let bi = 0; bi < 400; bi++) brickJitter.push(Math.random());

function now() {
  return performance.now();
}
function rand(a, b) {
  return a + Math.random() * (b - a);
}
function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

/* ================= 크기 ================= */
function resize() {
  let rect = stage.getBoundingClientRect();
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = Math.max(280, rect.width);
  H = Math.max(360, rect.height);
  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
}
window.addEventListener('resize', resize);
resize();

function counterTop() {
  return H - 66;
}
function launchPos() {
  return { x: W / 2, y: H - 92 };
}
function plateRadius(type) {
  const base = clamp(W * 0.115, 36, 52);
  return type === 'big' ? base * 1.32 : base;
}

/* ================= 소리 (WebAudio 합성) ================= */
let audioCtx = null,
  masterGain = null,
  muted = false;
function ensureAudio() {
  if (audioCtx) {
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  audioCtx = new AC();
  masterGain = audioCtx.createGain();
  masterGain.gain.value = 0.55;
  masterGain.connect(audioCtx.destination);
}
function noiseBuffer(dur) {
  let len = Math.max(1, Math.floor(audioCtx.sampleRate * dur));
  const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}
function playWhoosh() {
  if (!audioCtx || muted) return;
  let t = audioCtx.currentTime;
  let src = audioCtx.createBufferSource();
  src.buffer = noiseBuffer(0.22);
  const filter = audioCtx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = 1.4;
  filter.frequency.setValueAtTime(500, t);
  filter.frequency.exponentialRampToValueAtTime(2600, t + 0.16);
  let g = audioCtx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.16, t + 0.07);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
  src.connect(filter);
  filter.connect(g);
  g.connect(masterGain);
  src.start(t);
  src.stop(t + 0.24);
}
function playCrash(big) {
  if (!audioCtx || muted) return;
  let t = audioCtx.currentTime;
  const vol = big ? 0.5 : 0.36;
  /* 쨍그랑: 고역 노이즈 폭발 */
  let src = audioCtx.createBufferSource();
  src.buffer = noiseBuffer(0.4);
  const hp = audioCtx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 1800;
  let g = audioCtx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
  src.connect(hp);
  hp.connect(g);
  g.connect(masterGain);
  src.start(t);
  src.stop(t + 0.42);
  /* 도자기 울림 partials */
  const partials = big ? 9 : 6;
  for (let i = 0; i < partials; i++) {
    let osc = audioCtx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = rand(2400, 6800);
    const og = audioCtx.createGain();
    let start = t + Math.random() * 0.05;
    og.gain.setValueAtTime(0.0001, start);
    og.gain.exponentialRampToValueAtTime(rand(0.03, 0.09), start + 0.008);
    og.gain.exponentialRampToValueAtTime(0.0001, start + rand(0.18, 0.5));
    osc.connect(og);
    og.connect(masterGain);
    osc.start(start);
    osc.stop(start + 0.55);
  }
  /* 쿵 하는 저음 */
  const thud = audioCtx.createOscillator();
  thud.type = 'sine';
  thud.frequency.setValueAtTime(big ? 130 : 160, t);
  thud.frequency.exponentialRampToValueAtTime(60, t + 0.16);
  const tg = audioCtx.createGain();
  tg.gain.setValueAtTime(big ? 0.32 : 0.2, t);
  tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
  thud.connect(tg);
  tg.connect(masterGain);
  thud.start(t);
  thud.stop(t + 0.2);
}
function playGold() {
  if (!audioCtx || muted) return;
  let t = audioCtx.currentTime;
  [1318, 1760, 2349].forEach(function (freq, i) {
    let osc = audioCtx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = freq;
    let g = audioCtx.createGain();
    let start = t + i * 0.06;
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(0.12, start + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, start + 0.35);
    osc.connect(g);
    g.connect(masterGain);
    osc.start(start);
    osc.stop(start + 0.4);
  });
}
function playBeep(freq, dur, vol) {
  if (!audioCtx || muted) return;
  let t = audioCtx.currentTime;
  let osc = audioCtx.createOscillator();
  osc.type = 'square';
  osc.frequency.value = freq;
  let g = audioCtx.createGain();
  g.gain.setValueAtTime(vol || 0.05, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g);
  g.connect(masterGain);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}
soundBtn.addEventListener('click', function (e) {
  e.stopPropagation();
  muted = !muted;
  soundBtn.textContent = muted ? '🔇' : '🔊';
  soundBtn.setAttribute('aria-label', muted ? '소리 켜기' : '소리 끄기');
  if (!muted) ensureAudio();
});

/* ================= 접시 만들기 ================= */
function makePlate() {
  const roll = Math.random();
  const goldChance = frenzy ? 0.16 : 0.1;
  const type =
    roll < goldChance ? 'gold' : roll < goldChance + 0.12 ? 'big' : 'normal';
  let word = WORDS[Math.floor(Math.random() * WORDS.length)];
  if (word === lastWord) word = WORDS[(WORDS.indexOf(word) + 1) % WORDS.length];
  lastWord = word;
  return {
    type: type,
    word: word,
    rim: RIM_COLORS[Math.floor(Math.random() * RIM_COLORS.length)],
    bornAt: now(),
    points: type === 'gold' ? 30 : type === 'big' ? 20 : 10,
  };
}

/* ================= 던지기 ================= */
function throwTo(tx, ty) {
  if (state !== 'playing') return;
  tx = clamp(tx, 34, W - 34);
  ty = clamp(ty, 46, counterTop() - 26);
  if (readyPlate) {
    launch(readyPlate, tx, ty);
    readyPlate = null;
    nextPlateAt = now() + (frenzy ? 55 : 105);
  } else if (throwQueue.length < 4) {
    throwQueue.push({ x: tx, y: ty });
  }
}
function launch(plate, tx, ty) {
  const from = launchPos();
  const dist = Math.hypot(tx - from.x, ty - from.y);
  flying.push({
    plate: plate,
    x0: from.x,
    y0: from.y,
    x1: tx,
    y1: ty,
    start: now(),
    dur: clamp(150 + dist * 0.32, 190, 330),
    spin: rand(-1, 1) > 0 ? 1 : -1,
    r: plateRadius(plate.type),
  });
  playWhoosh();
}

/* ================= 깨지기 ================= */
function shatter(f) {
  const plate = f.plate;
  let t = now();
  combo = t - lastShatterAt <= COMBO_WINDOW_MS ? combo + 1 : 1;
  lastShatterAt = t;
  if (combo > maxCombo) maxCombo = combo;
  const bonus = combo >= 3 ? Math.min(combo, 15) : 0;
  const gained = (plate.points + bonus) * (frenzy ? 2 : 1);
  score += gained;
  broken++;
  if (plate.type === 'gold') goldBroken++;
  updateHud();
  const big = plate.type !== 'normal';
  playCrash(big);
  if (plate.type === 'gold') playGold();
  if (!reducedMotion) shake = Math.min(shake + (big ? 7 : 3.5), 10);

  /* 조각 */
  const count = reducedMotion ? 8 : big ? 26 : 17;
  for (let i = 0; i < count; i++) {
    const ang = Math.random() * Math.PI * 2;
    const spd = rand(60, big ? 420 : 320);
    shards.push({
      x: f.x1 + rand(-8, 8),
      y: f.y1 + rand(-8, 8),
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd - 120,
      size: rand(5, big ? 20 : 15),
      rot: Math.random() * Math.PI * 2,
      vr: rand(-14, 14),
      color:
        Math.random() < 0.35
          ? plate.rim
          : plate.type === 'gold'
            ? '#ffd43b'
            : '#fffdf6',
      gold: plate.type === 'gold',
      bornAt: t,
      life: rand(750, 1250),
      bounced: false,
    });
  }
  /* 먼지 */
  for (let d = 0; d < (reducedMotion ? 3 : 8); d++) {
    dusts.push({
      x: f.x1 + rand(-24, 24),
      y: f.y1 + rand(-18, 18),
      vx: rand(-30, 30),
      vy: rand(-46, -8),
      r: rand(7, 18),
      bornAt: t,
      life: rand(450, 800),
    });
  }
  /* 벽 금 */
  const lines = [];
  const crackCount = big ? 9 : 7;
  for (let c = 0; c < crackCount; c++) {
    const a = (c / crackCount) * Math.PI * 2 + rand(-0.3, 0.3);
    const pts = [{ x: 0, y: 0 }];
    let px = 0,
      py = 0,
      len = rand(26, big ? 74 : 54);
    const segs = 3;
    for (let s = 1; s <= segs; s++) {
      px += Math.cos(a + rand(-0.35, 0.35)) * (len / segs);
      py += Math.sin(a + rand(-0.35, 0.35)) * (len / segs);
      pts.push({ x: px, y: py });
    }
    lines.push(pts);
  }
  cracks.push({ x: f.x1, y: f.y1, lines: lines, bornAt: t, life: 2600 });
  if (cracks.length > 14) cracks.shift();

  /* 점수 글자 */
  floaters.push({
    x: f.x1,
    y: f.y1 - 14,
    text: '+' + gained,
    sub:
      plate.type === 'gold'
        ? '황금접시!'
        : combo >= 3
          ? combo + '콤보'
          : plate.word + ' 박살!',
    gold: plate.type === 'gold',
    bornAt: t,
    life: 950,
  });
}

/* ================= HUD ================= */
function updateHud() {
  scoreVal.textContent = score;
  comboVal.textContent = combo;
  comboVal.classList.toggle('combo-hot', combo >= 5);
}
function updateTimeHud() {
  const shown = Math.max(0, Math.ceil(timeLeft));
  timeVal.textContent = shown;
  timeFill.style.width = clamp((timeLeft / GAME_SECONDS) * 100, 0, 100) + '%';
  timeBox.classList.toggle(
    'danger',
    state === 'playing' && timeLeft <= FRENZY_SECONDS,
  );
}

/* ================= 게임 흐름 ================= */
function startGame() {
  ensureAudio();
  state = 'playing';
  score = 0;
  broken = 0;
  goldBroken = 0;
  combo = 0;
  maxCombo = 0;
  lastShatterAt = -99999;
  timeLeft = GAME_SECONDS;
  frenzy = false;
  frenzyShown = false;
  lastWholeSecond = GAME_SECONDS;
  flying = [];
  shards = [];
  dusts = [];
  cracks = [];
  floaters = [];
  throwQueue = [];
  drag = null;
  shake = 0;
  readyPlate = makePlate();
  startOverlay.hidden = true;
  endOverlay.hidden = true;
  updateHud();
  updateTimeHud();
  if (document.activeElement) document.activeElement.blur();
}
function finishGame() {
  state = 'ending';
  endShowAt = now() + 750;
  playBeep(880, 0.35, 0.06);
}
function showResult() {
  state = 'ended';
  if (score > bestScore) bestScore = score;
  document.getElementById('finalScore').textContent = score + '점';
  let grade;
  if (score >= 950) grade = '스트레스 완전 박살! 오늘은 푹 쉬세요';
  else if (score >= 700) grade = '쨍그랑 마스터, 벽이 먼저 지쳤어요';
  else if (score >= 480) grade = '스트레스 대부분 박살 냈어요';
  else if (score >= 280) grade = '스트레스 반쯤 박살, 속 시원하죠?';
  else grade = '워밍업 완료, 한 번 더 던져볼까요?';
  document.getElementById('finalGrade').textContent = grade;
  document.getElementById('statBroken').textContent = broken + '장';
  document.getElementById('statCombo').textContent = maxCombo;
  document.getElementById('statGold').textContent = goldBroken + '장';
  document.getElementById('bestLine').textContent =
    bestScore > score
      ? '이번 세션 최고 ' + bestScore + '점'
      : '이번 세션 최고 기록이에요!';
  endOverlay.hidden = false;
  document.getElementById('againBtn').focus();
}
document.getElementById('startBtn').addEventListener('click', startGame);
document.getElementById('againBtn').addEventListener('click', startGame);

/* ================= 입력 ================= */
function stagePos(e) {
  let rect = canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}
canvas.addEventListener('pointerdown', function (e) {
  if (state !== 'playing') return;
  e.preventDefault();
  ensureAudio();
  let p = stagePos(e);
  if (p.y > H * 0.72) {
    /* 아래쪽: 휙 던지기 드래그 시작 (탭이면 가운데로 던짐) */
    drag = {
      id: e.pointerId,
      x0: p.x,
      y0: p.y,
      x: p.x,
      y: p.y,
      t0: now(),
      thrown: false,
    };
  } else {
    throwTo(p.x, p.y);
  }
});
canvas.addEventListener('pointermove', function (e) {
  if (!drag || e.pointerId !== drag.id || drag.thrown) return;
  let p = stagePos(e);
  drag.x = p.x;
  drag.y = p.y;
  let dy = p.y - drag.y0;
  let dx = p.x - drag.x0;
  if (dy < -56) {
    drag.thrown = true;
    throwTo(p.x + dx * 1.4, p.y + dy * 1.9);
  }
});
function endDrag(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const wasThrown = drag.thrown;
  let p = stagePos(e);
  let dy = p.y - drag.y0;
  let dx = p.x - drag.x0;
  drag = null;
  if (wasThrown || state !== 'playing') return;
  if (dy < -22) {
    throwTo(p.x + dx * 1.4, p.y + dy * 2.2);
  } else {
    /* 아래쪽 탭: 벽 가운데쯤으로 던지기 */
    throwTo(W / 2 + rand(-W * 0.18, W * 0.18), H * rand(0.3, 0.48));
  }
}
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', function (e) {
  if (drag && e.pointerId === drag.id) drag = null;
});
canvas.addEventListener('contextmenu', function (e) {
  e.preventDefault();
});
window.addEventListener('keydown', function (e) {
  if (e.code === 'Space' || e.code === 'Enter') {
    if (state === 'playing') {
      e.preventDefault();
      ensureAudio();
      throwTo(W / 2 + rand(-W * 0.22, W * 0.22), H * rand(0.26, 0.5));
    }
  }
});

/* ================= 그리기 ================= */
function drawWall(t) {
  /* 벽 바탕 */
  let grad = ctx.createLinearGradient(0, 0, 0, counterTop());
  if (frenzy) {
    grad.addColorStop(0, '#3d1626');
    grad.addColorStop(1, '#2a1220');
  } else {
    grad.addColorStop(0, '#33262e');
    grad.addColorStop(1, '#241b22');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, counterTop());

  /* 벽돌 */
  const bh = 34,
    bw = 86;
  const rows = Math.ceil(counterTop() / bh);
  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (bw / 2);
    for (let c = -1; c < Math.ceil(W / bw) + 1; c++) {
      const jitter = brickJitter[(r * 17 + c + 40) % brickJitter.length];
      const light = 15 + jitter * 7 + (frenzy ? 3 : 0);
      ctx.fillStyle = 'hsl(' + (frenzy ? 340 : 330) + ', 18%, ' + light + '%)';
      ctx.fillRect(c * bw + offset + 2, r * bh + 2, bw - 4, bh - 4);
    }
  }
  /* 스포트라이트 */
  const spot = ctx.createRadialGradient(
    W / 2,
    H * 0.34,
    40,
    W / 2,
    H * 0.34,
    Math.max(W, H) * 0.75,
  );
  spot.addColorStop(
    0,
    frenzy ? 'rgba(255,90,90,0.20)' : 'rgba(255,214,165,0.17)',
  );
  spot.addColorStop(1, 'rgba(0,0,0,0.34)');
  ctx.fillStyle = spot;
  ctx.fillRect(0, 0, W, counterTop());

  /* 네온 간판 */
  const flicker = Math.sin(t * 0.02) > 0.985 ? 0.35 : 1;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.font = "26px 'Black Han Sans', sans-serif";
  ctx.shadowColor = frenzy ? '#ff2e4d' : '#ff5d8f';
  ctx.shadowBlur = 18;
  ctx.fillStyle = frenzy
    ? 'rgba(255,120,140,' + 0.95 * flicker + ')'
    : 'rgba(255,170,200,' + 0.9 * flicker + ')';
  ctx.fillText(frenzy ? '폭주 모드' : '버티는 하루', W / 2, 40);
  ctx.restore();
}

function drawCounter(t) {
  const top = counterTop();
  /* 상판 */
  let grad = ctx.createLinearGradient(0, top, 0, H);
  grad.addColorStop(0, '#7a4a2b');
  grad.addColorStop(0.16, '#96603a');
  grad.addColorStop(0.2, '#6b3f24');
  grad.addColorStop(1, '#4a2a17');
  ctx.fillStyle = grad;
  ctx.fillRect(0, top, W, H - top);
  ctx.fillStyle = 'rgba(255,220,180,0.25)';
  ctx.fillRect(0, top, W, 3);
  /* 널빤지 선 */
  ctx.strokeStyle = 'rgba(0,0,0,0.28)';
  ctx.lineWidth = 2;
  for (let x = 70; x < W; x += 92) {
    ctx.beginPath();
    ctx.moveTo(x, top + 12);
    ctx.lineTo(x, H);
    ctx.stroke();
  }
  /* 쌓인 접시 더미 (왼쪽) */
  const stackX = clamp(W * 0.14, 52, 92);
  for (let i = 0; i < 5; i++) {
    const sy = top - 4 - i * 7;
    ctx.beginPath();
    ctx.ellipse(stackX, sy, 40, 9, 0, 0, Math.PI * 2);
    ctx.fillStyle = i % 2 ? '#f3ead9' : '#fffdf6';
    ctx.fill();
    ctx.strokeStyle = RIM_COLORS[i % RIM_COLORS.length];
    ctx.lineWidth = 2.4;
    ctx.stroke();
  }
  /* 무한 리필 문구 */
  ctx.save();
  ctx.textAlign = 'right';
  ctx.font = "700 13px 'Noto Sans KR', sans-serif";
  ctx.fillStyle = 'rgba(255,238,214,0.75)';
  ctx.fillText('접시 무한 리필', W - 16, top + 26);
  ctx.restore();

  /* 깨진 조각 더미: 깬 만큼 쌓임 */
  if (broken > 0) {
    const pile = Math.min(broken, 40);
    for (let p = 0; p < pile; p++) {
      const seed = brickJitter[(p * 31) % brickJitter.length];
      const seed2 = brickJitter[(p * 57 + 9) % brickJitter.length];
      let px = W / 2 + (seed - 0.5) * W * 0.72;
      let py = top - 2 - seed2 * Math.min(16, broken * 0.5);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(seed * Math.PI);
      ctx.fillStyle = p % 4 === 0 ? '#ffd9e2' : '#f7f0e2';
      ctx.beginPath();
      ctx.moveTo(-6, 3);
      ctx.lineTo(5, 2);
      ctx.lineTo(0, -5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }
}

function drawPlate(x, y, r, plate, rot, squash, alpha) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot || 0);
  ctx.scale(squash == null ? 1 : squash, 1);
  ctx.globalAlpha = alpha == null ? 1 : alpha;
  const gold = plate.type === 'gold';
  /* 그림자 */
  ctx.beginPath();
  ctx.arc(3, 5, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fill();
  /* 몸통 */
  const body = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.15, 0, 0, r);
  if (gold) {
    body.addColorStop(0, '#fff3bf');
    body.addColorStop(0.55, '#ffd43b');
    body.addColorStop(1, '#e8a10c');
  } else {
    body.addColorStop(0, '#ffffff');
    body.addColorStop(0.7, '#fdf6ea');
    body.addColorStop(1, '#e9dcc6');
  }
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = body;
  ctx.fill();
  /* 테두리 링 */
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.82, 0, Math.PI * 2);
  ctx.strokeStyle = gold ? '#b97a06' : plate.rim;
  ctx.lineWidth = Math.max(3, r * 0.11);
  ctx.stroke();
  /* 안쪽 원 */
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.58, 0, Math.PI * 2);
  ctx.fillStyle = gold ? 'rgba(255,248,220,0.65)' : 'rgba(250,242,226,0.9)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(160,130,95,0.35)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  /* 광택 */
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.92, Math.PI * 1.08, Math.PI * 1.42);
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = Math.max(2.4, r * 0.07);
  ctx.lineCap = 'round';
  ctx.stroke();
  /* 단어 */
  const fontSize = plate.word.length >= 4 ? r * 0.34 : r * 0.44;
  ctx.font = fontSize + "px 'Black Han Sans', 'Noto Sans KR', sans-serif";
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = gold ? '#7a4d00' : '#33261a';
  ctx.fillText(plate.word, 0, 2);
  ctx.restore();
}

function drawCracks(t) {
  cracks = cracks.filter(function (c) {
    return t - c.bornAt < c.life;
  });
  cracks.forEach(function (c) {
    let age = (t - c.bornAt) / c.life;
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.strokeStyle = 'rgba(255,240,225,' + 0.55 * (1 - age) + ')';
    ctx.lineWidth = 1.7;
    c.lines.forEach(function (pts) {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
    });
    ctx.restore();
  });
}

function drawParticles(t, dt) {
  /* 먼지 */
  dusts = dusts.filter(function (d) {
    return t - d.bornAt < d.life;
  });
  dusts.forEach(function (d) {
    let age = (t - d.bornAt) / d.life;
    d.x += d.vx * dt;
    d.y += d.vy * dt;
    ctx.beginPath();
    ctx.arc(d.x, d.y, d.r * (0.6 + age), 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(240,225,205,' + 0.28 * (1 - age) + ')';
    ctx.fill();
  });
  /* 조각 */
  const floor = counterTop() - 3;
  shards = shards.filter(function (s) {
    return t - s.bornAt < s.life;
  });
  shards.forEach(function (s) {
    let age = (t - s.bornAt) / s.life;
    s.vy += 1500 * dt;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.rot += s.vr * dt;
    if (s.y > floor && s.vy > 0) {
      s.y = floor;
      if (!s.bounced && Math.abs(s.vy) > 160) {
        s.vy = -s.vy * 0.32;
        s.vx *= 0.6;
        s.bounced = true;
      } else {
        s.vy = 0;
        s.vx *= 0.8;
        s.vr *= 0.6;
      }
    }
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.rotate(s.rot);
    ctx.globalAlpha = age > 0.65 ? 1 - (age - 0.65) / 0.35 : 1;
    ctx.fillStyle = s.color;
    ctx.beginPath();
    ctx.moveTo(-s.size * 0.6, s.size * 0.4);
    ctx.lineTo(s.size * 0.55, s.size * 0.3);
    ctx.lineTo(s.size * 0.1, -s.size * 0.65);
    ctx.closePath();
    ctx.fill();
    if (s.gold) {
      ctx.strokeStyle = 'rgba(185,122,6,0.7)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
  });
  /* 점수 글자 */
  floaters = floaters.filter(function (f) {
    return t - f.bornAt < f.life;
  });
  floaters.forEach(function (f) {
    let age = (t - f.bornAt) / f.life;
    let y = f.y - age * 54;
    const scale =
      age < 0.16
        ? 0.6 + (age / 0.16) * 0.55
        : 1.15 - Math.max(0, age - 0.16) * 0.18;
    ctx.save();
    ctx.translate(f.x, y);
    ctx.scale(scale, scale);
    ctx.globalAlpha = age > 0.7 ? 1 - (age - 0.7) / 0.3 : 1;
    ctx.textAlign = 'center';
    ctx.font = "30px 'Black Han Sans', sans-serif";
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(40,16,24,0.75)';
    ctx.strokeText(f.text, 0, 0);
    ctx.fillStyle = f.gold ? '#ffd43b' : '#ffffff';
    ctx.fillText(f.text, 0, 0);
    ctx.font = "700 14px 'Noto Sans KR', sans-serif";
    ctx.lineWidth = 4;
    ctx.strokeText(f.sub, 0, 21);
    ctx.fillStyle = f.gold ? '#ffe89a' : '#ffd9e2';
    ctx.fillText(f.sub, 0, 21);
    ctx.restore();
  });
}

/* ================= 메인 루프 ================= */
let lastFrame = now();
function frame() {
  requestAnimationFrame(frame);
  let t = now();
  const dt = Math.min((t - lastFrame) / 1000, 0.05);
  lastFrame = t;

  /* 타이머 */
  if (state === 'playing') {
    timeLeft -= dt;
    const whole = Math.ceil(timeLeft);
    if (whole !== lastWholeSecond) {
      lastWholeSecond = whole;
      if (whole <= 3 && whole >= 1) playBeep(660, 0.12, 0.045);
    }
    if (!frenzy && timeLeft <= FRENZY_SECONDS && timeLeft > 0) {
      frenzy = true;
      if (!frenzyShown) {
        frenzyShown = true;
        frenzyBanner.classList.remove('show');
        void frenzyBanner.offsetWidth;
        frenzyBanner.classList.add('show');
        playBeep(1175, 0.22, 0.06);
        setTimeout(function () {
          playBeep(1568, 0.3, 0.06);
        }, 130);
      }
    }
    if (timeLeft <= 0) {
      timeLeft = 0;
      finishGame();
    }
    updateTimeHud();

    /* 콤보 만료 */
    if (combo > 0 && t - lastShatterAt > COMBO_WINDOW_MS) {
      combo = 0;
      updateHud();
    }
    /* 다음 접시 공급 + 연타 큐 처리 */
    if (!readyPlate && t >= nextPlateAt) {
      readyPlate = makePlate();
      if (throwQueue.length > 0) {
        const q = throwQueue.shift();
        launch(readyPlate, q.x, q.y);
        readyPlate = null;
        nextPlateAt = t + (frenzy ? 55 : 105);
      }
    }
  }
  if (state === 'ending' && t >= endShowAt) showResult();

  /* 날아가는 접시 */
  const stillFlying = [];
  flying.forEach(function (f) {
    if (t - f.start >= f.dur) shatter(f);
    else stillFlying.push(f);
  });
  flying = stillFlying;

  /* ---------- 그리기 ---------- */
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  if (shake > 0.2) {
    ctx.translate(rand(-shake, shake), rand(-shake, shake) * 0.7);
    shake *= Math.pow(0.0018, dt); /* 빠르게 감쇠 */
    if (shake < 0.2) shake = 0;
  }
  drawWall(t);
  drawCracks(t);
  drawCounter(t);

  /* 손에 든 접시 */
  if ((state === 'playing' || state === 'ready') && readyPlate) {
    const lp = launchPos();
    let px = lp.x,
      py = lp.y + Math.sin(t * 0.004) * 3;
    if (drag && !drag.thrown) {
      px = drag.x;
      py = Math.min(drag.y, lp.y + 10);
    }
    const pop = clamp((t - readyPlate.bornAt) / 160, 0, 1);
    const popScale =
      0.5 + 0.5 * (1 - Math.pow(1 - pop, 3)) + Math.sin(pop * Math.PI) * 0.08;
    let r = plateRadius(readyPlate.type) * popScale;
    if (readyPlate.type === 'gold') {
      ctx.save();
      ctx.beginPath();
      ctx.arc(px, py, r + 9 + Math.sin(t * 0.01) * 3, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,212,59,0.75)';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    }
    drawPlate(px, py, r, readyPlate, Math.sin(t * 0.002) * 0.05, 1, 1);
    if (state === 'playing' && broken === 0 && flying.length === 0) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = "900 16px 'Noto Sans KR', sans-serif";
      ctx.fillStyle =
        'rgba(255,244,224,' + (0.65 + Math.sin(t * 0.006) * 0.35) + ')';
      ctx.fillText(
        '벽을 눌러 던지세요!',
        W / 2,
        counterTop() - plateRadius('normal') * 2 - 26,
      );
      ctx.restore();
    }
  }

  /* 날아가는 접시들 */
  flying.forEach(function (f) {
    let p = clamp((t - f.start) / f.dur, 0, 1);
    const ease = 1 - Math.pow(1 - p, 1.6);
    let x = f.x0 + (f.x1 - f.x0) * ease;
    let y = f.y0 + (f.y1 - f.y0) * ease - Math.sin(p * Math.PI) * 26;
    let r = f.r * (1 - p * 0.3);
    const squash = 0.45 + 0.55 * Math.abs(Math.cos(p * Math.PI * 2.2));
    drawPlate(x, y, r, f.plate, f.spin * p * 2.4, squash, 1);
  });

  drawParticles(t, dt);
}

/* 시작 화면에서도 접시 하나 보여주기 */
readyPlate = makePlate();
updateHud();
updateTimeHud();
requestAnimationFrame(frame);
