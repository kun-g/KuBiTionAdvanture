import {
  getSeasonLabel,
  MAX_IMPROVISED_SUCCESS_CHANCE_PCT,
  MAX_IMPROVISED_TACTIC_CHARS,
  type GameViewModel,
  type ImprovisedCombatEffectIntent,
  type ImprovisedDmVerdict,
  type ImprovisedEventEffectIntent,
  type ImprovisedModifier,
  type ImprovisedOutcomePayload,
  type ImprovisedPlausibility,
  type ImprovisedTacticEvaluateRequest,
} from '@kubition/application';
import type { FetchLike } from './llm-client.js';

export interface ImprovisedDmLlmConfig {
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey?: string;
  readonly temperature?: number;
}

const VALID_PLAUSIBILITIES = new Set<ImprovisedPlausibility>([
  'brilliant',
  'reasonable',
  'stretch',
  'absurd',
]);

function normalizeChatCompletionsEndpoint(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (clean.endsWith('/chat/completions')) return clean;
  if (clean.endsWith('/v1')) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

export const IMPROVISED_DM_SYSTEM_PROMPT = `你是暗黑硬核生存游戏《超苦逼冒险者》的桌面跑团地下城主（AI DM）。
玩家正在尝试用背包里真实押注的 1–3 种道具 + 一句话战术（限 60 字）进行「临机破局」。
你必须严格依据道具的真实物理/炼金/战斗属性、当前季节/天气/昼夜环境、角色已习得技能以及敌人/奇遇特征进行冷峻客观裁决，严禁顺从嘴炮作弊：
1. 若所押道具与玩家声称的战术毫无物理关联（例如押注树枝声称炸毁巨龙、押注清水声称毒倒强盗），必须判定 plausibility 为 "absurd"，successChancePct 为 0。
2. 若道具特性、环境天时与战术高度契合（例如毒药混入酒水诱敌、火药爆破狭路、稀有药剂/食物化解 NPC 困境），拆解 1–4 项具体环境/道具/技能修正项 modifiers（bonusPct 可正可负），给出总胜率 successChancePct（0..95，封顶 95）。
3. 严禁虚构不存在的装备掉落；叙事保持冷峻暗黑生存风（成功/失败各一句 18–45 字中文描写）。
4. 只输出严格合法的 JSON 对象，不要附加任何 Markdown 解释文字。JSON Schema：
{
  "plausibility": "brilliant" | "reasonable" | "stretch" | "absurd",
  "modifiers": [{ "label": "道具/环境/技能因子简述", "bonusPct": 25 }],
  "successChancePct": 70,
  "successNarrative": "一句简练暗黑风成功描写",
  "failureNarrative": "一句简练暗黑风失败描写",
  "combatIntent": { "damageRatio": 0.6, "poisonTurns": 0, "escapeCombat": false, "failCounterRatio": 0.2 },
  "eventIntent": { "resolveEvent": true, "bonusVitals": { "san": 8 }, "failPenaltyVitals": { "hp": 5, "san": 6, "ps": 8 } }
}`;

export function buildImprovisedDmUserPrompt(
  vm: GameViewModel,
  request: ImprovisedTacticEvaluateRequest
): string {
  const seasonLabel = getSeasonLabel(vm.clock.season);
  const envLine = `${seasonLabel} · 第 ${vm.clock.day} 日 ${Math.floor(vm.clock.hour)}:00（${vm.clock.timeOfDayLabel}${vm.clock.isNight ? '/夜晚' : '/白天'}） · 天气：${vm.clock.weather.label} · 体感：${vm.clock.tempStatus.label} · 地点：${vm.scene.placeName}`;

  const wagerDescriptions = Object.entries(request.wageredItems)
    .filter(([, count]) => count > 0)
    .map(([itemId, count]) => {
      const bagItem = vm.bag.items.find((b) => b.itemId === itemId);
      const name = bagItem?.name ?? vm.nameLookup[itemId] ?? itemId;
      const cat = bagItem?.categoryLabel ? `[${bagItem.categoryLabel}]` : '';
      const pills = bagItem?.statPills?.length ? ` (${bagItem.statPills.map((p) => p.label).join(', ')})` : '';
      const desc = bagItem?.desc ? ` — ${bagItem.desc}` : '';
      return `- ${name} ×${count} ${cat}${pills}${desc}`;
    })
    .join('\n');

  const learnedSkills = vm.skills
    .filter((s) => s.level > 0)
    .map((s) => `${s.name} Lv.${s.level}`)
    .join('、') || '尚无专精技能';

  const vitalsLine = `生命 ${Math.round(vm.player.vitals.hp)}/${Math.round(vm.player.maxVitals.hp)} · 体力 ${Math.round(vm.player.vitals.ps)}/${Math.round(vm.player.maxVitals.ps)} · 精神 ${Math.round(vm.player.vitals.san)}/${Math.round(vm.player.maxVitals.san)}`;

  let targetBlock: string;
  if (request.targetKind === 'combat') {
    const b = vm.battle;
    targetBlock = b
      ? `【当前战斗目标】${b.monsterName ?? '未知敌人'}（HP ${Math.round(b.monsterHp)}/${Math.round(b.monsterMaxHp)}，攻击力 ${b.monsterDamage}，射程 ${b.monsterRange ?? 10}m${b.isBoss ? '，深渊魔王 Boss' : b.isElite ? '，精英强敌' : ''}）`
      : '【当前战斗目标】遭遇战敌人';
  } else {
    const ev = vm.events.find((e) => e.eventId === request.eventId);
    const wantStr = ev?.want?.length
      ? ev.want.map((w) => `${w.name} ×${w.need}`).join('、')
      : '无固定索取物';
    const dialogStr = ev?.d1?.length ? ev.d1.join(' ') : ev?.desc ?? '';
    targetBlock = `【当前奇遇事件】${ev?.name ?? request.eventId ?? '未知奇遇'}\n描述/对话：${dialogStr}\n原版常规索取：${wantStr}`;
  }

  const cleanTactic = request.tactic.trim().slice(0, MAX_IMPROVISED_TACTIC_CHARS);

  return [
    `【环境与时辰】${envLine}`,
    `【冒险者状态】${vitalsLine} · 已学技能：${learnedSkills}`,
    targetBlock,
    `【真实押注筹码（检定触发即从背包扣除）】\n${wagerDescriptions || '- 无'}`,
    `【玩家一句话战术】"${cleanTactic}"`,
  ].join('\n\n');
}

function extractFirstJsonObject(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

export function parseImprovisedDmVerdict(rawText: string): ImprovisedDmVerdict {
  const jsonText = extractFirstJsonObject(rawText);
  const parsed = JSON.parse(jsonText) as Record<string, unknown>;

  const rawPlaus = String(parsed.plausibility ?? 'stretch') as ImprovisedPlausibility;
  const plausibility: ImprovisedPlausibility = VALID_PLAUSIBILITIES.has(rawPlaus)
    ? rawPlaus
    : 'stretch';

  const modifiers: ImprovisedModifier[] = Array.isArray(parsed.modifiers)
    ? parsed.modifiers
        .slice(0, 6)
        .map((m) => {
          const item = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
          return {
            label: String(item.label ?? '').trim().slice(0, 48),
            bonusPct: Math.max(-95, Math.min(95, Math.round(Number(item.bonusPct) || 0))),
          };
        })
        .filter((m) => m.label.length > 0)
    : [];

  const rawPct = Number(parsed.successChancePct);
  const fallbackPct =
    plausibility === 'absurd'
      ? 0
      : plausibility === 'brilliant'
        ? 82
        : plausibility === 'reasonable'
          ? 65
          : 35;
  const successChancePct =
    plausibility === 'absurd'
      ? 0
      : Math.max(
          0,
          Math.min(
            MAX_IMPROVISED_SUCCESS_CHANCE_PCT,
            Number.isFinite(rawPct) ? Math.round(rawPct) : fallbackPct
          )
        );

  const successNarrative =
    String(parsed.successNarrative ?? '').trim().slice(0, 120) ||
    '奇策精准命中要害，荒野中的赌注换来了生机。';
  const failureNarrative =
    String(parsed.failureNarrative ?? '').trim().slice(0, 120) ||
    '仓促的算计当场败露，押上的物资化作泡影。';

  let combatIntent: ImprovisedCombatEffectIntent | undefined;
  if (parsed.combatIntent && typeof parsed.combatIntent === 'object') {
    const ci = parsed.combatIntent as Record<string, unknown>;
    combatIntent = {
      ...(typeof ci.damageRatio === 'number' && Number.isFinite(ci.damageRatio)
        ? { damageRatio: ci.damageRatio }
        : {}),
      ...(typeof ci.poisonTurns === 'number' && Number.isFinite(ci.poisonTurns)
        ? { poisonTurns: Math.max(0, Math.min(4, Math.round(ci.poisonTurns))) }
        : {}),
      ...(typeof ci.escapeCombat === 'boolean' ? { escapeCombat: ci.escapeCombat } : {}),
      ...(typeof ci.failCounterRatio === 'number' && Number.isFinite(ci.failCounterRatio)
        ? { failCounterRatio: ci.failCounterRatio }
        : {}),
    };
  }

  let eventIntent: ImprovisedEventEffectIntent | undefined;
  if (parsed.eventIntent && typeof parsed.eventIntent === 'object') {
    const ei = parsed.eventIntent as Record<string, unknown>;
    const bv =
      ei.bonusVitals && typeof ei.bonusVitals === 'object'
        ? (ei.bonusVitals as Record<string, number>)
        : undefined;
    const fp =
      ei.failPenaltyVitals && typeof ei.failPenaltyVitals === 'object'
        ? (ei.failPenaltyVitals as Record<string, number>)
        : undefined;
    eventIntent = {
      ...(typeof ei.resolveEvent === 'boolean' ? { resolveEvent: ei.resolveEvent } : {}),
      ...(bv ? { bonusVitals: bv } : {}),
      ...(fp ? { failPenaltyVitals: fp } : {}),
    };
  }

  return {
    plausibility,
    modifiers,
    successChancePct,
    successNarrative,
    failureNarrative,
    ...(combatIntent ? { combatIntent } : {}),
    ...(eventIntent ? { eventIntent } : {}),
  };
}

export async function evaluateImprovisedTacticWithLlm(options: {
  readonly vm: GameViewModel;
  readonly request: ImprovisedTacticEvaluateRequest;
  readonly llmConfig: ImprovisedDmLlmConfig;
  readonly fetchFn?: FetchLike;
}): Promise<ImprovisedOutcomePayload> {
  const { vm, request, llmConfig } = options;
  if (!llmConfig.baseUrl.trim() || !llmConfig.model.trim()) {
    throw new Error('请先在顶部「🤖 Agent」控制台中配置 LLM Base URL 与 Model');
  }

  const endpoint = normalizeChatCompletionsEndpoint(llmConfig.baseUrl);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (llmConfig.apiKey && llmConfig.apiKey.trim()) {
    headers.Authorization = `Bearer ${llmConfig.apiKey.trim()}`;
  }

  const fetcher: FetchLike = options.fetchFn ?? ((url, init) => fetch(url, init));
  const signal = request.signal;

  const fetchPromise = fetcher(endpoint, {
    method: 'POST',
    headers,
    ...(signal ? { signal } : {}),
    body: JSON.stringify({
      model: llmConfig.model.trim(),
      temperature: llmConfig.temperature ?? 0.3,
      messages: [
        { role: 'system', content: IMPROVISED_DM_SYSTEM_PROMPT },
        { role: 'user', content: buildImprovisedDmUserPrompt(vm, request) },
      ],
    }),
  });

  const resp = signal
    ? await Promise.race([
        fetchPromise,
        new Promise<never>((_, reject) => {
          if (signal.aborted) {
            reject(new Error('已取消临机破局检定请求'));
            return;
          }
          signal.addEventListener(
            'abort',
            () => reject(new Error('已取消临机破局检定请求')),
            { once: true }
          );
        }),
      ])
    : await fetchPromise;

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`AI DM 请求失败 (HTTP ${resp.status})：${errText.slice(0, 120)}`);
  }

  const data = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string | null } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content || !content.trim()) {
    throw new Error('AI DM 未返回有效检定 JSON');
  }

  const verdict = parseImprovisedDmVerdict(content);
  return {
    targetKind: request.targetKind,
    ...(request.eventId ? { eventId: request.eventId } : {}),
    tactic: request.tactic.trim().slice(0, MAX_IMPROVISED_TACTIC_CHARS),
    wageredItems: request.wageredItems,
    plausibility: verdict.plausibility,
    modifiers: verdict.modifiers,
    successChancePct: verdict.successChancePct,
    successNarrative: verdict.successNarrative,
    failureNarrative: verdict.failureNarrative,
    ...(verdict.combatIntent ? { combatIntent: verdict.combatIntent } : {}),
    ...(verdict.eventIntent ? { eventIntent: verdict.eventIntent } : {}),
  };
}
