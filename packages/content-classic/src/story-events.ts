import { z } from 'zod';

const StoryEventOverrideSchema = z.object({
  handlerType: z.enum(['tramp', 'boss', 'reincarnation', 'faction', 'thief', 'trainer']).optional(),
  place: z.string().optional(),
  giftItems: z.record(z.string(), z.number()).optional(),
  d_2: z.array(z.string()).optional(),
});

export type StoryEventOverride = z.infer<typeof StoryEventOverrideSchema>;

const RAW_STORY_EVENTS: Record<string, StoryEventOverride> = {
  // 8 original EventComponent.eventMap story/gift/quest-accept events
  miner: {
    place: '矿洞',
    giftItems: { pickaxe: 1 },
    d_2: [
      '我们的矿洞有大量的矿石资源。',
      '你也要加入我们吗？',
      '采矿小分队标出了【矿洞】的位置，并赠予你一把铁镐。',
    ],
  },
  trade: {
    place: '集市',
    giftItems: { security: 2 },
    d_2: [
      '你好，我们正准备在这个偏僻的小镇设置集市。',
      '希望能方便大家交换物品。',
      '商队标出了【集市】的位置，并赠予你 2 张抵价券。',
    ],
  },
  giveScroll: {
    giftItems: { scroll: 1 },
    d_2: [
      '你好勇士，前方就是地牢了。',
      '地牢坑爹的设定是，你不能随时回去。',
      '别担心，我送你一个回城卷轴，祝你玩得愉快...',
    ],
  },
  santa: {
    giftItems: { security: 10, boilEgg: 2 },
    d_2: [
      '嗨，圣诞快乐！',
      '拿好你的礼物不要掉了！',
    ],
  },
  huntIntro: {
    giftItems: { meat: 1 },
    d_2: [
      '这里有很多小兔子，但要小心那些老鹰。',
      '对付它们最好带上一把猎枪。',
      '这些是我今天的猎物，很乐意与你分享。',
    ],
  },
  robberQuestGet: {
    place: '贼窝',
    d_2: [
      '几个星期前，一个村民离开家去远处采草药，被盗贼袭击了，小镇因此人心惶惶。',
      '你能帮我去贼窝解决掉一些贼吗？贼窝里的赃物都归你了。',
      '村长标记出了【贼窝】的位置。',
    ],
  },
  spiderQuestGet: {
    place: '蜘蛛巢穴',
    d_2: [
      '村子的侦察兵报告说周边地区充斥着可怕的蜘蛛，并且已经建立了自己的巢穴。',
      '你能帮我去蜘蛛巢穴解决掉蛛魔的首领吗？',
      '村长标记出了【蜘蛛巢穴】的位置。',
    ],
  },
  dragonQuestGet: {
    place: '龙之峡谷',
    d_2: [
      '我们接到越来越多的报告，邪恶的龙群正在滋扰附近的地区。',
      '我给那些畜牲挂了悬赏，但我相信只有你能阻止它们。',
      '村长标记出了【龙之峡谷】的位置。',
    ],
  },

  // 6 dedicated-handler special events (blocked from silent generic RESOLVE_EVENT)
  tramp: { handlerType: 'tramp' },
  boss: { handlerType: 'boss' },
  reincarnation: { handlerType: 'reincarnation' },
  iceTownEvent: { handlerType: 'faction' },
  fireTownEvent: { handlerType: 'faction' },
  thief_2: { handlerType: 'thief' },

  // 7 Academy/facility skill trainer events (handled by Academy skill training panel)
  meleeUpgrade: { handlerType: 'trainer' },
  shootUpgrade: { handlerType: 'trainer' },
  magicUpgrade: { handlerType: 'trainer' },
  agileUpgrade: { handlerType: 'trainer' },
  defUpgrade: { handlerType: 'trainer' },
  farmUpgrade: { handlerType: 'trainer' },
  alcoUpgrade: { handlerType: 'trainer' },
};

export const CLASSIC_STORY_EVENTS: Readonly<Record<string, StoryEventOverride>> =
  z.record(z.string(), StoryEventOverrideSchema).parse(RAW_STORY_EVENTS);
