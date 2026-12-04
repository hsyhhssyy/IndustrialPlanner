/** 酸橙云配置中的业务身份。集合名和业务 ID 均沿用已有的远端快照。 */
export type OrangeCloudCollection = 'world-documents' | 'blueprints' | 'blueprint-folders'
  | 'custom-modules' | 'custom-module-folders' | 'module-canvases' | 'module-canvas-folders' | 'production-planning';

export interface OrangeModuleSummary {
  readonly name: string;
  readonly folderId: string | null;
  readonly color?: string;
  readonly iconItemIds?: readonly string[];
  readonly notes?: string;
  readonly notesTruncated?: true;
  readonly inputs?: readonly (readonly [string, number])[];
  readonly outputs?: readonly (readonly [string, number])[];
  readonly inputItemIds?: readonly string[];
  readonly moduleIds?: readonly string[];
}

export interface OrangeCloudAsset {
  readonly collection: OrangeCloudCollection;
  readonly assetId: string;
  readonly revision: number;
  readonly contentHash: string | null;
  readonly deletedAt: string | null;
  readonly value: unknown;
  readonly bodyBytes?: number;
  readonly baseSummary?: { readonly documentKey: string; readonly entityCount: number; readonly updatedAt: string | null };
  readonly moduleSummary?: OrangeModuleSummary;
  readonly blueprintSummary?: { readonly name: string; readonly description: string; readonly parentFolderId: string | null; readonly updatedAt: string };
  readonly operationId?: string;
  readonly committedAt?: string;
}

export interface OrangeCloudView {
  readonly accountKey: string;
  readonly sessionId: string;
  readonly recordId: number | null;
  readonly indexBytesByCollection?: Partial<Record<OrangeCloudCollection, number>>;
  readonly assets: Readonly<Record<string, OrangeCloudAsset>>;
}

export interface OrangeCloudCondition {
  readonly collection: OrangeCloudCollection;
  readonly assetId: string;
  /** null 仅匹配从未存在的条目，墓碑仍有修订号。 */
  readonly expectedRevision: number | null;
}

export interface OrangeCloudChange extends OrangeCloudCondition {
  readonly value: unknown;
  readonly deleted?: boolean;
}

export interface OrangeCloudWrite {
  readonly id: string;
  readonly accountKey?: string;
  readonly sessionId?: string;
  readonly changes: readonly OrangeCloudChange[];
  readonly conditions?: readonly OrangeCloudCondition[];
  readonly requireEmpty?: boolean;
  readonly emptyFolderId?: string;
  /** 跨本地/云端的操作可在云端确认后幂等完成本地步骤。此字段仅保存在本机。 */
  readonly finalizer?: string;
  /** 移出前先幂等保存本地来源；每次 CAS 重读通过校验后再次检查。 */
  readonly beforeCommit?: string;
  readonly beforeCommitData?: unknown;
  readonly finalizerData?: unknown;
}

export class OrangeCloudConflictError extends Error {
  constructor(public readonly operationId: string, public readonly items: readonly OrangeCloudCondition[]) {
    super('酸橙云内容或目标目录已变更，请处理冲突后再保存。');
    this.name = 'OrangeCloudConflictError';
  }
}

export type OrangeCloudWriteState = { phase: 'idle' | 'pending' | 'saving' | 'error'; error: string | null };

export interface OrangeCloudFallbackRecovery {
  readonly finalizer: string;
  readonly data: unknown;
}

export interface OrangeCloudReadSelection {
  readonly collections?: readonly OrangeCloudCollection[];
  readonly items?: readonly Pick<OrangeCloudCondition, 'collection' | 'assetId'>[];
}

export interface OrangeCloudDataPort {
  read(selection?: OrangeCloudReadSelection): Promise<OrangeCloudView>;
  write(op: OrangeCloudWrite): Promise<OrangeCloudView>;
  replaceConflict(id: string, replacement: OrangeCloudWrite): Promise<OrangeCloudView>;
  queueCanvas(op: OrangeCloudWrite): void;
  retry(verified?: OrangeCloudView): Promise<void>;
  pending(): Promise<readonly OrangeCloudWrite[]>;
  discard(id: string): Promise<void>;
  saveLocally<T>(op: OrangeCloudWrite, saveLocal: () => Promise<T>, recovery?: OrangeCloudFallbackRecovery): Promise<T>;
  status(): OrangeCloudWriteState;
}

type CommitListener = (id: string, view: OrangeCloudView) => void;
type Finalizer = (op: OrangeCloudWrite, view: OrangeCloudView) => Promise<void>;
const finalizers = new Map<string, Finalizer>();
const fallbackChecks = new Map<string, { check(data: unknown): Promise<boolean>; cleanup?(data: unknown): Promise<void> }>();
const commits = new Set<CommitListener>();
const writes = new Set<() => void>();
let port: OrangeCloudDataPort | null = null;

