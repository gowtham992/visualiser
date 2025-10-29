const canvas = document.getElementById('visualiser');
const ctx = canvas.getContext('2d', { alpha: true });
const startButton = document.getElementById('start-btn');
const statusEl = document.getElementById('status');

let width = 0;
let height = 0;
let dpr = window.devicePixelRatio || 1;

let audioContext;
let analyser;
let bassAnalyser;
let tapAnalyser;
let timeDomainBuffer;
let bassFreqBuffer;
let tapFreqBuffer;
let audioReady = false;

const auroraLayers = [];
const flares = [];

let bassLevel = 0;
let bassPulse = 0;
let volumeLevel = 0;
let auroraBrightness = 0.35;
let tempoBpm = 100;
let tempoFactor = 1;
let lastBassValue = 0;
let lastBeatTime = 0;
const beatIntervals = [];

let smoothedTapEnergy = 0;
let lastTapTime = 0;

const backgroundGradientStops = [
  'rgba(5, 18, 40, 0.8)',
  'rgba(10, 24, 50, 0.9)',
  'rgba(2, 3, 15, 1)'
];

function resizeCanvas() {
  dpr = window.devicePixelRatio || 1;
  width = window.innerWidth;
  height = window.innerHeight;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.scale(dpr, dpr);
}

window.addEventListener('resize', resizeCanvas);
resizeCanvas();

function createAuroraLayers() {
  auroraLayers.length = 0;
  const layerCount = 4;
  for (let i = 0; i < layerCount; i += 1) {
    auroraLayers.push({
      baseY: 0.3 + i * 0.12,
      amplitude: 0.08 + Math.random() * 0.04,
      frequency: 1.4 + Math.random() * 1.2,
      speed: 0.4 + Math.random() * 0.4,
      offset: Math.random() * Math.PI * 2,
      hueShift: Math.random() * 40,
    });
  }
}

createAuroraLayers();

function createBackgroundGradient() {
  const gradient = ctx.createRadialGradient(
    width * 0.5,
    height * 0.1,
    Math.max(width, height) * 0.1,
    width * 0.5,
    height * 0.5,
    Math.max(width, height)
  );
  gradient.addColorStop(0, backgroundGradientStops[0]);
  gradient.addColorStop(0.45, backgroundGradientStops[1]);
  gradient.addColorStop(1, backgroundGradientStops[2]);
  return gradient;
}

let backgroundGradient = createBackgroundGradient();
window.addEventListener('resize', () => {
  backgroundGradient = createBackgroundGradient();
});

async function initialiseAudio() {
  if (audioReady) return;
  startButton.disabled = true;
  statusEl.textContent = 'Initialising audio context…';

  try {
    audioContext = new AudioContext();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
      video: false,
    });

    const source = audioContext.createMediaStreamSource(stream);

    analyser = audioContext.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.7;

    bassAnalyser = audioContext.createAnalyser();
    bassAnalyser.fftSize = 1024;
    bassAnalyser.smoothingTimeConstant = 0.6;

    tapAnalyser = audioContext.createAnalyser();
    tapAnalyser.fftSize = 1024;
    tapAnalyser.smoothingTimeConstant = 0.3;

    const bassFilter = audioContext.createBiquadFilter();
    bassFilter.type = 'lowpass';
    bassFilter.frequency.value = 160;
    bassFilter.Q.value = 1;

    const tapFilter = audioContext.createBiquadFilter();
    tapFilter.type = 'bandpass';
    tapFilter.frequency.value = 2200;
    tapFilter.Q.value = 1.5;

    source.connect(analyser);

    source.connect(bassFilter);
    bassFilter.connect(bassAnalyser);

    source.connect(tapFilter);
    tapFilter.connect(tapAnalyser);

    timeDomainBuffer = new Float32Array(analyser.fftSize);
    bassFreqBuffer = new Uint8Array(bassAnalyser.frequencyBinCount);
    tapFreqBuffer = new Uint8Array(tapAnalyser.frequencyBinCount);

    audioReady = true;
    statusEl.textContent = 'Listening… make some noise!';
    startButton.textContent = 'Visualiser Running';
  } catch (error) {
    console.error(error);
    statusEl.textContent = 'Microphone access denied or unavailable.';
    startButton.disabled = false;
  }
}

