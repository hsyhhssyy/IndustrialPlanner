import { BASE_DEFINITIONS } from "@/registry/base-definition";
import { INSPECTOR_TYPE } from "@/domain/registry/types/entity-inspector";
import { createRegistryContract } from "@/registry";
import {
  buildBaseBuiltinEntityId,
} from "@/domain/registry/types/base-definition";
import { WATER_PURIFIER_NODE_ENTITY_ID } from "@/shared/water-purifier-node";
import { LOGISTICS_KIND } from "@/domain/shared/logistics";
import {
  isDraftBase, isEntityAvailableForBase, isRegionalMember, REGIONAL_BASE_ID, REGIONAL_BUILDING_ID,
  REGIONAL_DRAFT_ID, resolveIndustrialModeForBase, resolveSimulationEngineForBase, VALLEY_DRAFT_ID, WULING_DRAFT_ID,
} from "@/shared/simulation-engine";
import { describe, expect, it } from "vitest";

describe("createRegistryContract", () => {
  it("registers agricultural land under Wuling and limits nameplates to its two areas", () => {
    const registry = createRegistryContract();
    const agriculturalLand = registry.baseDefinitions.find((base) => base.id === "wuling_agricultural_land");
    expect(agriculturalLand).toMatchObject({
      name: "农牧用地",
      tag: "武陵",
      // AI-REMOVED 2026-11-12:
      // Reason: 旧基地字段由统一 areas 空间模型取代。
      // Trigger: REQ-048 已确认 D1 接口变化。
      // Evidence: 原区域身份和有限边界按世界坐标迁移。
      // Replacement: areas 中逐项核查原两块区域的 ID、名牌、尺寸和外圈
      // Risk: Low；原断言行为继续覆盖。
      // Human Review: Required
      // Original code:
      //       nameplate: "武陵农用地",
      //       placeableArea: { width: 44, height: 44 },
      //       outerRing: { top: 20, right: 20, bottom: 20, left: 20 },
      //       subAreas: [{
      //         nameplate: "缘缘庄",
      //         position: { x: 104, y: 0 },
      //         placeableArea: { width: 38, height: 38 },
      //         outerRing: { top: 20, right: 20, bottom: 20, left: 20 },
      //       }],
      areas: [{
        id: "wuling_agricultural_land", nameplate: "武陵农用地",
        bounds: { minX: 0, maxX: 44, minY: 0, maxY: 44 },
        outerRing: { top: 20, right: 20, bottom: 20, left: 20 },
      }, {
        id: "wuling_yuanyuan_zhuang", nameplate: "缘缘庄",
        bounds: { minX: 104, maxX: 142, minY: 0, maxY: 38 },
        outerRing: { top: 20, right: 20, bottom: 20, left: 20 },
      }],
    });
    const names = registry.baseDefinitions.flatMap((base) =>
      base.areas.map((area) => area.nameplate)
        .filter((name) => name !== undefined),
    );
    expect(names).toEqual(["武陵农用地", "缘缘庄"]);
  });

  it("registers the old dam construction site as a Wuling sub base with a 65x65 size", () => {
    const registry = createRegistryContract();
    const oldDam = registry.baseDefinitions.find(
      (base) => base.id === "wuling_old_dam_construction_site",
    );
    expect(oldDam).toMatchObject({
      name: "旧水坝建设点",
      tag: "武陵",
      tags: ["maxPipeLogistics=64"],
      areas: [{
        id: "wuling_old_dam_construction_site",
        bounds: { minX: 0, maxX: 65, minY: 0, maxY: 65 },
        outerRing: { top: 10, right: 10, bottom: 10, left: 10 },
      }],
    });
    expect(oldDam?.builtinEntities ?? []).toHaveLength(0);

    const subBaseAreas = registry.baseDefinitions
      .filter((base) => [
        "wuling_tianwangping_aid",
        "wuling_heart_repair_station",
        "stm_hongs_3",
      ].includes(base.id))
      .map((base) => base.areas.map((area) => ({
        width: area.bounds.maxX! - area.bounds.minX!,
        height: area.bounds.maxY! - area.bounds.minY!,
        outerRing: area.outerRing,
      })));
    expect(subBaseAreas).toHaveLength(3);
    for (const areas of subBaseAreas) {
      expect(areas).toEqual([{
        width: 50,
        height: 50,
        outerRing: { top: 10, right: 10, bottom: 10, left: 10 },
      }]);
    }
    expect(oldDam?.areas.map((area) => ({
      width: area.bounds.maxX! - area.bounds.minX!,
      height: area.bounds.maxY! - area.bounds.minY!,
    }))).toEqual([{ width: 65, height: 65 }]);
  });

  it("exposes local base definitions without reusing the source array", () => {
    const registry = createRegistryContract();

    expect(registry.baseDefinitions).toEqual(BASE_DEFINITIONS);
    expect(registry.baseDefinitions).not.toBe(BASE_DEFINITIONS);
  });

  it("exposes exact definition and machine-recipe queries from the same registry instance", () => {
    const registry = createRegistryContract();
    const entity = registry.entityDefinitions[0]!;
    const item = registry.itemDefinitions[0]!;
    const recipe = registry.recipeDefinitions[0]!;

    expect(registry.queries.findEntityDefinition(entity.id)).toBe(entity);
    expect(registry.queries.findItemDefinition(item.id)).toBe(item);
    expect(registry.queries.findRecipeDefinition(recipe.id)).toBe(recipe);
    expect(registry.queries.findRecipeDefinitionsByMachine(recipe.machineId)).toEqual(
      registry.recipeDefinitions.filter((candidate) => candidate.machineId === recipe.machineId),
    );
    expect(registry.queries.resolveItemDomain(item.id)).not.toBeNull();
    expect(registry.queries.findEntityDefinition("unknown")).toBeNull();
    expect(registry.queries.findItemDefinition("unknown")).toBeNull();
    expect(registry.queries.findRecipeDefinition("unknown")).toBeNull();
    expect(registry.queries.findRecipeDefinitionsByMachine("unknown")).toEqual([]);
    expect(registry.queries.resolveItemDomain("unknown")).toBeNull();
  });

  it("keeps base definitions structurally valid", () => {
    const seenIds = new Set<string>();

    for (const definition of BASE_DEFINITIONS) {
      expect(definition.id).toBeTruthy();
      expect(seenIds.has(definition.id)).toBe(false);
      seenIds.add(definition.id);

      expect(definition.tag).toBeTruthy();
      // AI-REMOVED 2026-11-12:
      // Reason: 旧基地字段由统一 areas 空间模型取代。
      // Trigger: REQ-048 已确认 D1 接口变化。
      // Evidence: 原区域身份和有限边界按世界坐标迁移。
      // Replacement: 所有区域边界与外圈逐项核查
      // Risk: Low；原断言行为继续覆盖。
      // Human Review: Required
      // Original code:
      //       expect(definition.placeableArea.width).toBeGreaterThan(0);
      //       expect(definition.placeableArea.height).toBeGreaterThan(0);
      //       expect(definition.outerRing.top).toBeGreaterThanOrEqual(0);
      //       expect(definition.outerRing.right).toBeGreaterThanOrEqual(0);
      //       expect(definition.outerRing.bottom).toBeGreaterThanOrEqual(0);
      //       expect(definition.outerRing.left).toBeGreaterThanOrEqual(0);
      //       expect(definition.outerRing.top % 5).toBe(0);
      //       expect(definition.outerRing.right % 5).toBe(0);
      //       expect(definition.outerRing.bottom % 5).toBe(0);
      //       expect(definition.outerRing.left % 5).toBe(0);
      //       expect([5, 10, 20]).toContain(definition.outerRing.top);
      //       expect([5, 10, 20]).toContain(definition.outerRing.right);
      //       expect([5, 10, 20]).toContain(definition.outerRing.bottom);
      //       expect([5, 10, 20]).toContain(definition.outerRing.left);
      expect(definition.areas.length).toBeGreaterThan(0);
      for (const area of definition.areas) {
        expect(area.bounds.maxX! - area.bounds.minX!).toBeGreaterThan(0);
        expect(area.bounds.maxY! - area.bounds.minY!).toBeGreaterThan(0);
        for (const depth of Object.values(area.outerRing)) {
          expect(depth).toBeGreaterThanOrEqual(0);
          expect(depth % 5).toBe(0);
          expect([5, 10, 20]).toContain(depth);
        }
      }

      // AI-REMOVED 2026-05-10:
      // Reason: 用户澄清约束是 outerRing 每个方向的格数分别必须是 5 的整数倍，不是外扩总面积满足 5 整除。
      // Trigger: 之前基于错误前提新增了面积整除校验，会放过方向值不是 5 倍数但总面积凑巧满足条件的错误配置。
      // Evidence: 当前会话中的用户更正；base-definition 的数据模型明确按 top/right/bottom/left 四个方向存储外扩值。
      // Replacement: 使用上面的四个方向逐项取模断言。
      // Risk: Low
      // Human Review: Required
      //
      // Original code:
      // const expandedWidth =
      //   definition.placeableArea.width
      //   + definition.outerRing.left
      //   + definition.outerRing.right;
      // const expandedHeight =
      //   definition.placeableArea.height
      //   + definition.outerRing.top
      //   + definition.outerRing.bottom;
      // const expansionArea =
      //   expandedWidth * expandedHeight
      //   - definition.placeableArea.width * definition.placeableArea.height;
      //
      // expect(expansionArea % 5).toBe(0);
    }
  });

  it("retains Wuling’s original 320×320 draft base with a 20-cell outer ring and no subareas", () => {
    const draftBases = BASE_DEFINITIONS.filter((definition) => definition.tag === "武陵" && isDraftBase(definition));
    expect(draftBases).toHaveLength(1);
    expect(draftBases[0]).toMatchObject({
      id: "draft_box",
      name: "草稿箱",
      tag: "武陵",
      isDraft: true,
      // AI-REMOVED 2026-11-12:
      // Reason: 主区域和分区统一使用世界坐标 SceneAreaDefinition。
      // Trigger: REQ-048 已授权 D1 数据模型迁移。
      // Evidence: areas 保留原 ID、尺寸、名牌和外圈。
      // Replacement: 本对象的 areas。
      // Risk: Low；仅表达形式变更，有限空间范围不变。
      // Human Review: Required
      //
      // Original code:
      // placeableArea: { width: 320, height: 320 },
      areas: [{
        id: "draft_box",
        bounds: { minX: 0, maxX: 320, minY: 0, maxY: 320 },
        outerRing: { top: 20, right: 20, bottom: 20, left: 20 },
      }],
      // AI-REMOVED 2026-11-12:
      // Reason: 主区域和分区统一使用世界坐标 SceneAreaDefinition。
      // Trigger: REQ-048 已授权 D1 数据模型迁移。
      // Evidence: areas 保留原 ID、尺寸、名牌和外圈。
      // Replacement: 本对象的 areas。
      // Risk: Low；仅表达形式变更，有限空间范围不变。
      // Human Review: Required
      //
      // Original code:
      // outerRing: { top: 20, right: 20, bottom: 20, left: 20 },
// AI-REMOVED 2026-10-12:
// Reason: 标签资格测试迁为结构化白名单测试。
// Trigger: 用户确认地图/区域白名单与 UI 过滤方案。
// Evidence: EntityDefinition.placementWhitelist 已成为唯一资格来源。
// Replacement: 草稿箱地区设备资格由白名单提供；只保留核心生命周期标记
// Risk: 原有草稿箱、外围和完整占地断言需要继续覆盖。
// Human Review: Required
//
// Original code:
//       tags: ["allRegionEntities", "草稿箱"],
      tags: ["草稿箱"],
      // AI-REMOVED 2026-09-28:
      // Reason: 草稿箱取消左上角独立外环区。
      // Trigger: 用户要求删除该区域并更新对应测试。
      // Evidence: draft_box 改为仅保留主区域。
      // Replacement: 下方无子区域断言。
      // Risk: 原独立区域内已有设备将判定为越界。
      // Human Review: Required
      // Original code:
      // subAreas: [{
      //   id: "draft_box_upper_left",
      //   position: { x: -60, y: -60 },
      //   placeableArea: { width: 0, height: 0 },
      //   outerRing: { top: 20, right: 20, bottom: 20, left: 20 },
      // }],
    });
    expect(draftBases[0]?.areas).toHaveLength(1);
  });

  it("按基地类型装配三个地区的独立草稿，武陵联算只纳入六个正式基地", () => {
    const { baseDefinitions } = createRegistryContract();
    expect(baseDefinitions.filter(isDraftBase).map(({ id, tag }) => [id, tag])).toEqual([
      [WULING_DRAFT_ID, "武陵"],
      [VALLEY_DRAFT_ID, "四号谷地"],
      [REGIONAL_DRAFT_ID, "白垩洲"],
    ]);

    const wuling = baseDefinitions.find(({ id }) => id === "wuling_protocol_core")!;
    const draft = baseDefinitions.find(({ id }) => id === WULING_DRAFT_ID)!;
    const members = baseDefinitions.filter((base) => isRegionalMember(base, wuling)).map(({ id }) => id);
    expect(members).toHaveLength(6);
    expect(members).toContain(wuling.id);
    expect(members).not.toContain(draft.id);
    expect(baseDefinitions.filter((base) => isRegionalMember(base, draft))).toEqual([]);

    expect(resolveIndustrialModeForBase(baseDefinitions, REGIONAL_BASE_ID)).toBe("regional");
    expect(resolveIndustrialModeForBase(baseDefinitions, REGIONAL_DRAFT_ID)).toBe("regional");
    expect(resolveIndustrialModeForBase(baseDefinitions, WULING_DRAFT_ID)).toBe("factorio");
    expect(resolveIndustrialModeForBase(baseDefinitions, VALLEY_DRAFT_ID)).toBe("factorio");
    expect(resolveSimulationEngineForBase(baseDefinitions, REGIONAL_BASE_ID)).toBeNull();
    expect(resolveSimulationEngineForBase(baseDefinitions, REGIONAL_DRAFT_ID)).toBe("regional");
  });

  it("在共用 Registry 中只向白垩洲草稿开放测试建筑", () => {
    const { baseDefinitions, entityDefinitions } = createRegistryContract();
    const definitions = entityDefinitions.filter(({ id }) => id === REGIONAL_BUILDING_ID);
    expect(definitions).toHaveLength(1);
    expect(definitions[0]).toMatchObject({
      footprint: { width: 3, height: 3 },
      placementWhitelist: [{ baseId: REGIONAL_DRAFT_ID }],
    });
    expect(baseDefinitions.filter(({ id }) => isEntityAvailableForBase(REGIONAL_BUILDING_ID, id)).map(({ id }) => id))
      .toEqual([REGIONAL_DRAFT_ID]);
    expect(isEntityAvailableForBase("furnance_1", REGIONAL_DRAFT_ID)).toBe(false);
    expect(isEntityAvailableForBase("furnance_1", WULING_DRAFT_ID)).toBe(true);
  });

  it("classifies dedicated and general logistics devices by definition id", () => {
    const registry = createRegistryContract();

    expect(registry.queries.isDedicatedLogisticsDevice("belt_straight_1x1")).toBe(true);
    expect(registry.queries.isDedicatedLogisticsDevice("pipe_turn_ccw_1x1")).toBe(true);
    expect(registry.queries.isDedicatedLogisticsDevice("log_splitter")).toBe(false);
    expect(registry.queries.isDedicatedLogisticsDevice("pipe_connector")).toBe(false);

    expect(registry.queries.isGeneralLogisticsDevice("belt_straight_1x1")).toBe(true);
    expect(registry.queries.isGeneralLogisticsDevice("log_splitter")).toBe(true);
    expect(registry.queries.isGeneralLogisticsDevice("log_converger")).toBe(true);
    expect(registry.queries.isGeneralLogisticsDevice("log_connector")).toBe(true);
    expect(registry.queries.isGeneralLogisticsDevice("pipe_splitter")).toBe(true);
    expect(registry.queries.isGeneralLogisticsDevice("pipe_converger")).toBe(true);
    expect(registry.queries.isGeneralLogisticsDevice("pipe_connector")).toBe(true);

    expect(registry.queries.isGeneralLogisticsDevice("log_admission")).toBe(true);
    expect(registry.queries.isGeneralLogisticsDevice("cheat_belt_admission")).toBe(true);
    expect(registry.queries.isGeneralLogisticsDevice("pipe_admission")).toBe(true);
    expect(registry.queries.isGeneralLogisticsDevice("cheat_pipe_admission")).toBe(true);
    expect(registry.queries.isGeneralLogisticsDevice("ore_miner")).toBe(false);

    expect(registry.queries.resolveDedicatedLogisticsKind("belt_straight_1x1")).toBe("belt");
    expect(registry.queries.resolveDedicatedLogisticsKind("pipe_turn_ccw_1x1")).toBe("pipe");
    expect(registry.queries.resolveDedicatedLogisticsKind("log_splitter")).toBeNull();
  });

  it("按传送带节、传送带物流设备、管道节和管道物流设备精确分类", () => {
    const registry = createRegistryContract();
    const beltSegments = [
      "belt_straight_1x1",
      "belt_turn_cw_1x1",
      "belt_turn_ccw_1x1",
    ];
    const beltLogistics = [
      "log_splitter",
      "log_converger",
      "log_connector",
      "log_admission",
      "cheat_belt_admission",
    ];
    const pipeSegments = [
      "pipe_straight_1x1",
      "pipe_turn_cw_1x1",
      "pipe_turn_ccw_1x1",
    ];
    const pipeLogistics = [
      "pipe_splitter",
      "pipe_converger",
      "pipe_connector",
      "pipe_admission",
      "cheat_pipe_admission",
    ];
    const definitionIds = registry.entityDefinitions.map((definition) => definition.id);
    const classifiedIds = (
      predicate: (definitionId: string) => boolean,
    ): string[] => definitionIds.filter(predicate).sort();

    expect(classifiedIds(registry.queries.isBelt)).toEqual([...beltSegments].sort());
    expect(classifiedIds(registry.queries.isBeltLogistics)).toEqual(
      [...beltLogistics].sort(),
    );
    expect(classifiedIds(registry.queries.isBeltFamily)).toEqual(
      [...beltSegments, ...beltLogistics].sort(),
    );
    expect(classifiedIds(registry.queries.isPipe)).toEqual([...pipeSegments].sort());
    expect(classifiedIds(registry.queries.isPipeLogistics)).toEqual(
      [...pipeLogistics].sort(),
    );
    expect(classifiedIds(registry.queries.isPipeFamily)).toEqual(
      [...pipeSegments, ...pipeLogistics].sort(),
    );

    // 物流设备明确不包括路径节。
    for (const definitionId of beltSegments) {
      expect(registry.queries.isBeltLogistics(definitionId)).toBe(false);
    }
    for (const definitionId of pipeSegments) {
      expect(registry.queries.isPipeLogistics(definitionId)).toBe(false);
    }

    expect(registry.queries.resolveLogisticsDefinitionId(
      LOGISTICS_KIND.belt,
      "straight",
    )).toBe("belt_straight_1x1");
    expect(registry.queries.resolveLogisticsDefinitionId(
      LOGISTICS_KIND.pipe,
      "turn-ccw",
    )).toBe("pipe_turn_ccw_1x1");

    const roles = {
      log_splitter: "splitter",
      log_converger: "converger",
      log_connector: "connector",
      log_admission: "admission",
      cheat_belt_admission: "admission",
      pipe_splitter: "splitter",
      pipe_converger: "converger",
      pipe_connector: "connector",
      pipe_admission: "admission",
      cheat_pipe_admission: "admission",
    } as const;
    for (const [definitionId, role] of Object.entries(roles)) {
      expect(registry.queries.resolveLogisticsRole(definitionId)).toBe(role);
    }
    for (const definitionId of [...beltSegments, ...pipeSegments]) {
      expect(registry.queries.resolveLogisticsRole(definitionId)).toBeNull();
    }

    for (const definitionId of ["udpipe_loader_1", "water_pump_1", "unknown"]) {
      expect(registry.queries.isBeltFamily(definitionId)).toBe(false);
      expect(registry.queries.isPipeFamily(definitionId)).toBe(false);
      expect(registry.queries.resolveLogisticsRole(definitionId)).toBeNull();
    }

    const beltSegmentDefinitions = registry.entityDefinitions.filter((definition) =>
      registry.queries.isBelt(definition.id)
    );
    const pipeSegmentDefinitions = registry.entityDefinitions.filter((definition) =>
      registry.queries.isPipe(definition.id)
    );
    expect(beltSegmentDefinitions.every((definition) => definition.uiGroup === "hidden"))
      .toBe(true);
    expect(pipeSegmentDefinitions.every((definition) => definition.uiGroup === "hidden"))
      .toBe(true);
    expect(
      registry.entityDefinitions
        .filter((definition) => registry.queries.isBeltLogistics(definition.id))
        .every((definition) => definition.uiGroup === (
          definition.id === "cheat_belt_admission" ? "cheat" : "beltLogistics"
        )),
    ).toBe(true);
    expect(
      registry.entityDefinitions
        .filter((definition) => registry.queries.isPipeLogistics(definition.id))
        .every((definition) => definition.uiGroup === (
          definition.id === "cheat_pipe_admission" ? "cheat" : "pipeLogistics"
        )),
    ).toBe(true);
    expect(
      registry.entityDefinitions.some((definition) =>
        definition.tags.includes("BeltFamily")
        || definition.tags.includes("PipeFamily")
      ),
    ).toBe(false);
  });

  it("mounts the read-only logistics-item inspector on every logistics device and no others", () => {
    const registry = createRegistryContract();
    const expectedDeviceIds = [
      "belt_straight_1x1",
      "belt_turn_cw_1x1",
      "belt_turn_ccw_1x1",
      "log_splitter",
      "log_converger",
      "log_connector",
      "pipe_straight_1x1",
      "pipe_turn_cw_1x1",
      "pipe_turn_ccw_1x1",
      "pipe_splitter",
      "pipe_converger",
      "pipe_connector",
      "log_admission",
      "cheat_belt_admission",
      "pipe_admission",
      "cheat_pipe_admission",
    ].sort();
    const mountedDeviceIds = registry.entityDefinitions
      .filter((definition) => definition.inspectors.some(
        (inspector) => inspector.type === INSPECTOR_TYPE.logisticsItem,
      ))
      .map((definition) => definition.id)
      .sort();

    expect(mountedDeviceIds).toEqual(expectedDeviceIds);
  });

  it("mounts slot-config inspectors on every recipe machine storage group", () => {
    const registry = createRegistryContract();
    const recipeMachineIds = new Set(
      registry.recipeDefinitions.map((recipe) => recipe.machineId),
    );

    for (const machineId of recipeMachineIds) {
      const definition = registry.entityDefinitions.find(
        (candidate) => candidate.id === machineId,
      );

      expect(definition, `${machineId} must have an entity definition`).toBeDefined();

      if (definition === undefined) {
        continue;
      }

      // 找出所有通过 portStorageBindings 绑定了端口、且未由专用 Inspector 接管的存储槽组
      const consumptionStorageGroupIds = new Set(
        definition.recipeChannels
          .filter((channel) => channel.type === "consumption-channel")
          .flatMap((channel) => channel.ingredientStorageGroupIds),
      );
      const dedicatedInspectorStorageGroupIds = new Set(
        definition.inspectors
          .filter((inspector) => inspector.type === INSPECTOR_TYPE.infiniteStorage)
          .flatMap((inspector) => inspector.slotGroupIds),
      );
      const boundStorageSlotGroupIds = definition.storageSlotGroups
        .filter((storageSlotGroup) =>
          !consumptionStorageGroupIds.has(storageSlotGroup.id)
          && !dedicatedInspectorStorageGroupIds.has(storageSlotGroup.id)
          &&
          definition.portStorageBindings.some((b) => b.storageSlotGroupId === storageSlotGroup.id),
        )
        .map((g) => g.id);

      if (boundStorageSlotGroupIds.length === 0) {
        continue;
      }

      // 必须有且仅有一个 slotConfig inspector，包含所有绑定的槽组 ID
      const slotConfigInspectors = definition.inspectors.filter(
        (inspector) => inspector.type === INSPECTOR_TYPE.slotConfig,
      );

      expect(
        slotConfigInspectors,
        `${machineId} must have exactly one slotConfig inspector`,
      ).toHaveLength(1);

      const inspector = slotConfigInspectors[0];

      if (inspector === undefined) continue;

      // 验证 slotConfig 声明确实有 slotGroupIds
      expect(
        "slotGroupIds" in inspector,
        `${machineId} slotConfig must use slotGroupIds`,
      ).toBe(true);

      const slotGroupIds = (inspector as { slotGroupIds: readonly string[] }).slotGroupIds;
      if (machineId === WATER_PURIFIER_NODE_ENTITY_ID) {
        expect(slotGroupIds).toEqual(["xiranite_waste_buffer"]);
        continue;
      }
      expect([...slotGroupIds].sort()).toEqual([...boundStorageSlotGroupIds].sort());
    }
  });

  it("assigns bus source + segments to valley4 protocol core and 5 x-segments to the other three bases", () => {
    const VALLEY4_BASE_IDS = [
      "valley4_protocol_core",
      "valley4_refugee_shelter",
      "valley4_infra_outpost",
      "valley4_rebuilt_command",
    ] as const;

    const valley4Definitions = BASE_DEFINITIONS.filter((definition) =>
      VALLEY4_BASE_IDS.includes(definition.id as (typeof VALLEY4_BASE_IDS)[number]),
    );

    expect(valley4Definitions).toHaveLength(4);

    // 其他三个基地有 5 个 X 方向基段，无源桩
    // 订正（2026-07-13）：首个内置基段通过 warehouseBusSeed 声明为隐藏仓库总线锚点。
    const nonCoreDefinitions = valley4Definitions.filter(
      (definition) => definition.id !== "valley4_protocol_core",
    );
    for (const definition of nonCoreDefinitions) {
      expect(definition.builtinEntities).toBeDefined();
      expect(definition.builtinEntities).toHaveLength(5);

      for (let index = 0; index < 5; index += 1) {
        const builtin = definition.builtinEntities![index]!;
        expect(builtin.definitionId).toBe("log_hongs_bus");
        expect(builtin.position).toEqual({ x: index * 8, y: -4 });
        expect(builtin.rotation).toBe(90);
        expect(builtin.config).toEqual(index === 0 ? { warehouseBusSeed: true } : undefined);
      }
    }

    // 协议核心区有源桩 + X 方向 9 个基段 + Y 方向 9 个基段
    const protocolCore = valley4Definitions.find(
      (definition) => definition.id === "valley4_protocol_core",
    )!;
    expect(protocolCore.builtinEntities).toHaveLength(19);

    const source = protocolCore.builtinEntities![0]!;
    expect(source.definitionId).toBe("log_hongs_bus_source");
    expect(source.position).toEqual({ x: -4, y: -4 });

    const xSegments = protocolCore.builtinEntities!.slice(1, 10);
    for (let index = 0; index < xSegments.length; index += 1) {
      const segment = xSegments[index]!;
      expect(segment.definitionId).toBe("log_hongs_bus");
      expect(segment.position).toEqual({ x: index * 8, y: -4 });
      expect(segment.rotation).toBe(90);
    }

    const ySegments = protocolCore.builtinEntities!.slice(10, 19);
    for (let index = 0; index < ySegments.length; index += 1) {
      const segment = ySegments[index]!;
      expect(segment.definitionId).toBe("log_hongs_bus");
      expect(segment.position).toEqual({ x: -4, y: index * 8 });
      expect(segment.rotation).toBe(0);
    }

    const wulingDefinitions = BASE_DEFINITIONS.filter((definition) =>
      definition.tag === "武陵",
    );

    for (const definition of wulingDefinitions) {
      // AI-REMOVED 2026-10-15:
      // Reason: 武陵农用地新增地块自带围栏，其余武陵基地仍没有内置建筑。
      // Trigger: 用户要求先按占地摆放 38 个隐藏围栏件。
      // Evidence: wuling_agricultural_land.builtinEntities 声明 34 段栏杆和 4 根立柱。
      // Replacement: 下方按基地身份验证内置数量；wuling-fence-definition.test.ts 验证空间约束。
      // Risk: 原有布局若与围栏重叠，会新增放置错误。
      // Human Review: Required
      // Original code:
      // expect(definition.builtinEntities ?? []).toHaveLength(0);
      // AI-CORRECTION 2026-10-17: 农牧用地同时承载主地块 38 件与缘缘庄 36 件围栏。
      // AI-CORRECTION 2026-10-28: 两区域各新增一台无功能的内置自动农植机，围栏仍为 74 件。
      expect(definition.builtinEntities ?? []).toHaveLength(
        definition.id === "wuling_agricultural_land" ? 76 : 0,
      );
    }

    // 验证 ID 协议：同一 builtin ID 在不同基地下生成不同全局 ID
    const coreId = buildBaseBuiltinEntityId({
      baseId: "valley4_protocol_core",
      builtinEntityId: "valley4_bus_seg_x_0",
    });
    const shelterId = buildBaseBuiltinEntityId({
      baseId: "valley4_refugee_shelter",
      builtinEntityId: "valley4_bus_seg_x_0",
    });

    expect(coreId).not.toBe(shelterId);
    expect(coreId).toMatch(/^base-builtin:/);
  });
});
