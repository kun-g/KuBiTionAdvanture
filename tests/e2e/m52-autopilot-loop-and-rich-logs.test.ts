import { describe, expect, it } from 'vitest';
import { createGameEngine } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import {
  decideNextCommand,
  DEFAULT_AUTOPILOT_POLICY,
  formatAutopilotOutcome,
} from '@kubition/plugin-agent-autopilot';
import { formatEventLog } from '@kubition/plugin-renderer-2d';

describe('M52: Anti-Infinite-Sleep Autopilot, Rich Console Logs & Rich Main Survival Logs', () => {
  const catalog = createClassicCatalog();

  it('never falls back to SLEEP when healthy at camp, instead departs to gather (and sleeps only when stamina/vitals are low)', () => {
    const engine = createGameEngine({ catalog, seed: 5201 });
    const vmHealthy = engine.getViewModel();

    // At camp with 100% vitals: must NOT sleep! Should depart to an unlocked gathering place
    const outHealthy = decideNextCommand(vmHealthy, DEFAULT_AUTOPILOT_POLICY);
    expect(outHealthy.status).toBe('acted');
    expect(outHealthy.command?.type).not.toBe('SLEEP');
    expect(outHealthy.command?.type).toBe('TRAVEL_TO');
    expect(outHealthy.reason).toBe('travel_to_gather');

    // Formatted Agent console log must contain specific Chinese action & place name (no raw fallback_action)
    const logHealthy = formatAutopilotOutcome(outHealthy, vmHealthy);
    expect(logHealthy).toContain('前往');
    expect(logHealthy).toContain('外出采集');
    expect(logHealthy).not.toContain('fallback_action');

    // When stamina is low at camp (< 25%), it DOES sleep and formats clearly
    const lowPsVm = {
      ...vmHealthy,
      player: {
        ...vmHealthy.player,
        vitals: { ...vmHealthy.player.vitals, ps: 15 },
      },
    };
    const outSleep = decideNextCommand(lowPsVm, DEFAULT_AUTOPILOT_POLICY);
    expect(outSleep.status).toBe('acted');
    expect(outSleep.command).toEqual({ type: 'SLEEP', hours: 6 });
    const logSleep = formatAutopilotOutcome(outSleep, lowPsVm);
    expect(logSleep).toContain('睡觉 6h');
    expect(logSleep).toContain('体力不足');
  });

  it('formats rich main game logs for sleeping (hours + bed + vital deltas) and consuming food/drinks', () => {
    const engine = createGameEngine({ catalog, seed: 5202 });

    // Lower stamina/hp slightly so sleeping produces positive recovery deltas
    const state = engine.getState();
    engine.loadState({
      ...state,
      player: {
        ...state.player,
        vitals: { ...state.player.vitals, hp: 70, ps: 40, san: 70, full: 60, moist: 60 },
      },
    });

    const sleepRes = engine.dispatch({ type: 'SLEEP', hours: 6 });
    expect(sleepRes.ok).toBe(true);
    const sleepVitalEv = sleepRes.events.find((e) => e.type === 'VITALS_CHANGED' && e.reason === 'sleep');
    expect(sleepVitalEv).toBeDefined();

    const lookup = engine.getViewModel().nameLookup;
    const sleepLog = formatEventLog(sleepVitalEv!, lookup);
    expect(sleepLog).not.toBeNull();
    expect(sleepLog!.text).toContain('睡了 6 小时');
    expect(sleepLog!.text).toContain('体力 +');

    // Consume an item from bag and verify main log prints item name + recovery deltas
    const foodItem = engine.getViewModel().bag.items.find((i) => i.canUse);
    expect(foodItem).toBeDefined();
    const useRes = engine.dispatch({ type: 'USE_ITEM', itemId: foodItem!.itemId });
    expect(useRes.ok).toBe(true);
    const useVitalEv = useRes.events.find((e) => e.type === 'VITALS_CHANGED' && e.reason.startsWith('use:'));
    expect(useVitalEv).toBeDefined();
    const useLog = formatEventLog(useVitalEv!, engine.getViewModel().nameLookup);
    expect(useLog).not.toBeNull();
    expect(useLog!.text).toContain(`使用 ${foodItem!.name}`);
    expect(useLog!.text).toMatch(/\+\d/);

    // Shower VITALS_CHANGED formats clearly while time_decay stays silent
    const showerLog = formatEventLog(
      { type: 'VITALS_CHANGED', delta: { san: 25, ps: 15 }, reason: 'shower' },
      lookup
    );
    expect(showerLog?.text).toContain('淋浴舒缓');
    expect(showerLog?.text).toContain('精神 +25');
    expect(showerLog?.text).toContain('体力 +15');

    const decayLog = formatEventLog(
      { type: 'VITALS_CHANGED', delta: { full: -2, moist: -2 }, reason: 'time_decay' },
      lookup
    );
    expect(decayLog).toBeNull();
  });
});
