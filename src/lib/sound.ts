let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioContextClass) {
      audioCtx = new AudioContextClass();
    }
  }
  return audioCtx;
}

function playTone(freq: number, duration: number, type: OscillatorType = 'sine', gainVal = 0.08) {
  const ctx = getCtx();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    gain.gain.setValueAtTime(gainVal, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + duration);
  } catch {
    // Audio playback blocked or unavailable
  }
}

export function playMoveSound(enabled = true) {
  if (!enabled) return;
  playTone(280, 0.07, 'triangle', 0.09);
}

export function playCaptureSound(enabled = true) {
  if (!enabled) return;
  playTone(180, 0.11, 'sawtooth', 0.07);
}

export function playCheckSound(enabled = true) {
  if (!enabled) return;
  playTone(540, 0.14, 'triangle', 0.09);
}

export function playGameEndSound(enabled = true) {
  if (!enabled) return;
  playTone(440, 0.12, 'sine', 0.07);
  setTimeout(() => playTone(554, 0.18, 'sine', 0.07), 110);
}
