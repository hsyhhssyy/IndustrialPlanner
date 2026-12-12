import { useReadonlyCanvas } from "@/app/canvas";
import { createEmbedWorldDocument } from "@/app/embed";
import { resolveEffectiveActivityIds } from "@/shared/registry/activity-availability";
import { selectDocumentBaseId } from "@/shared/snapshot/world-document-selection";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  // AI-REMOVED 2026-11-12: 静态预览退出滚轮输入；Replacement: None；Risk: Low；Human Review: Required
  // type WheelEvent as ReactWheelEvent,
} from "react";
import { observer } from "mobx-react-lite";
import LucideChevronLeft from "~icons/lucide/chevron-left";
import LucideFolder from "~icons/lucide/folder";

import {
  downloadBlueprintDocumentForTransfer,
  downloadGameBlueprintCompatibilityIssues,
  downloadOfficialBlueprintForTransfer,
  exportOfficialBlueprintForTransfer,
  serializeBlueprintDocumentForTransfer,
  serializeGameBlueprintCompatibilityIssues,
} from "@/app/blueprint/blueprint-transfer";
import type { GameBlueprintExportResult } from "@/shared/game-blueprint-export";
import { BlueprintPreviewOfficialExport } from "./blueprint-preview-official-export";
import type { AppHost } from "@/app/host/app-host";
import { canPlaceBlueprintDocumentInCurrentBase } from "@/app/placement-zone-availability";
import { isRegionalBaseId } from "@/shared/simulation-engine";
import { supportsBlueprintPlanner } from "@/app/industrial-workbench";
import { useEditorDocumentSnapshot } from "../hooks";
import type { WorkbenchBlueprintPreviewController } from "@/app/shell/state/blueprint-preview-dialog-state";
import { DialogShell } from "@/app/shell/shared/dialog-shell";
import { preventTouchPointerCompatibilityMouseEvents } from "@/app/shell/shared/ui-shell-null-handlers";
// AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// import type { BlueprintPreviewHandle, BlueprintPreviewViewport } from "@/domain/renderer";

import type { EntityDefinition } from "@/domain/registry/types/entity-definition";
import { resolveEntityGridGeometry } from "@/shared/geometry/entity-grid-geometry";
// AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// import { resolveWheelZoomDirection } from "@/shared/browser/wheel-zoom";

// AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// import { createLogger } from "@/shared/logging/logger";

import {
  createEmptyBlueprintLibraryDirectory,
  type BlueprintLibraryDirectoryListing,
  type BlueprintLibraryFolder,
  type BlueprintLibraryRecord,
} from "@/shared/blueprints/blueprint-library";
import {
  openBlueprintRecord, deleteBlueprintRecord, isOrangeBlueprintFolder, blueprintAccountScope,
  listBlueprintDirectory,
  readBlueprintFolder,
  saveLibraryBlueprint,
} from "@/shared/storage/orange-cloud-blueprints";
import { AdoptedRemoteBlueprint } from "@/shared/storage/orange-cloud-blueprint-conflicts";
import { reportOrangeCloudError, subscribeToOrangeCloudAccount } from "@/shared/storage/orange-cloud-account";
import { createUuid } from "@/domain/shared/uuid";
import styles from "@/app/shell/app-shell.module.scss";
import { cm } from "@/app/shell/shared/css-module-class";

// AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// const DEFAULT_BLUEPRINT_PREVIEW_VIEWPORT: BlueprintPreviewViewport = {
//   zoom: 1,
//   offsetX: 0,
//   offsetY: 0,
// };


// AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// const BLUEPRINT_PREVIEW_ZOOM_FACTOR = 1.12;

// AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// const MIN_BLUEPRINT_PREVIEW_ZOOM = 0.25;

// AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// const MAX_BLUEPRINT_PREVIEW_ZOOM = 6;

// AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// const previewLogger = createLogger("blueprint-preview");


// AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// interface PreviewTouchPointerSnapshot {
//   clientX: number;
//   clientY: number;
// }


// AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// interface PreviewTouchGestureState {
//   activePointers: Map<number, PreviewTouchPointerSnapshot>;
//   pinchDistance: number | null;
// }


// Reason: 画布叠层已删除，更新时间文案不再显示，因此格式化函数没有活跃调用点。
// Trigger: 用户要求去掉画布叠层，并且不要再找地方安排这些信息。
// Evidence: blueprint-preview-dialog.tsx 中原先唯一消费格式化结果的 previewTimeSummary 已按同一轮需求归档删除。
// Replacement: None
// Risk: Low
// Human Review: Required
//
// Original code:
// function formatBlueprintTimestamp(locale: string, value: string): string {
//   const timestamp = new Date(value);
//
//   if (Number.isNaN(timestamp.getTime())) {
//     return value;
//   }
//
//   return new Intl.DateTimeFormat(locale, {
//     month: "2-digit",
//     day: "2-digit",
//     hour: "2-digit",
//     minute: "2-digit",
//   }).format(timestamp);
// }

function resolveBlueprintFootprint(
  record: BlueprintLibraryRecord,
  entityDefinitionMap: ReadonlyMap<string, EntityDefinition>,
) {
  const orderedEntities = record.entityOrder
    .map((entityId) => record.entities[entityId])
    .filter((entity): entity is NonNullable<typeof entity> => entity !== undefined);
  const geometry = resolveEntityGridGeometry({
    entities: orderedEntities,
    entityDefinitionMap,
  });

  if (geometry === null) {
    return {
      width: 0,
      height: 0,
    };
  }

  return {
    width: geometry.boundingBox.width,
    height: geometry.boundingBox.height,
  };
}

function shouldUseImmersiveMaximizedDialog(
  screenProfile: AppHost["state"]["screenProfile"],
): boolean {
  return screenProfile.deviceClass === "mobile" || screenProfile.deviceClass === "tablet";
}

// AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// function resolveBlueprintPreviewStageSize(element: HTMLDivElement) {
//   const clientRect = element.getBoundingClientRect();
//
//   return {
//     width: Math.max(1, Math.floor(clientRect.width || element.clientWidth || 0)),
//     height: Math.max(1, Math.floor(clientRect.height || element.clientHeight || 0)),
//   };
// }


// AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// function clampBlueprintPreviewZoom(value: number): number {
//   if (!Number.isFinite(value)) {
//     return DEFAULT_BLUEPRINT_PREVIEW_VIEWPORT.zoom;
//   }
//
//   return Math.min(MAX_BLUEPRINT_PREVIEW_ZOOM, Math.max(MIN_BLUEPRINT_PREVIEW_ZOOM, value));
// }


// AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// function resolvePreviewTouchDistance(
//   first: PreviewTouchPointerSnapshot,
//   second: PreviewTouchPointerSnapshot,
// ): number {
//   return Math.hypot(
//     second.clientX - first.clientX,
//     second.clientY - first.clientY,
//   );
// }


// AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// function resolveActivePreviewTouchDistance(
//   gestureState: PreviewTouchGestureState,
// ): number | null {
//   const pointers = Array.from(gestureState.activePointers.values());
//
//   if (pointers.length < 2) {
//     return null;
//   }
//
//   const [firstPointer, secondPointer] = pointers;
//
//   if (firstPointer === undefined || secondPointer === undefined) {
//     return null;
//   }
//
//   return resolvePreviewTouchDistance(firstPointer, secondPointer);
// }


// AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// function mountBlueprintPreviewCanvas(
//   host: HTMLDivElement,
//   canvas: HTMLCanvasElement,
// ) {
//   canvas.ariaHidden = "true";
//   canvas.dataset.blueprintPreviewCanvas = "true";
//   canvas.style.display = "block";
//   canvas.style.width = "100%";
//   canvas.style.height = "100%";
//   host.replaceChildren(canvas);
// }


function formatBlueprintFolderPath(options: {
  readonly rootLabel: string;
  readonly folderStack: readonly BlueprintLibraryFolder[];
}): {
  readonly displayLabel: string;
  readonly fullLabel: string;
} {
  if (options.folderStack.length === 0) {
    return {
      displayLabel: options.rootLabel,
      fullLabel: options.rootLabel,
    };
  }

  const fullLabel = [options.rootLabel, ...options.folderStack.map((folder) => folder.name)].join(" / ");

  if (options.folderStack.length === 1) {
    return {
      displayLabel: fullLabel,
      fullLabel,
    };
  }

  const currentFolder = options.folderStack.at(-1);

  return {
    displayLabel: `${options.rootLabel} / … / ${currentFolder?.name ?? ""}`,
    fullLabel,
  };
}

async function resolveBlueprintFolderStack(
  parentFolderId: string | null,
): Promise<BlueprintLibraryFolder[]> {
  const folderStack: BlueprintLibraryFolder[] = [];
  const visitedFolderIds = new Set<string>();
  let currentFolderId = parentFolderId;

  while (currentFolderId !== null && !visitedFolderIds.has(currentFolderId)) {
    visitedFolderIds.add(currentFolderId);
    const folder = await readBlueprintFolder(currentFolderId);

    if (folder === null) {
      break;
    }

    folderStack.unshift(folder);
    currentFolderId = folder.parentFolderId;
  }

  return folderStack;
}

