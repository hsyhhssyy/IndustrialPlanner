// @vitest-environment jsdom

import { runInAction } from "mobx";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  downloadGameBlueprintCompatibilityIssues,
  downloadOfficialBlueprintForTransfer,
  exportOfficialBlueprintForTransfer,
  resolveOfficialBlueprintFileName,
  resolveOfficialBlueprintIssuesFileName,
  serializeGameBlueprintCompatibilityIssues,
  serializeOfficialBlueprintForTransfer,
} from "@/app/blueprint/blueprint-transfer";
import { BlueprintPreviewDialog } from "@/app/shell/dialogs/blueprint-preview-dialog";
import { BasePanel } from "@/app/shell/panels/base-panel";
import { createBlueprintDocument, type BlueprintDocument } from "@/domain/document/blueprint-document";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import { createWorkspaceState } from "@/domain/document/workspace-state";
import { createWorldDocument, type SlotLinkDefinition, type WorldEntity } from "@/domain/document/world-document";
import { createRegistryContract } from "@/registry";
import { ORANGE_BLUEPRINT_ROOT } from "@/shared/blueprints/blueprint-library";
import { createDarkPipeSlotLink } from "@/shared/dark-pipe-link";
import { readOrangeCloudAccount, refreshOrangeCloudAccount } from "@/shared/storage/orange-cloud-account";
import { bindOrangeCloudData, orangeCloudAssetKey, type OrangeCloudAsset, type OrangeCloudView } from "@/shared/storage/orange-cloud-data";
import { EXPERIMENT_SETTINGS_KEY, ORANGE_CLOUD_MODE_KEY } from "@/shared/storage/orange-cloud-settings";
import {
  createAppTestHost as createUntrackedAppTestHost,
  createEditorTestHost as createUntrackedEditorTestHost,
} from "@/tests/helpers/app-test-workspace";
import { createFakeIndexedDbFactory } from "@/tests/shared/fake-indexed-db";

const trackedApps = new Set<ReturnType<typeof createUntrackedAppTestHost>>();
const trackedEditors = new Set<ReturnType<typeof createUntrackedEditorTestHost>>();
const trackedCloudDisposers = new Set<() => void>();

function createWorkspace(): WorkspaceContract {
  return {
    state: createWorkspaceState(),
    registry: createRegistryContract(),
    app: null,
    editor: null,
    render: null,
    simulation: null,
    sync: null,
    audio: null,
    blueprintPlanner: null,
  };
}

function createAppHost(workspace: WorkspaceContract) {
  const host = createUntrackedAppTestHost(workspace);
  trackedApps.add(host);
  return host;
}

function createEditorHost(workspace: WorkspaceContract) {
  const host = createUntrackedEditorTestHost(workspace);
  trackedEditors.add(host);
  return host;
}

function makeEntity(
  id: string,
  definitionId: string,
  x: number,
  y: number,
  config: Record<string, unknown> = {},
): WorldEntity {
  return {
    id,
    definitionId,
    position: { x, y },
    rotation: 0,
    config,
    tags: [],
  };
}

function makeBlueprint(options: {
  readonly blueprintId?: string;
  readonly name: string;
  readonly description?: string;
  readonly baseId?: string;
  readonly entities: readonly WorldEntity[];
  readonly slotLinks?: readonly SlotLinkDefinition[];
}): BlueprintDocument {
  const entities: Record<string, WorldEntity> = {};
  const entityOrder: string[] = [];
  for (const entity of options.entities) {
    entities[entity.id] = entity;
    entityOrder.push(entity.id);
  }
  return createBlueprintDocument({
    blueprintId: options.blueprintId,
    name: options.name,
    description: options.description ?? "",
    baseId: options.baseId ?? "draft_box",
    initialGridPoint: { x: 0, y: 0 },
    entities,
    entityOrder,
    slotLinks: [...(options.slotLinks ?? [])],
  });
}

