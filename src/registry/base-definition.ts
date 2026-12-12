import type { BaseDefinition } from "@/domain/registry/types/base-definition";
import type { BaseBuiltinEntityDefinition } from "@/domain/registry/types/base-definition";
import { WULING_FENCE_BUILTIN_ENTITIES, YUANYUAN_FENCE_BUILTIN_ENTITIES } from "./wuling-fence-definition";
// AI-REMOVED 2026-10-12:
// Reason: 跨地区设备权限由设备白名单承担。
// Trigger: 用户确认设备地图与区域白名单重构。
// Evidence: allRegionEntities 已退出资格计算。
// Replacement: DRAFT_BOX_BASE_TAG 保留协议核心生命周期用途
// Risk: 旧标签不再提供放置资格；现有设备权限已迁入白名单。
// Human Review: Required
//
// Original code:
// import { ALL_REGION_ENTITIES_BASE_TAG, DRAFT_BOX_BASE_TAG } from "@/shared/base-tags";
import { DRAFT_BOX_BASE_TAG } from "@/shared/base-tags";
import { REGIONAL_BASE_ID, REGIONAL_DRAFT_ID, REGIONAL_REGION, VALLEY_DRAFT_ID, WULING_DRAFT_ID } from "@/shared/simulation-engine";

const VALLEY4_BUILTIN_BUS_SOURCE_ID = "valley4_bus_source";
const WAREHOUSE_BUS_SEED_CONFIG_KEY = "warehouseBusSeed";

/** 四号谷地小基地（难民前哨处、基建前站、重建指挥部）共用：X 方向 5 个基段，从 (0,-4) 向右排布。 */
function createValley4SmallBaseBuiltinEntities(): readonly BaseBuiltinEntityDefinition[] {
  const entities: BaseBuiltinEntityDefinition[] = [];

  for (let index = 0; index < 5; index += 1) {
    entities.push({
      id: `valley4_bus_seg_x_${index}`,
      definitionId: "log_hongs_bus",
      position: { x: index * 8, y: -4 },
      rotation: 90,
      config: index === 0 ? { [WAREHOUSE_BUS_SEED_CONFIG_KEY]: true } : undefined,
    });
  }

  return entities;
}

/**
 * 四号谷地协议核心区专用内置设备：源桩 + X/Y 各 9 个基段。
 *
 * 源桩 4×4 位于 (-4,-4)。
 * X 方向 9 个基段（4×8）从 (0,-4) 向右排布到 (32,-4)。
 * Y 方向 9 个基段（4×8）从 (-4,0) 向下排布到 (-4,64)。
 */
function createValley4ProtocolCoreBuiltinEntities(): readonly BaseBuiltinEntityDefinition[] {
  const entities: BaseBuiltinEntityDefinition[] = [
    {
      id: VALLEY4_BUILTIN_BUS_SOURCE_ID,
      definitionId: "log_hongs_bus_source",
      position: { x: -4, y: -4 },
      rotation: 0,
    },
  ];

  for (let index = 0; index < 9; index += 1) {
    entities.push({
      id: `valley4_bus_seg_x_${index}`,
      definitionId: "log_hongs_bus",
      position: { x: index * 8, y: -4 },
      rotation: 90,
    });
  }

  for (let index = 0; index < 9; index += 1) {
    entities.push({
      id: `valley4_bus_seg_y_${index}`,
      definitionId: "log_hongs_bus",
      position: { x: -4, y: index * 8 },
      rotation: 0,
    });
  }

  return entities;
}

const WULING_CITY_FACILITY_MAP = { id: "map02_lv002", name: "武陵城", deviceCount: 608, pressure: 1280 };
const YUANYUAN_FACILITY_MAP = { id: "map02_lv010", name: "祀的画" };
const WULING_REGION_FACILITIES = { xiranite_oven_1: [1, 2, 4, 8, 12, 16] };
const WULING_OUTPOST_FACILITIES = { log_hongs_bus: 12, log_hongs_bus_source: 2 };
const VALLEY4_BUILTIN_BUS_DEFINITION_IDS = ["log_hongs_bus", "log_hongs_bus_source"];

