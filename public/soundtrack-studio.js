// Browser Soundtrack Studio: 16-step Web Audio synthesizer + OfflineAudioContext WAV renderer

const SCALES = {
  pentatonic: [261.63, 293.66, 329.63, 392.0, 440.0, 523.25], // C major pentatonic
  lofi: [220.0, 261.63, 293.66, 329.63, 392.0, 440.0],       // A minor pentatonic
  ambient: [196.0, 246.94, 293.66, 369.99, 440.0, 587.33],   // G Lydian-ish
  cinematic: [174.61, 207.65, 261.63, 311.13, 349.23, 466.16] // F minor
};

const TRACK_LABELS = [
  'Melodi Tinggi',
  'Melodi Tengah',
  'Harmoni Pad',
  'Bas Dalam',
  'Hi-Hat',
  'Rentak Kick'
];

export function createInitialPattern() {
  return [
    [1,0,0,0, 0,0,1,0, 0,0,1,0, 0,0,0,0], // High melody
    [0,0,1,0, 0,0,0,0, 1,0,0,0, 0,1,0,0], // Mid melody
    [1,0,0,0, 0,0,0,0, 1,0,0,0, 0,0,0,0], // Pad
    [1,0,0,0, 0,0,1,0, 0,0,0,0, 1,0,0,0], // Bass
    [0,0,1,0, 0,0,1,0, 0,0,1,0, 0,0,1,1], // Hat
    [1,0,0,0, 0,0,0,0, 1,0,0,0, 0,0,1,0]  // Kick
  ];
}

export function createRandomHarmonyPattern() {
  const rows = Array.from({ length: 6 }, () => Array(16).fill(0));
  for (let step = 0; step < 16; step++) {
    rows[0][step] = Math.random() < 0.28 ? 1 : 0;
    rows[1][step] = Math.random() < 0.32 ? 1 : 0;
    rows[2][step] = step % 8 === 0 ? 1 : 0;
    rows[3][step] = step % 4 === 0 || Math.random() < 0.12 ? 1 : 0;
    rows[4][step] = step % 2 === 1 || Math.random() < 0.15 ? 1 : 0;
    rows[5][step] = step % 4 === 0 || (step === 10 && Math.random() < 0.5) ? 1 : 0;
  }
  return rows;
}

export function getTrackLabels() {
  return TRACK_LABELS;
}

function triggerTrackNote(ctx, destination, trackIdx, step, time, stepDuration, scaleName) {
  const scale = SCALES[scaleName] || SCALES.pentatonic;

  if (trackIdx === 5) {
    // Kick drum
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.14);
    gain.gain.setValueAtTime(0.55, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.18);
    osc.connect(gain).connect(destination);
    osc.start(time);
    osc.stop(time + 0.2);
    return;
  }

  if (trackIdx === 4) {
    // Filtered noise hi-hat
    const bufferSize = Math.floor(ctx.sampleRate * 0.05);
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 6500;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.16, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
    noise.connect(hp).connect(gain).connect(destination);
    noise.start(time);
    return;
  }

  if (trackIdx === 3) {
    // Warm bass
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    const freq = scale[step % 3] / 2;
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, time);
    filter.type = 'lowpass';
    filter.frequency.value = 420;
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(0.38, time + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, time + stepDuration * 1.8);
    osc.connect(filter).connect(gain).connect(destination);
    osc.start(time);
    osc.stop(time + stepDuration * 1.9);
    return;
  }

  if (trackIdx === 2) {
    // Pad chord (two detuned oscillators)
    const baseFreq = scale[(step >> 2) % 3];
    [baseFreq, baseFreq * 1.5].forEach((freq) => {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, time);
      filter.type = 'lowpass';
      filter.frequency.value = 950;
      const dur = stepDuration * 6;
      gain.gain.setValueAtTime(0.001, time);
      gain.gain.linearRampToValueAtTime(0.14, time + 0.15);
      gain.gain.exponentialRampToValueAtTime(0.001, time + dur);
      osc.connect(filter).connect(gain).connect(destination);
      osc.start(time);
      osc.stop(time + dur + 0.05);
    });
    return;
  }

  // Melody tracks (0 = high, 1 = mid)
  const noteIdx = (step * 3 + trackIdx * 2) % scale.length;
  const freq = trackIdx === 0 ? scale[noteIdx] * 1.5 : scale[noteIdx];
  const osc = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  osc.type = trackIdx === 0 ? 'sine' : 'triangle';
  osc.frequency.setValueAtTime(freq, time);
  filter.type = 'lowpass';
  filter.frequency.value = 2400;
  const dur = stepDuration * 1.45;
  gain.gain.setValueAtTime(0.001, time);
  gain.gain.linearRampToValueAtTime(trackIdx === 0 ? 0.22 : 0.2, time + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.001, time + dur);
  osc.connect(filter).connect(gain).connect(destination);
  osc.start(time);
  osc.stop(time + dur + 0.05);
}

export async function renderPatternToWav({ pattern, bpm, loops, scaleName }) {
  const sampleRate = 44100;
  const stepDuration = 60 / bpm / 4; // 16th note
  const totalSteps = 16 * loops;
  const totalSeconds = totalSteps * stepDuration + 0.8;
  const offline = new OfflineAudioContext(1, Math.ceil(sampleRate * totalSeconds), sampleRate);

  const master = offline.createGain();
  master.gain.value = 0.85;
  master.connect(offline.destination);

  for (let loop = 0; loop < loops; loop++) {
    for (let step = 0; step < 16; step++) {
      const globalStep = loop * 16 + step;
      const time = globalStep * stepDuration + 0.02;
      for (let trackIdx = 0; trackIdx < pattern.length; trackIdx++) {
        if (pattern[trackIdx][step]) {
          triggerTrackNote(offline, master, trackIdx, step, time, stepDuration, scaleName);
        }
      }
    }
  }

  const audioBuffer = await offline.startRendering();
  const wavBlob = encodeAudioBufferToWav(audioBuffer);
  return { blob: wavBlob, durationSeconds: Math.round(totalSeconds) };
}

export function previewPattern({ pattern, bpm, scaleName, onStep, onEnd }) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const ctx = new AudioCtx();
  const master = ctx.createGain();
  master.gain.value = 0.8;
  master.connect(ctx.destination);

  const stepDuration = 60 / bpm / 4;
  let step = 0;
  let stopped = false;

  const timer = setInterval(() => {
    if (stopped) return;
    if (step >= 32) {
      stop();
      onEnd?.();
      return;
    }
    const localStep = step % 16;
    onStep?.(localStep);
    const now = ctx.currentTime + 0.01;
    for (let trackIdx = 0; trackIdx < pattern.length; trackIdx++) {
      if (pattern[trackIdx][localStep]) {
        triggerTrackNote(ctx, master, trackIdx, localStep, now, stepDuration, scaleName);
      }
    }
    step++;
  }, stepDuration * 1000);

  function stop() {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    onStep?.(-1);
    ctx.close().catch(() => {});
  }

  return { stop };
}

function encodeAudioBufferToWav(buffer) {
  const channel = buffer.getChannelData(0);
  const sampleRate = buffer.sampleRate;
  const dataSize = channel.length * 2;
  const ab = new ArrayBuffer(44 + dataSize);
  const view = new DataView(ab);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < channel.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, channel[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([ab], { type: 'audio/wav' });
}