startButton.addEventListener('click', () => {
  initialiseAudio();
});

function updateAudioMetrics(now) {
  analyser.getFloatTimeDomainData(timeDomainBuffer);
  let sumSquares = 0;
  for (let i = 0; i < timeDomainBuffer.length; i += 1) {
    const sample = timeDomainBuffer[i];
    sumSquares += sample * sample;
  }
  const rms = Math.sqrt(sumSquares / timeDomainBuffer.length);
  volumeLevel = volumeLevel * 0.8 + rms * 0.2;

  bassAnalyser.getByteFrequencyData(bassFreqBuffer);
  let bassSum = 0;
  const bassBins = Math.max(8, Math.round(bassFreqBuffer.length * 0.25));
  for (let i = 0; i < bassBins; i += 1) {
    bassSum += bassFreqBuffer[i] / 255;
  }
  const bassAverage = bassSum / bassBins;
  bassLevel = bassLevel * 0.75 + bassAverage * 0.25;

  detectBeat(now, bassAverage);
  bassPulse = Math.max(bassPulse * 0.92, bassAverage * 1.2);

  tapAnalyser.getByteFrequencyData(tapFreqBuffer);
  let tapEnergy = 0;
  for (let i = 0; i < tapFreqBuffer.length; i += 1) {
    tapEnergy += tapFreqBuffer[i] / 255;
  }
  tapEnergy /= tapFreqBuffer.length;

  const energyDelta = tapEnergy - smoothedTapEnergy;
  smoothedTapEnergy = smoothedTapEnergy * 0.7 + tapEnergy * 0.3;

  const tapThreshold = 0.25;
  const deltaThreshold = 0.12;
  const nowMs = now * 1000;
  if (
    tapEnergy > tapThreshold &&
    energyDelta > deltaThreshold &&
    nowMs - lastTapTime > 140
  ) {
    spawnFlare();
    lastTapTime = nowMs;
  }

  auroraBrightness = auroraBrightness * 0.9 + Math.min(rms * 4, 1) * 0.1;
}

function detectBeat(now, bassAverage) {
  const beatThreshold = 0.55;
  const minBeatInterval = 0.25;
  if (
    bassAverage > beatThreshold &&
    lastBassValue <= beatThreshold &&
    now - lastBeatTime > minBeatInterval
  ) {
    if (lastBeatTime !== 0) {
      const interval = now - lastBeatTime;
      beatIntervals.push(interval);
      if (beatIntervals.length > 8) beatIntervals.shift();
      const avgInterval =
        beatIntervals.reduce((acc, value) => acc + value, 0) /
        beatIntervals.length;
      if (avgInterval > 0) {
        tempoBpm = Math.max(60, Math.min(180, 60 / avgInterval));
      }
    }
    lastBeatTime = now;
    bassPulse = 1.6;
  }
  lastBassValue = bassAverage;
  const targetTempoFactor = Math.min(2.2, Math.max(0.6, tempoBpm / 110));
  tempoFactor = tempoFactor * 0.9 + targetTempoFactor * 0.1;
}

function spawnFlare() {
  const size = 60 + Math.random() * 120;
  flares.push({
    x: Math.random() * width,
    y: Math.random() * height,
    life: 0,
    maxLife: 0.8 + Math.random() * 0.6,
    size,
  });
}

function updateFlares(delta) {
  for (let i = flares.length - 1; i >= 0; i -= 1) {
    const flare = flares[i];
    flare.life += delta;
    if (flare.life >= flare.maxLife) {
      flares.splice(i, 1);
    }
  }
}