export const BlueprintPreviewDialog = observer(function BlueprintPreviewDialog({
  appHost,
  controller,
}: {
  appHost: AppHost;
  controller: WorkbenchBlueprintPreviewController;
}) {
  const t = appHost.actions.translate;
  const record = controller.record;
  const readActionSequence = useRef(0);
  useEffect(() => {
    if (!record || !isOrangeBlueprintFolder(record.parentFolderId)) return;
    const scope = blueprintAccountScope();
    return subscribeToOrangeCloudAccount(() => {
      if (blueprintAccountScope() !== scope) controller.close();
    });
  }, [controller, record]);
  const dialogState = controller.dialogState;
  const isPhoneLayout = appHost.state.screenProfile.deviceClass === "mobile";
  const isTabletLayout = appHost.state.screenProfile.deviceClass === "tablet";
    // Reason: 画布叠层与更新时间文案已删除，locale 不再参与任何活跃格式化逻辑。
  // Trigger: 用户要求去掉画布叠层并直接删除这些信息，而不是迁移显示位置。
  // Evidence: formatBlueprintTimestamp 与 previewTimeSummary 已归档移除，locale 在当前组件内已无读取点。
  // Replacement: None
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // const locale = appHost.state.settings.locale;
  const editor = appHost.workspace.editor;
  // 订阅 document 变化使蓝图放置按钮在切换基地后正确更新
  const currentBaseId = useEditorDocumentSnapshot(editor, selectDocumentBaseId, Object.is);
// AI-REMOVED 2026-11-12:
// Reason: 统一场景迁移后旧对象没有有效调用。
// Trigger: REQ-048 P6 与 ESLint unused 审计。
// Evidence: 当前调用由 Canvas 或 SceneViewInput 提供，原引用仅存于审计注释。
// Replacement: CanvasActionImpl / SceneViewInput / 通用只读场景
// Risk: Low
// Human Review: Required
// Original code:
//   const renderHost = appHost.workspace.render;
  const previewCanvasHostRef = useRef<HTMLDivElement | null>(null);
  // AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// const previewHandleRef = useRef<BlueprintPreviewHandle | null>(null);

  // AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// const previewViewportRef = useRef<BlueprintPreviewViewport>(DEFAULT_BLUEPRINT_PREVIEW_VIEWPORT);

  const moveFolderInitializationRequestIdRef = useRef(0);
  const moveDirectoryRequestIdRef = useRef(0);
  // AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// const dragStateRef = useRef<{
//     pointerId: number;
//     clientX: number;
//     clientY: number;
//   } | null>(null);

  // AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// const touchGestureStateRef = useRef<PreviewTouchGestureState>({
//     activePointers: new Map(),
//     pinchDistance: null,
//   });

  const [isDeleteConfirming, setIsDeleteConfirming] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isMoveMode, setIsMoveMode] = useState(false);
  const [isMoveLoading, setIsMoveLoading] = useState(false);
  const [isMovePickerReady, setIsMovePickerReady] = useState(false);
  const [isMoving, setIsMoving] = useState(false);
  const [isCopying, setIsCopying] = useState(false);
  const [isPreparingOfficialExport, setIsPreparingOfficialExport] = useState(false);
  const [isCopyingOfficialIssues, setIsCopyingOfficialIssues] = useState(false);
  const [officialIssuesCopied, setOfficialIssuesCopied] = useState(false);
  const [officialExportState, setOfficialExportState] = useState<{
    readonly sourceRecord: BlueprintLibraryRecord;
    readonly result: GameBlueprintExportResult;
  } | null>(null);
  const officialIssuesCopiedTimerRef = useRef<number | null>(null);
  const [deleteErrorMessage, setDeleteErrorMessage] = useState<string | null>(null);
  const [moveErrorMessage, setMoveErrorMessage] = useState<string | null>(null);
  const [transferErrorMessage, setTransferErrorMessage] = useState<string | null>(null);
  const [moveFolderStack, setMoveFolderStack] = useState<BlueprintLibraryFolder[]>([]);
  const [moveDirectoryListing, setMoveDirectoryListing] = useState<BlueprintLibraryDirectoryListing>(
    createEmptyBlueprintLibraryDirectory(null),
  );
  const useImmersiveShell = isPhoneLayout
    || (dialogState.maximized && shouldUseImmersiveMaximizedDialog(appHost.state.screenProfile));
  const currentMoveFolder = moveFolderStack.length > 0 ? moveFolderStack[moveFolderStack.length - 1] ?? null : null;
  const currentMoveFolderId = currentMoveFolder?.folderId ?? null;
  const copy = appHost.state.settings.locale === "zh-CN"
    ? {
      title: "蓝图预览",
      close: "关闭",
      maximize: "最大化",
      restore: "还原",
      previewTitle: "蓝图预览",
      previewHint: "布局总览",
      place: "放置",
      placeOriginal: "放置到原位 (调试模式)",
      placeOriginalHint: "将当前蓝图放置到保存时的原始位置",
      placeBlockedByBase: "包含不可放置设备",
      placeHint: "将当前蓝图放置到场景",
      version: "版本",
      schemaVersion: "架构版本",
      base: "地图",
      entities: "实体数",
      links: "连线数",
      footprint: "预估范围",
      boundingBox: "包围盒范围",
      area: "面积",
      anchor: "初始坐标",
      updatedAt: "更新时间",
      noDescription: "暂无描述",
      rendererNote: "蓝图信息",
      delete: "删除",
      deleteConfirm: "确认删除",
      deleteCancel: "取消",
      deleteFailed: "删除蓝图失败，请检查浏览器存储是否可用。",
      deleteHint: "将当前蓝图移入已删除列表",
      deleting: "删除中...",
      edit: "编辑详细信息",
      editHint: "修改蓝图名称、描述或保存位置",
      move: "移动",
      moveHint: "将当前蓝图移动到其他文件夹",
      moveCancel: "取消移动",
      moveConfirm: "移动",
      moveFailed: "移动蓝图失败，请检查浏览器存储是否可用。",
      moveLoading: "正在读取目录...",
      moving: "移动中...",
      moveTargetFolder: "目标文件夹",
      moveBack: "返回上一级",
      moveEmpty: "当前目录下没有子文件夹，可以直接移动到这里。",
      moveCurrentFolderNote: "当前蓝图已经位于这个目录。",
    }
    : {
      title: "Blueprint Preview",
      previewTitle: "Blueprint Preview",
      previewHint: "Layout Overview",
      place: "Place",
      placeOriginal: "Place at Origin (Debug)",
      placeOriginalHint: "Place this blueprint at its original saved position",
      placeBlockedByBase: "Contains unplaceable devices",
      placeHint: "Place this blueprint into the scene",
      version: "Version",
      schemaVersion: "Schema Version",
      base: "Base",
      entities: "Entities",
      links: "Links",
      footprint: "Footprint",
      boundingBox: "Bounding Box",
      area: "Area",
      anchor: "Anchor",
      updatedAt: "Updated",
      noDescription: "No description",
      rendererNote: "Blueprint Information",
      delete: "Delete",
      deleteConfirm: "Confirm Delete",
      deleteCancel: "Cancel",
      deleteFailed: "Failed to delete the blueprint. Check browser storage availability.",
      deleteHint: "Move this blueprint into deleted items",
      deleting: "Deleting...",
      edit: "Edit Details",
      editHint: "Edit the blueprint name, description, or saved folder",
      move: "Move",
      moveHint: "Move this blueprint to another folder",
      moveCancel: "Cancel Move",
      moveConfirm: "Move Here",
      moveFailed: "Failed to move the blueprint. Check browser storage availability.",
      moveLoading: "Loading folders...",
      moving: "Moving...",
      moveTargetFolder: "Target Folder",
      moveBack: "Up One Level",
      moveEmpty: "This folder has no subfolders. You can move the blueprint here.",
      moveCurrentFolderNote: "This blueprint is already in the current folder.",
    };
  const rootFolderLabel = t("workbench.blueprint.rootFolder");

  useEffect(() => {
    return () => {
      if (officialIssuesCopiedTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(officialIssuesCopiedTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setIsDeleteConfirming(false);
    setIsDeleting(false);
    setDeleteErrorMessage(null);
    setIsMoveMode(false);
    setIsMoveLoading(false);
    setIsMovePickerReady(false);
    setIsMoving(false);
    setIsCopying(false);
    setIsPreparingOfficialExport(false);
    setIsCopyingOfficialIssues(false);
    setOfficialIssuesCopied(false);
    setOfficialExportState(null);
    if (officialIssuesCopiedTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(officialIssuesCopiedTimerRef.current);
      officialIssuesCopiedTimerRef.current = null;
    }
    setMoveErrorMessage(null);
    setTransferErrorMessage(null);
    setMoveFolderStack([]);
    setMoveDirectoryListing(createEmptyBlueprintLibraryDirectory(null));
  }, [controller.canDelete, dialogState.visible, record?.blueprintId]);

  useEffect(() => {
    if (!dialogState.visible || record === null || !controller.canDelete || !isMoveMode) {
      return;
    }

    let cancelled = false;
    const requestId = moveFolderInitializationRequestIdRef.current + 1;
    moveFolderInitializationRequestIdRef.current = requestId;

    setIsMoveLoading(true);
    setIsMovePickerReady(false);
    setMoveErrorMessage(null);

    void resolveBlueprintFolderStack(record.parentFolderId)
      .then((folderStack) => {
        if (cancelled || moveFolderInitializationRequestIdRef.current !== requestId) {
          return;
        }

        setMoveFolderStack(folderStack);
        setMoveDirectoryListing(
          createEmptyBlueprintLibraryDirectory(folderStack.at(-1)?.folderId ?? null),
        );
        setIsMovePickerReady(true);
      })
      .catch((error: unknown) => {
        if (!cancelled) setMoveErrorMessage(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (cancelled || moveFolderInitializationRequestIdRef.current !== requestId) {
          return;
        }

        setIsMoveLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [controller.canDelete, dialogState.visible, isMoveMode, record]);

  useEffect(() => {
    if (!dialogState.visible || record === null || !controller.canDelete || !isMoveMode || !isMovePickerReady) {
      return;
    }

    let cancelled = false;
    const requestId = moveDirectoryRequestIdRef.current + 1;
    moveDirectoryRequestIdRef.current = requestId;

    setIsMoveLoading(true);
    setMoveErrorMessage(null);
    setMoveDirectoryListing(createEmptyBlueprintLibraryDirectory(currentMoveFolderId));

    void listBlueprintDirectory(currentMoveFolderId)
      .then((listing) => {
        if (cancelled || moveDirectoryRequestIdRef.current !== requestId) {
          return;
        }

        setMoveDirectoryListing(listing);
      })
      .catch((error: unknown) => {
        if (cancelled || moveDirectoryRequestIdRef.current !== requestId) {
          return;
        }

        setMoveErrorMessage(error instanceof Error ? error.message : copy.moveFailed);
      })
      .finally(() => {
        if (cancelled || moveDirectoryRequestIdRef.current !== requestId) {
          return;
        }

        setIsMoveLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [controller.canDelete, copy.moveFailed, currentMoveFolderId, dialogState.visible, isMoveMode, isMovePickerReady, record]);

  // AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// const syncPreviewViewport = (viewport: Partial<BlueprintPreviewViewport>) => {
//     previewViewportRef.current = {
//       zoom: clampBlueprintPreviewZoom(viewport.zoom ?? previewViewportRef.current.zoom),
//       offsetX: viewport.offsetX ?? previewViewportRef.current.offsetX,
//       offsetY: viewport.offsetY ?? previewViewportRef.current.offsetY,
//     };
//
//     if (renderHost === null || previewHandleRef.current === null) {
//       return;
//     }
//
//     renderHost.actions.updateBlueprintPreviewViewport(
//       previewHandleRef.current,
//       previewViewportRef.current,
//     );
//   };


  // AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// const stopPreviewDrag = (pointerId?: number) => {
//     if (pointerId !== undefined && dragStateRef.current?.pointerId !== pointerId) {
//       return;
//     }
//
//     dragStateRef.current = null;
//   };


  // AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// const resetPreviewTouchGestures = () => {
//     touchGestureStateRef.current.activePointers.clear();
//     touchGestureStateRef.current.pinchDistance = null;
//   };


  // AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// const syncPreviewTouchPinch = () => {
//     const gestureState = touchGestureStateRef.current;
//     const nextDistance = resolveActivePreviewTouchDistance(gestureState);
//
//     if (nextDistance === null || nextDistance <= 0) {
//       gestureState.pinchDistance = null;
//       return;
//     }
//
//     const previousDistance = gestureState.pinchDistance;
//
//     if (previousDistance !== null && previousDistance > 0 && nextDistance !== previousDistance) {
//       syncPreviewViewport({
//         zoom: previewViewportRef.current.zoom * (nextDistance / previousDistance),
//       });
//     }
//
//     gestureState.pinchDistance = nextDistance;
//   };


  // AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// const finalizePreviewTouchGesture = () => {
//     const gestureState = touchGestureStateRef.current;
//
//     if (gestureState.activePointers.size >= 2) {
//       dragStateRef.current = null;
//       gestureState.pinchDistance = resolveActivePreviewTouchDistance(gestureState);
//       return;
//     }
//
//     gestureState.pinchDistance = null;
//
//     const [remainingPointerEntry] = gestureState.activePointers.entries();
//
//     if (remainingPointerEntry === undefined) {
//       dragStateRef.current = null;
//       return;
//     }
//
//     const [pointerId, pointer] = remainingPointerEntry;
//     dragStateRef.current = {
//       pointerId,
//       clientX: pointer.clientX,
//       clientY: pointer.clientY,
//     };
//   };


  // AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// useEffect(() => {
//     previewViewportRef.current = { ...DEFAULT_BLUEPRINT_PREVIEW_VIEWPORT };
//     stopPreviewDrag();
//     resetPreviewTouchGestures();
//   }, [record?.blueprintId]);


  // AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// useEffect(() => {
//     const previewCanvasHost = previewCanvasHostRef.current;
//
//     if (!dialogState.visible || record === null || renderHost === null || previewCanvasHost === null) {
//       return;
//     }
//
//     let active = true;
//     let mountedHandle: BlueprintPreviewHandle | null = null;
//     const previewStageSize = resolveBlueprintPreviewStageSize(previewCanvasHost);
//     const startedAt = performance.now();
//     const diagnostics = () => ({
//       blueprintId: record.blueprintId,
//       entityCount: record.entityOrder.length,
//       elapsedMs: Math.round(performance.now() - startedAt),
//       stageSize: resolveBlueprintPreviewStageSize(previewCanvasHost),
//       initialStageSize: previewStageSize,
//       mountedHandle,
//       canvasAttached: previewCanvasHost.querySelector("canvas") !== null,
//       pageVisibility: document.visibilityState,
//       hardwareConcurrency: navigator.hardwareConcurrency,
//       plannerTask: appHost.workspace.blueprintPlanner?.queries.getTask() ?? null,
//     });
//     previewLogger.debug("开始初始化预览画布", diagnostics());
//     const slowMountTimer = setTimeout(() => {
//       if (active && mountedHandle === null) previewLogger.warn("预览画布初始化超过 5 秒", diagnostics());
//     }, 5000);
//     let detachContextListeners: (() => void) | null = null;
//
//     void renderHost.actions.mountBlueprintPreview({
//       blueprint: record,
//       width: previewStageSize.width,
//       height: previewStageSize.height,
//       viewport: previewViewportRef.current,
//     }).then((handle) => {
//       if (!active) {
//         renderHost.actions.disposeBlueprintPreview(handle);
//         return;
//       }
//
//       mountedHandle = handle;
//       previewHandleRef.current = handle;
//       const canvas = renderHost.queries.getBlueprintPreviewCanvas(handle);
//
//       if (canvas !== null) {
//         mountBlueprintPreviewCanvas(previewCanvasHost, canvas);
//         const contextLost = () => previewLogger.error("预览 WebGL 上下文丢失", diagnostics());
//         const contextRestored = () => previewLogger.warn("预览 WebGL 上下文已恢复", diagnostics());
//         canvas.addEventListener("webglcontextlost", contextLost);
//         canvas.addEventListener("webglcontextrestored", contextRestored);
//         detachContextListeners = () => {
//           canvas.removeEventListener("webglcontextlost", contextLost);
//           canvas.removeEventListener("webglcontextrestored", contextRestored);
//         };
//       } else {
//         previewLogger.error("预览初始化返回成功，但未取得画布", diagnostics());
//       }
//
//       renderHost.actions.updateBlueprintPreviewViewport(handle, previewViewportRef.current);
//       clearTimeout(slowMountTimer);
//       previewLogger.debug("预览画布已挂载", diagnostics());
//     }).catch((error: unknown) => {
//       clearTimeout(slowMountTimer);
//       if (active) previewLogger.error("预览画布初始化失败", { error, ...diagnostics() });
//     });
//
//     return () => {
//       active = false;
//       clearTimeout(slowMountTimer);
//       detachContextListeners?.();
//       stopPreviewDrag();
//       resetPreviewTouchGestures();
//       previewHandleRef.current = null;
//       previewCanvasHost.replaceChildren();
//
//       if (mountedHandle !== null) {
//         renderHost.actions.disposeBlueprintPreview(mountedHandle);
//       }
//     };
//   }, [appHost, dialogState.visible, record, renderHost]);


  // AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// useEffect(() => {
//     const previewCanvasHost = previewCanvasHostRef.current;
//
//     if (
//       !dialogState.visible
//       || previewCanvasHost === null
//       || renderHost === null
//       || typeof ResizeObserver === "undefined"
//     ) {
//       return;
//     }
//
//     const resizeObserver = new ResizeObserver(() => {
//       if (previewHandleRef.current === null) {
//         return;
//       }
//
//       const previewStageSize = resolveBlueprintPreviewStageSize(previewCanvasHost);
//
//       renderHost.actions.resizeBlueprintPreview(
//         previewHandleRef.current,
//         previewStageSize.width,
//         previewStageSize.height,
//       );
//     });
//
//     resizeObserver.observe(previewCanvasHost);
//
//     return () => {
//       resizeObserver.disconnect();
//     };
//   }, [dialogState.visible, renderHost, record?.blueprintId]);


  const previewDocument = useMemo(() => record === null ? null : createEmbedWorldDocument(record, appHost.workspace.registry), [appHost, record]);
  const preview = useReadonlyCanvas({ appHost, container: previewCanvasHostRef, document: previewDocument, enabled: dialogState.visible,
    onReady: (canvas) => { canvas.dataset.blueprintPreviewCanvas = "true"; } });

  if (!dialogState.visible || record === null) {
    return null;
  }
  const footprint = resolveBlueprintFootprint(
    record,
    new Map(
      appHost.workspace.registry.entityDefinitions.map((definition) => [definition.id, definition]),
    ),
  );
  const moveFolderPath = formatBlueprintFolderPath({
    rootLabel: rootFolderLabel,
    folderStack: moveFolderStack,
  });
  const isMoveTargetCurrent = currentMoveFolderId === record.parentFolderId;
  const activeErrorMessage = transferErrorMessage ?? moveErrorMessage ?? deleteErrorMessage ?? preview.error;
    // Reason: 用户要求去掉画布叠层，并且不要再找地方安排这些信息。
  // Trigger: 当前预览面板底部叠层继续显示“布局总览”、实体数、连线数、预估范围、初始坐标、地图、更新时间，和最新布局要求冲突。
  // Evidence: 当前 blueprint-preview-overlay 直接消费这些派生文案，删除叠层后这些派生值不再有有效承载位置。
  // Replacement: None
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // const formattedUpdatedAt = formatBlueprintTimestamp(locale, record.updatedAt);
  // const previewSummary = `${copy.entities} ${record.entityOrder.length} · ${copy.links} ${record.slotLinks.length} · ${copy.footprint} ${footprint.width} x ${footprint.height}`;
  // const previewContextSummary = `${copy.anchor} (${record.initialGridPoint.x}, ${record.initialGridPoint.y}) · ${copy.base} ${record.baseId}`;
  // const previewTimeSummary = `${copy.updatedAt} ${formattedUpdatedAt}`;
  const canPlaceBlueprint = canPlaceBlueprintDocumentInCurrentBase(appHost.mainCanvas, record);
  const withCurrentRecord = (
    applyRecord: (current: BlueprintLibraryRecord) => void,
    onAbortOrError?: () => void,
  ) => {
    if (!isOrangeBlueprintFolder(record.parentFolderId)) {
      applyRecord(record);
      return;
    }
    const sequence = ++readActionSequence.current;
    const scope = blueprintAccountScope();
    void openBlueprintRecord(record).then((current) => {
      if (sequence !== readActionSequence.current || controller.record !== record || blueprintAccountScope() !== scope) {
        onAbortOrError?.();
        return;
      }
      controller.open(current, {canDelete: controller.canDelete});
      applyRecord(current);
    }).catch((error: unknown) => {
      if (sequence === readActionSequence.current && controller.record === record) {
        setTransferErrorMessage(error instanceof Error ? error.message : String(error));
      }
      onAbortOrError?.();
    });
  };
  const handlePlaceButtonPointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!canPlaceBlueprint) {
      return;
    }

    if (event.pointerType === "mouse") {
      appHost.gestureAdapter.handleUiButtonMouseTap({
        uiButtonId: "blueprint-preview-place-button",
        button: event.button,
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        sourceEvent: event.nativeEvent,
      });
      return;
    }

    if (event.pointerType === "touch" || event.pointerType === "pen") {
      appHost.gestureAdapter.handleUiButtonTouchTap({
        uiButtonId: "blueprint-preview-place-button",
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        sourceEvent: event.nativeEvent,
      });
    }
  };
  const handlePlaceButtonClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (!canPlaceBlueprint) {
      return;
    }

    if (event.detail !== 0) {
      return;
    }

    appHost.gestureAdapter.handleUiButtonMouseTap({
      uiButtonId: "blueprint-preview-place-button",
      button: 0,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      sourceEvent: event.nativeEvent,
    });
  };
  const handlePlaceOriginalButtonClick = (current: BlueprintLibraryRecord) => {
    if (!canPlaceBlueprintDocumentInCurrentBase(appHost.mainCanvas, current)) {
      return;
    }

    const editor = appHost.workspace.editor;
    if (editor === null || editor.actions.createBlueprintPlacementDraft === undefined) {
      return;
    }

    try {
      editor.actions.createBlueprintPlacementDraft(current, current.initialGridPoint);
      const applied = editor.actions.applyPlacementDraft();
      if (!applied) {
        editor.actions.cancelPlacementDraft();
        return;
      }
      controller.close();
    } catch {
      // 放置失败，静默忽略
    }
  };
  const handleDeleteButtonClick = async () => {
    if (!controller.canDelete) {
      return;
    }

    setTransferErrorMessage(null);

    if (!isDeleteConfirming) {
      setIsDeleteConfirming(true);
      setDeleteErrorMessage(null);
      return;
    }

    setIsDeleting(true);
    setDeleteErrorMessage(null);

    try {
      const deletedRecord = await deleteBlueprintRecord(record);

      if (deletedRecord === null) {
        setDeleteErrorMessage(copy.deleteFailed);
        return;
      }

      controller.markDeleted();
      controller.close();
    } catch (error) {
      if (error instanceof AdoptedRemoteBlueprint) {
        controller.markMoved();
        controller.close();
        reportOrangeCloudError(error.message);
      } else setDeleteErrorMessage(error instanceof Error ? error.message : copy.deleteFailed);
    } finally {
      setIsDeleting(false);
    }
  };
  const handleOpenMoveMode = (current: BlueprintLibraryRecord) => {
    if (!controller.canDelete) {
      return;
    }

    setIsDeleteConfirming(false);
    setDeleteErrorMessage(null);
    setMoveErrorMessage(null);
    setTransferErrorMessage(null);
    const editableRecord = current;

    controller.close();

    if (typeof window === "undefined") {
      appHost.saveBlueprintDialog.openEdit(editableRecord);
      return;
    }

    const scope = blueprintAccountScope();
    window.setTimeout(() => {
      if (isOrangeBlueprintFolder(editableRecord.parentFolderId) && blueprintAccountScope() !== scope) return;
      appHost.saveBlueprintDialog.openEdit(editableRecord);
    }, 0);
  };
  const handleExportButtonClick = (current: BlueprintLibraryRecord) => {
    setTransferErrorMessage(null);

    try {
      downloadBlueprintDocumentForTransfer(current);
    } catch {
      setTransferErrorMessage(t("workbench.blueprint.exportFileFailed"));
    }
  };
  const handleCopyButtonClick = async (current: BlueprintLibraryRecord) => {
    if (isCopying) {
      return;
    }

    if (typeof navigator === "undefined" || typeof navigator.clipboard?.writeText !== "function") {
      setTransferErrorMessage(t("workbench.blueprint.copyClipboardUnavailable"));
      return;
    }

    setIsCopying(true);
    setTransferErrorMessage(null);

    try {
      await navigator.clipboard.writeText(serializeBlueprintDocumentForTransfer(current));
    } catch {
      setTransferErrorMessage(t("workbench.blueprint.copyClipboardFailed"));
    } finally {
      setIsCopying(false);
    }
  };
  const handleOpenOfficialExport = () => {
    if (isPreparingOfficialExport) {
      return;
    }

    setTransferErrorMessage(null);
    setDeleteErrorMessage(null);
    setMoveErrorMessage(null);
    setOfficialIssuesCopied(false);
    setIsPreparingOfficialExport(true);

    withCurrentRecord(
      (current) => {
        try {
          const result = exportOfficialBlueprintForTransfer(current, appHost.workspace.registry);
          setOfficialExportState({ sourceRecord: current, result });
        } catch {
          setTransferErrorMessage(t("workbench.blueprint.officialExportSaveFailed"));
        } finally {
          setIsPreparingOfficialExport(false);
        }
      },
      () => {
        setIsPreparingOfficialExport(false);
      },
    );
  };
  const handleSaveOfficialJson = () => {
    if (officialExportState === null || officialExportState.result.blueprint === null) {
      return;
    }

    setTransferErrorMessage(null);
    try {
      downloadOfficialBlueprintForTransfer(officialExportState.result.blueprint);
    } catch {
      setTransferErrorMessage(t("workbench.blueprint.officialExportSaveFailed"));
    }
  };
  const handleCopyOfficialIssues = async () => {
    if (isCopyingOfficialIssues || officialExportState === null) {
      return;
    }

    if (typeof navigator === "undefined" || typeof navigator.clipboard?.writeText !== "function") {
      setTransferErrorMessage(t("workbench.blueprint.copyClipboardUnavailable"));
      return;
    }

    setIsCopyingOfficialIssues(true);
    setTransferErrorMessage(null);

    try {
      await navigator.clipboard.writeText(
        serializeGameBlueprintCompatibilityIssues({
          blueprintName: officialExportState.sourceRecord.name,
          blueprintId: officialExportState.sourceRecord.blueprintId,
          result: officialExportState.result,
        }),
      );
      setOfficialIssuesCopied(true);
      if (typeof window !== "undefined") {
        if (officialIssuesCopiedTimerRef.current !== null) {
          window.clearTimeout(officialIssuesCopiedTimerRef.current);
        }
        officialIssuesCopiedTimerRef.current = window.setTimeout(() => {
          setOfficialIssuesCopied(false);
          officialIssuesCopiedTimerRef.current = null;
        }, 2000);
      }
    } catch {
      setTransferErrorMessage(t("workbench.blueprint.officialExportCopyIssuesFailed"));
    } finally {
      setIsCopyingOfficialIssues(false);
    }
  };
  const handleSaveOfficialIssues = () => {
    if (officialExportState === null) {
      return;
    }

    setTransferErrorMessage(null);
    try {
      downloadGameBlueprintCompatibilityIssues({
        blueprintName: officialExportState.sourceRecord.name,
        blueprintId: officialExportState.sourceRecord.blueprintId,
        result: officialExportState.result,
      });
    } catch {
      setTransferErrorMessage(t("workbench.blueprint.officialExportSaveIssuesFailed"));
    }
  };
  const handleMoveSubmit = async () => {
    if (!controller.canDelete || isMoveLoading || isMoving || isMoveTargetCurrent) {
      return;
    }

    setIsMoving(true);
    setMoveErrorMessage(null);

    try {
      const movedRecord = await saveLibraryBlueprint(record, currentMoveFolderId, record, {id: createUuid()}, moveFolderStack.at(-1));

      if (movedRecord === null) {
        setMoveErrorMessage(copy.moveFailed);
        return;
      }

      controller.markMoved();
      controller.close();
    } catch (error) {
      setMoveErrorMessage(error instanceof Error ? error.message : copy.moveFailed);
    } finally {
      setIsMoving(false);
    }
  };
  const showDeleteAction = controller.canDelete;
  const showMoveAction = controller.canDelete;
  const showOfficialExportAction = appHost.bigHandEnabled;
  // AI-REMOVED 2026-10-14:
  // Reason: 自动规划产线（EDA）转为正式功能，不再保留实验性启用开关。
  // Trigger: 用户要求 EDA 默认可用且不再需要开启。
  // Evidence: 设置注册、控制器持久化和三处入口均依赖同一实验性开关。
  // Replacement: 下方固定包含优化入口的操作数量计算。
  // Risk: Low；规划任务与业务可用性校验保持原行为。
  // Human Review: Required
  //
  // Original code:
  //   const defaultActionCount = 3 + (showMoveAction ? 1 : 0) + (showDeleteAction ? 1 : 0)
  //     + (appHost.blueprintPlannerDialog.enabled ? 1 : 0);
  // AI-REMOVED 2026-12-07:
  // Reason: 新增「导出官方蓝图 JSON」按钮入口，需同步增加默认操作数。
  // Trigger: ST3-RQ-019 蓝图库增加官方蓝图导出。
  // Evidence: 按钮栏现固定包含放置、导出文件、复制到剪贴板、优化、导出官方蓝图 JSON 共 5 个基础动作。
  // AI-CORRECTION 2026-12-07: 官方蓝图导出受 big_hand 控制，开启时才显示并计入操作数。
  // Replacement: defaultActionCount = 5 + ...
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // const defaultActionCount = 4 + (showMoveAction ? 1 : 0) + (showDeleteAction ? 1 : 0);
  const defaultActionCount = 4 + (showOfficialExportAction ? 1 : 0)
    + (showMoveAction ? 1 : 0) + (showDeleteAction ? 1 : 0);
  const actionsClassName = isDeleteConfirming
    ? "blueprint-preview-actions is-dual-action"
    : defaultActionCount >= 3
      ? "blueprint-preview-actions is-triple-action"
      : defaultActionCount === 2
        ? "blueprint-preview-actions is-dual-action"
      : "blueprint-preview-actions";
  // AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// const handlePreviewWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
//     event.preventDefault();
//     event.stopPropagation();
//
//     const direction = resolveWheelZoomDirection(event.deltaY, appHost.internalState.settings.invertWheelZoom);
//     if (direction === 0) return;
//
//     const zoomFactor = direction > 0
//       ? BLUEPRINT_PREVIEW_ZOOM_FACTOR
//       : 1 / BLUEPRINT_PREVIEW_ZOOM_FACTOR;
//
//     syncPreviewViewport({
//       zoom: previewViewportRef.current.zoom * zoomFactor,
//     });
//   };

  // AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// const handlePreviewPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
//     if (event.pointerType === "touch") {
//       touchGestureStateRef.current.activePointers.set(event.pointerId, {
//         clientX: event.clientX,
//         clientY: event.clientY,
//       });
//       finalizePreviewTouchGesture();
//       event.currentTarget.setPointerCapture?.(event.pointerId);
//       event.preventDefault();
//       event.stopPropagation();
//       return;
//     }
//
//     if (event.pointerType === "mouse" && event.button !== 0) {
//       return;
//     }
//
//     dragStateRef.current = {
//       pointerId: event.pointerId,
//       clientX: event.clientX,
//       clientY: event.clientY,
//     };
//     event.currentTarget.setPointerCapture?.(event.pointerId);
//     event.preventDefault();
//     event.stopPropagation();
//   };

  // AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// const handlePreviewPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
//     if (event.pointerType === "touch") {
//       if (!touchGestureStateRef.current.activePointers.has(event.pointerId)) {
//         return;
//       }
//
//       touchGestureStateRef.current.activePointers.set(event.pointerId, {
//         clientX: event.clientX,
//         clientY: event.clientY,
//       });
//
//       if (touchGestureStateRef.current.activePointers.size >= 2) {
//         dragStateRef.current = null;
//         syncPreviewTouchPinch();
//         event.preventDefault();
//         event.stopPropagation();
//         return;
//       }
//     }
//
//     const dragState = dragStateRef.current;
//
//     if (dragState === null || dragState.pointerId !== event.pointerId) {
//       return;
//     }
//
//     const deltaX = event.clientX - dragState.clientX;
//     const deltaY = event.clientY - dragState.clientY;
//
//     if (deltaX === 0 && deltaY === 0) {
//       return;
//     }
//
//     dragStateRef.current = {
//       pointerId: event.pointerId,
//       clientX: event.clientX,
//       clientY: event.clientY,
//     };
//     syncPreviewViewport({
//       offsetX: previewViewportRef.current.offsetX + deltaX,
//       offsetY: previewViewportRef.current.offsetY + deltaY,
//     });
//     event.preventDefault();
//     event.stopPropagation();
//   };

  // AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// const handlePreviewPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
//     if (event.pointerType === "touch") {
//       touchGestureStateRef.current.activePointers.delete(event.pointerId);
//       finalizePreviewTouchGesture();
//       event.preventDefault();
//       event.stopPropagation();
//       return;
//     }
//
//     stopPreviewDrag(event.pointerId);
//   };


  const initialShellStyle: CSSProperties | undefined = dialogState.width === null && dialogState.height === null
    ? {
      // TapTap 手机端按 Chrome 89 兼容；Chrome 89 不支持 inline style 中的 dvh/dvw，手机对话框使用 vh/vw。
      width: isPhoneLayout ? "100vw" : isTabletLayout ? "720px" : "760px",
      height: isPhoneLayout ? "100vh" : isTabletLayout ? "720px" : "680px",
      minHeight: isPhoneLayout ? "100vh" : "520px",
    }
    : undefined;

  return (
    <DialogShell
      bodyClassName="blueprint-preview-dialog-body"
      className="blueprint-preview-dialog"
      closeTitle={t("action.close")}
      compactMobileLayout={isPhoneLayout}
      dialogKey="blueprint-preview"
      dialogState={dialogState}
      immersiveMaximized={useImmersiveShell}
      maximizeTitle={t("dialog.maximize")}
      onClose={controller.close}
      onOffsetChange={controller.setOffset}
      onResize={isPhoneLayout ? undefined : controller.setSize}
      onToggleMaximized={controller.toggleMaximized}
      restoreTitle={t("dialog.restore")}
      shellStyle={initialShellStyle}
      showMaximizeButton={!isPhoneLayout}
      title={copy.title}
      titleId="blueprint-preview-dialog-title"
    >
      <div className={cm(styles, "blueprint-preview-dialog-content")}>
        <section className={cm(styles, "blueprint-preview-layout")} aria-label={copy.previewTitle}>
          <div className={cm(styles, "blueprint-preview-stage")}>
            <div className={cm(styles, "blueprint-preview-canvas-shell")}>
              <div
                className={cm(styles, "blueprint-preview-canvas")}






                ref={previewCanvasHostRef}
              />
              {}
            </div>
            {}
          </div>
          <div className={cm(styles, isMoveMode
            ? "blueprint-preview-summary-card is-folder-picker-mode"
            : officialExportState !== null
              ? "blueprint-preview-summary-card is-official-export-mode"
              : "blueprint-preview-summary-card")}
          >
            {isMoveMode ? (
              <section
                aria-label={copy.moveTargetFolder}
                className={cm(styles, "blueprint-preview-folder-picker-card")}
              >
                {activeErrorMessage === null ? null : (
                  <p className={cm(styles, "save-blueprint-error")} role="alert">{activeErrorMessage}</p>
                )}
                <div className={cm(styles, "blueprint-preview-folder-picker-toolbar")}>
                  {currentMoveFolder === null ? null : (
                    <button
                      aria-label={copy.moveBack}
                      className={cm(styles, "blueprint-utility-button blueprint-preview-folder-picker-back-button")}
                      data-ui-button-id="blueprint-preview-move-back-button"
                      disabled={isMoveLoading || isMoving}
                      onClick={() => {
                        setMoveErrorMessage(null);
                        setMoveFolderStack((currentValue) => currentValue.slice(0, -1));
                      }}
                      type="button"
                    >
                      <LucideChevronLeft className={cm(styles, "button-icon-image")} />
                    </button>
                  )}
                  <span
                    className={cm(styles, "blueprint-preview-folder-picker-path")}
                    data-blueprint-preview-move-breadcrumb
                    title={moveFolderPath.fullLabel}
                  >
                    {moveFolderPath.displayLabel}
                  </span>
                </div>
                {isMoveLoading ? (
                  <p className={cm(styles, "blueprint-preview-footnote")}>{copy.moveLoading}</p>
                ) : moveErrorMessage !== null ? null : moveDirectoryListing.folders.length === 0 ? (
                  <p className={cm(styles, "blueprint-preview-footnote")}>{copy.moveEmpty}</p>
                ) : (
                  <div className={cm(styles, "blueprint-preview-folder-picker-list")}>
                    {moveDirectoryListing.folders.map((folder) => (
                      <button
                        className={cm(styles, "save-blueprint-secondary-button blueprint-preview-folder-picker-entry")}
                        data-blueprint-preview-folder-id={folder.folderId}
                        key={folder.folderId}
                        onClick={() => {
                          setMoveErrorMessage(null);
                          setMoveFolderStack((currentValue) => [...currentValue, folder]);
                        }}
                        title={folder.name}
                        type="button"
                      >
                        <span aria-hidden="true" className={cm(styles, "button-icon blueprint-preview-folder-picker-entry-icon")}>
                          <LucideFolder className={cm(styles, "button-icon-image")} />
                        </span>
                        <span className={cm(styles, "blueprint-preview-folder-picker-entry-label")}>{folder.name}</span>
                      </button>
                    ))}
                  </div>
                )}
                {isMoveTargetCurrent ? (
                  <p className={cm(styles, "blueprint-preview-footnote")}>{copy.moveCurrentFolderNote}</p>
                ) : null}
                <div className={cm(styles, "blueprint-preview-actions is-dual-action blueprint-preview-folder-picker-actions")}>
                  <button
                    className={cm(styles, "save-blueprint-secondary-button")}
                    data-ui-button-id="blueprint-preview-move-cancel-button"
                    disabled={isMoveLoading || isMoving}
                    onClick={() => {
                      setIsMoveMode(false);
                      setMoveErrorMessage(null);
                    }}
                    type="button"
                  >
                    {copy.moveCancel}
                  </button>
                  <button
                    className={cm(styles, "save-blueprint-primary-button")}
                    data-ui-button-id="blueprint-preview-move-confirm-button"
                    disabled={isMoveLoading || isMoving || isMoveTargetCurrent}
                    onClick={() => {
                      void handleMoveSubmit();
                    }}
                    type="button"
                  >
                    {isMoving ? copy.moving : copy.moveConfirm}
                  </button>
                </div>
              </section>
            ) : officialExportState !== null ? (
              <BlueprintPreviewOfficialExport
                activeErrorMessage={activeErrorMessage}
                entityDefinitions={appHost.workspace.registry.entityDefinitions}
                isCopyingIssues={isCopyingOfficialIssues}
                issuesCopied={officialIssuesCopied}
                onBack={() => {
                  setOfficialExportState(null);
                  setOfficialIssuesCopied(false);
                  setTransferErrorMessage(null);
                }}
                onCopyIssues={() => {
                  void handleCopyOfficialIssues();
                }}
                onSaveIssues={handleSaveOfficialIssues}
                onSaveOfficialJson={handleSaveOfficialJson}
                result={officialExportState.result}
                sourceRecord={officialExportState.sourceRecord}
                translate={t}
              />
            ) : (
              <>
                <div className={cm(styles, "blueprint-preview-header")}>
                  <div className={cm(styles, "blueprint-preview-header-copy")}>
                    <h3>{record.name}</h3>
                    <p className={cm(styles, "blueprint-preview-description")}>
                      {record.description.length > 0 ? record.description : copy.noDescription}
                    </p>
                  </div>
                </div>
                {activeErrorMessage === null ? null : (
                  <p className={cm(styles, "save-blueprint-error")} role="alert">{activeErrorMessage}</p>
                )}
                <div className={cm(styles, actionsClassName)}>
                  {isDeleteConfirming ? (
                    <>
                      <button
                        className={cm(styles, "save-blueprint-secondary-button")}
                        data-ui-button-id="blueprint-preview-delete-cancel-button"
                        disabled={isDeleting}
                        onClick={() => {
                          setIsDeleteConfirming(false);
                          setDeleteErrorMessage(null);
                        }}
                        type="button"
                      >
                        {copy.deleteCancel}
                      </button>
                      <button
                        className={cm(styles, "save-blueprint-primary-button blueprint-preview-danger-button is-confirm")}
                        data-ui-button-id="blueprint-preview-delete-confirm-button"
                        disabled={isDeleting}
                        onClick={() => {
                          void handleDeleteButtonClick();
                        }}
                        type="button"
                      >
                        {isDeleting ? copy.deleting : copy.deleteConfirm}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        className={cm(styles, "save-blueprint-primary-button")}
                        data-ui-button-id="blueprint-preview-place-button"
                        disabled={!canPlaceBlueprint}
                        onClick={(event) => { if (event.detail === 0) withCurrentRecord(() => handlePlaceButtonClick(event)); }}
                        onPointerDown={preventTouchPointerCompatibilityMouseEvents}
                        onPointerUp={(event) => withCurrentRecord(() => handlePlaceButtonPointerUp(event))}
                        title={copy.placeHint}
                        type="button"
                      >
                        {canPlaceBlueprint ? copy.place : copy.placeBlockedByBase}
                      </button>
                      {appHost.state.settings.debugMode ? (
                        <button
                          className={cm(styles, "save-blueprint-primary-button")}
                          data-ui-button-id="blueprint-preview-place-original-button"
                          disabled={!canPlaceBlueprint}
                          onClick={() => withCurrentRecord(handlePlaceOriginalButtonClick)}
                          title={copy.placeOriginalHint}
                          type="button"
                        >
                          {canPlaceBlueprint ? copy.placeOriginal : copy.placeBlockedByBase}
                        </button>
                      ) : null}
                      <button
                        className={cm(styles, "save-blueprint-secondary-button")}
                        data-ui-button-id="blueprint-preview-export-file-button"
                        onClick={() => withCurrentRecord(handleExportButtonClick)}
                        title={t("workbench.button.exportBlueprintToFile")}
                        type="button"
                      >
                        {t("workbench.button.exportBlueprintToFile")}
                      </button>
                      <button
                        className={cm(styles, "save-blueprint-secondary-button")}
                        data-ui-button-id="blueprint-preview-copy-clipboard-button"
                        disabled={isCopying}
                        onClick={() => {
                          withCurrentRecord((current) => { void handleCopyButtonClick(current); });
                        }}
                        title={t("workbench.button.copyBlueprintToClipboard")}
                        type="button"
                      >
                        {t("workbench.button.copyBlueprintToClipboard")}
                      </button>
                      {showOfficialExportAction ? (
                        <button
                          className={cm(styles, "save-blueprint-secondary-button")}
                          data-ui-button-id="blueprint-preview-export-official-button"
                          disabled={isPreparingOfficialExport}
                          onClick={handleOpenOfficialExport}
                          title={t("workbench.button.exportOfficialBlueprint")}
                          type="button"
                        >
                          {t("workbench.button.exportOfficialBlueprint")}
                        </button>
                      ) : null}
                      {/*
                      AI-REMOVED 2026-10-14:
                      Reason: 自动规划产线（EDA）转为正式功能，不再保留实验性启用开关。
                      Trigger: 用户要求 EDA 默认可用且不再需要开启。
                      Evidence: 设置注册、控制器持久化和三处入口均依赖同一实验性开关。
                      Replacement: EDA 入口直接显示，BlueprintPlannerDialogController 不再持有启用状态。
                      Risk: Low；规划任务与业务可用性校验保持原行为。
                      Human Review: Required

                      Original code:
                                            {appHost.blueprintPlannerDialog.enabled ? <button type="button" disabled={!record}
                                              onClick={() => { if (record) { appHost.blueprintPlannerDialog.openBlueprint(record, resolveEffectiveActivityIds({ selectedActivityIds: appHost.internalState.settings.selectedActivityIds })); controller.close(); } }}
                                              className={cm(styles, "save-blueprint-secondary-button")}
                                              data-ui-button-id="blueprint-preview-optimize-button">{t("eda.optimize")}</button> : null}
                      */}
                      {appHost.blueprintPlannerDialog.blueprintPlanningEnabled
                        && supportsBlueprintPlanner(appHost.workspace) && !isRegionalBaseId(record.baseId) ? <button type="button" disabled={!record}
                        onClick={() => withCurrentRecord((current) => {
                          if (currentBaseId !== appHost.workspace.editor?.document.getSnapshot()?.baseId || isRegionalBaseId(current.baseId)) return;
                          appHost.blueprintPlannerDialog.openBlueprint(current, resolveEffectiveActivityIds({ selectedActivityIds: appHost.internalState.settings.selectedActivityIds }));
                          if (appHost.blueprintPlannerDialog.dialogState.visible) controller.close();
                        })}
                        className={cm(styles, "save-blueprint-secondary-button")}
                        data-ui-button-id="blueprint-preview-optimize-button">{t("eda.optimize")}</button> : null}
                      {showMoveAction ? (
                        <button
                          className={cm(styles, "save-blueprint-secondary-button")}
                          data-ui-button-id="blueprint-preview-move-button"
                          onClick={() => withCurrentRecord(handleOpenMoveMode)}
                          title={copy.editHint}
                          type="button"
                        >
                          {copy.edit}
                        </button>
                      ) : null}
                      {showDeleteAction ? (
                        <button
                          className={cm(styles, "save-blueprint-secondary-button blueprint-preview-danger-button")}
                          data-ui-button-id="blueprint-preview-delete-button"
                          onClick={() => {
                            void handleDeleteButtonClick();
                          }}
                          title={copy.deleteHint}
                          type="button"
                        >
                          {copy.delete}
                        </button>
                      ) : null}
                    </>
                  )}
                </div>
                <dl className={cm(styles, "blueprint-preview-metadata")}>
                  <dt>{copy.entities}</dt>
                  <dd>{record.entityOrder.length}</dd>
                  <dt>{copy.version}</dt>
                  <dd className={cm(styles, "blueprint-preview-metadata-inline")}>
                    <span>{record.version}</span>
                    <span className={cm(styles, "blueprint-preview-metadata-inline-label")}>{copy.schemaVersion}</span>
                    <span>{record.schemaVersion}</span>
                  </dd>
                  <dt>{copy.boundingBox}</dt>
                  <dd className={cm(styles, "blueprint-preview-metadata-inline")}>
                    <span>{footprint.width} x {footprint.height}</span>
                    <span className={cm(styles, "blueprint-preview-metadata-inline-label")}>{copy.area}</span>
                    <span>{footprint.width * footprint.height}</span>
                  </dd>
                </dl>
              </>
            )}
            {}
            {}
          </div>
        </section>
      </div>
    </DialogShell>
  );
});

// AI-REMOVED 2026-11-12:
// Reason: 预览统一固定采样、自动取景，移除专用 Renderer API 与相机输入。
// Trigger: REQ-048 D5/D6 静态预览规则。
// Evidence: useReadonlyCanvas 已统一加载、尺寸、内容替换和销毁。
// Replacement: useReadonlyCanvas
// Risk: 预览不再支持拖动缩放；外围保存、放置和导出不变。
// Human Review: Required
// Original code:
// onLostPointerCapture={handlePreviewPointerUp}
// onPointerCancel={handlePreviewPointerUp}
// onPointerDown={handlePreviewPointerDown}
// onPointerMove={handlePreviewPointerMove}
// onPointerUp={handlePreviewPointerUp}
// onWheel={handlePreviewWheel}