export function orangeCloudAssetKey(collection: OrangeCloudCollection, assetId: string): string {
  return JSON.stringify([collection, assetId]);
}

/** 业务存储入口共用当前工作台的远端读写能力，生命周期由 SyncHost 管理。 */
export function bindOrangeCloudData(service: OrangeCloudDataPort): () => void {
  port = service;
  return () => { if (port === service) port = null; };
}

function current(): OrangeCloudDataPort {
  if (!port) throw new Error('酸橙云同步尚未就绪。');
  return port;
}

export async function readOrangeCloudView(selection?: OrangeCloudReadSelection): Promise<OrangeCloudView> { return current().read(selection); }

let publishedIndexReader: (() => Promise<OrangeCloudView>) | null = null;

export function bindOrangeCloudIndexReader(reader: () => Promise<OrangeCloudView>): () => void {
  publishedIndexReader = reader;
  return () => { if (publishedIndexReader === reader) publishedIndexReader = null; };
}

/** 账号用量读取独立于同步开关，仅读取该账号的发布清单。 */
export async function readPublishedOrangeCloudIndex(): Promise<OrangeCloudView> {
  if (!publishedIndexReader) throw new Error('酸橙云账号尚未就绪。');
  return publishedIndexReader();
}
export async function writeOrangeCloudChanges(op: OrangeCloudWrite): Promise<OrangeCloudView> { return current().write(op); }
export async function replaceOrangeCloudConflict(id: string, replacement: OrangeCloudWrite): Promise<OrangeCloudView> {
  return current().replaceConflict(id, replacement);
}
export function queueOrangeCloudCanvas(op: OrangeCloudWrite): void { current().queueCanvas(op); }
export async function retryOrangeCloudChanges(verified?: OrangeCloudView): Promise<void> { return current().retry(verified); }
export async function listOrangeCloudPending(): Promise<readonly OrangeCloudWrite[]> { return current().pending(); }
export async function discardOrangeCloudWrite(id: string): Promise<void> { return current().discard(id); }
export async function saveOrangeCloudWriteLocally<T>(op: OrangeCloudWrite, saveLocal: () => Promise<T>, recovery?: OrangeCloudFallbackRecovery): Promise<T> {
  return current().saveLocally(op, saveLocal, recovery);
}

export function subscribeOrangeCloudCommits(listener: CommitListener): () => void {
  commits.add(listener);
  return () => { commits.delete(listener); };
}

export function subscribeOrangeCloudWrites(listener: () => void): () => void {
  writes.add(listener);
  return () => { writes.delete(listener); };
}

export function readOrangeCloudWriteState(): OrangeCloudWriteState {
  return port?.status() ?? { phase: 'idle', error: null };
}

export function registerOrangeCloudFinalizer(name: string, handler: Finalizer): () => void {
  finalizers.set(name, handler);
  return () => { if (finalizers.get(name) === handler) finalizers.delete(name); };
}

export function registerOrangeCloudFallbackCheck(name: string, check: (data: unknown) => Promise<boolean>,
  cleanup?: (data: unknown) => Promise<void>): () => void {
  const handlers = { check, cleanup };
  fallbackChecks.set(name, handlers);
  return () => { if (fallbackChecks.get(name) === handlers) fallbackChecks.delete(name); };
}

export async function checkOrangeCloudFallback(recovery: OrangeCloudFallbackRecovery): Promise<boolean> {
  const check = fallbackChecks.get(recovery.finalizer);
  if (!check) throw new Error('暂时无法核实上次改存的结果，请稍后重试。');
  return check.check(recovery.data);
}

export async function clearOrangeCloudFallbackReceipt(recovery: OrangeCloudFallbackRecovery): Promise<void> {
  await fallbackChecks.get(recovery.finalizer)?.cleanup?.(recovery.data);
}

export async function finishOrangeCloudLocalStep(op: OrangeCloudWrite, view: OrangeCloudView, name = op.finalizer): Promise<void> {
  if (!name) return;
  const handler = finalizers.get(name);
  if (!handler) throw new Error('本地保存步骤尚未就绪，请稍后重试。');
  await handler(op, view);
}

export function notifyOrangeCloudCommitted(id: string, view: OrangeCloudView): void {
  for (const listener of commits) {
    try { listener(id, view); } catch { /* 监听异常不能中断已确认的提交。 */ }
  }
}

export function notifyOrangeCloudWrites(): void {
  for (const listener of writes) {
    try { listener(); } catch { /* 监听异常不能中断持久化。 */ }
  }
}
