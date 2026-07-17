
const DB_NAME='life-rpg-final-db';
const DB_VERSION=1;
const STORES={state:'state',queue:'queue'};
let db;
export async function initDB(){
  db=await new Promise((resolve,reject)=>{
    const r=indexedDB.open(DB_NAME,DB_VERSION);
    r.onupgradeneeded=e=>{
      const d=e.target.result;
      if(!d.objectStoreNames.contains(STORES.state))d.createObjectStore(STORES.state);
      if(!d.objectStoreNames.contains(STORES.queue))d.createObjectStore(STORES.queue,{keyPath:'id'});
    };
    r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
  });
}
function req(store,mode,fn){return new Promise((res,rej)=>{const os=db.transaction(store,mode).objectStore(store);const r=fn(os);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
export const getState=()=>req(STORES.state,'readonly',os=>os.get('app'));
export const putState=v=>req(STORES.state,'readwrite',os=>os.put(v,'app'));
export const getQueue=()=>req(STORES.queue,'readonly',os=>os.getAll());
export const putQueue=v=>req(STORES.queue,'readwrite',os=>os.put(v));
export const deleteQueue=id=>req(STORES.queue,'readwrite',os=>os.delete(id));