function drawBackground() {
  ctx.fillStyle = backgroundGradient;
  ctx.fillRect(0, 0, width, height);
}

function drawAurora(delta) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const brightness = Math.min(1, auroraBrightness + volumeLevel * 2);
  const colorSets = [
    ['rgba(46, 248, 160, ALPHA)', 'rgba(83, 230, 255, ALPHA)', 'rgba(112, 97, 255, ALPHA)'],
    ['rgba(83, 230, 255, ALPHA)', 'rgba(112, 97, 255, ALPHA)', 'rgba(255, 95, 210, ALPHA)'],
  ];

  auroraLayers.forEach((layer, index) => {
    layer.offset += layer.speed * tempoFactor * delta;
    const gradient = ctx.createLinearGradient(0, 0, width, height);
    const palette = colorSets[index % colorSets.length];
    palette.forEach((color, i) => {
      const alpha = 0.12 + brightness * (0.18 + i * 0.05);
      gradient.addColorStop(i / (palette.length - 1), color.replace('ALPHA', alpha.toFixed(3)));
    });

    ctx.beginPath();
    const baseY = height * layer.baseY;
    ctx.moveTo(0, height);
    ctx.lineTo(0, baseY);

    const waveDetail = 80;
    for (let i = 0; i <= waveDetail; i += 1) {
      const progress = i / waveDetail;
      const x = progress * width;
      const wave = Math.sin(progress * Math.PI * layer.frequency + layer.offset) * layer.amplitude;
      const y = baseY + wave * height;
      ctx.lineTo(x, y);
    }

    ctx.lineTo(width, height);
    ctx.closePath();
    ctx.fillStyle = gradient;
    ctx.fill();
  });
  ctx.restore();
}

function drawEdgePulse() {
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  const intensity = Math.min(1.5, bassPulse);
  const glowStrength = 30 + intensity * 80;
  ctx.strokeStyle = `rgba(83, 230, 255, ${0.2 + intensity * 0.3})`;
  ctx.lineWidth = 6 + intensity * 6;
  ctx.shadowColor = `rgba(46, 248, 160, ${0.5 + intensity * 0.3})`;
  ctx.shadowBlur = glowStrength;
  ctx.strokeRect(20, 20, width - 40, height - 40);
  ctx.restore();
}

function drawFlares() {
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  flares.forEach((flare) => {
    const progress = flare.life / flare.maxLife;
    const alpha = Math.max(0, 1 - progress) * 0.75;
    const radius = flare.size * (0.8 + progress * 0.5);
    const gradient = ctx.createRadialGradient(
      flare.x,
      flare.y,
      0,
      flare.x,
      flare.y,
      radius
    );
    gradient.addColorStop(0, `rgba(255, 255, 255, ${alpha.toFixed(3)})`);
    gradient.addColorStop(0.4, `rgba(112, 97, 255, ${(alpha * 0.7).toFixed(3)})`);
    gradient.addColorStop(1, 'rgba(83, 230, 255, 0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(flare.x - radius, flare.y - radius, radius * 2, radius * 2);
  });
  ctx.restore();
}

function renderStatus() {
  if (!audioReady) return;
  const statusText = `Volume ${(volumeLevel * 120).toFixed(0)}  |  Bass ${(bassLevel * 100).toFixed(
    0
  )}  |  Tempo ${tempoBpm.toFixed(0)} BPM`;
  statusEl.textContent = statusText;
}

let lastFrameTime = performance.now() / 1000;
function animate() {
  const now = performance.now() / 1000;
  const delta = Math.min(0.1, now - lastFrameTime);
  lastFrameTime = now;

  if (audioReady) {
    updateAudioMetrics(now);
  }

  updateFlares(delta);

  drawBackground();
  drawAurora(delta);
  drawEdgePulse();
  drawFlares();
  renderStatus();

  requestAnimationFrame(animate);
}

animate();
