import type { DomainEvent, GamePluginPort, PluginContext } from '@kubition/application';

const TONE_MAP: Partial<Record<DomainEvent['type'], { freq: number; dur: number; wave: OscillatorType }>> = {
  ITEM_GAINED: { freq: 520, dur: 0.08, wave: 'triangle' },
  BUILDING_CHANGED: { freq: 340, dur: 0.14, wave: 'square' },
  COMBAT_HIT: { freq: 180, dur: 0.09, wave: 'sawtooth' },
  COMBAT_STARTED: { freq: 240, dur: 0.16, wave: 'sawtooth' },
  SCENE_CHANGED: { freq: 410, dur: 0.07, wave: 'sine' },
  PLAYER_DIED: { freq: 110, dur: 0.35, wave: 'sawtooth' },
};

export interface AudioPluginHandle {
  readonly plugin: GamePluginPort;
  setMuted(muted: boolean): void;
  isMuted(): boolean;
}

export function createAudioPlugin(): AudioPluginHandle {
  let muted = false;
  let audioCtx: AudioContext | null = null;
  let unsub: (() => void) | null = null;

  function playTone(freq: number, dur: number, wave: OscillatorType): void {
    if (muted || typeof window === 'undefined' || typeof window.AudioContext === 'undefined') return;
    try {
      if (!audioCtx) audioCtx = new window.AudioContext();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = wave;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + dur);
    } catch {
      // Ignore autoplay blocks prior to user gesture
    }
  }

  const plugin: GamePluginPort = {
    id: 'audio',
    kind: 'audio',
    mount(ctx: PluginContext): void {
      unsub = ctx.subscribe((_, events) => {
        for (const ev of events) {
          const cfg = TONE_MAP[ev.type];
          if (cfg) {
            playTone(cfg.freq, cfg.dur, cfg.wave);
            break;
          }
        }
      });
    },
    unmount(): void {
      if (unsub) {
        unsub();
        unsub = null;
      }
      if (audioCtx) {
        void audioCtx.close();
        audioCtx = null;
      }
    },
  };

  return {
    plugin,
    setMuted(next: boolean) { muted = next; },
    isMuted: () => muted,
  };
}