async function flushAsync() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("official blueprint export UI & base problem integration", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeAll(() => {
    sessionStorage.setItem("big_hand", "1");
  });

  afterAll(() => {
    sessionStorage.removeItem("big_hand");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());
    vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })));
  });

  afterEach(async () => {
    act(() => {
      root.unmount();
    });
    container.remove();
    for (const dispose of trackedCloudDisposers) {
      dispose();
    }
    trackedCloudDisposers.clear();
    for (const app of trackedApps) {
      app.dispose();
    }
    trackedApps.clear();
    for (const editor of trackedEditors) {
      try {
        await editor.internalDocuments.flush();
      } finally {
        editor.dispose();
      }
    }
    trackedEditors.clear();
    localStorage.clear();
    vi.unstubAllGlobals();
    refreshOrangeCloudAccount();
    vi.restoreAllMocks();
  });

  describe("blueprint-transfer 官方蓝图导出与问题清单辅助函数", () => {
    it("生成安全文件名、导出仅含目标格式字段的交换文件且不污染原蓝图", () => {
      const registry = createRegistryContract();
      const blueprint = makeBlueprint({
        name: "  测试: 导出/官方*蓝图?  ",
        entities: [
          makeEntity("s1", "storager_1", 0, 0, {
            channelRecipes: { warehouse_submit: "r_warehouse_submit" },
          }),
          makeEntity("g1", "grinder_1", 4, 0),
        ],
      });
      const snapshot = structuredClone(blueprint);

      expect(resolveOfficialBlueprintFileName(blueprint.name)).toBe("测试_-导出_官方_蓝图_-official.json");
      expect(resolveOfficialBlueprintIssuesFileName(blueprint.name)).toBe("测试_-导出_官方_蓝图_-official-issues.json");

      const result = exportOfficialBlueprintForTransfer(blueprint, registry);
      expect(blueprint).toEqual(snapshot);
      expect(result.issues).toEqual([]);
      expect(result.blueprint).not.toBeNull();

      const parsed = JSON.parse(serializeOfficialBlueprintForTransfer(result.blueprint!)) as Record<string, unknown>;
      expect(Object.keys(parsed).sort()).toEqual([
        "blue_print_data",
        "blueprint_name",
        "format",
        "share_code",
      ]);
      expect(parsed.format).toBe("akeblueprint/1");
      expect(parsed.share_code).toBe("");
    });

    it("正确序列化无问题、告警及 blueprint: null 阻断场景的独立问题清单并触发下载", async () => {
      const registry = createRegistryContract();
      const blockedBlueprint = makeBlueprint({
        blueprintId: "blocked-bp",
        name: "阻断测试蓝图",
        entities: [makeEntity("box_off", "storager_1", 3, 7, {})],
        slotLinks: [
          createDarkPipeSlotLink({
            inletEntityId: "missing_in",
            outletEntityId: "missing_out",
          }),
        ],
      });
      const snapshot = structuredClone(blockedBlueprint);

      const result = exportOfficialBlueprintForTransfer(blockedBlueprint, registry);
      expect(blockedBlueprint).toEqual(snapshot);
      expect(result.blueprint).toBeNull();

      const issuesJson = serializeGameBlueprintCompatibilityIssues({
        blueprintName: blockedBlueprint.name,
        blueprintId: blockedBlueprint.blueprintId,
        result,
      });
      const parsedIssues = JSON.parse(issuesJson) as {
        blueprintName: string;
        blueprintId: string;
        exportable: boolean;
        summary: { totalCount: number; errorCount: number; warningCount: number };
        issues: Array<{ code: string; severity: string; entityId?: string; position?: { x: number; y: number } }>;
      };

      expect(parsedIssues.blueprintName).toBe("阻断测试蓝图");
      expect(parsedIssues.blueprintId).toBe("blocked-bp");
      expect(parsedIssues.exportable).toBe(false);
      expect(parsedIssues.summary.errorCount).toBeGreaterThanOrEqual(1);
      expect(parsedIssues.summary.warningCount).toBeGreaterThanOrEqual(1);
      expect(parsedIssues.issues.some((i) => i.code === "DARK_PIPE_LINK_BROKEN" && i.severity === "error")).toBe(true);
      expect(parsedIssues.issues.some((i) =>
        i.code === "STORAGER_WIRELESS_SUBMIT_DISABLED"
        && i.severity === "warning"
        && i.entityId === "box_off"
        && i.position?.x === 3
        && i.position?.y === 7,
      )).toBe(true);

      // 校验下载 helper（仅 Blob 与文件名）
      const createObjectURL = vi.fn<(blob: Blob) => string>(() => "blob:issues");
      const revokeObjectURL = vi.fn();
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
      vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });

      downloadGameBlueprintCompatibilityIssues({
        blueprintName: blockedBlueprint.name,
        blueprintId: blockedBlueprint.blueprintId,
        result,
      });
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:issues");
      expect(clickSpy).toHaveBeenCalledTimes(1);
      const issuesBlob = createObjectURL.mock.calls[0]?.[0];
      expect(await issuesBlob?.text()).toContain("DARK_PIPE_LINK_BROKEN");

      const cleanBlueprint = makeBlueprint({
        name: "可下载官方蓝图",
        entities: [makeEntity("g1", "grinder_1", 0, 0)],
      });
      const cleanResult = exportOfficialBlueprintForTransfer(cleanBlueprint, registry);
      downloadOfficialBlueprintForTransfer(cleanResult.blueprint!);
      expect(createObjectURL).toHaveBeenCalledTimes(2);
      const jsonBlob = createObjectURL.mock.calls[1]?.[0];
      expect(await jsonBlob?.text()).toContain("akeblueprint/1");
    });
  });

  describe("BasePanel 问题面板实时刷新、去重与点击定位", () => {
    it("仅关闭无线提交的协议储存箱显示问题，点击精确定位，重启无线提交后问题消失", async () => {
      const workspace = createWorkspace();
      const editor = createEditorHost(workspace);
      await editor.internalDocuments.ready();
      const baseDoc = createWorldDocument({ baseId: "wuling_protocol_core" });
      editor.internalDocument.setSnapshot({
        ...baseDoc,
        entities: {
          "protocol-core:wuling_protocol_core": makeEntity("protocol-core:wuling_protocol_core", "sp_hub_1", 0, 0),
          "box-on": makeEntity("box-on", "storager_1", 10, 10, {
            channelRecipes: { warehouse_submit: "r_warehouse_submit" },
          }),
          "box-off": makeEntity("box-off", "storager_1", 15, 10, {}),
        },
        entityOrder: ["protocol-core:wuling_protocol_core", "box-on", "box-off"],
      });

      const appHost = createAppHost(workspace);
      const focusSpy = vi.spyOn(appHost.mainCanvas, "focusOnProblemEntity");

      await act(async () => {
        root.render(<BasePanel appHost={appHost} active />);
        await flushAsync();
      });

      let rows = container.querySelectorAll('[data-problem-row], .base-problem-row');
      expect(rows).toHaveLength(1);
      expect(rows[0]?.getAttribute("data-problem-severity")).toBe("warning");
      expect(rows[0]?.getAttribute("data-problem-entity-id")).toBe("box-off");
      expect(rows[0]?.textContent).toContain("无法导出已关闭的无线提交");

      const button = rows[0]?.querySelector("button") as HTMLButtonElement | null;
      expect(button).not.toBeNull();
      await act(async () => {
        button?.click();
      });
      expect(focusSpy).toHaveBeenCalledTimes(1);
      expect(focusSpy).toHaveBeenCalledWith("box-off");
      expect(document.body.querySelector(".base-problem-popover-text")?.textContent).toContain("(15, 10)");

      // 重新开启 box-off 的无线提交 → 问题立刻消失
      await act(async () => {
        editor.actions.patchEntityConfig("box-off", {
          channelRecipes: { warehouse_submit: "r_warehouse_submit" },
        });
        await flushAsync();
      });

      expect(container.querySelectorAll(".base-problem-row")).toHaveLength(0);
      expect(container.querySelector(".base-problem-empty")?.textContent).toBe("无");

      // 再次关闭 box-on → 立即针对 box-on 标黄
      await act(async () => {
        editor.actions.patchEntityConfig("box-on", {
          channelRecipes: {},
        });
        await flushAsync();
      });
      rows = container.querySelectorAll(".base-problem-row");
      expect(rows).toHaveLength(1);
      expect(rows[0]?.getAttribute("data-problem-entity-id")).toBe("box-on");
    });

    it.each([
      { rowTop: 157, overlapsFocus: true },
      { rowTop: 12, overlapsFocus: false },
    ])("问题详情仅在遮挡 1×1 聚焦目标时移开（行顶 $rowTop）", async ({ rowTop, overlapsFocus }) => {
      vi.stubGlobal("innerWidth", 764);
      vi.stubGlobal("innerHeight", 345);
      const measureElement = HTMLElement.prototype.getBoundingClientRect;
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
        if (this.matches(".base-problem-row, .base-problem-button")) {
          return new DOMRect(60, rowTop, 149, 32);
        }
        if (this.matches(".base-problem-popover")) {
          return new DOMRect(Number.parseFloat(this.style.left), Number.parseFloat(this.style.top), 300, 115.59);
        }
        return measureElement.call(this);
      });
      const workspace = createWorkspace();
      const editor = createEditorHost(workspace);
      await editor.internalDocuments.ready();
      editor.internalDocument.setSnapshot({
        ...createWorldDocument({ baseId: "wuling_protocol_core" }),
        entities: {
          "pipe-fast": makeEntity("pipe-fast", "pipe_admission", 25, 16, {
            "portGroups[0].ports[0].admissionRule": {
              itemId: "item_liquid_water", limit: null, perMinuteLimit: 90,
            },
          }),
        },
        entityOrder: ["pipe-fast"],
      });
      const appHost = createAppHost(workspace);
      const canvas = appHost.mainCanvas;
      canvas.view.actions.setViewportClientRect({ left: 230, top: 20, width: 534, height: 325 });
      await act(async () => {
        root.render(<BasePanel appHost={appHost} active />);
        await flushAsync();
      });

      const button = container.querySelector<HTMLButtonElement>('[data-problem-entity-id="pipe-fast"] button')!;
      await act(async () => { button.click(); });
      const popup = document.body.querySelector<HTMLDivElement>(".base-problem-popover")!;
      expect(popup.style.top).toBe(`${rowTop}px`);
      expect(popup.textContent).toContain("60");

      await act(async () => { canvas.view.actions.advance(750); });
      expect(canvas.problemFocusHighlight?.entityId).toBe("pipe-fast");
      const placed = popup.getBoundingClientRect();
      const halfCell = canvas.view.state.gridCellPixelSize / 2;
      expect(placed.right <= 497 - halfCell || placed.left >= 497 + halfCell
        || placed.bottom <= 182.5 - halfCell || placed.top >= 182.5 + halfCell).toBe(true);
      expect(popup.style.top !== `${rowTop}px` || popup.style.left !== "215px").toBe(overlapsFocus);

      await act(async () => { canvas.clearProblemFocus(); });
      expect(popup.getBoundingClientRect().toJSON()).toEqual(placed.toJSON());
      await act(async () => { button.click(); });
      expect(document.body.querySelector(".base-problem-popover")).toBeNull();
    });

    it("既有黄色提示（自定义端口优先级、作弊设备、无限槽位、管道超速）去重并全部支持点击定位，且保留停电运行态", async () => {
      const workspace = createWorkspace();
      const editor = createEditorHost(workspace);
      await editor.internalDocuments.ready();
      const baseDoc = createWorldDocument({ baseId: "wuling_protocol_core" });
      editor.internalDocument.setSnapshot({
        ...baseDoc,
        entities: {
          "cheat-1": makeEntity("cheat-1", "cheat_infinite_solid", 2, 2),
          "priority-box": makeEntity("priority-box", "storager_1", 6, 2, {
            channelRecipes: { warehouse_submit: "r_warehouse_submit" },
            customPortPriorityGroups: true,
            portPriorityGroups: { "item_input:in_s_0": 2 },
            "storageSlotGroups[0].slots[0].ignoreStock": true,
          }),
          "pipe-fast": makeEntity("pipe-fast", "pipe_admission", 12, 2, {
            "portGroups[0].ports[0].admissionRule": {
              itemId: "item_liquid_water",
              limit: null,
              perMinuteLimit: 90,
            },
          }),
        },
        entityOrder: ["cheat-1", "priority-box", "pipe-fast"],
        documentSettings: {
          ...baseDoc.documentSettings,
          powerMode: "real",
        },
      });

      workspace.simulation = {
        state: { runningState: "stop" },
        queries: {
          getStatusRuntimeJson: vi.fn(() => "{}"),
          getDocumentRuntimeStatus: vi.fn(() => ({
            tickNumber: 1,
            standardTickRate: 20,
            tickRate: 20,
            totalPowerDemand: 100,
            currentPowerGeneration: 20,
            isPowerOutage: true,
            baseBatteryJoules: 0,
            baseBatteryCapacity: 0,
          })),
          getDeviceRuntimeStatus: vi.fn(() => null),
          getPipeFluidItemId: vi.fn(() => null),
          isPipeDeviceSlotOccupied: vi.fn(() => false),
          getWarehouseStats: vi.fn(() => null),
        },
      } as unknown as NonNullable<WorkspaceContract["simulation"]>;

      const appHost = createAppHost(workspace);
      const focusSpy = vi.spyOn(appHost.mainCanvas, "focusOnProblemEntity");

      await act(async () => {
        root.render(<BasePanel appHost={appHost} active />);
        await flushAsync();
      });

      // 停电态 UI 正常运行
      expect(container.querySelector(".power-bar-label")?.classList.contains("power-bar-outage")).toBe(true);

      const rows = Array.from(container.querySelectorAll(".base-problem-row"));
      // 预期：priority-box 有 2 条（自定义端口优先级 + 不可能无限资源），cheat-1 有 1 条，pipe-fast 有 1 条 => 共 4 条
      expect(rows).toHaveLength(4);
      expect(rows.filter((r) => r.getAttribute("data-problem-entity-id") === "cheat-1")).toHaveLength(1);
      expect(rows.filter((r) => r.getAttribute("data-problem-entity-id") === "priority-box")).toHaveLength(2);
      expect(rows.filter((r) => r.getAttribute("data-problem-entity-id") === "pipe-fast")).toHaveLength(1);

      const priorityRow = rows.find((r) =>
        r.getAttribute("data-problem-entity-id") === "priority-box"
        && r.textContent?.includes("端口优先级组"),
      );
      expect(priorityRow).toBeDefined();
      await act(async () => {
        priorityRow?.querySelector("button")?.click();
      });
      expect(focusSpy).toHaveBeenCalledWith("priority-box");
    });
  });

  describe("BlueprintPreviewDialog 蓝图库导出官方蓝图 JSON UI", () => {
    it("仅针对选中蓝图 B 计算并导出，不读取画布 A 错误且不污染原蓝图 B", async () => {
      const workspace = createWorkspace();
      const editor = createEditorHost(workspace);
      await editor.internalDocuments.ready();
      // 当前画布 A 存在多种不兼容配置
      const canvasADoc = createWorldDocument({ baseId: "wuling_protocol_core" });
      editor.internalDocument.setSnapshot({
        ...canvasADoc,
        entities: {
          "canvas-a-cheat": makeEntity("canvas-a-cheat", "cheat_infinite_solid", 0, 0),
          "canvas-a-off": makeEntity("canvas-a-off", "storager_1", 4, 0, {}),
        },
        entityOrder: ["canvas-a-cheat", "canvas-a-off"],
      });

      const appHost = createAppHost(workspace);

      // 蓝图库选中蓝图 B（干净无问题）
      const cleanB = makeBlueprint({
        blueprintId: "bp-b-clean",
        name: "蓝图B-纯净",
        entities: [
          makeEntity("b1", "storager_1", 0, 0, {
            channelRecipes: { warehouse_submit: "r_warehouse_submit" },
          }),
        ],
      });
      const snapshotB = structuredClone(cleanB);

      appHost.blueprintPreview.open({
        ...cleanB,
        parentFolderId: null,
      });

      await act(async () => {
        root.render(<BlueprintPreviewDialog appHost={appHost} controller={appHost.blueprintPreview} />);
        await flushAsync();
      });

      const exportOfficialButton = container.querySelector(
        '[data-ui-button-id="blueprint-preview-export-official-button"]',
      ) as HTMLButtonElement | null;
      expect(exportOfficialButton).not.toBeNull();

      await act(async () => {
        exportOfficialButton?.click();
        await flushAsync();
      });

      expect(cleanB).toEqual(snapshotB);
      expect(container.querySelector('[data-blueprint-official-export-panel]')).not.toBeNull();
      expect(container.querySelector('[data-official-export-status]')?.getAttribute("data-official-export-status")).toBe("clean");
      expect(container.querySelector('[data-official-export-empty-issues]')).not.toBeNull();
      expect(container.textContent).not.toContain("cheat_infinite_solid");
      expect(container.textContent).not.toContain("canvas-a-off");

      const saveJsonBtn = container.querySelector(
        '[data-ui-button-id="blueprint-preview-official-export-save-button"]',
      ) as HTMLButtonElement | null;
      expect(saveJsonBtn?.disabled).toBe(false);

      // 返回预览后切回原预览卡片
      const backBtn = container.querySelector(
        '[data-ui-button-id="blueprint-preview-official-export-back-button"]',
      ) as HTMLButtonElement | null;
      await act(async () => {
        backBtn?.click();
      });
      expect(container.querySelector('[data-blueprint-official-export-panel]')).toBeNull();
    });

    it("展示选中蓝图 B 的全部告警与阻断错误：阻断时禁用保存 JSON，仍可复制与保存问题清单", async () => {
      const workspace = createWorkspace();
      const appHost = createAppHost(workspace);
      const writeText = vi.fn(async (_text: string) => {});
      vi.stubGlobal("navigator", {
        ...navigator,
        clipboard: { writeText },
      });
      const createObjectURL = vi.fn<(blob: Blob) => string>(() => "blob:official-issues");
      const revokeObjectURL = vi.fn();
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
      vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });

      const blockedB = makeBlueprint({
        blueprintId: "bp-b-blocked",
        name: "蓝图B-阻断与告警",
        description: "包含不可导出说明与断裂暗管",
        entities: [
          makeEntity("b_storager_off", "storager_1", 5, 9, {}),
        ],
        slotLinks: [
          createDarkPipeSlotLink({
            inletEntityId: "missing_in",
            outletEntityId: "missing_out",
          }),
        ],
      });
      const snapshotB = structuredClone(blockedB);

      appHost.blueprintPreview.open({
        ...blockedB,
        parentFolderId: null,
      });

      await act(async () => {
        root.render(<BlueprintPreviewDialog appHost={appHost} controller={appHost.blueprintPreview} />);
        await flushAsync();
      });

      await act(async () => {
        (container.querySelector('[data-ui-button-id="blueprint-preview-export-official-button"]') as HTMLButtonElement)?.click();
        await flushAsync();
      });

      expect(blockedB).toEqual(snapshotB);
      expect(container.querySelector('[data-official-export-status]')?.getAttribute("data-official-export-status")).toBe("blocked");

      const issueRows = Array.from(container.querySelectorAll('[data-official-export-issue-row]'));
      expect(issueRows.length).toBeGreaterThanOrEqual(3);
      expect(issueRows.some((el) =>
        el.getAttribute("data-issue-code") === "DARK_PIPE_LINK_BROKEN"
        && el.getAttribute("data-issue-severity") === "error",
      )).toBe(true);
      expect(issueRows.some((el) =>
        el.getAttribute("data-issue-code") === "STORAGER_WIRELESS_SUBMIT_DISABLED"
        && el.getAttribute("data-issue-severity") === "warning"
        && el.textContent?.includes("b_storager_off")
        && el.textContent?.includes("(5, 9)"),
      )).toBe(true);

      // blueprint === null 时保存官方 JSON 按钮禁用
      const saveOfficialBtn = container.querySelector(
        '[data-ui-button-id="blueprint-preview-official-export-save-button"]',
      ) as HTMLButtonElement | null;
      expect(saveOfficialBtn?.disabled).toBe(true);

      // 复制问题清单可用且包含阻断与告警
      const copyIssuesBtn = container.querySelector(
        '[data-ui-button-id="blueprint-preview-official-export-copy-issues-button"]',
      ) as HTMLButtonElement | null;
      expect(copyIssuesBtn?.disabled).toBe(false);
      await act(async () => {
        copyIssuesBtn?.click();
        await flushAsync();
      });
      expect(writeText).toHaveBeenCalledTimes(1);
      const copied = JSON.parse(writeText.mock.calls[0]?.[0] ?? "{}") as { exportable: boolean; issues: Array<{ code: string }> };
      expect(copied.exportable).toBe(false);
      expect(copied.issues.some((i) => i.code === "DARK_PIPE_LINK_BROKEN")).toBe(true);
      expect(copied.issues.some((i) => i.code === "STORAGER_WIRELESS_SUBMIT_DISABLED")).toBe(true);

      // 保存问题清单文件可用
      const saveIssuesBtn = container.querySelector(
        '[data-ui-button-id="blueprint-preview-official-export-save-issues-button"]',
      ) as HTMLButtonElement | null;
      expect(saveIssuesBtn?.disabled).toBe(false);
      await act(async () => {
        saveIssuesBtn?.click();
        await flushAsync();
      });
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
    });

    it("云端蓝图记录通过 withCurrentRecord 先拉取完整正文再生成官方蓝图导出", async () => {
      vi.stubGlobal("location", new URL("https://endfield.hsyhhssyy.net/"));
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
        code: 200, data: { uid: "acct-1", nickname: "测试账号", avatar: null },
      }))));
      localStorage.setItem(EXPERIMENT_SETTINGS_KEY, JSON.stringify({ values: { "other-experimental-features": true } }));
      localStorage.setItem(ORANGE_CLOUD_MODE_KEY, "true");
      localStorage.setItem("v3-yituliu-session", JSON.stringify({
        id: "sess-1",
        uid: "acct-1",
        name: "测试账号",
        avatar: null,
        accessToken: "token",
        refreshToken: null,
        expiresAt: Date.now() + 600_000,
      }));
      refreshOrangeCloudAccount();
      const account = readOrangeCloudAccount();
      expect(account.canSync).toBe(true);

      const remoteDoc = makeBlueprint({
        blueprintId: "cloud-bp-1",
        name: "云端最新版蓝图",
        entities: [
          makeEntity("cloud-box-off", "storager_1", 1, 2, {}),
        ],
      });
      const cloudAsset: OrangeCloudAsset = {
        collection: "blueprints",
        assetId: "cloud-bp-1",
        revision: 4,
        value: { ...remoteDoc, kind: "blueprint", parentFolderId: null },
        blueprintSummary: {
          name: remoteDoc.name,
          description: "",
          updatedAt: remoteDoc.updatedAt,
          parentFolderId: null,
        },
        contentHash: "hash-1",
        deletedAt: null,
      };
      const cloudView: OrangeCloudView = {
        accountKey: account.accountKey!,
        sessionId: account.sessionId!,
        recordId: 1,
        assets: {
          [orangeCloudAssetKey("blueprints", "cloud-bp-1")]: cloudAsset,
        },
      };
      const readSpy = vi.fn(async () => cloudView);
      const disposeCloud = bindOrangeCloudData({
        read: readSpy,
        write: vi.fn(async () => cloudView),
        replaceConflict: vi.fn(),
        retry: vi.fn(),
        queueCanvas: vi.fn(),
        discard: vi.fn(),
        pending: vi.fn(),
        status: vi.fn(),
        saveLocally: async (_op, save) => await save(),
      });
      trackedCloudDisposers.add(disposeCloud);

      const workspace = createWorkspace();
      const appHost = createAppHost(workspace);

      // 打开时先给旧版本地缓存正文（无警告），点击导出官方蓝图时 withCurrentRecord 会拉取远端最新含关闭无线提交的正文
      const staleLocalRecord = makeBlueprint({
        blueprintId: "cloud-bp-1",
        name: "云端旧副本",
        entities: [
          makeEntity("cloud-box-on", "storager_1", 1, 2, {
            channelRecipes: { warehouse_submit: "r_warehouse_submit" },
          }),
        ],
      });
      appHost.blueprintPreview.open({
        ...staleLocalRecord,
        parentFolderId: ORANGE_BLUEPRINT_ROOT,
      });

      await act(async () => {
        root.render(<BlueprintPreviewDialog appHost={appHost} controller={appHost.blueprintPreview} />);
        await flushAsync();
      });

      await act(async () => {
        (container.querySelector('[data-ui-button-id="blueprint-preview-export-official-button"]') as HTMLButtonElement)?.click();
        await flushAsync();
      });

      expect(readSpy).toHaveBeenCalledTimes(1);
      expect(readSpy).toHaveBeenCalledWith({
        items: [{ collection: "blueprints", assetId: "cloud-bp-1" }],
      });
      expect(container.querySelector('[data-blueprint-official-export-panel]')?.textContent).toContain("云端最新版蓝图");
      expect(container.querySelector('[data-issue-code="STORAGER_WIRELESS_SUBMIT_DISABLED"]')).not.toBeNull();
    });

    it("英文语言下正确渲染官方蓝图导出全部翻译文案", async () => {
      const workspace = createWorkspace();
      const appHost = createAppHost(workspace);
      runInAction(() => {
        appHost.internalActions.setLocale("en-US");
      });

      const blueprint = makeBlueprint({
        name: "English Export Test",
        entities: [makeEntity("box_off", "storager_1", 0, 0, {})],
      });
      appHost.blueprintPreview.open({ ...blueprint, parentFolderId: null });

      await act(async () => {
        root.render(<BlueprintPreviewDialog appHost={appHost} controller={appHost.blueprintPreview} />);
        await flushAsync();
      });

      const entryBtn = container.querySelector('[data-ui-button-id="blueprint-preview-export-official-button"]') as HTMLButtonElement;
      expect(entryBtn.textContent).toBe("Export Official Blueprint JSON");

      await act(async () => {
        entryBtn.click();
        await flushAsync();
      });

      const panelText = container.querySelector('[data-blueprint-official-export-panel]')?.textContent ?? "";
      expect(panelText).toContain("Official Blueprint JSON");
      expect(panelText).toContain("Compatibility warnings found; official JSON can still be exported");
      expect(panelText).toContain("Warning");
      expect(panelText).toContain("Save Official JSON");
      expect(panelText).toContain("Copy Issue List");
      expect(panelText).toContain("Save Issue List");
    });
  });
});
