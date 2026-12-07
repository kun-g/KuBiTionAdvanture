import type { DomainEvent, GamePluginPort, PluginContext } from '@kubition/application';

export interface AudioManifestPort {
  resolveSoundUrl(event: DomainEvent): string | null;
  listReferencedAudioUrls(): readonly string[];
}

export interface AudioManifestConfig {
  readonly eventMap?: Partial<Record<DomainEvent['type'], string>>;
  readonly extraUrls?: readonly string[];
}

export function createAudioManifest(config: AudioManifestConfig = {}): AudioManifestPort {
  const eventMap = config.eventMap ?? {};
  const extraUrls = config.extraUrls ?? [];
  return {
    resolveSoundUrl(event: DomainEvent): string | null {
      return eventMap[event.type] ?? null;
    },
    listReferencedAudioUrls(): readonly string[] {
      const urls = new Set<string>();
      for (const u of Object.values(eventMap)) {
        if (u) urls.add(u);
      }
      for (const u of extraUrls) {
        if (u) urls.add(u);
      }
      return [...urls];
    },
  };
}

const TONE_MAP: Partial<Record<DomainEvent['type'], { freq: number; dur: number; wave: OscillatorType }>> = {
  ITEM_GAINED: { freq: 520, dur: 0.08, wave: 'triangle' },
  GROUND_LOOT_TAKEN: { freq: 560, dur: 0.08, wave: 'triangle' },
  BUILDING_CHANGED: { freq: 340, dur: 0.14, wave: 'square' },
  COMBAT_HIT: { freq: 180, dur: 0.09, wave: 'sawtooth' },
  COMBAT_STARTED: { freq: 240, dur: 0.16, wave: 'sawtooth' },
  ELITE_ENCOUNTERED: { freq: 150, dur: 0.28, wave: 'sawtooth' },
  SCENE_CHANGED: { freq: 410, dur: 0.07, wave: 'sine' },
  TRADE_EXECUTED: { freq: 620, dur: 0.1, wave: 'triangle' },
  PLAYER_DIED: { freq: 110, dur: 0.35, wave: 'sawtooth' },
};

export interface AudioPluginHandle {
  readonly plugin: GamePluginPort;
  setMuted(muted: boolean): void;
  isMuted(): boolean;
  playForEvent(event: DomainEvent): 'audio_file' | 'synth' | 'muted' | 'none';
}

export function createAudioPlugin(manifest?: AudioManifestPort): AudioPluginHandle {
  let muted = false;
  let audioCtx: AudioContext | null = null;
  let unsub: (() => void) | null = null;
  const audioCache = new Map<string, HTMLAudioElement>();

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

  function playForEvent(ev: DomainEvent): 'audio_file' | 'synth' | 'muted' | 'none' {
    if (muted) return 'muted';
    const url = manifest?.resolveSoundUrl(ev) ?? null;
    const tone = TONE_MAP[ev.type];

    if (url && typeof Audio !== 'undefined') {
      try {
        let el = audioCache.get(url);
        if (!el) {
          el = new Audio(url);
          el.volume = 0.5;
          audioCache.set(url, el);
        }
        el.currentTime = 0;
        const p = el.play();
        if (p && typeof p.catch === 'function') {
          p.catch(() => {
            if (tone) playTone(tone.freq, tone.dur, tone.wave);
          });
        }
        return 'audio_file';
      } catch {
        if (tone) {
          playTone(tone.freq, tone.dur, tone.wave);
          return 'synth';
        }
        return 'none';
      }
    }

    if (tone) {
      playTone(tone.freq, tone.dur, tone.wave);
      return 'synth';
    }
    return 'none';
  }

  const plugin: GamePluginPort = {
    id: 'audio',
    kind: 'audio',
    mount(ctx: PluginContext): void {
      unsub = ctx.subscribe((_, events) => {
        for (const ev of events) {
          const outcome = playForEvent(ev);
          if (outcome === 'audio_file' || outcome === 'synth') break;
        }
      });
    },
    unmount(): void {
      if (unsub) {
        unsub();
        unsub = null;
      }
      audioCache.clear();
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
    playForEvent,
  };
}
