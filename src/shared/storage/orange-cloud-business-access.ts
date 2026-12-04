import { readOrangeCloudAccount } from "./orange-cloud-account";
import { readOrangeCloudView, type OrangeCloudView, type OrangeCloudChange, type OrangeCloudCollection } from "./orange-cloud-data";

/** 业务持久化入口由 Sync 宿主绑定，后台持久化与用户发起的前台操作共用同一个版本基线。 */
export type OrangeBusinessCollection = Exclude<OrangeCloudCollection, "blueprints" | "blueprint-folders">;

export interface OrangeBusinessEdit {
  collection: OrangeBusinessCollection;
  assetId: string;
  value: unknown;
  deleted?: boolean;
  foreground?: boolean;
}

export type OrangeBusinessTarget = Pick<OrangeBusinessEdit, "collection" | "assetId">;
export type OrangeBusinessSelection = (view: OrangeCloudView, drafts: ReadonlyMap<string, OrangeCloudChange>) => readonly OrangeBusinessTarget[];

export interface OrangeBusinessAccess {
  refreshSelected(select: OrangeBusinessSelection, verified?: OrangeCloudView): Promise<OrangeCloudView>;
  refresh(collections: readonly OrangeBusinessCollection[], assetId?: string): Promise<void>;
  save(edits: readonly OrangeBusinessEdit[]): Promise<void>;
}

let installed: OrangeBusinessAccess | null = null;
let restoringLocalCopy: Promise<void> = Promise.resolve();

export function settleOrangeLocalCopy(work: Promise<void>): void { restoringLocalCopy = work; }
export function waitForOrangeLocalCopy(): Promise<void> { return restoringLocalCopy; }
let foregroundCount = 0;
const listeners = new Set<() => void>();

export function registerOrangeBusinessAccess(access: OrangeBusinessAccess): () => void {
  installed = access;
  return () => { if (installed === access) installed = null; };
}

export function isOrangeBusinessBusy(): boolean {
  return foregroundCount > 0;
}

export function subscribeOrangeBusinessBusy(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function notify(): void {
  for (const listener of listeners) listener();
}

function getAccess(): OrangeBusinessAccess | null {
  const account = readOrangeCloudAccount();
  if (!account.canSync) return null;
  if (!installed) throw new Error("酸橙云同步尚未就绪");
  return installed;
}

/** 云端目录只使用本次在线校验的索引，完整正文由使用或编辑操作单独读取。 */
export async function readOrangeBusinessDirectory(): Promise<OrangeCloudView | null> {
  if (getAccess()) return readOrangeCloudView();
  await waitForOrangeLocalCopy();
  return null;
}

export async function refreshOrangeBusinessSelection(select: OrangeBusinessSelection, verified?: OrangeCloudView): Promise<OrangeCloudView | null> {
  const access = getAccess();
  if (access) return access.refreshSelected(select, verified);
  await waitForOrangeLocalCopy();
  return null;
}

export async function refreshOrangeBusiness(
  collections: readonly OrangeBusinessCollection[],
  assetId?: string,
): Promise<void> {
  const access = getAccess();
  if (access) await access.refresh(collections, assetId);
  else await waitForOrangeLocalCopy();
}

/** 只有画布正文可以先返回；所有其他持久化请求等待远端确认。 */
export async function saveOrangeBusiness(edits: readonly OrangeBusinessEdit[]): Promise<boolean> {
  const access = getAccess();
  if (!access) { await waitForOrangeLocalCopy(); return false; }
  if (edits.length === 0) return true;
  const foreground = edits.some(edit => edit.foreground || edit.deleted || (edit.collection !== "module-canvases" && edit.collection !== "world-documents"));
  if (foreground) { foregroundCount++; notify(); }
  try {
    await access.save(edits);
    return true;
  } finally {
    if (foreground) { foregroundCount--; notify(); }
  }
}