/** 独立草稿与实验地区先使用方形画布，正式地形由后续地区数据提供。 */
function createOpenBase(id: string, tag: string, isDraft: boolean): BaseDefinition {
  const size = tag === REGIONAL_REGION ? 64 : 320;
  const margin = tag === REGIONAL_REGION ? 5 : 20;
  const origin = tag === REGIONAL_REGION ? -size / 2 : 0;
  return {
    id, tag, isDraft, name: isDraft ? "草稿箱" : tag,
    tags: isDraft ? [DRAFT_BOX_BASE_TAG] : [],
    areas: [{
      id,
      bounds: { minX: origin, minY: origin, maxX: origin + size, maxY: origin + size },
      outerRing: { top: margin, right: margin, bottom: margin, left: margin },
    }],
  };
}

export const BASE_DEFINITIONS: BaseDefinition[] = [
  {
    id: "wuling_protocol_core",
    facilityLimits: {
      maps: [WULING_CITY_FACILITY_MAP],
      areas: { wuling_protocol_core: { mapId: "map02_lv002", facilities: { log_hongs_bus: 25, log_hongs_bus_source: 2 } } },
      regionFacilities: WULING_REGION_FACILITIES,
    },
    name: "协议核心区",
    // AI-REMOVED 2026-11-12:
    // Reason: 主区域和分区统一使用世界坐标 SceneAreaDefinition。
    // Trigger: REQ-048 已授权 D1 数据模型迁移。
    // Evidence: areas 保留原 ID、尺寸、名牌和外圈。
    // Replacement: 本对象的 areas。
    // Risk: Low；仅表达形式变更，有限空间范围不变。
    // Human Review: Required
    //
    // Original code:
    // placeableArea: {
    //       width: 80,
    //       height: 80,
    //     },
    areas: [{
      id: "wuling_protocol_core",
      bounds: { minX: 0, maxX: 80, minY: 0, maxY: 80 },
      outerRing: {
      top: 10,
      right: 10,
      bottom: 10,
      left: 10,
    },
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
    // outerRing: {
    //       top: 10,
    //       right: 10,
    //       bottom: 10,
    //       left: 10,
    //     },
    tag: "武陵",
    tags: ["maxPipeLogistics=128"],
  },
  {
    id: "wuling_tianwangping_aid",
    facilityLimits: {
      maps: [{ id: "map02_lv001", name: "景玉谷", deviceCount: 288, pressure: 544 }],
      areas: { wuling_tianwangping_aid: { mapId: "map02_lv001", facilities: WULING_OUTPOST_FACILITIES } },
      regionFacilities: WULING_REGION_FACILITIES,
    },
    name: "天王坪援建点",
    // AI-REMOVED 2026-11-12:
    // Reason: 主区域和分区统一使用世界坐标 SceneAreaDefinition。
    // Trigger: REQ-048 已授权 D1 数据模型迁移。
    // Evidence: areas 保留原 ID、尺寸、名牌和外圈。
    // Replacement: 本对象的 areas。
    // Risk: Low；仅表达形式变更，有限空间范围不变。
    // Human Review: Required
    //
    // Original code:
    // placeableArea: {
    //       width: 50,
    //       height: 50,
    //     },
    areas: [{
      id: "wuling_tianwangping_aid",
      bounds: { minX: 0, maxX: 50, minY: 0, maxY: 50 },
      outerRing: {
      top: 10,
      right: 10,
      bottom: 10,
      left: 10,
    },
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
    // outerRing: {
    //       top: 10,
    //       right: 10,
    //       bottom: 10,
    //       left: 10,
    //     },
    tag: "武陵",
    tags: ["maxPipeLogistics=64"],
  },
  {
    id: "wuling_heart_repair_station",
    facilityLimits: {
      maps: [{ id: "map02_lv004", name: "首墩", deviceCount: 288, pressure: 544 }],
      areas: { wuling_heart_repair_station: { mapId: "map02_lv004", facilities: WULING_OUTPOST_FACILITIES } },
      regionFacilities: WULING_REGION_FACILITIES,
    },
    name: "心脏修缮站",
    // AI-REMOVED 2026-11-12:
    // Reason: 主区域和分区统一使用世界坐标 SceneAreaDefinition。
    // Trigger: REQ-048 已授权 D1 数据模型迁移。
    // Evidence: areas 保留原 ID、尺寸、名牌和外圈。
    // Replacement: 本对象的 areas。
    // Risk: Low；仅表达形式变更，有限空间范围不变。
    // Human Review: Required
    //
    // Original code:
    // placeableArea: {
    //       width: 50,
    //       height: 50,
    //     },
    areas: [{
      id: "wuling_heart_repair_station",
      bounds: { minX: 0, maxX: 50, minY: 0, maxY: 50 },
      outerRing: {
      top: 10,
      right: 10,
      bottom: 10,
      left: 10,
    },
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
    // outerRing: {
    //       top: 10,
    //       right: 10,
    //       bottom: 10,
    //       left: 10,
    //     },
    tag: "武陵",
    tags: ["maxPipeLogistics=64"],
  },
  {
    id: "stm_hongs_3",
    facilityLimits: {
      maps: [{ id: "map02_lv007", name: "应龙关", deviceCount: 288, pressure: 768 }],
      areas: { stm_hongs_3: { mapId: "map02_lv007", facilities: WULING_OUTPOST_FACILITIES } },
      regionFacilities: WULING_REGION_FACILITIES,
    },
    name: "盈天台建设站",
    // AI-REMOVED 2026-11-12:
    // Reason: 主区域和分区统一使用世界坐标 SceneAreaDefinition。
    // Trigger: REQ-048 已授权 D1 数据模型迁移。
    // Evidence: areas 保留原 ID、尺寸、名牌和外圈。
    // Replacement: 本对象的 areas。
    // Risk: Low；仅表达形式变更，有限空间范围不变。
    // Human Review: Required
    //
    // Original code:
    // placeableArea: {
    //       width: 50,
    //       height: 50,
    //     },
    areas: [{
      id: "stm_hongs_3",
      bounds: { minX: 0, maxX: 50, minY: 0, maxY: 50 },
      outerRing: {
      top: 10,
      right: 10,
      bottom: 10,
      left: 10,
    },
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
    // outerRing: {
    //       top: 10,
    //       right: 10,
    //       bottom: 10,
    //       left: 10,
    //     },
    tag: "武陵",
    tags: ["maxPipeLogistics=64"],
  },
  {
    id: "wuling_old_dam_construction_site",
    facilityLimits: {
      maps: [{ id: "map02_lv011", name: "旧水坝", deviceCount: 288, pressure: 768 }],
      areas: { wuling_old_dam_construction_site: { mapId: "map02_lv011", facilities: { log_hongs_bus: 35, log_hongs_bus_source: 3 } } },
      regionFacilities: WULING_REGION_FACILITIES,
    },
    name: "旧水坝建设点",
    // 旧水坝位于武陵南部；尺寸与外圈对齐天王坪援建点、心脏修缮站、盈天台建设站等武陵子基地。
    // AI-CORRECTION 2026-11-25: 用户要求旧水坝基地面积改为 65×65，尺寸不再与 50×50 的武陵子基地对齐；外圈保持 10。
    areas: [{
      id: "wuling_old_dam_construction_site",
      bounds: { minX: 0, maxX: 65, minY: 0, maxY: 65 },
      outerRing: {
      top: 10,
      right: 10,
      bottom: 10,
      left: 10,
    },
    }],
    tag: "武陵",
    tags: ["maxPipeLogistics=64"],
  },
  {
    id: "wuling_agricultural_land",
    facilityLimits: {
      maps: [WULING_CITY_FACILITY_MAP, YUANYUAN_FACILITY_MAP],
      areas: {
        wuling_agricultural_land: { mapId: WULING_CITY_FACILITY_MAP.id },
        wuling_yuanyuan_zhuang: { mapId: YUANYUAN_FACILITY_MAP.id },
      },
      regionFacilities: WULING_REGION_FACILITIES,
    },
    name: "农牧用地",
    // AI-REMOVED 2026-11-12:
    // Reason: 主区域和分区统一使用世界坐标 SceneAreaDefinition。
    // Trigger: REQ-048 已授权 D1 数据模型迁移。
    // Evidence: areas 保留原 ID、尺寸、名牌和外圈。
    // Replacement: 本对象的 areas。
    // Risk: Low；仅表达形式变更，有限空间范围不变。
    // Human Review: Required
    //
    // Original code:
    // nameplate: "武陵农用地",
    areas: [{
      id: "wuling_agricultural_land",
      nameplate: "武陵农用地",
      bounds: { minX: 0, maxX: 44, minY: 0, maxY: 44 },
      outerRing: { top: 20, right: 20, bottom: 20, left: 20 },
    }, {
      id: "wuling_yuanyuan_zhuang",
      nameplate: "缘缘庄",
      // 两块外围区域各宽 40 格，外围之间再留 10 格。
      // AI-CORRECTION 2026-10-11: 两区域改为 44×44 与 38×38、各向外扩 20 格，外扩边界间隔 20 格。
      bounds: { minX: 104, maxX: 142, minY: 0, maxY: 38 },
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
    // placeableArea: { width: 44, height: 44 },
    builtinEntities: [
      ...WULING_FENCE_BUILTIN_ENTITIES,
      ...YUANYUAN_FENCE_BUILTIN_ENTITIES,
      // 来源：网站 int_system_farm_terminal/top/spatial.json 的 agriculturalPlacement。
      // 2026-10-28 用户确认将视觉中心吸附至整格设备坐标，朝向取最近的 90° 倍数。
      // AI-CORRECTION 2026-10-28: 逻辑占地订正为 3×3，左上角各内收一格，保持原视觉中心和朝向。
      { id: "wuling_farm_terminal", definitionId: "int_system_farm_terminal", position: { x: 5, y: 47 }, rotation: 90 },
      { id: "yuanyuan_farm_terminal", definitionId: "int_system_farm_terminal", position: { x: 142, y: 19 }, rotation: 180 },
    ],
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
    // AI-REMOVED 2026-11-12:
    // Reason: 主区域和分区统一使用世界坐标 SceneAreaDefinition。
    // Trigger: REQ-048 已授权 D1 数据模型迁移。
    // Evidence: areas 保留原 ID、尺寸、名牌和外圈。
    // Replacement: 本对象的 areas。
    // Risk: Low；仅表达形式变更，有限空间范围不变。
    // Human Review: Required
    //
    // Original code:
    // subAreas: [{
    //       id: "wuling_yuanyuan_zhuang",
    //       nameplate: "缘缘庄",
    //       // 两块外围区域各宽 40 格，外围之间再留 10 格。
    //       // AI-CORRECTION 2026-10-11: 两区域改为 44×44 与 38×38、各向外扩 20 格，外扩边界间隔 20 格。
    //       position: { x: 104, y: 0 },
    //       placeableArea: { width: 38, height: 38 },
    //       outerRing: { top: 20, right: 20, bottom: 20, left: 20 },
    //     }],
    tag: "武陵",
    tags: [],
  },
  {
    id: "valley4_protocol_core",
    facilityLimits: {
      maps: [{ id: "map01_lv001", name: "枢纽区", deviceCount: 512, pressure: 768 }],
      areas: {
        valley4_protocol_core: {
          mapId: "map01_lv001",
          // 按仓库访问线满级扩建次数计入，预置可视基段和源桩不重复计入。
          fixedDeviceCount: 6,
          ignoredBuiltinDefinitionIds: VALLEY4_BUILTIN_BUS_DEFINITION_IDS,
        },
      },
    },
    name: "协议核心区",
    // AI-REMOVED 2026-11-12:
    // Reason: 主区域和分区统一使用世界坐标 SceneAreaDefinition。
    // Trigger: REQ-048 已授权 D1 数据模型迁移。
    // Evidence: areas 保留原 ID、尺寸、名牌和外圈。
    // Replacement: 本对象的 areas。
    // Risk: Low；仅表达形式变更，有限空间范围不变。
    // Human Review: Required
    //
    // Original code:
    // placeableArea: {
    //       width: 70,
    //       height: 70,
    //     },
    areas: [{
      id: "valley4_protocol_core",
      bounds: { minX: 0, maxX: 70, minY: 0, maxY: 70 },
      outerRing: {
      top: 5,
      right: 5,
      bottom: 5,
      left: 5,
    },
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
    // outerRing: {
    //       top: 5,
    //       right: 5,
    //       bottom: 5,
    //       left: 5,
    //     },
    tag: "四号谷地",
    tags: [],
    builtinEntities: createValley4ProtocolCoreBuiltinEntities(),
  },
  {
    id: "valley4_refugee_shelter",
    facilityLimits: {
      maps: [{ id: "map01_lv002", name: "谷地通道", deviceCount: 192, pressure: 256 }],
      areas: {
        valley4_refugee_shelter: {
          mapId: "map01_lv002",
          // 按仓库访问线满级扩建次数计入，预置可视基段和源桩不重复计入。
          fixedDeviceCount: 3,
          ignoredBuiltinDefinitionIds: VALLEY4_BUILTIN_BUS_DEFINITION_IDS,
        },
      },
    },
    name: "难民暂居处",
    // AI-REMOVED 2026-11-12:
    // Reason: 主区域和分区统一使用世界坐标 SceneAreaDefinition。
    // Trigger: REQ-048 已授权 D1 数据模型迁移。
    // Evidence: areas 保留原 ID、尺寸、名牌和外圈。
    // Replacement: 本对象的 areas。
    // Risk: Low；仅表达形式变更，有限空间范围不变。
    // Human Review: Required
    //
    // Original code:
    // placeableArea: {
    //       width: 40,
    //       height: 40,
    //     },
    areas: [{
      id: "valley4_refugee_shelter",
      bounds: { minX: 0, maxX: 40, minY: 0, maxY: 40 },
      outerRing: {
      top: 5,
      right: 5,
      bottom: 5,
      left: 5,
    },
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
    // outerRing: {
    //       top: 5,
    //       right: 5,
    //       bottom: 5,
    //       left: 5,
    //     },
    tag: "四号谷地",
    tags: [],
    builtinEntities: createValley4SmallBaseBuiltinEntities(),
  },
  {
    id: "valley4_infra_outpost",
    facilityLimits: {
      maps: [{ id: "map01_lv005", name: "源石研究园", deviceCount: 288, pressure: 384 }],
      areas: {
        valley4_infra_outpost: {
          mapId: "map01_lv005",
          // 按仓库访问线满级扩建次数计入，预置可视基段和源桩不重复计入。
          fixedDeviceCount: 3,
          ignoredBuiltinDefinitionIds: VALLEY4_BUILTIN_BUS_DEFINITION_IDS,
        },
      },
    },
    name: "基建前站",
    // AI-REMOVED 2026-11-12:
    // Reason: 主区域和分区统一使用世界坐标 SceneAreaDefinition。
    // Trigger: REQ-048 已授权 D1 数据模型迁移。
    // Evidence: areas 保留原 ID、尺寸、名牌和外圈。
    // Replacement: 本对象的 areas。
    // Risk: Low；仅表达形式变更，有限空间范围不变。
    // Human Review: Required
    //
    // Original code:
    // placeableArea: {
    //       width: 40,
    //       height: 40,
    //     },
    areas: [{
      id: "valley4_infra_outpost",
      bounds: { minX: 0, maxX: 40, minY: 0, maxY: 40 },
      outerRing: {
      top: 5,
      right: 5,
      bottom: 5,
      left: 5,
    },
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
    // outerRing: {
    //       top: 5,
    //       right: 5,
    //       bottom: 5,
    //       left: 5,
    //     },
    tag: "四号谷地",
    tags: [],
    builtinEntities: createValley4SmallBaseBuiltinEntities(),
  },
  {
    id: "valley4_rebuilt_command",
    facilityLimits: {
      maps: [{ id: "map01_lv007", name: "供能高地", deviceCount: 288, pressure: 384 }],
      areas: {
        valley4_rebuilt_command: {
          mapId: "map01_lv007",
          // 按仓库访问线满级扩建次数计入，预置可视基段和源桩不重复计入。
          fixedDeviceCount: 3,
          ignoredBuiltinDefinitionIds: VALLEY4_BUILTIN_BUS_DEFINITION_IDS,
        },
      },
    },
    name: "重建指挥部",
    // AI-REMOVED 2026-11-12:
    // Reason: 主区域和分区统一使用世界坐标 SceneAreaDefinition。
    // Trigger: REQ-048 已授权 D1 数据模型迁移。
    // Evidence: areas 保留原 ID、尺寸、名牌和外圈。
    // Replacement: 本对象的 areas。
    // Risk: Low；仅表达形式变更，有限空间范围不变。
    // Human Review: Required
    //
    // Original code:
    // placeableArea: {
    //       width: 40,
    //       height: 40,
    //     },
    areas: [{
      id: "valley4_rebuilt_command",
      bounds: { minX: 0, maxX: 40, minY: 0, maxY: 40 },
      outerRing: {
      top: 5,
      right: 5,
      bottom: 5,
      left: 5,
    },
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
    // outerRing: {
    //       top: 5,
    //       right: 5,
    //       bottom: 5,
    //       left: 5,
    //     },
    tag: "四号谷地",
    tags: [],
    builtinEntities: createValley4SmallBaseBuiltinEntities(),
  },
  {
    id: WULING_DRAFT_ID,
    isDraft: true,
    name: "草稿箱",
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
    // AI-REMOVED 2026-09-28:
    // Reason: 草稿箱取消左上角独立外环区。
    // Trigger: 用户要求删除该区域并更新对应测试。
    // Evidence: draft_box 改为仅保留主区域。
    // Replacement: 本对象的 placeableArea 与 outerRing。
    // Risk: 原独立区域内已有设备将判定为越界。
    // Human Review: Required
    // Original code:
    // subAreas: [{
    //   id: "draft_box_upper_left",
    //   position: { x: -60, y: -60 },
    //   placeableArea: { width: 0, height: 0 },
    //   outerRing: { top: 20, right: 20, bottom: 20, left: 20 },
    // }],
    tag: "武陵",
// AI-REMOVED 2026-10-12:
// Reason: 草稿箱不再通过标签放宽设备地理资格。
// Trigger: 用户确认设备地图与区域白名单重构。
// Evidence: 保留原有地区设备的草稿箱资格。
// Replacement: 设备 placementWhitelist 中的 draft_box 条目
// Risk: 旧标签不再提供放置资格；现有设备权限已迁入白名单。
// Human Review: Required
//
// Original code:
//     tags: [ALL_REGION_ENTITIES_BASE_TAG, DRAFT_BOX_BASE_TAG],
    tags: [DRAFT_BOX_BASE_TAG],
  },
  createOpenBase(VALLEY_DRAFT_ID, "四号谷地", true),
  createOpenBase(REGIONAL_BASE_ID, REGIONAL_REGION, false),
  createOpenBase(REGIONAL_DRAFT_ID, REGIONAL_REGION, true),
];
