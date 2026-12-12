export * from './commands.js';
export * from './view-model.js';
export * from './engine.js';
export * from './autosave.js';
export * from './event-log.js';
export * from './ports/content-catalog.js';
export * from './ports/save-storage.js';
export * from './ports/plugin.js';
export * from './ports/improvised-tactics.js';
export {
  BOSS_IMPROVISED_MAX_DAMAGE_RATIO,
  MAX_IMPROVISED_SUCCESS_CHANCE_PCT,
  MAX_IMPROVISED_TACTIC_CHARS,
  MAX_IMPROVISED_WAGER_TYPES,
  type DomainEvent,
  type EquipSlot,
  type ImprovisedCombatEffectIntent,
  type ImprovisedEventEffectIntent,
  type ImprovisedModifier,
  type ImprovisedOutcomePayload,
  type ImprovisedPlausibility,
  type PlayerVitals,
  type ReincarnationRecord,
  type SceneId,
  type Season,
  type WorldMode,
  type WorldState,
} from '@kubition/domain';

export { t, translateErrorCode, getSeasonLabel, getResourceTierLabel, setLocale, getLocale, type Locale, type I18nKey } from './i18n.js';
