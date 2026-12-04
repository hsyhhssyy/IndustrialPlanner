import { expect } from 'vitest';
import { YituliuApiError } from '@/shared/storage/yituliu-session';

/** 执行真实客户端的 HTTP 请求，模拟 OAuth 通道的账号范围、独立记录和条件提交。 */
type Identity = { category: string; version: string; name: string };
export type FakeOrangeCloudRow = Identity & { id: number; hash: string; config: unknown };
export const legacyIdentity = { category: 'industrial-planner', version: '1', name: 'current' };
export const manifestIdentity = { category: 'industrial-planner', version: '2', name: 'manifest' };

export function identityKey(owner: string, { category, version, name }: Identity): string {
  return JSON.stringify([owner, category, version, name]);
}

export function createFakeOrangeCloudServer() {
  const rows = new Map<string, FakeOrangeCloudRow>();
  const events: Array<{ command: string; owner: string; identity: Partial<Identity> }> = [];
  const controls = {
    beforePost: undefined as (() => Promise<void>) | undefined,
    afterPost: undefined as (() => Promise<void>) | undefined,
    beforeBodyList: undefined as (() => Promise<void>) | undefined,
    exceeded: false,
    manifestExceeded: false,
  };
  let nextId = 10;
  let revision = 0;
  return {
    rows, events, controls,
    manifestWrites: () => events.filter(event => event.command !== 'list' && event.identity.name === manifestIdentity.name),
    async request(owner: string, path: string, init?: RequestInit) {
      const url = new URL(path, 'https://oauth.example');
      const command = url.pathname.slice('/oauth2/config/'.length);
      expect(url.pathname).toMatch(/^\/oauth2\/config\/(list|save|save-if-match|delete)$/u);
      if (command === 'list') {
        expect(init?.method).not.toBe('POST');
        expect(init?.cache).toBe('no-store');
        const identity = Object.fromEntries(url.searchParams) as Partial<Identity>;
        events.push({ command, owner, identity });
        if (identity.name && identity.version === '2' && identity.name !== manifestIdentity.name) {
          const before = controls.beforeBodyList;
          controls.beforeBodyList = undefined;
          await before?.();
        }
        return structuredClone([...rows].flatMap(([key, row]) => {
          if (key !== identityKey(owner, row)) return [];
          return Object.entries(identity).every(([field, value]) => row[field as keyof Identity] === value) ? [row] : [];
        }));
      }
      expect(init?.method).toBe('POST');
      const body = JSON.parse(String(init?.body)) as FakeOrangeCloudRow & { expectedHash?: string };
      if (command === 'delete') {
        const found = [...rows].find(([key, row]) => key === identityKey(owner, row) && row.id === body.id);
        if (!found) throw new YituliuApiError(200, 10001);
        const [key, { category, version, name }] = found;
        events.push({ command, owner, identity: { category, version, name } });
        rows.delete(key);
        return null;
      }
      const { category, version, name } = body;
      const identity = { category, version, name };
      events.push({ command, owner, identity });
      const manifest = name === manifestIdentity.name;
      if (manifest) {
        const before = controls.beforePost;
        controls.beforePost = undefined;
        await before?.();
      }
      if (controls.exceeded || (manifest && controls.manifestExceeded)) throw new YituliuApiError(400, 10004);
      const key = identityKey(owner, identity);
      const row = rows.get(key);
      if (command === 'save' ? row !== undefined : (!row || row.id !== body.id || row.hash !== body.expectedHash)) {
        throw new YituliuApiError(409, 10005);
      }
      const saved = { ...identity, id: row?.id ?? nextId++, hash: (++revision).toString(16).padStart(64, '0'), config: body.config };
      rows.set(key, saved);
      if (manifest) {
        const after = controls.afterPost;
        controls.afterPost = undefined;
        await after?.();
      }
      return { id: saved.id, hash: saved.hash };
    },
  };
}
