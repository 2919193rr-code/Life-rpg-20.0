import {getQueue,deleteQueue} from './storage.js';

const nowIso=()=>new Date().toISOString();
const ms=v=>v?Date.parse(v)||0:0;
const clone=v=>structuredClone(v);

function headers(key,extra={}){
 return {apikey:key,Authorization:`Bearer ${key}`,'Content-Type':'application/json',...extra};
}
async function timedFetch(url,options={}){
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),15000);
 try{return await fetch(url,{...options,signal:controller.signal,cache:'no-store'})}
 finally{clearTimeout(timer)}
}
async function fetchRemote(base,user,key){
 const url=`${base}/rest/v1/life_rpg_state?user_id=eq.${encodeURIComponent(user)}&select=state,updated_at&limit=1`;
 const r=await timedFetch(url,{headers:headers(key,{Accept:'application/json'})});
 if(!r.ok)throw new Error(`GET ${r.status}: ${await r.text()}`);
 const rows=await r.json();
 return rows[0]||null;
}
async function uploadRemote(base,user,key,state){
 const serverTime=nowIso();
 const payload=clone(state);
 payload.updatedAt=payload.updatedAt||serverTime;
 const url=`${base}/rest/v1/life_rpg_state?on_conflict=user_id`;
 const r=await timedFetch(url,{
  method:'POST',
  headers:headers(key,{Prefer:'resolution=merge-duplicates,return=representation'}),
  body:JSON.stringify({user_id:user,state:payload,updated_at:serverTime})
 });
 if(!r.ok)throw new Error(`POST ${r.status}: ${await r.text()}`);
 const rows=await r.json().catch(()=>[]);
 return rows[0]?.updated_at||serverTime;
}
async function clearQueue(){for(const x of await getQueue())await deleteQueue(x.id)}
function preserveConfig(serverState,localState){
 const out=clone(serverState||{});
 out.sync={...(out.sync||{}),...(localState.sync||{})};
 return out;
}
function markClean(state,serverUpdatedAt){
 const out=clone(state);
 out.sync={...(out.sync||{}),dirty:false,lastServerUpdatedAt:serverUpdatedAt,lastSyncedAt:serverUpdatedAt};
 return out;
}

// Normal sync: server wins on a clean device. A dirty device uploads only when
// the server has not changed since the device's last successful sync.
export async function syncState(localState,onStatus,{mode='auto'}={}){
 if(!navigator.onLine){onStatus('offline');return {state:localState,changed:false}}
 const cfg=localState.sync||{};
 if(!cfg.url||!cfg.key||!cfg.user){onStatus('local');return {state:localState,changed:false}}
 const base=cfg.url.replace(/\/$/,'');
 try{
  onStatus('pulling');
  const row=await fetchRemote(base,cfg.user,cfg.key);

  if(mode==='pull'){
   if(!row){onStatus('empty');return {state:localState,changed:false}}
   const pulled=markClean(preserveConfig(row.state,localState),row.updated_at);
   await clearQueue();onStatus('pulled');
   return {state:pulled,changed:true,mode:'forced-pull'};
  }
  if(mode==='push'){
   onStatus('syncing');
   const at=await uploadRemote(base,cfg.user,cfg.key,localState);
   const clean=markClean(localState,at);await clearQueue();onStatus('synced');
   return {state:clean,changed:true,mode:'forced-push'};
  }

  if(!row){
   onStatus('syncing');
   const at=await uploadRemote(base,cfg.user,cfg.key,localState);
   const clean=markClean(localState,at);await clearQueue();onStatus('synced');
   return {state:clean,changed:true,mode:'first-upload'};
  }

  const remoteAt=row.updated_at||row.state?.updatedAt||'';
  const lastServer=cfg.lastServerUpdatedAt||cfg.lastSyncedAt||'';
  const dirty=!!cfg.dirty;

  // Clean device: always accept a newer server snapshot wholesale.
  if(!dirty){
   if(ms(remoteAt)>ms(lastServer)||JSON.stringify(row.state)!==JSON.stringify({...localState,sync:row.state?.sync})){
    const pulled=markClean(preserveConfig(row.state,localState),remoteAt);
    await clearQueue();onStatus('pulled');
    return {state:pulled,changed:true,mode:'server-wins'};
   }
   onStatus('synced');
   return {state:markClean(localState,remoteAt),changed:true,mode:'already-current'};
  }

  // Dirty local device and unchanged server: upload local work.
  if(ms(remoteAt)<=ms(lastServer)){
   onStatus('syncing');
   const at=await uploadRemote(base,cfg.user,cfg.key,localState);
   const clean=markClean(localState,at);await clearQueue();onStatus('synced');
   return {state:clean,changed:true,mode:'uploaded-dirty'};
  }

  // Both sides changed. Last edit wins as a whole snapshot; no stale field merge.
  const localAt=localState.updatedAt||'';
  if(ms(localAt)>ms(remoteAt)){
   onStatus('syncing');
   const at=await uploadRemote(base,cfg.user,cfg.key,localState);
   const clean=markClean(localState,at);await clearQueue();onStatus('synced');
   return {state:clean,changed:true,mode:'local-newer'};
  }
  const pulled=markClean(preserveConfig(row.state,localState),remoteAt);
  await clearQueue();onStatus('pulled');
  return {state:pulled,changed:true,mode:'remote-newer'};
 }catch(error){
  console.error('Life RPG sync error',error);onStatus('error');
  return {state:localState,changed:false,error};
 }
}
