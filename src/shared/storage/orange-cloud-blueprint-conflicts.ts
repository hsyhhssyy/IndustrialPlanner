import type { SyncConflictDecision } from "@/domain/sync";
import { readOrangeCloudAccount } from "./orange-cloud-account";
import {
  discardOrangeCloudWrite, orangeCloudAssetKey, OrangeCloudConflictError, readOrangeCloudView, replaceOrangeCloudConflict, writeOrangeCloudChanges,
  type OrangeCloudChange, type OrangeCloudView, type OrangeCloudWrite,
} from "./orange-cloud-data";

type Choose = (changes: readonly OrangeCloudChange[], view: OrangeCloudView) => Promise<readonly SyncConflictDecision[]>;
let chooser: {choose: Choose; pause(): void} | undefined;

export function bindOrangeBlueprintConflicts(choose: Choose, pause: () => void): () => void {
  const active = {choose, pause};
  chooser = active;
  return () => { if (chooser === active) chooser = undefined; };
}

export function isOrangeBlueprintWrite(op: OrangeCloudWrite): boolean {
  return op.changes.length === 1 && op.changes.every(change => change.collection === "blueprints" || change.collection === "blueprint-folders");
}

export class AdoptedRemoteBlueprint extends Error {
  constructor() {
    super("已采用酸橙云当前版本并撤销这笔待写。可重新打开后编辑。");
  }
}

function guard(view: OrangeCloudView): void {
  const account = readOrangeCloudAccount();
  if (!account.canSync || account.accountKey !== view.accountKey || account.sessionId !== view.sessionId) {
    throw new Error("酸橙云账号或会话已改变。");
  }
}

export async function resolveOrangeBlueprintConflict(op: OrangeCloudWrite, conflict: OrangeCloudConflictError): Promise<{adoptedRemote: boolean; view: OrangeCloudView}> {
  const active = chooser;
  const change = op.changes[0];
  if (!active || !change || !isOrangeBlueprintWrite(op) || op.id !== conflict.operationId) throw conflict;
  const view = await readOrangeCloudView({items: [change]});
  guard(view);
  if (op.accountKey !== view.accountKey) throw new Error("该笔蓝图待写不属于当前账号。");
  const choices = await active.choose([change], view);
  guard(view);
  const choice = choices.find(item => item.assetId === change.assetId && item.adapterId === change.collection);
  if (!choice || choice.resolution === "pause") {
    active.pause();
    throw conflict;
  }
  if (choice.resolution === "use-remote") {
    await discardOrangeCloudWrite(op.id);
    return {adoptedRemote: true, view};
  }

  const current = view.assets[orangeCloudAssetKey(change.collection, change.assetId)];
  const dependenciesMatch = (op.conditions ?? []).every(condition => {
    const parent = view.assets[orangeCloudAssetKey(condition.collection, condition.assetId)];
    return parent?.deletedAt === null && parent.revision === condition.expectedRevision;
  });
  if (!current || current.deletedAt !== null || change.expectedRevision === null || !dependenciesMatch ||
      op.beforeCommit || op.emptyFolderId || change.deleted) {
    throw new Error("蓝图或目录的操作前提已改变。请采用远端并重新打开，再确认要保存、移动或删除的内容。");
  }
  const replacement: OrangeCloudWrite = {...op, id: op.id + "/resolve/" + String(current.revision), accountKey: view.accountKey, sessionId: view.sessionId,
    changes: [{...change, expectedRevision: current.revision}]};
  try {
    return {adoptedRemote: false, view: await replaceOrangeCloudConflict(op.id, replacement)};
  } catch (error) {
    if (!(error instanceof OrangeCloudConflictError) || error.operationId !== replacement.id) throw error;
    return resolveOrangeBlueprintConflict(replacement, error);
  }
}

export async function submitOrangeBlueprintWrite(op: OrangeCloudWrite): Promise<OrangeCloudView> {
  try {
    return await writeOrangeCloudChanges(op);
  } catch (error) {
    if (!(error instanceof OrangeCloudConflictError)) throw error;
    const result = await resolveOrangeBlueprintConflict(op, error);
    if (result.adoptedRemote) throw new AdoptedRemoteBlueprint();
    return result.view;
  }
}
