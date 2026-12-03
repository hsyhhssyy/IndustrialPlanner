import type { SimulationContract } from "@/domain/simulation/simulation-contract";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import type { WorldDocument } from "@/domain/document/world-document";
import type { SimulationEngineKind } from "@/domain/simulation/types/simulation-types";
import type { SnapshotStoreReadWrite } from "@/shared/snapshot/snapshot-store";
// AI-REMOVED 2026-09-25:
// Reason: 跨基地关系已迁入出口世界文档，移除 App 关系权威的装配和接口。
// Trigger: REQ-038 及用户授权修改 main。
// Evidence: Editor 文档集合与 listDocumentRegionalDarkPipeLinks 已统一提供当前关系。
// Replacement: src/shared/dark-pipe-link.ts:listDocumentRegionalDarkPipeLinks。
// Risk: Legacy 单基地和区域启动保护需回归。
// Human Review: Required
// Original code:
// import type { RegionalDarkPipeLink } from "@/shared/dark-pipe-link";
import type { CompiledSimulationTopology } from "./types";
import type { SimulationStateReadWrite } from "./state";
import type { SimulationInternalAction } from "./internal-action";

export interface SimulationHost extends SimulationContract {
  readonly engineKind: SimulationEngineKind;
  workspace: WorkspaceContract;
  topology: SnapshotStoreReadWrite<CompiledSimulationTopology | null>;
  internalState: SimulationStateReadWrite;
  internalActions: SimulationInternalAction;
  dispose: () => void;
}

export interface MapSimulationSession extends SimulationContract {
  readonly internalActions?: SimulationInternalAction;
  dispose(): void;
}

export interface MapSimulationHost extends MapSimulationSession {
  readonly workspace: WorkspaceContract;
  readonly internalActions: SimulationInternalAction;
}

export type MapSimulationHostFactory = (
  workspace: WorkspaceContract,
  options: CreateSimulationHostOptions,
  runBlueprint: SimulationContract["actions"]["runBlueprint"],
) => MapSimulationSession;

export type SimulationHostWorkerMode = "auto" | "runtime";

export interface CreateSimulationHostOptions {
  readonly engineKind?: SimulationEngineKind;
  /** 测试可按地区装配独立会话，与生产引擎注册表隔离。 */
  readonly resolveMapEngine?: (regionTag: string, baseId: string) => MapSimulationHostFactory | null;
  readonly workerMode?: SimulationHostWorkerMode;
  /** 实时 Dense 会话的初始 tick 频率；默认 4，后续仍使用既有动态调频。 */
  readonly initialFactorioDenseTickRate?: 2 | 4;
  /** 独立 Dense 蓝图验证的真实 tick 频率；默认沿用 Dense 引擎频率。 */
  readonly blueprintFactorioDenseTickRate?: 2 | 4;
  /** 调试模式下的轻量性能统计开关。 */
  readonly getPerfEnabled?: () => boolean;
  /** 完整 Worker debugData 快照开关；应由调用方同时应用调试模式总开关。 */
  readonly getDebugDataEnabled?: () => boolean;
  readonly getActiveActivityIds?: () => readonly string[];
  // AI-REMOVED 2026-11-28:
  // Reason: 运行文档装配属于通用单基地 Host，注册表由 Workspace 持有。
  // Trigger: ST3-RQ-005 后续要求正常画布可复用仿真外部条件。
  // Evidence: 供料使用已有 Registry 设备，调用时不再替换注册表。
  // Replacement: prepareSimulationDocument。
  // Risk: Low；缺省保持原样，区域多基地路径不调用。
  // Human Review: Required
  // Original code:
  // /** 仅供 Dense 单基地嵌入会话在放置与缺失定义准入后增加仿真私有输入。 */
  // readonly getEmbedSupplySimulationInput?: (document: WorldDocument) => {
  //   readonly document: WorldDocument;
  //   readonly registry: RegistryContract;
  // };
  /** 单基地准入后构造仿真运行文档。回调不得修改传入的场景文档。 */
  readonly prepareSimulationDocument?: (document: WorldDocument) => WorldDocument;
  /** 按基地中文地区 tag 读取地区资源供给。 */
  readonly getRegionalResourceSettings?: (regionTag: string) => readonly import("./types").RegionalResourceSupplySetting[];
// AI-REMOVED 2026-09-25:
// Reason: 跨基地关系已迁入出口世界文档，移除 App 关系权威的装配和接口。
// Trigger: REQ-038 及用户授权修改 main。
// Evidence: Editor 文档集合与 listDocumentRegionalDarkPipeLinks 已统一提供当前关系。
// Replacement: src/shared/dark-pipe-link.ts:listDocumentRegionalDarkPipeLinks。
// Risk: Legacy 单基地和区域启动保护需回归。
// Human Review: Required
// Original code:
//   /** 按基地中文地区 tag 读取跨基地暗管连接。 */
//   readonly getRegionalDarkPipeLinks?: (regionTag: string) => readonly RegionalDarkPipeLink[];
}

export type SimulationHostFactory = (
  workspace: WorkspaceContract,
  options: CreateSimulationHostOptions,
  runBlueprint: SimulationContract["actions"]["runBlueprint"],
) => SimulationHost;
