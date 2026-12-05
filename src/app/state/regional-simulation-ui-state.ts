// AI-REMOVED 2026-12-05:
// Reason: 区域多基地仿真提升为正式能力。
// Trigger: 用户要求在支持的地图恒开启并取消选项。
// AI-CORRECTION 2026-12-06: 恒定解锁基地面板开关；实际仿真模式继续由该开关选择。
// Evidence: AppSettings 按当前地图的仿真引擎派生区域能力，工作台无需另存实验状态。
// Replacement: src/app/host/app-host.ts 的 AppSettings 投影。
// Risk: Low
// Human Review: Required
// Original code:
// import { makeAutoObservable } from "mobx";
// import {
//   readRegionalMultiBaseExperimentalEnabled,
// } from "@/shared/storage/regional-simulation-settings";
//
// /**
//  * 区域多基地仿真的 App 层 UI 状态。
//  * 实验性总开关由设置对话框控制器写入；基地面板开关只在 stop 状态可写。
//  */
// /** AI-CORRECTION 2026-09-20: 此对象仅保留实验门控与展示计数；基地面板选择由 AppSettings.regionalMultiBaseEnabled 投影公开。 */
// /** AI-CORRECTION 2026-09-25: 单基地可启动 Dense 区域模式，展示计数已移除；此对象只保留实验门控。 */
// class RegionalSimulationUiState {
//   /** “允许多个基地同时运行”实验性设置；持久化到本地设置。 */
//   // AI-CORRECTION 2026-10-12: 个人配置由工作台创建时恢复，导入模块不访问存储。
//   public experimentalEnabled = false;
//   // AI-REMOVED 2026-08-19:
//   // Reason: “同时运行所有基地”不能在 App UI state 与 SimulationState 中保存两份可变状态。
//   // Trigger: 用户要求 SimulationMode 在未启动仿真时也可观察，并成为唯一事实来源。
//   // Evidence: 原字段需要由 BasePanel 手工同步，设置关闭、编辑态和 Action 拒绝切换时均可能漂移。
//   // Replacement: workspace.simulation.state.simulationMode。
//   // Risk: Low
//   // Human Review: Required
//   //
//   // Original code:
//   // /** “同时运行所有基地”基地面板开关，默认关闭，应用重载即复位。 */
//   // public allBasesEnabled = false;
//   // AI-REMOVED 2026-09-25:
//   // Reason: Dense 单基地合图可用，界面不再需要同地区其他基地数量。
//   // Trigger: 草稿箱只有一个基地且区域模式仍可启动。
//   // Evidence: BasePanel 的唯一读取点已移除。
//   // Replacement: None
//   // Risk: Low
//   // Human Review: Required
//   // Original code:
//   // /** 当前区域其他基地数量。 */
//   // public siblingBaseCount = 0;
//
//   public constructor() {
//     makeAutoObservable(this);
//   }
//
//   public loadPersisted(): void {
//     this.experimentalEnabled = readRegionalMultiBaseExperimentalEnabled();
//   }
//
//   public reset(): void {
//     this.experimentalEnabled = false;
//     // AI-REMOVED 2026-08-19:
//     // Reason: App UI state 不再持有多基地模式，reset 只复位其拥有的 UI 字段。
//     // Trigger: SimulationMode 单一事实源改造。
//     // Evidence: 模式复位由 SimulationAction.setRegionalMultiBaseEnabled(false) 负责。
//     // Replacement: SimulationStateReadWrite.simulationMode。
//     // Risk: Low
//     // Human Review: Required
//     //
//     // Original code:
//     // this.allBasesEnabled = false;
//     // AI-CORRECTION 2026-09-20: 模式不再由 Action 或组合根复位；每次 Simulation.start 都从 AppSettings 固化独立会话模式。
//     // AI-REMOVED 2026-09-25:
//     // Reason: siblingBaseCount 状态已移除。
//     // Trigger: Dense 单基地合图不再需要同地区基地数门禁。
//     // Evidence: BasePanel 不再读取此状态。
//     // Replacement: None
//     // Risk: Low
//     // Human Review: Required
//     // Original code:
//     // this.siblingBaseCount = 0;
//   }
// }
//
// export const regionalSimulationUiState = new RegionalSimulationUiState();
