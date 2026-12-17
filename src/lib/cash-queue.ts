import {cashDraft} from './cash-draft';

export function queueName(training:string,companyId:string,branchId:string,operatorId:string){
  return [training?'tr-cash-training-v1-'+training:'tr-cash-v1',companyId,branchId,operatorId].join(':');
}

// A successful request is not a durable write until the IndexedDB transaction commits.
export function transact<T>(name: string, mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open(name, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('pending', {keyPath:'requestKey'});
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction('pending', mode, {durability:'strict'});
        const request = operation(tx.objectStore('pending'));
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error);
      } catch (error) { reject(error); }
      finally { db.close(); }
    };
  });
}

export async function list(name: string) {
  const rows = await transact(name,'readonly',store => store.getAll());
  return rows.map(row => cashDraft.parse(row)).sort((a,b) => a.savedAt.localeCompare(b.savedAt));
}
