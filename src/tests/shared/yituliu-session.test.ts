// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readYituliuSession, yituliuTargetKey, yituliuRequest, logoutYituliu, resolveYituliuClient, completeYituliuCallback, hasExpiredOrangeCloudSession, startYituliuLogin, YITULIU_API } from '@/shared/storage/yituliu-session';
import { requestSyncProvider, readActiveSyncProvider, activateSyncProvider, isSyncProviderTargetActive } from '@/shared/storage/sync-provider-activation';

function save(id = 'session-a', uid = '1') {
  const session = { id, uid, name: 'test', accessToken: 'access-test', refreshToken: 'refresh-test', expiresAt: Date.now() + 3600_000 };
  localStorage.setItem('v3-yituliu-session', JSON.stringify(session));
  return session;
}
beforeEach(() => { vi.stubGlobal('location', new URL('https://endfield.hsyhhssyy.net/')); });
afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });

describe('一图流会话隔离', () => {
  // AI-REMOVED 2026-12-01:
  // Reason: 酸橙云独立维护账号开关，网络同步 provider 不再接受一图流。
  // Trigger: ST3-RQ-006 旧配置升级并关闭。
  // Evidence: readSyncProviderActivation 将两种旧存储迁移为 disabled。
  // Replacement: 下方旧选择迁移测试以及 orange-cloud-account.test.ts。
  // Risk: Low
  // Human Review: Required
  // Original code:
  //   it('选择后保持pending，必须确认当前账号后激活', () => {
  //     save();
  //     requestSyncProvider('yituliu');
  //     expect(readActiveSyncProvider()).toBeNull();
  //     const target = yituliuTargetKey()!;
  //     expect(activateSyncProvider('yituliu', target)).toBe(true);
  //     expect(isSyncProviderTargetActive('yituliu', target)).toBe(true);
  //     save('session-b', '2');
  //     expect(isSyncProviderTargetActive('yituliu', yituliuTargetKey()!)).toBe(false);
  //   });
  it.each(['raw', 'pending', 'active'])('旧版一图流的 %s 选择持久化为无，新版不得再次激活', kind => {
    save();
    const target = yituliuTargetKey()!;
    localStorage.setItem('v3-sync-provider', 'yituliu');
    if (kind !== 'raw') localStorage.setItem('v3-sync-provider-activation', JSON.stringify({
      schemaVersion: 1, state: kind, provider: 'yituliu', confirmedTargetKey: target,
    }));
    expect(readActiveSyncProvider()).toBeNull();
    expect(localStorage.getItem('v3-sync-provider')).toBe('none');
    expect(JSON.parse(localStorage.getItem('v3-sync-provider-activation')!)).toEqual({ schemaVersion: 1, state: 'disabled' });
    expect(localStorage.getItem('v3-orange-cloud-login')).toBeNull();
    expect(requestSyncProvider('yituliu')).toBe(false);
    expect(activateSyncProvider('yituliu', target)).toBe(false);
    expect(isSyncProviderTargetActive('yituliu', target)).toBe(false);
  });
  it('请求带Bearer，HTTP200业务失败也拒绝', async () => {
    save();
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: 10004, data: null }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(yituliuRequest('session-a', '/oauth2/config/quota')).rejects.toMatchObject({ code: 10004 });
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${YITULIU_API}/oauth2/config/quota`);
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer access-test');
  });
  it('请求进行中切换账号，不接收旧账号响应', async () => {
    save();
    vi.stubGlobal('fetch', vi.fn(async () => {
      save('session-b', '2');
      return new Response(JSON.stringify({ code: 200, data: { value: 'old' } }));
    }));
    await expect(yituliuRequest('session-a', '/oauth2/config/quota')).rejects.toThrow('已变更');
    expect(readYituliuSession()?.uid).toBe('2');
  });
  it('本机空间已满仍清除确认过期的令牌并保留本页失效状态', async () => {
    const session = save();
    const original = Storage.prototype.setItem;
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === 'v3-orange-cloud-expired-session') throw new DOMException('full', 'QuotaExceededError');
      original.call(this, key, value);
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 90009 }))));
    try {
      await expect(yituliuRequest(session.id, '/oauth2/userinfo')).rejects.toMatchObject({ code: 90009 });
      expect(readYituliuSession()).toBeNull();
      expect(hasExpiredOrangeCloudSession()).toBe(true);
    } finally {
      write.mockRestore();
      await logoutYituliu();
    }
  });

  it('授权窗口反馈服务端拒绝的原因，主页面读取后清理本次交易记录', async () => {
    vi.stubGlobal('crypto', webcrypto);
    vi.stubGlobal('navigator', { locks: {} });
    const popup = { closed: false, opener: null, close() { this.closed = true; }, location: {
      set href(url: string) {
        const state = new URL(url).searchParams.get('state')!;
        localStorage.setItem('v3-orange-cloud-login-error:' + state, '客户端未获得配置权限');
        popup.closed = true;
      },
    } };
    const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
    try {
      await expect(startYituliuLogin()).rejects.toThrow('客户端未获得配置权限');
      expect(localStorage.length).toBe(0);
    } finally { open.mockRestore(); }
  });
  it('退出先清本地会话，吊销失败不会恢复登录', async () => {
    save();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    await expect(logoutYituliu()).rejects.toThrow('offline');
    expect(readYituliuSession()).toBeNull();
  });
});

describe('一图流令牌刷新', () => {
  it('刷新响应省略refresh token时保留原值，不发送client_secret', async () => {
    const session = save();
    localStorage.setItem('v3-yituliu-session', JSON.stringify({ ...session, expiresAt: 0 }));
    vi.stubGlobal('navigator', { locks: { request: async (_key: string, task: () => Promise<unknown>) => task() } });
    const fetchMock = vi.fn(async (input: string, init: RequestInit) => {
      if (input.endsWith('/token')) {
        const form = new URLSearchParams(init.body as URLSearchParams);
        expect(form.get('refresh_token')).toBe('refresh-test');
        expect(form.has('client_secret')).toBe(false);
        return new Response(JSON.stringify({ code: 200, data: { access_token: 'new-access', expires_in: 7200 } }));
      }
      expect(new Headers(init.headers).get('Authorization')).toBe('Bearer new-access');
      return new Response(JSON.stringify({ code: 200, data: { usedBytes: 0 } }));
    });
    vi.stubGlobal('fetch', fetchMock);
    await yituliuRequest(session.id, '/oauth2/config/quota');
    expect(readYituliuSession()?.refreshToken).toBe('refresh-test');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('仍在有效期内的令牌收到 80001 时只刷新一次，再用新令牌重试原请求', async () => {
    const session = save();
    vi.stubGlobal('navigator', { locks: { request: async (_key: string, task: () => Promise<unknown>) => task() } });
    const responses = [
      { code: 80001 }, { code: 200, data: { access_token: 'renewed', expires_in: 7200 } }, { code: 200, data: 'ok' },
    ];
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(responses.shift())));
    vi.stubGlobal('fetch', fetchMock);
    await expect(yituliuRequest(session.id, '/oauth2/config/list')).resolves.toBe('ok');
    expect(fetchMock.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(['/oauth2/config/list', '/oauth2/token', '/oauth2/config/list']);
    expect(new Headers(fetchMock.mock.calls[2]?.[1]?.headers).get('Authorization')).toBe('Bearer renewed');
    expect(readYituliuSession()?.uid).toBe('1');
  });
  it('同会话另一标签页续期后，旧令牌的迟到拒绝不清新凭证', async () => {
    const session = save();
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      const token = new Headers(init.headers).get('Authorization');
      if (token === 'Bearer access-test') {
        localStorage.setItem('v3-yituliu-session', JSON.stringify({ ...session, accessToken: 'from-other-tab' }));
        return new Response(JSON.stringify({ code: 90009 }));
      }
      expect(token).toBe('Bearer from-other-tab');
      return new Response(JSON.stringify({ code: 200, data: 'current' }));
    });
    vi.stubGlobal('fetch', fetch);
    await expect(yituliuRequest(session.id, '/oauth2/config/list')).resolves.toBe('current');
    expect(readYituliuSession()?.accessToken).toBe('from-other-tab');
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('被吊销的会话不再继续访问配置接口', async () => {
    const session = save();
    localStorage.setItem('v3-yituliu-session', JSON.stringify({ ...session, expiresAt: 0 }));
    vi.stubGlobal('navigator', { locks: { request: async (_key: string, task: () => Promise<unknown>) => task() } });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ code: 90009, data: null })));
    vi.stubGlobal('fetch', fetchMock);
    await expect(yituliuRequest(session.id, '/oauth2/config/quota')).rejects.toMatchObject({ code: 90009 });
    expect(readYituliuSession()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});


describe('一图流按登记站点选择客户端', () => {
  const testOrigin = 'https://industrialplanner-refactor-cf01ab.coder-page.hsyhhssyy.net';
  it('精确匹配正式和测试Origin，拒绝未知域名、协议和端口', () => {
    expect(resolveYituliuClient('https://endfield.hsyhhssyy.net')?.clientId).toBe('cl_7ec711c2b0f7a626bd56fdbe');
    expect(resolveYituliuClient(testOrigin)).toEqual({ clientId: 'cl_ee3b24942378a6b3f7d0e117', redirectUri: `${testOrigin}/oauth/callback` });
    for (const origin of ['http://endfield.hsyhhssyy.net', `${testOrigin}:8443`, `${testOrigin}.example.com`, 'http://localhost:5173']) {
      expect(resolveYituliuClient(origin)).toBeNull();
    }
  });
  it('同一用户的同步目标随客户端隔离', () => {
    save();
    const production = yituliuTargetKey();
    vi.stubGlobal('location', new URL(testOrigin));
    expect(yituliuTargetKey()).not.toBe(production);
    expect(yituliuTargetKey()).toContain('cl_ee3b24942378a6b3f7d0e117');
  });
  it('测试站刷新和吊销使用测试clientId', async () => {
    vi.stubGlobal('location', new URL(testOrigin));
    const session = save();
    localStorage.setItem('v3-yituliu-session', JSON.stringify({ ...session, expiresAt: 0 }));
    vi.stubGlobal('navigator', { locks: { request: async (_key: string, task: () => Promise<unknown>) => task() } });
    const fetchMock = vi.fn(async (input: string, init: RequestInit) => {
      if (input.endsWith('/token') || input.endsWith('/revoke')) {
        expect(new URLSearchParams(init.body as URLSearchParams).get('client_id')).toBe('cl_ee3b24942378a6b3f7d0e117');
      }
      return new Response(JSON.stringify({ code: 200, data: input.endsWith('/token') ? { access_token: 'test-access', expires_in: 7200 } : {} }));
    });
    vi.stubGlobal('fetch', fetchMock);
    await yituliuRequest(session.id, '/oauth2/config/quota');
    await logoutYituliu();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
  it('测试回调只在登记路径处理，并以同一客户端和redirectUri换取令牌', async () => {
    const state = 'yituliu.callback-test';
    localStorage.setItem(`v3-yituliu-login:${state}`, JSON.stringify({ verifier: 'test-verifier', createdAt: Date.now(), priorSessionId: null,
      clientId: 'cl_ee3b24942378a6b3f7d0e117', redirectUri: `${testOrigin}/oauth/callback` }));
    const fetchMock = vi.fn(async (input: string, init: RequestInit) => {
      if (input.endsWith('/token')) {
        const form = new URLSearchParams(init.body as URLSearchParams);
        expect(form.get('client_id')).toBe('cl_ee3b24942378a6b3f7d0e117');
        expect(form.get('redirect_uri')).toBe(`${testOrigin}/oauth/callback`);
        return new Response(JSON.stringify({ code: 200, data: { access_token: 'test-access', refresh_token: 'test-refresh', expires_in: 7200 } }));
      }
      return new Response(JSON.stringify({ code: 200, data: { uid: '123', nickname: 'test' } }));
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('history', { state: null, replaceState: vi.fn() });
    const close = vi.spyOn(window, 'close').mockImplementation(() => {});
    try {
      vi.stubGlobal('location', new URL(`${testOrigin}/?state=${state}&code=test-code`));
      await completeYituliuCallback();
      expect(fetchMock).not.toHaveBeenCalled();
      vi.stubGlobal('location', new URL(`${testOrigin}/oauth/callback?state=${state}&code=test-code`));
      await completeYituliuCallback();
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(readYituliuSession()?.uid).toBe('123');
      expect(localStorage.getItem(`v3-yituliu-login:${state}`)).toBeNull();
    } finally { close.mockRestore(); }
  });
});
