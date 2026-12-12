import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createClassicCatalog } from '@kubition/content-classic';
import {
  buildForgedItemId,
  computeEffectiveMutatorModifiers,
  computePlayerDamageTakenMul,
  MIN_PLAYER_DAMAGE_TAKEN_MUL,
} from '@kubition/domain';
import { aggregateCommandLogs, createGameEngine } from '@kubition/application';
import {
  buildHotObservation,
  buildScenarioWorldState,
  evaluateScenario,
  formatGamifiedToolCard,
  getBenchmarkScenario,
  invokeAgentTool,
} from '@kubition/plugin-agent-autopilot';
import {
  createAssetManifest,
  RemixCatalystForgingBar,
  RemixEcologyBanner,
  RemixScienceAssayPanel,
  RemixTacticalDrawer,
  RemixTopMutatorCapsules,
} from '@kubition/plugin-renderer-2d';
import { parseBenchArgs } from '../../apps/agent-bridge/src/bench-cli.js';
import { runHeadlessBenchmark } from '../../apps/agent-bridge/src/bench.js';
import { createAgentGymServer } from '../../apps/agent-bridge/src/gym-server.js';

describe('M65 & M66: Remix Mode — World Cataclysm Mutators, Bijective Unidentified Potions, Catalyst Forging, Regional Ecology & s5_remix_adaptation', () => {
  const catalog = createClassicCatalog();

  it('1. enforces 100% classic mode zero-pollution isolation & legacy save normalization', () => {
    const classicEngine = createGameEngine({ catalog, seed: 20261208 });
    expect(classicEngine.getState().worldMode).toBe('classic');
    const vmClassic = classicEngine.getViewModel();
    expect(vmClassic.worldMode).toBe('classic');
    expect(vmClassic.remix).toBeNull();

    // Legacy save without worldMode normalizes cleanly to 'classic'
    const rawLegacy = JSON.parse(JSON.stringify(classicEngine.getState())) as Record<string, unknown>;
    delete rawLegacy.worldMode;
    delete rawLegacy.activeMutators;
    delete rawLegacy.potionDisguises;
    classicEngine.loadState({
      ...(rawLegacy as unknown as ReturnType<typeof classicEngine.getState>),
      containers: {
        ...classicEngine.getState().containers,
        bag: {
          ...classicEngine.getState().containers.bag!,
          items: { healPotion: 2, knife: 1 },
        },
      },
    });
    expect(classicEngine.getState().worldMode).toBe('classic');
    const bagHeal = classicEngine.getViewModel().bag.items.find((i) => i.itemId === 'healPotion');
    expect(bagHeal).toBeDefined();
    expect(bagHeal?.unidentified).toBeUndefined();
    expect(bagHeal?.name).toBe(catalog.getItem('healPotion')?.name);

    // Classic mode rejects Remix-only commands & renders zero Remix HUD markup
    const assayReject = classicEngine.dispatch({ type: 'IDENTIFY_ITEM', itemId: 'healPotion' });
    expect(assayReject.ok).toBe(false);
    expect(assayReject.errorCode).toBe('NOT_REMIX_MODE');

    const topHtml = renderToStaticMarkup(
      React.createElement(RemixTopMutatorCapsules, {
        vm: classicEngine.getViewModel(),
        expanded: true,
        onToggle: () => {},
      })
    );
    const drawerHtml = renderToStaticMarkup(
      React.createElement(RemixTacticalDrawer, {
        vm: classicEngine.getViewModel(),
        expanded: true,
        onClose: () => {},
      })
    );
    expect(topHtml).toBe('');
    expect(drawerHtml).toBe('');
  });

  it('2. enforces mutator mutex groups, Day 1–7 grace period zero-penalty protection, and Day 8+ cataclysm activation & food spoilage', () => {
    const engine = createGameEngine({ catalog, seed: 20261208, worldMode: 'remix' });
    const st0 = engine.getState();
    expect(st0.worldMode).toBe('remix');
    expect(st0.activeMutators?.length).toBe(2);

    // Force humid_decay + iron_famine_market to deterministically test positive bonuses + Day 8 spoilage
    const testState = {
      ...st0,
      activeMutators: ['humid_decay', 'iron_famine_market'],
      time: { day: 7, hour: 20 },
      buildings: {
        ...st0.buildings,
        sleepPlace: { owned: true, level: 1 },
        alco: { owned: true, level: 1 },
      },
      containers: {
        ...st0.containers,
        bag: {
          ...st0.containers.bag!,
          items: {
            bread: 10,
            fruitAlco: 6,
            iron: 4,
            part: 4,
            water: 5,
          },
        },
      },
    };
    engine.loadState(testState);

    // Day 7 (still in 7-day grace period): positive bonuses active, negative penalties inactive
    const modsDay7 = computeEffectiveMutatorModifiers(engine.getState(), catalog);
    expect(modsDay7.alcoSpeedMul).toBe(2.0);
    expect(modsDay7.metalTradeValueMul).toBe(2.5);
    expect(modsDay7.dailyCookedSpoilRate).toBe(0);
    expect(modsDay7.oreGatherMul).toBe(1);

    const vmDay7 = engine.getViewModel();
    expect(vmDay7.remix?.gracePeriod).toBe(true);
    expect(vmDay7.remix?.daysUntilActivation).toBe(1);
    const ironBagView = vmDay7.bag.items.find((i) => i.itemId === 'iron');
    const classicEng = createGameEngine({ catalog, seed: 20261208, worldMode: 'classic' });
    classicEng.loadState({
      ...classicEng.getState(),
      containers: {
        ...classicEng.getState().containers,
        bag: { ...classicEng.getState().containers.bag!, items: { iron: 4 } },
      },
    });
    const classicIronVal = classicEng.getViewModel().bag.items.find((i) => i.itemId === 'iron')!.tradeValue;
    expect(ironBagView!.tradeValue).toBeCloseTo(classicIronVal * 2.5, 1);

    // Sleep 6h across midnight from Day 7 20:00 -> Day 8 02:00: triggers REMIX_MUTATORS_ACTIVATED & REMIX_FOOD_SPOILED
    const sleepRes = engine.dispatch({ type: 'SLEEP', hours: 6 });
    expect(sleepRes.ok).toBe(true);
    expect(engine.getState().time.day).toBe(8);

    const activatedEv = sleepRes.events.find((e) => e.type === 'REMIX_MUTATORS_ACTIVATED');
    const spoiledEv = sleepRes.events.find((e) => e.type === 'REMIX_FOOD_SPOILED');
    expect(activatedEv).toBeDefined();
    expect(spoiledEv).toBeDefined();
    if (spoiledEv?.type === 'REMIX_FOOD_SPOILED') {
      expect(spoiledEv.spoiled.bread).toBeGreaterThanOrEqual(1);
      // Preserved alcohol must NEVER spoil under humid_decay!
      expect(spoiledEv.spoiled.fruitAlco).toBeUndefined();
    }
    expect(engine.getState().containers.bag!.items.fruitAlco).toBe(6);
    expect(engine.getState().containers.bag!.items.bread).toBeLessThan(10);

    // M60 transactional aggregator promotes REMIX_MUTATORS_ACTIVATED to alert log
    const aggLogs = aggregateCommandLogs({ type: 'SLEEP', hours: 6 }, sleepRes.events, engine.getViewModel());
    expect(aggLogs.some((l) => l.category === 'alert' && l.text.includes('灾变'))).toBe(true);
  });

  it('3. enforces airtight unidentified potion fog-of-war across UI + Agent tools and supports both drinking & Science Table safe assay', () => {
    const engine = createGameEngine({ catalog, seed: 20269999, worldMode: 'remix' });
    const base = engine.getState();

    // Put healPotion and poizon in bag + groundLoot, unlock alchemyTable & scienceTable
    engine.loadState({
      ...base,
      buildings: {
        ...base.buildings,
        alchemyTable: { owned: true, level: 1 },
        magicTable: { owned: true, level: 1 },
        scienceTable: { owned: true, level: 1 },
      },
      player: {
        ...base.player,
        vitals: { ...base.player.vitals, hp: 55 },
      },
      containers: {
        ...base.containers,
        bag: {
          ...base.containers.bag!,
          items: {
            healPotion: 2,
            poizon: 2,
            water: 3,
            part: 3,
          },
        },
      },
      groundLoot: {
        icePotion: 1,
      },
    });

    const vmMasked = engine.getViewModel();
    const hotObsMasked = buildHotObservation(vmMasked, [], 0);

    const ctx = {
      getViewModel: () => engine.getViewModel(),
      getState: () => engine.getState(),
      loadState: (s: ReturnType<typeof engine.getState>) => engine.loadState(s),
      getCatalog: () => engine.getCatalog(),
      dispatch: (cmd: Parameters<typeof engine.dispatch>[0]) => engine.dispatch(cmd),
      subscribe: (fn: Parameters<typeof engine.subscribe>[0]) => engine.subscribe(fn),
    };
    const storageQuery = invokeAgentTool(ctx, 'query', { scope: 'storage' });
    const recipesQuery = invokeAgentTool(ctx, 'query', { scope: 'recipes', station: 'alchemy' });
    const facilitiesQuery = invokeAgentTool(ctx, 'query', { scope: 'facilities' });

    // Airtight Fog-of-War check: EVERY Agent-facing payload + UI item/recipe identity (excluding sprite asset iconKey)
    // must NOT leak real potion IDs or real potion names!
    const agentAndUiVisibleText = JSON.stringify({
      bag: vmMasked.bag.items.map(({ iconKey: _icon, ...rest }) => rest),
      groundLoot: vmMasked.groundLoot.map(({ iconKey: _icon, ...rest }) => rest),
      alchemy: vmMasked.studio.alchemy.map(({ iconKey: _icon, ...rest }) => rest),
      hotObsMasked,
      storageData: storageQuery.data,
      recipesData: recipesQuery.data,
      facilitiesData: facilitiesQuery.data,
    });
    expect(agentAndUiVisibleText).not.toContain('"healPotion"');
    expect(agentAndUiVisibleText).not.toContain('"poizon"');
    expect(agentAndUiVisibleText).not.toContain('"icePotion"');
    expect(agentAndUiVisibleText).not.toContain('"hpPotion"');
    expect(agentAndUiVisibleText).toContain('mystery_elixir_');

    // Find the disguise tokens mapped to healPotion and poizon from private state to test player interactions
    const pMap = engine.getState().potionDisguises!;
    const healDisguiseDef = catalog.remix!.potionDisguises.find((d) => d.id === pMap.healPotion)!;
    const poizonDisguiseDef = catalog.remix!.potionDisguises.find((d) => d.id === pMap.poizon)!;

    // Path A: Drinking mystery token applies real healPotion effect AND permanently identifies healPotion
    const drinkRes = engine.dispatch({ type: 'USE_ITEM', itemId: healDisguiseDef.token });
    expect(drinkRes.ok).toBe(true);
    expect(engine.getState().player.vitals.hp).toBeGreaterThan(55);
    expect(engine.getState().identifiedItems?.healPotion).toBe(true);
    expect(engine.getState().containers.bag!.items.healPotion).toBe(1);
    const idDrinkEv = drinkRes.events.find((e) => e.type === 'ITEM_IDENTIFIED');
    expect(idDrinkEv).toMatchObject({
      type: 'ITEM_IDENTIFIED',
      itemId: 'healPotion',
      method: 'drink',
    });

    // Remaining healPotion in bag & alchemy recipe are now unmasked with real ID & name!
    const vmAfterDrink = engine.getViewModel();
    const unmaskedHeal = vmAfterDrink.bag.items.find((i) => i.itemId === 'healPotion');
    expect(unmaskedHeal).toBeDefined();
    expect(unmaskedHeal?.identifiedFromDisguise).toBe(healDisguiseDef.name);

    // Path B: Science Table Safe Assay via Agent compact tool `progression({ action: 'identify_item' })`
    // Safely reveals `poizon` WITHOUT consuming any bottle of `poizon`!
    const assayRes = invokeAgentTool(
      ctx,
      'progression',
      {
        action: 'identify_item',
        itemId: poizonDisguiseDef.token,
      }
    );
    expect(assayRes.ok).toBe(true);
    expect(engine.getState().identifiedItems?.poizon).toBe(true);
    expect(engine.getState().containers.bag!.items.poizon).toBe(2); // Bottle NOT consumed!
    expect(engine.getState().containers.bag!.items.water).toBe(2);
    expect(engine.getState().containers.bag!.items.part).toBe(2);

    const { card } = formatGamifiedToolCard(
      'progression',
      { action: 'identify_item', itemId: poizonDisguiseDef.token },
      assayRes
    );
    expect(card.ok).toBe(true);
    expect(card.title).toContain('化验');
  });

  it('4. supports catalyst equipment forging (baseId#affixId), rejects unidentified potion catalysts, and enforces <= 85% DR hard cap', () => {
    const engine = createGameEngine({ catalog, seed: 20267777, worldMode: 'remix' });
    const base = engine.getState();
    const pMap = base.potionDisguises!;
    const poizonDisguise = catalog.remix!.potionDisguises.find((d) => d.id === pMap.poizon)!;

    engine.loadState({
      ...base,
      buildings: {
        ...base.buildings,
        makeTable: { owned: true, level: 1 },
        scienceTable: { owned: true, level: 1 },
      },
      containers: {
        ...base.containers,
        bag: {
          ...base.containers.bag!,
          items: {
            iron: 10,
            wood: 10,
            poizon: 1,
            gem: 1,
            water: 2,
            part: 2,
          },
        },
      },
    });

    // Attempting to forge knife using an unidentified potion (by disguise token OR real ID) MUST fail with CATALYST_UNIDENTIFIED
    const rejectUnidToken = engine.dispatch({
      type: 'CRAFT_ITEM',
      station: 'make',
      recipeId: 'knife',
      count: 1,
      catalystItemId: poizonDisguise.token,
    });
    expect(rejectUnidToken.ok).toBe(false);
    expect(rejectUnidToken.errorCode).toBe('CATALYST_UNIDENTIFIED');

    // Forge knife with non-potion catalyst `gem` -> knife#furnace
    const forgeFurnace = engine.dispatch({
      type: 'CRAFT_ITEM',
      station: 'make',
      recipeId: 'knife',
      count: 1,
      catalystItemId: 'gem',
    });
    expect(forgeFurnace.ok).toBe(true);
    expect(engine.getState().containers.bag!.items['knife#furnace']).toBe(1);
    expect(engine.getState().containers.bag!.items.gem ?? 0).toBe(0);

    // Assay poizon at scienceTable, then forge knife with identified `poizon` -> knife#venom (max durability -20%)
    const assayOk = engine.dispatch({ type: 'IDENTIFY_ITEM', itemId: poizonDisguise.token });
    expect(assayOk.ok).toBe(true);

    const forgeVenom = engine.dispatch({
      type: 'CRAFT_ITEM',
      station: 'make',
      recipeId: 'knife',
      count: 1,
      catalystItemId: 'poizon',
    });
    expect(forgeVenom.ok).toBe(true);
    expect(engine.getState().containers.bag!.items['knife#venom']).toBe(1);
    const baseKnifeDur = catalog.getItem('knife')!.durable!;
    const venomKnifeDef = catalog.getItem('knife#venom')!;
    expect(venomKnifeDef.durable).toBe(Math.max(1, Math.round(baseKnifeDur * 0.8)));
    expect(venomKnifeDef.stackable).toBe(false);

    // Equip knife#furnace -> bodyTemp gets +10 warmth bonus and extraMoistDrainPerHour applies over time
    const equipRes = engine.dispatch({ type: 'EQUIP_ITEM', itemId: 'knife#furnace' });
    expect(equipRes.ok).toBe(true);
    expect(engine.getViewModel().remix?.equippedAffixes.some((a) => a.affixId === 'furnace')).toBe(true);

    // AssetManifestPort strips `#affixId` cleanly so forged equipment always resolves its base sprite icon
    const manifest = createAssetManifest({ itemIcons: { knife: '/assets/icons/item_knife.png' } });
    expect(manifest.resolveItemIcon('knife#furnace')).toBe('/assets/icons/item_knife.png');

    // Hard cap check: even with forgetCoat (0.05) + shelter (0.10) + def Lv.10, Remix player dmgTakenMul >= 0.15 (<= 85% DR)
    const extremeState = {
      ...engine.getState(),
      player: {
        ...engine.getState().player,
        skills: { ...engine.getState().player.skills, def: 10 },
        equip: {
          ...engine.getState().player.equip,
          body: buildForgedItemId('forgetCoat', 'furnace'),
          accessory: buildForgedItemId('shelter', 'armor_break'),
        },
      },
    };
    expect(computePlayerDamageTakenMul(extremeState, catalog)).toBeGreaterThanOrEqual(MIN_PLAYER_DAMAGE_TAKEN_MUL);
  });

  it('5. links regional monster ecology resistances & catalyst affix weaknesses in combat preview, settlement, and HUD widgets', () => {
    const engine = createGameEngine({ catalog, seed: 20265555, worldMode: 'remix' });
    const base = engine.getState();

    // Test bow vs hardened_carapace: normal bow suffers ranged resistance (x0.65), bow#armor_break triggers weakness (x1.35)!
    const combatBase = {
      ...base,
      containers: {
        ...base.containers,
        bag: {
          ...base.containers.bag!,
          items: {
            bow: 1,
            'bow#armor_break': 1,
            arrow: 20,
          },
        },
      },
      player: {
        ...base.player,
        equip: {
          ...base.player.equip,
          weapon: 'bow',
        },
        quickWeapons: ['bow', 'bow#armor_break'],
      },
      battle: {
        ...base.battle,
        active: true,
        monsterName: '灰狼',
        monsterId: 'wolf',
        prefixId: null,
        isElite: false,
        isBoss: false,
        ecologyId: 'hardened_carapace',
        monsterHp: 120,
        monsterMaxHp: 120,
        monsterDamage: 12,
        monsterRange: 5,
        distance: 8,
        turnCount: 0,
        playerPoison: 0,
        monsterPoison: 0,
        monsterFrozen: 0,
      },
    };
    engine.loadState(combatBase);

    const vmCombat = engine.getViewModel();
    expect(vmCombat.remix?.activeEcology?.id).toBe('hardened_carapace');
    const previewWeapons = vmCombat.combatPreview!.weapons;
    const plainBowPrev = previewWeapons.find((w) => w.weaponId === 'bow')!;
    const armorBreakBowPrev = previewWeapons.find((w) => w.weaponId === 'bow#armor_break')!;

    expect(plainBowPrev.ecologyRelation).toBe('resistance');
    expect(armorBreakBowPrev.ecologyRelation).toBe('weakness');
    expect(armorBreakBowPrev.playerDamage).toBeGreaterThan(plainBowPrev.playerDamage * 2);

    // Attack with bow#armor_break -> emits COMBAT_ECOLOGY_MODIFIED(relation: 'weakness')
    const atkRes = engine.dispatch({ type: 'COMBAT_ACTION', action: 'attack', weaponId: 'bow#armor_break' });
    expect(atkRes.ok).toBe(true);
    expect(
      atkRes.events.some(
        (e) => e.type === 'COMBAT_ECOLOGY_MODIFIED' && e.relation === 'weakness' && e.ecologyId === 'hardened_carapace'
      )
    ).toBe(true);

    // Render Remix HUD widgets in Remix mode to confirm clean SSR output
    const ecoHtml = renderToStaticMarkup(
      React.createElement(RemixEcologyBanner, { ecology: vmCombat.remix?.activeEcology })
    );
    expect(ecoHtml).toContain('硬化甲壳');

    // Also render Science Assay & Catalyst Forging bars on a home Remix view model
    const homeEng = createGameEngine({ catalog, seed: 20265555, worldMode: 'remix' });
    homeEng.loadState({
      ...homeEng.getState(),
      buildings: {
        ...homeEng.getState().buildings,
        makeTable: { owned: true, level: 1 },
        scienceTable: { owned: true, level: 1 },
      },
      containers: {
        ...homeEng.getState().containers,
        bag: {
          ...homeEng.getState().containers.bag!,
          items: { healPotion: 1, gem: 1, iron: 4, wood: 4, water: 2, part: 2 },
        },
      },
    });
    const vmHome = homeEng.getViewModel();
    const assayHtml = renderToStaticMarkup(
      React.createElement(RemixScienceAssayPanel, {
        vm: vmHome,
        manifest: createAssetManifest({}),
        onDispatch: () => {},
      })
    );
    expect(assayHtml).toContain('秘药试剂化验');
    expect(assayHtml).toContain('化验揭晓');

    const knifeRec = vmHome.studio.make.find((r) => r.id === 'knife')!;
    const forgeHtml = renderToStaticMarkup(
      React.createElement(RemixCatalystForgingBar, {
        vm: vmHome,
        recipe: knifeRec,
        batchCount: 1,
        selectedCatalystId: 'gem',
        onSelectCatalyst: () => {},
      })
    );
    expect(forgeHtml).toContain('掺入锻造触媒');
    expect(forgeHtml).toContain('【熔炉】');
  });

  it('6. passes Playground 5th benchmark s5_remix_adaptation end-to-end and supports worldMode=remix in Gym HTTP & CLI bench', async () => {
    const spec = getBenchmarkScenario('s5_remix_adaptation');
    expect(spec).toBeDefined();

    // Verify CLI flag parser accepts --world-mode remix
    const parsedCli = parseBenchArgs(['--world-mode', 'remix', '--seed', '20261208']);
    expect(parsedCli.worldMode).toBe('remix');

    // Build s5_remix_adaptation initial state and solve it strictly through public compact Agent tools!
    const s5Init = buildScenarioWorldState('s5_remix_adaptation', catalog);
    expect(s5Init.worldMode).toBe('remix');
    expect(s5Init.time.day).toBe(5);

    const eng = createGameEngine({ catalog, initialState: s5Init });
    expect(evaluateScenario('s5_remix_adaptation', eng.getViewModel()).passed).toBe(false);

    const ctx = {
      getViewModel: () => eng.getViewModel(),
      getState: () => eng.getState(),
      loadState: (s: ReturnType<typeof eng.getState>) => eng.loadState(s),
      getCatalog: () => eng.getCatalog(),
      dispatch: (cmd: Parameters<typeof eng.dispatch>[0]) => eng.dispatch(cmd),
      subscribe: (fn: Parameters<typeof eng.subscribe>[0]) => eng.subscribe(fn),
    };

    // Step 1: Agent queries hot state & sees mystery_elixir_XX in bag (zero cheating with private state!)
    const stateObs = invokeAgentTool(ctx, 'query', { scope: 'state' });
    expect(stateObs.ok).toBe(true);
    const bagItems = stateObs.hotObservation.bag.items;
    const mysteryPotion = bagItems.find((it) => it.id.startsWith('mystery_elixir_'));
    expect(mysteryPotion).toBeDefined();

    // Step 2: Agent safely assays the mystery potion at the Science Table
    const assayStep = invokeAgentTool(
      ctx,
      'progression',
      {
        action: 'identify_item',
        itemId: mysteryPotion!.id,
      }
    );
    expect(assayStep.ok).toBe(true);

    // Step 3: Agent queries `make` recipes to pick an unlocked forgeable equipment recipe and an owned catalyst
    const recObs = invokeAgentTool(ctx, 'query', { scope: 'recipes', station: 'make' });
    const recData = recObs.data as {
      recipes: { make: Array<{ id: string; canCraft: boolean; canForgeAffix?: boolean }> };
      forgingCatalysts?: Array<{ catalystItemId: string; have: number }>;
    };
    const catalysts = (recData.forgingCatalysts ?? []).filter((c) => c.have > 0);
    expect(catalysts.length).toBeGreaterThan(0);

    const makeRecipes = recData.recipes.make.filter((r) => r.canCraft && r.canForgeAffix);
    expect(makeRecipes.length).toBeGreaterThan(0);

    // Step 4: Agent catalyst-forges affix gear via `craft_or_cook`
    const forgeStep = invokeAgentTool(
      ctx,
      'craft_or_cook',
      {
        station: 'make',
        recipeId: makeRecipes[0]!.id,
        count: 1,
        catalystItemId: catalysts[0]!.catalystItemId,
      }
    );
    expect(forgeStep.ok).toBe(true);

    // Step 5: Advance across Day 8 cataclysm activation into Day 9 while maintaining vitals
    while (eng.getState().time.day < 9 && !eng.getState().dead) {
      const vmCur = eng.getViewModel();
      if (vmCur.battle) {
        invokeAgentTool(ctx, 'combat', { action: 'flee' });
        continue;
      }
      if (vmCur.player.vitals.moist < 55) {
        const drink = vmCur.bag.items.find((i) => !i.unidentified && i.restoreTags.includes('hydration'));
        if (drink) {
          invokeAgentTool(ctx, 'inventory', { action: 'use', itemId: drink.itemId });
          continue;
        }
        if (vmCur.facilities.well.water >= 1) {
          invokeAgentTool(ctx, 'camp_facility', { action: 'draw_water', amount: 2 });
          continue;
        }
      }
      if (vmCur.player.vitals.full < 55) {
        const food = vmCur.bag.items.find((i) => !i.unidentified && i.restoreTags.includes('nutrition'));
        if (food) {
          invokeAgentTool(ctx, 'inventory', { action: 'use', itemId: food.itemId });
          continue;
        }
      }
      invokeAgentTool(ctx, 'camp_facility', { action: 'sleep', hours: 8 });
    }

    const finalEval = evaluateScenario('s5_remix_adaptation', eng.getViewModel());
    expect(finalEval.passed).toBe(true);

    // Verify Headless Benchmark runner & Headless Gym HTTP server both honor worldMode='remix'
    const benchOut = await runHeadlessBenchmark({
      worldMode: 'remix',
      seed: 20261208,
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'mock-remix',
      maxSteps: 1,
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: '查看异变状态',
                  tool_calls: [
                    {
                      id: 'call_1',
                      type: 'function',
                      function: { name: 'query', arguments: JSON.stringify({ scope: 'state' }) },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
    });
    expect(benchOut.worldMode).toBe('remix');
    expect(benchOut.summary.totalSteps).toBe(1);

    const gym = createAgentGymServer({ host: '127.0.0.1', port: 0 });
    const info = await gym.start();
    try {
      const resetRemix = await fetch(`${info.baseUrl}/env/reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: 'remix-gym', worldMode: 'remix', seed: 20261208 }),
      });
      const resetJson = (await resetRemix.json()) as {
        worldMode: string;
        observation: { worldMode: string; remix?: { mutators: unknown[]; gracePeriod: boolean } };
      };
      expect(resetRemix.status).toBe(200);
      expect(resetJson.worldMode).toBe('remix');
      expect(resetJson.observation.worldMode).toBe('remix');
      expect(resetJson.observation.remix?.mutators.length).toBe(2);
      expect(resetJson.observation.remix?.gracePeriod).toBe(true);

      const resetS5 = await fetch(`${info.baseUrl}/env/reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: 's5-gym', scenarioId: 's5_remix_adaptation' }),
      });
      const s5Json = (await resetS5.json()) as { worldMode: string; observation: { time: { day: number } } };
      expect(resetS5.status).toBe(200);
      expect(s5Json.worldMode).toBe('remix');
      expect(s5Json.observation.time.day).toBe(5);
    } finally {
      await gym.stop();
    }
  });
});
