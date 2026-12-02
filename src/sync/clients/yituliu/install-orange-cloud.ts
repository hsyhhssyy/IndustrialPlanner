import { readOrangeCloudAccount, subscribeToOrangeCloudAccount, reportOrangeCloudError, checkOrangeCloudQuotaAfterSync } from '@/shared/storage/orange-cloud-account';
import { bindOrangeCloudData } from '@/shared/storage/orange-cloud-data';
import { assertLocalStorageGeneration, withStorageGeneration } from '@/shared/storage/storage-generation';
import { yituliuRequest } from '@/shared/storage/yituliu-session';
import { IndexedOrangeCloudJournal } from './orange-cloud-journal';
import { OrangeCloudStore } from './orange-cloud-store';
import type { OrangeCloudScope } from './orange-cloud-record';

function currentScope(): OrangeCloudScope | null {
  const { canSync, accountKey, sessionId } = readOrangeCloudAccount();
  return canSync && accountKey && sessionId ? { accountKey, sessionId } : null;
}

export function installOrangeCloudData(): () => void {
  const store = new OrangeCloudStore({
    journal: new IndexedOrangeCloudJournal(),
    scope: currentScope,
    error: reportOrangeCloudError,
    checkQuota: checkOrangeCloudQuotaAfterSync,
    transport(scope, signal) {
      const assertActive = () => {
        signal.throwIfAborted();
        assertLocalStorageGeneration();
        const current = currentScope();
        if (!current || current.accountKey !== scope.accountKey || current.sessionId !== scope.sessionId) {
          throw new Error('酸橙云同步已停用或账号已切换。');
        }
      };
      return {
        assertActive,
        async request(path, init) {
          assertActive();
          const request = () => {
            assertActive();
            return yituliuRequest(scope.sessionId, path, { ...init, signal, cache: 'no-store' });
          };
          const data = init?.method === 'POST' ? await withStorageGeneration(request) : await request();
          assertActive();
          return data;
        },
      };
    },
  });
  const unbind = bindOrangeCloudData(store);
  const unsubscribe = subscribeToOrangeCloudAccount(() => store.syncScope());
  return () => { unsubscribe(); store.dispose(); unbind(); };
}
