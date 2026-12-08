import type {
  ImprovisedCombatEffectIntent,
  ImprovisedEventEffectIntent,
  ImprovisedModifier,
  ImprovisedOutcomePayload,
  ImprovisedPlausibility,
} from '@kubition/domain';
import type { GameViewModel } from '../view-model.js';

export interface ImprovisedTacticEvaluateRequest {
  readonly targetKind: 'combat' | 'event';
  readonly eventId?: string;
  readonly tactic: string;
  readonly wageredItems: Readonly<Record<string, number>>;
  readonly signal?: AbortSignal;
}

export interface ImprovisedDmVerdict {
  readonly plausibility: ImprovisedPlausibility;
  readonly modifiers: readonly ImprovisedModifier[];
  readonly successChancePct: number;
  readonly successNarrative: string;
  readonly failureNarrative: string;
  readonly combatIntent?: ImprovisedCombatEffectIntent;
  readonly eventIntent?: ImprovisedEventEffectIntent;
}

export interface ImprovisedTacticsPort {
  isEnabled(): boolean;
  subscribe?(listener: () => void): () => void;
  evaluateTactic(
    vm: GameViewModel,
    request: ImprovisedTacticEvaluateRequest
  ): Promise<ImprovisedOutcomePayload>;
}
