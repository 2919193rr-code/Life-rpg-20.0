import{initDB,getState,putState,putQueue,getQueue}from'./storage.js';
import{defaultState,uid,dayKey}from'./models.js';
import{syncState}from'./sync.js';
import{RANKS,AWARDS,rankFor,rankIndex}from'./rewards.js';
let state,selectedDay=new Date().getDay();
const collapsedProjects=JSON.parse(localStorage.getItem('life-rpg-collapsed-projects')||'{}');
let syncInFlight=false,autoSyncTimer=null,periodicSyncTimer=null,lastSuccessfulSyncAt=0;
const $=id=>document.getElementById(id),clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),parse=s=>new Date(s+'T00:00:00');
const days=(a,b=dayKey())=>Math.max(0,Math.floor((parse(b)-parse(a))/86400000));
const fmtPct=v=>{v=+v||0;const d=Math.abs(v)>0&&Math.abs(v)<.01?3:2;return v.toLocaleString('ru-RU',{minimumFractionDigits:d,maximumFractionDigits:d})+'%'};
const fmtD=v=>(+v||0).toFixed(3).replace(/0+$/,'').replace(/\.$/,'')||'0',money=v=>(+v||0).toLocaleString('ru-RU')+' ₽';
const esc=x=>String(x??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[m])),mk=(id,d=dayKey())=>d+'|'+id;
const DAY_NAMES=['Вс','Пн','Вт','Ср','Чт','Пт','Сб'],ALL_DAYS=[0,1,2,3,4,5,6];
const scheduleOf=x=>Array.isArray(x?.scheduleDays)?x.scheduleDays:ALL_DAYS;
const scheduledToday=x=>scheduleOf(x).includes(new Date().getDay());
const dailyKey=(p,d=dayKey())=>d+'|project-credit|'+p.id;
const unitGain=p=>projectMaximum(p)/(+p.target||1);
function scheduleHtml(id,days=ALL_DAYS){return DAY_NAMES.map((n,i)=>`<label class="schedule-check"><input type="checkbox" data-schedule-for="${id}" value="${i}" ${days.includes(i)?'checked':''}>${n}</label>`).join('')}
function checkedSchedule(root){return [...root.querySelectorAll('input[type=checkbox]:checked')].map(x=>+x.value)}
function bdays(a,b=dayKey()){let d=parse(a),e=parse(b),n=0;while(d<e){d.setDate(d.getDate()+1);if(![0,6].includes(d.getDay()))n++}return n}
const elapsed=(p,a)=>p.weekdays?bdays(a):days(a);
function find(nodes,id){for(const n of nodes){if(n.id===id)return n;const f=find(n.children||[],id);if(f)return f}return null}
function locateArray(nodes,id){for(const n of nodes){if(n.id===id)return nodes;const a=locateArray(n.children||[],id);if(a)return a}return null}
async function moveProject(id,dir){const i=state.projects.findIndex(x=>x.id===id);if(i<0)return;const group=state.projects[i].group;let j=i+dir;while(j>=0&&j<state.projects.length&&state.projects[j].group!==group)j+=dir;if(j<0||j>=state.projects.length)return;[state.projects[i],state.projects[j]]=[state.projects[j],state.projects[i]];await save('move-project')}
async function moveNode(pid,nid,dir){const p=state.projects.find(x=>x.id===pid),arr=locateArray(p?.children||[],nid);if(!arr)return;const i=arr.findIndex(x=>x.id===nid),j=i+dir;if(j<0||j>=arr.length)return;[arr[i],arr[j]]=[arr[j],arr[i]];await save('move-node')}
function leaf(n){const k=n.daily==='daily'?mk(n.id):n.id;if(n.type==='check')return state.marks[k]?100:0;return clamp((state.values[k]||0)/(+n.target||1)*100,0,100)}
function nprog(n){if((n.children||[]).length){const t=n.children.reduce((s,c)=>s+(+c.importance||1),0)||1;return n.children.reduce((s,c)=>s+nprog(c)*(+c.importance||1)/t,0)}return leaf(n)}
function sportPlanToday(){return state.sportPlan[new Date().getDay()]||null}
function sportTodayProgress(){const plan=sportPlanToday();if(!plan||!plan.ex.length)return 0;const marks=state.workoutMarks[dayKey()]||{};let total=0,done=0;plan.ex.forEach(e=>{const target=(+e.sets||1)*(+e.reps||1);total+=target;done+=Math.min(target,marks[e.id]||0)});return total?done/total*100:0}
function dailyChildrenFraction(p){if(p.name==='Спорт')return sportTodayProgress()/100;if(!(p.children||[]).length)return +(state.dailyCredits[dailyKey(p)]||0);const active=(p.children||[]).filter(scheduledToday);if(!active.length)return 0;const t=active.reduce((s,c)=>s+(+c.importance||1),0)||1;return active.reduce((s,c)=>s+(nprog(c)/100)*(+c.importance||1)/t,0)}
function raw(p){if(p.behavior==='daily')return clamp((+p.current||0)/(+p.target||1)*100,0,100);if(p.name==='Спорт')return sportTodayProgress();if((p.children||[]).length){const t=p.children.reduce((s,c)=>s+(+c.importance||1),0)||1;return p.children.reduce((s,c)=>s+nprog(c)*(+c.importance||1)/t,0)}if(p.type==='check')return state.marks[p.id]?100:0;if(p.type==='percent')return clamp(+p.current||0,0,100);return clamp((+p.current||0)/(+p.target||1)*100,0,100)}
function syncDailyCredit(p){if(p.behavior!=='daily')return 0;const key=dailyKey(p),before=+(state.dailyCredits[key]||0),now=clamp(dailyChildrenFraction(p),0,1),delta=now-before;state.dailyCredits[key]=now;p.current=Math.max(0,(+p.current||0)+delta);return delta}
const loss=p=>elapsed(p,p.created)*(+p.natural||0)+Math.max(0,elapsed(p,p.last)-(+p.grace||0))*(+p.idle||0);
const eff=p=>clamp(raw(p)-loss(p),0,100);
const coreProjects=()=>state.projects.filter(p=>(p.scope||'core')==='core');
const coreImportanceTotal=()=>coreProjects().reduce((s,p)=>s+(+p.importance||1),0)||1;
const projectMaximum=p=>(p.scope||'core')==='bonus'?(+p.importance||1):((+p.importance||1)/coreImportanceTotal()*100);
const maximumScore=()=>100+state.projects.filter(p=>(p.scope||'core')==='bonus').reduce((s,p)=>s+(+p.importance||1),0);
const contrib=p=>eff(p)*projectMaximum(p)/100;
const overall=()=>state.projects.reduce((s,p)=>s+contrib(p),0);
function nodeMoney(n){if((n.children||[]).length)return n.children.reduce((s,c)=>s+nodeMoney(c),0);const k=n.daily==='daily'?mk(n.id):n.id;return n.type==='money'?(state.values[k]||0):0}
function budgetUsed(p){if((p.children||[]).length)return p.children.reduce((s,n)=>s+nodeMoney(n),0);return p.type==='money'?+p.current||0:0}
function log(label,delta,pid=null,kind='progress'){state.logs.unshift({id:uid(),date:dayKey(),time:new Date().toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}),label,delta,projectId:pid,kind});state.logs=state.logs.slice(0,2000)}
function snap(){const d=dayKey(),x={date:d,score:overall(),projects:Object.fromEntries(state.projects.map(p=>[p.id,eff(p)]))},i=state.snapshots.findIndex(s=>s.date===d);i>=0?state.snapshots[i]=x:state.snapshots.push(x)}
async function save(r){
 state.updatedAt=new Date().toISOString();snap();
 state.sync={...(state.sync||{}),dirty:true};
 await putState(state);
 await putQueue({id:uid(),at:state.updatedAt,reason:r});
 render();await syncBadge();
 scheduleAutoSync(1200);
}
function migrate(){
 if(!Array.isArray(state.projects))state.projects=defaultState().projects;
 state.marks??={};state.values??={};state.logs??=[];state.snapshots??=[];state.expenses??=[];state.sportPlan??={};
 state.expenseCategories??=defaultState().expenseCategories;
 state.workoutMarks??={};state.dailyCredits??={};
 state.sync??={};
 state.sync.url||='https://xghlsmidalmnxsvcsrqz.supabase.co';
 state.sync.key||='sb_publishable_QtOxp5e4EDSvNio5zcAxmQ_SiO6r5uh';
 state.sync.user||='Kot';
 state.sync.dirty??=false;
 state.appTitle??='Моя жизнь — RPG';state.appSubtitle??='Личная система прокачки';
 state.sections??=[{id:'life',name:'Прогресс всего',sort:'importance'},{id:'business',name:'Прогресс бизнеса',sort:'importance'}];
 state.schemaVersion=7;
 state.projects.forEach((p,i)=>{
  p.color??=['#4b8edb','#4fa06d','#e9573f','#8f63c7','#d88a2d','#2865c7'][i%6];
  p.importance??=Math.max(1,Math.min(10,Math.round(+p.weight||5)));
  p.scope??='core';p.behavior??=((p.type==='check'||p.name==='Спорт'||p.name==='БАДы')?'daily':'cumulative');p.scheduleDays??=ALL_DAYS.slice();
  p.financial??=(p.type==='money'||(+p.budget||0)>0);
  p.budget??=(p.financial?(p.type==='money'?p.target:0):0);
  const walk=ns=>ns.forEach(n=>{
   n.color??=p.color;
   n.importance??=Math.max(1,Math.min(10,Math.round(+n.weight||1)));
   n.financial??=(n.type==='money'||(+n.budget||0)>0);
   n.budget??=(n.financial?(n.type==='money'?n.target:0):0);n.scheduleDays??=ALL_DAYS.slice();
   walk(n.children||[]);
  });
  walk(p.children||[]);
 });
 Object.values(state.sportPlan||{}).forEach(plan=>plan.ex.forEach(e=>e.id??=uid()));
}
async function performSync(options={}){
 const manual=!!options.manual,mode=options.mode||'auto';
 if(syncInFlight)return null;
 if(!navigator.onLine){setSync('offline');return null}
 if(document.visibilityState==='hidden'&&!manual)return null;
 syncInFlight=true;
 try{
  const result=await syncState(state,setSync,{mode});
  if(result?.state&&result.changed){
   state={...defaultState(),...result.state};migrate();
   await putState(state);render();
  }
  await syncBadge();
  return result;
 }finally{syncInFlight=false}
}
function scheduleAutoSync(delay=1000){
 if(autoSyncTimer)clearTimeout(autoSyncTimer);
 if(!navigator.onLine)return;
 autoSyncTimer=setTimeout(()=>performSync(),delay);
}
function startPeriodicSync(){
 if(periodicSyncTimer)clearInterval(periodicSyncTimer);
 periodicSyncTimer=setInterval(()=>{
  if(navigator.onLine&&document.visibilityState==='visible')performSync();
 },60000);
}

function progressStats(){
 const score=overall(),dates=new Set((state.logs||[]).map(x=>x.date)),workouts=(state.logs||[]).filter(x=>x.kind==='workout').length;
 return {score,days:dates.size,actions:(state.logs||[]).length,projects:(state.projects||[]).length,workouts,expenses:(state.expenses||[]).length};
}
function unlockedAwards(){
 const stats=progressStats();return Object.fromEntries(AWARDS.map(a=>[a.id,(stats[a.metric]||0)>=a.target]));
}
function renderRankScreen(){
 const score=overall(),idx=rankIndex(score),r=RANKS[idx],next=RANKS[Math.min(idx+1,RANKS.length-1)],stepStart=r.min,stepEnd=next.min||r.min;
 $('rankImage').src=r.image;$('rankTitle').textContent=r.title;$('rankDescription').textContent=r.description;
 $('rankNumbers').textContent=`Уровень ${idx} · ${fmtPct(score)} · максимум ${maximumScore().toLocaleString('ru-RU',{maximumFractionDigits:2})}%`;
 $('rankRarity').textContent=r.rarity;$('rankRarity').dataset.rarity=r.rarity;
 const pct=idx===RANKS.length-1?100:clamp((score-stepStart)/(stepEnd-stepStart)*100,0,100);
 $('rankProgressFill').style.width=pct+'%';
 $('nextRankText').textContent=idx===RANKS.length-1?'Текущая вершина достигнута. Следующую вершину создаёшь ты сам.':`До титула «${next.title}» осталось ${Math.max(0,next.min-score).toLocaleString('ru-RU',{maximumFractionDigits:2})}%`;
 $('rankCollection').innerHTML=RANKS.map((x,i)=>`<div class="rank-tile ${i<=idx?'unlocked':''} ${i===idx?'current':''}"><img src="${x.image}" loading="lazy"><b>${x.title}</b></div>`).join('');
 const ua=unlockedAwards(),stats=progressStats(),won=AWARDS.filter(x=>ua[x.id]);
 $('awardCount').textContent=`Открыто ${won.length} из ${AWARDS.length}`;
 $('rankStatLevel').textContent=idx;$('rankStatAwards').textContent=won.length;$('rankStatActions').textContent=stats.actions;$('rankStatDays').textContent=stats.days;
 const upcoming=AWARDS.filter(x=>!ua[x.id]).sort((a,b)=>((stats[a.metric]||0)/a.target)-((stats[b.metric]||0)/b.target)).reverse()[0];
 $('nextAward').innerHTML=upcoming?`<img src="${upcoming.image}"><div><b>${upcoming.name}</b><span>${upcoming.condition}</span><progress max="${upcoming.target}" value="${Math.min(upcoming.target,stats[upcoming.metric]||0)}"></progress><small>${stats[upcoming.metric]||0} из ${upcoming.target}</small></div>`:'<b>Все награды открыты. Это уже неприлично мощно.</b>';
 $('awardCollection').innerHTML=AWARDS.map(x=>`<div class="award-tile ${ua[x.id]?'unlocked':''}"><img src="${x.image}" loading="lazy"><b>${x.name}</b><small>${x.rarity||'награда'}</small><span>${x.condition}</span></div>`).join('');
}
function openRankScreen(showCelebration=false){
 renderRankScreen();$('rankDialog').showModal();
 if(showCelebration){$('rankImage').classList.remove('level-up');void $('rankImage').offsetWidth;$('rankImage').classList.add('level-up')}
}
function checkRankUp(){
 const idx=rankIndex(overall()),old=Number(localStorage.getItem('life-rpg-last-rank')??idx);
 localStorage.setItem('life-rpg-last-rank',String(idx));
 if(idx>old)setTimeout(()=>openRankScreen(true),250);
}
function render(){
 const score=overall();
 $('overallScore').textContent=fmtPct(score);
 $('scoreRange').textContent=`${score.toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})} из ${maximumScore().toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
 $('rankMiniTitle').textContent=rankFor(score).title;
 $('appTitle').textContent=state.appTitle;
 $('appSubtitle').textContent=state.appSubtitle;
 renderProjects();renderProgressSettings();renderSport();renderExpenses();renderReports();fillReportProjects();
 setTimeout(checkRankUp,0);
}
function projectVisualType(p){
 const name=(p.name||'').toLowerCase();
 if(name.includes('спорт')||name.includes('тренир')||name.includes('отжим')||name.includes('бег'))return 'sport';
 if(p.financial||p.type==='money'||name.includes('оборот')||name.includes('прибыл')||name.includes('финанс')||name.includes('доход')||name.includes('инвест'))return 'finance';
 if(p.behavior==='daily'||p.type==='check')return 'daily';
 if(p.scope==='bonus'||(+p.target||0)>=1000||name.includes('дом')||name.includes('квартир')||name.includes('филиал')||name.includes('автомоб'))return 'quest';
 return 'progress';
}
function projectVisualMeta(p){
 const type=projectVisualType(p);
 return {
  daily:{icon:'✓',label:'Сегодня',hint:'Быстрая ежедневная отметка'},
  sport:{icon:'🏋',label:'Спорт',hint:'Тренировка и упражнения'},
  finance:{icon:'₽',label:'Финансы',hint:'Денежный прогресс'},
  quest:{icon:'♛',label:'Большая цель',hint:'Долгосрочный квест'},
  progress:{icon:'↗',label:'Прогресс',hint:'Накопительный проект'}
 }[type];
}
function projectTodayStatus(p){
 const available=scheduledToday(p),value=eff(p),type=projectVisualType(p);
 const done=p.behavior==='daily'?+(state.dailyCredits[dailyKey(p)]||0)>=1:!!state.marks[p.id]||value>=100;
 if(!available)return {key:'later',label:'Не сегодня'};
 if(done)return {key:'done',label:'Готово сегодня'};
 if(value>=80)return {key:'almost',label:'Осталось немного'};
 if(value>0)return {key:'active',label:'В процессе'};
 return {key:type==='daily'||type==='sport'?'attention':'new',label:type==='daily'||type==='sport'?'Ждёт сегодня':'Не начато'};
}
function projectPriority(p){
 const status=projectTodayStatus(p),type=projectVisualType(p);
 const statusWeight={attention:0,almost:1,active:2,new:3,later:6,done:8}[status.key]??5;
 const typeWeight={daily:0,sport:1,progress:2,finance:3,quest:4}[type]??5;
 return statusWeight*10+typeWeight-(+p.importance||1)/100;
}
function sectionProjects(section){
 const ps=state.projects.filter(p=>p.group===section.id);
 return [...ps].sort((a,b)=>projectPriority(a)-projectPriority(b)||(+b.importance||1)-(+a.importance||1));
}
function renderProjects(){
 $('projectsRoot').innerHTML=state.sections.map(s=>`<div class="section" data-section="${s.id}">
 <div class="section-head">
  <div class="reorder-controls"><button class="move-btn" data-move-section="${s.id}|-1">↑</button><button class="move-btn" data-move-section="${s.id}|1">↓</button></div>
  <h2 class="grow">${esc(s.name)}</h2>
  <button class="btn soft" data-add-project="${s.id}">+ Проект</button>
  <button class="btn soft" data-edit-section="${s.id}">Изменить</button>
  <button class="btn red" data-delete-section="${s.id}">Удалить</button>
 </div>
 ${sectionProjects(s).map(card).join('')||'<div class="muted">В разделе пока нет проектов</div>'}
 </div>`).join('');
}
function card(p){
 const used=budgetUsed(p),budget=p.financial?(+p.budget||0):0,left=Math.max(0,budget-used),has=(p.children||[]).length,sport=projectVisualType(p)==='sport',available=scheduledToday(p),done=p.behavior==='daily'?+(state.dailyCredits[dailyKey(p)]||0)>=1:!!state.marks[p.id];
 const max=projectMaximum(p),scope=(p.scope||'core'),collapsed=!!collapsedProjects[p.id],visual=projectVisualType(p),meta=projectVisualMeta(p),status=projectTodayStatus(p);
 return `<div class="project project-${visual} status-${status.key}" data-project="${p.id}" style="--project-color:${p.color||'#ff5a0a'}">
 <div class="project-accent"><span class="project-type-icon">${meta.icon}</span><span>${meta.label}</span><small>${meta.hint}</small><span class="project-status status-${status.key}">${status.label}</span></div>
 <div class="top project-main-head">
 <div class="reorder-controls"><button class="move-btn" data-move-project="${p.id}|-1" title="Выше">↑</button><button class="move-btn" data-move-project="${p.id}|1" title="Ниже">↓</button></div>
 ${has?`<button class="collapse-btn" data-toggle-children="${p.id}" title="${collapsed?'Развернуть подпроекты':'Свернуть подпроекты'}">${collapsed?'▸':'▾'}</button>`:''}
 <div class="grow"><div class="name">${esc(p.name)} <span class="scope-badge ${scope==='bonus'?'bonus':''}">${scope==='bonus'?'сверх 100%':'в 100%'}</span></div>
 <div class="project-tags"><span>${p.behavior==='daily'?'↻ ежедневный':'∞ накопительный'}</span>${available?'<span>📅 сегодня</span>':'<span>📅 по расписанию</span>'}${p.financial?'<span>₽ финансовый</span>':'<span>без вложений</span>'}</div>
 <div class="muted">Важность ${p.importance}/10 · доля ${fmtPct(max)} · ежедневное уменьшение −${fmtD(p.natural)}%/день · после ${p.grace} дн. −${fmtD(p.idle)}%/день</div></div><div class="pct">${fmtPct(eff(p))}</div></div>
 <div class="bar"><div class="fill" style="width:${eff(p)}%"></div></div>
 ${p.financial&&budget?`<div class="finance"><div>Всего нужно<b>${money(budget)}</b></div><div>Вложено<b>${money(used)}</b></div><div>Осталось<b>${money(left)}</b></div></div>`:''}
 <div class="info">${p.financial&&p.type==='money'&&!has?`1 000 ₽ = +${fmtPct(1000/(+p.target||1)*max)}<br>`:`<span class="gain-line">Каждые +1 к проекту = +${fmtPct(unitGain(p))} к Охуенности</span><br>`}Списано ежедневным уменьшением: ${fmtPct(loss(p))}${p.behavior==='daily'?`<br><span class="daily-credit">Сегодня начислено: ${fmtD(state.dailyCredits[dailyKey(p)]||0)} балла</span>`:''}</div>
 ${sport?todayWorkoutHtml(p):''}
 ${has&&!collapsed?children(p,p.children||[],0):''}
 <div class="actions ${visual==='daily'?'daily-actions':''}">
 ${!has&&!sport?(available?`<button class="btn quick-action ${done?'done':visual==='daily'?'green':visual==='finance'?'finance-btn':visual==='progress'?'blue':'orange'}" data-action="${p.id}">${done&&p.behavior==='daily'?'✓ Выполнено сегодня — снять':p.type==='check'?'✓ Выполнено сегодня':p.type==='money'?'+ Добавить сумму':'+1 к прогрессу'}</button>`:`<div class="not-scheduled">Сегодня выполнение не запланировано</div>`):''}
 <button class="btn soft" data-add-node="${p.id}">+ подпроект</button>
 <button class="btn soft" data-edit="${p.id}">Изменить</button>
 <button class="btn red" data-del="${p.id}">Удалить</button>
 </div></div>`;
}
function nodeShare(nodes,nid,mult=1){const t=nodes.reduce((s,c)=>s+(+c.importance||1),0)||1;for(const n of nodes){const share=mult*(+n.importance||1)/t;if(n.id===nid)return share;const f=nodeShare(n.children||[],nid,share);if(f!==null)return f}return null}
function nodeGain(p,n){const share=nodeShare(p.children||[],n.id)||0;return p.behavior==='daily'?unitGain(p)*share:projectMaximum(p)*share}
function children(p,nodes,level){if(!nodes.length)return'';return `<div class="${level?'nested':'subs'}">${nodes.map(n=>{const k=n.daily==='daily'?mk(n.id):n.id,v=state.values[k]||0,ch=!!state.marks[k],bud=n.financial?(+n.budget||0):0,used=nodeMoney(n),available=scheduledToday(n)&&scheduledToday(p);return `<div class="subrow" data-node="${p.id}|${n.id}"><span class="reorder-controls node-order"><button class="move-btn" data-move-node="${p.id}|${n.id}|-1">↑</button><button class="move-btn" data-move-node="${p.id}|${n.id}|1">↓</button></span><span style="width:10px;height:36px;border-radius:8px;background:${n.color||p.color}"></span><div class="grow"><b>${esc(n.name)}</b><div class="muted">${n.daily==='daily'?'Ежедневный':'Накопительный'} · важность ${n.importance}/10 · ${fmtPct(nprog(n))}${bud?` · ${money(used)} / ${money(bud)}`:''}</div><div class="gain-line">100% элемента = +${fmtPct(nodeGain(p,n))} к Охуенности</div></div>${available?(n.type==='check'?`<button class="btn soft ${ch?'done':''}" data-toggle="${p.id}|${n.id}">${ch?'✓ Снять':'Отметить'}</button>`:`<div class="counter"><button class="minus" data-change="${p.id}|${n.id}|-1">−</button><b>${v}/${n.target}</b><button class="plus" data-change="${p.id}|${n.id}|1">+</button></div>`):`<span class="not-scheduled">Не сегодня</span>`}<button class="btn soft" data-edit-node="${p.id}|${n.id}">Изменить</button>${level<2?`<button class="btn soft" data-child="${p.id}|${n.id}">+ уровень</button>`:''}</div>${children(p,n.children||[],level+1)}`}).join('')}</div>`}
function todayWorkoutHtml(){const plan=sportPlanToday();if(!plan)return `<div class="today-workout"><b>Сегодня тренировки нет</b></div>`;const marks=state.workoutMarks[dayKey()]||{};return `<div class="today-workout"><b>Сегодня: ${esc(plan.title)}</b>${plan.ex.map(e=>{const target=e.sets*e.reps,val=marks[e.id]||0;return `<div class="subrow"><div class="grow">${esc(e.name)} <span class="muted">${e.sets}×${e.reps}</span></div><div class="counter"><button class="minus" data-workout="${e.id}|-1">−</button><b>${val}/${target}</b><button class="plus" data-workout="${e.id}|1">+</button></div></div>`}).join('')}</div>`}
async function action(id){const p=state.projects.find(x=>x.id===id);if(!p||!scheduledToday(p))return;const before=contrib(p);if(p.behavior==='daily'){const key=dailyKey(p),old=+(state.dailyCredits[key]||0),now=old>=1?0:1;state.dailyCredits[key]=now;p.current=Math.max(0,(+p.current||0)+(now-old))}else if(p.type==='check'){state.marks[p.id]=!state.marks[p.id]}else if(p.type==='money'){const v=prompt('Введите сумму. Для уменьшения — отрицательное число.','1000');if(v===null)return;p.current=Math.max(0,(+p.current||0)+(+v||0))}else p.current=Math.max(0,(+p.current||0)+1);p.last=dayKey();log(p.name,contrib(p)-before,p.id);await save('project-action')}
async function toggle(pid,nid){const p=state.projects.find(x=>x.id===pid),n=find(p.children,nid);if(!p||!n||!scheduledToday(p)||!scheduledToday(n))return;const k=n.daily==='daily'?mk(n.id):n.id,b=contrib(p);state.marks[k]=!state.marks[k];syncDailyCredit(p);p.last=dayKey();log(`${p.name}: ${n.name}`,contrib(p)-b,p.id);await save('toggle-node')}
async function change(pid,nid,d){const p=state.projects.find(x=>x.id===pid),n=find(p.children,nid);if(!p||!n||!scheduledToday(p)||!scheduledToday(n))return;const k=n.daily==='daily'?mk(n.id):n.id,b=contrib(p);let step=1;if(n.type==='money'){const x=prompt(d>0?'Сколько добавить?':'Сколько вычесть?','1000');if(x===null)return;step=+x||0}state.values[k]=Math.max(0,(state.values[k]||0)+(d>0?step:-step));syncDailyCredit(p);p.last=dayKey();log(`${p.name}: ${n.name}`,contrib(p)-b,p.id);await save('change-node')}
async function workout(id,d){const p=state.projects.find(x=>x.name==='Спорт'),plan=sportPlanToday(),e=plan?.ex.find(x=>x.id===id);if(!p||!e||!scheduledToday(p))return;const b=contrib(p);state.workoutMarks[dayKey()]??={};const target=e.sets*e.reps;state.workoutMarks[dayKey()][id]=clamp((state.workoutMarks[dayKey()][id]||0)+d,0,target);syncDailyCredit(p);p.last=dayKey();log(`Спорт: ${e.name}`,contrib(p)-b,p.id,'workout');await save('workout')}
function settingsNodeHtml(p,n,level=0){return `<div class="settings-node" style="margin-left:${level*16}px"><b>${esc(n.name)}</b><div class="muted">Когда можно выполнять:</div><div class="schedule-days" data-settings-node="${p.id}|${n.id}">${scheduleHtml(n.id,scheduleOf(n))}</div>${(n.children||[]).map(c=>settingsNodeHtml(p,c,level+1)).join('')}</div>`}
function renderProgressSettings(){$('progressSettingsRoot').innerHTML=state.sections.map(sec=>`<h3>${esc(sec.name)}</h3>${sectionProjects(sec).map(p=>`<div class="settings-project" style="--project-color:${p.color}"><b>${esc(p.name)}</b><div class="muted">${p.behavior==='daily'?'Ежедневный: выполненная доля дня прибавляется к накопленному значению':'Накопительный прогресс'}</div><div class="schedule-days" data-settings-project="${p.id}">${scheduleHtml(p.id,scheduleOf(p))}</div>${(p.children||[]).map(n=>settingsNodeHtml(p,n)).join('')}</div>`).join('')}`).join('');$('settingsWeekTabs').innerHTML=DAY_NAMES.map((n,i)=>`<button class="day ${i===selectedDay?'active':''}" data-settings-day="${i}">${n}</button>`).join('');renderSettingsSportEditor()}
function renderSettingsSportEditor(){const p=state.sportPlan[selectedDay];$('settingsSportEditor').innerHTML=p?`<div class="workout"><div class="top"><div class="name">${esc(p.title)}</div><button id="settingsEditWorkout" class="btn soft">Изменить</button></div>${p.ex.map(e=>`<div class="exercise"><b>${esc(e.name)}</b><span>${e.sets} подх.</span><span>${e.reps} повт.</span></div>`).join('')}</div>`:`<div class="workout"><button id="settingsEditWorkout" class="btn soft">Добавить программу</button></div>`;$('settingsEditWorkout').onclick=editWorkout}
function renderSport(){$('weekTabs').innerHTML=['Вс','Пн','Вт','Ср','Чт','Пт','Сб'].map((n,i)=>`<button class="day ${i===selectedDay?'active':''}" data-day="${i}">${n}</button>`).join('');const p=state.sportPlan[selectedDay];$('sportEditor').innerHTML=p?`<div class="workout"><div class="top"><div><div class="name">${esc(p.title)}</div></div><button id="editWorkout" class="btn soft">Изменить</button></div>${p.ex.map(e=>`<div class="exercise"><b>${esc(e.name)}</b><span>${e.sets} подх.</span><span>${e.reps} повт.</span></div>`).join('')}</div>`:`<div class="workout"><button id="editWorkout" class="btn soft">Добавить программу</button></div>`;$('editWorkout').onclick=editWorkout}
async function editWorkout(){const old=state.sportPlan[selectedDay]||{title:'',ex:[]},title=prompt('Название тренировки',old.title);if(title===null)return;const lines=prompt('Название;подходы;повторения — каждое упражнение с новой строки',old.ex.map(x=>`${x.name};${x.sets};${x.reps}`).join('\n'));if(lines===null)return;state.sportPlan[selectedDay]={title,ex:lines.split('\n').map(x=>{const[a,s,r]=x.split(';');return{id:uid(),name:(a||'').trim(),sets:+s||1,reps:+r||1}}).filter(x=>x.name)};await save('sport-plan')}
function fillCats(){const old=$('expenseCategory').value;$('expenseCategory').innerHTML=state.expenseCategories.map(c=>`<option>${esc(c.name)}</option>`).join('');if([...$('expenseCategory').options].some(o=>o.value===old))$('expenseCategory').value=old}
function renderExpenses(){fillCats();const per=+$('expensePeriod').value,t=dayKey(),arr=state.expenses.filter(e=>days(e.date,t)<per);$('expenseList').innerHTML=state.expenses.map(e=>`<div class="expense"><div class="grow"><b>${esc(e.name)}</b><div class="muted">${e.date} · ${esc(e.category)}</div></div><div class="amount">${money(e.amount)}</div><button class="btn red" data-expdel="${e.id}">×</button></div>`).join('')||'<div class="muted">Трат пока нет</div>';drawExpense(arr)}
function drawExpense(arr){const sums={};arr.forEach(e=>sums[e.category]=(sums[e.category]||0)+(+e.amount||0));const cats=Object.entries(sums),c=$('expenseChart'),ctx=c.getContext('2d'),r=devicePixelRatio||1,W=c.clientWidth,H=280;c.width=W*r;c.height=H*r;ctx.scale(r,r);ctx.clearRect(0,0,W,H);const total=cats.reduce((s,[,v])=>s+v,0)||1;let a=-Math.PI/2;cats.forEach(([name,v])=>{const cat=state.expenseCategories.find(x=>x.name===name),na=a+v/total*Math.PI*2;ctx.beginPath();ctx.moveTo(W/2,H/2);ctx.arc(W/2,H/2,Math.min(W,H)*.36,a,na);ctx.closePath();ctx.fillStyle=cat?.color||'#999';ctx.fill();a=na});ctx.fillStyle='#fff';ctx.beginPath();ctx.arc(W/2,H/2,Math.min(W,H)*.18,0,Math.PI*2);ctx.fill();ctx.fillStyle='#222';ctx.font='bold 15px sans-serif';ctx.textAlign='center';ctx.fillText(money(total),W/2,H/2+5);$('expenseLegend').innerHTML=cats.map(([n,v])=>{const cat=state.expenseCategories.find(x=>x.name===n);return `<span><i style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${cat?.color||'#999'}"></i> ${esc(n)}: ${money(v)}</span>`}).join('')}
function renderReports(){$('historyList').innerHTML=state.logs.slice(0,200).map(x=>`<div class="history"><div class="grow"><b>${esc(x.label)}</b><div class="muted">${x.date} · ${x.time}</div></div><div class="amount">${x.delta>=0?'+':''}${fmtPct(x.delta)}</div></div>`).join('')||'<div class="muted">История появится после действий</div>';drawReport()}
function fillReportProjects(){const old=$('reportProject').value;$('reportProject').innerHTML='<option value="all">Все проекты</option>'+state.projects.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('');if([...$('reportProject').options].some(o=>o.value===old))$('reportProject').value=old}
function drawReport(){const c=$('reportChart'),ctx=c.getContext('2d'),r=devicePixelRatio||1,W=c.clientWidth,H=280;c.width=W*r;c.height=H*r;ctx.scale(r,r);ctx.clearRect(0,0,W,H);const period=+$('reportPeriod').value,met=$('reportMetric').value,pid=$('reportProject').value,arr=[];for(let i=period-1;i>=0;i--){const d=new Date();d.setDate(d.getDate()-i);const k=dayKey(d);let v=0;if(met==='score'){const s=state.snapshots.find(x=>x.date===k);v=s?(pid==='all'?s.score:(s.projects[pid]||0)):0}else{const ls=state.logs.filter(x=>x.date===k&&(pid==='all'||x.projectId===pid));v=met==='earned'?ls.filter(x=>x.delta>0).reduce((s,x)=>s+x.delta,0):met==='lost'?-ls.filter(x=>x.delta<0).reduce((s,x)=>s+x.delta,0):ls.reduce((s,x)=>s+x.delta,0)}arr.push({k,v})}const max=Math.max(.001,...arr.map(x=>Math.abs(x.v)));ctx.strokeStyle='#ddd';ctx.beginPath();ctx.moveTo(40,20);ctx.lineTo(40,235);ctx.lineTo(W-10,235);ctx.stroke();ctx.strokeStyle='#ff5a0a';ctx.lineWidth=3;ctx.beginPath();arr.forEach((x,i)=>{const px=40+i*((W-55)/Math.max(1,arr.length-1)),py=235-(x.v/max)*180;i?ctx.lineTo(px,py):ctx.moveTo(px,py)});ctx.stroke()}
function updateProjectForm(){
 $('projectImportanceValue').textContent=$('projectImportance').value;
 const bonus=$('projectScope').value==='bonus';
 $('projectScopeHint').textContent=bonus?'Проект не уменьшит старый прогресс и увеличит максимальный результат на выбранную важность.':'Основные проекты автоматически делят между собой ровно 100%.';
 $('projectBudgetWrap').style.display=$('projectFinancial').checked?'block':'none';
}
function updateNodeForm(){
 $('nodeImportanceValue').textContent=$('nodeImportance').value;
 $('nodeBudgetWrap').style.display=$('nodeFinancial').checked?'block':'none';
}
function openProj(p,g){
 $('projectId').value=p?.id||'';$('projectGroup').value=p?.group||g;$('projectName').value=p?.name||'';$('projectType').value=p?.type||'money';
 $('projectColor').value=p?.color||'#ff5a0a';$('projectImportance').value=p?.importance??5;$('projectScope').value=p?.scope||'core';
 $('projectBehavior').value=p?.behavior||((p?.type==='check'||p?.name==='Спорт')?'daily':'cumulative');$('projectFinancial').checked=p?.financial??((p?.type||'money')==='money');$('projectBudget').value=p?.budget??0;
 $('projectCurrent').value=p?.current??0;$('projectTarget').value=p?.target??100;$('projectNatural').value=p?.natural??0;
 $('projectGrace').value=p?.grace??7;$('projectIdle').value=p?.idle??.05;$('projectWeekdays').checked=!!p?.weekdays;
 $('projectSchedule').innerHTML=scheduleHtml('project',scheduleOf(p));updateProjectForm();$('projectDialog').showModal();
}
function openNode(pid,parent,node=null){
 $('nodeId').value=node?.id||'';$('nodeProjectId').value=pid;$('nodeParentId').value=parent;
 $('nodeName').value=node?.name||'';$('nodeType').value=node?.type||'check';$('nodeColor').value=node?.color||'#ff8a3d';
 $('nodeImportance').value=node?.importance??5;$('nodeFinancial').checked=!!node?.financial;$('nodeBudget').value=node?.budget??0;
 $('nodeTarget').value=node?.target??1;$('nodeDaily').value=node?.daily||'daily';$('nodeSchedule').innerHTML=scheduleHtml('node',scheduleOf(node));updateNodeForm();$('nodeDialog').showModal();
}
function nodeParentId(nodes,id,parent=''){
 for(const n of nodes){if(n.id===id)return parent;const f=nodeParentId(n.children||[],id,n.id);if(f!==null)return f}
 return null;
}
function openSection(section=null){
 $('sectionId').value=section?.id||'';$('sectionName').value=section?.name||'';$('sectionSort').value=section?.sort||'importance';
 $('sectionDialogTitle').textContent=section?'Изменить раздел':'Новый раздел';$('sectionDialog').showModal();
}
function categoriesDialog(){$('categoryList').innerHTML=state.expenseCategories.map(c=>`<div class="subrow"><span style="width:18px;height:18px;border-radius:50%;background:${c.color}"></span><div class="grow">${esc(c.name)}</div><button class="btn red" data-catdel="${c.id}">Удалить</button></div>`).join('');$('categoryDialog').showModal()}
function bind(){
 $('rankButton').onclick=()=>openRankScreen(false);$('closeRankDialog').onclick=()=>$('rankDialog').close();
 document.querySelectorAll('.tab').forEach(b=>b.onclick=()=>{document.querySelectorAll('.tab').forEach(x=>x.classList.remove('active'));document.querySelectorAll('.panel').forEach(x=>x.classList.remove('active'));b.classList.add('active');$(b.dataset.tab).classList.add('active')});
 $('addSection').onclick=()=>openSection();
 $('resetProgress').onclick=resetProgress;$('resetExpenses').onclick=resetExpenses;$('resetSport').onclick=resetSport;$('resetReports').onclick=resetReports;$('resetProgressSettings').onclick=resetSchedules;
 $('projectImportance').oninput=updateProjectForm;$('projectScope').onchange=updateProjectForm;$('projectFinancial').onchange=updateProjectForm;
 $('nodeImportance').oninput=updateNodeForm;$('nodeFinancial').onchange=updateNodeForm;
 $('projectType').onchange=()=>{if($('projectType').value==='money')$('projectFinancial').checked=true;updateProjectForm()};
 $('nodeType').onchange=()=>{if($('nodeType').value==='money')$('nodeFinancial').checked=true;updateNodeForm()};
 $('projectsRoot').onclick=async e=>{
 const t=e.target;
 if(t.dataset.toggleChildren){
  const id=t.dataset.toggleChildren;
  collapsedProjects[id]=!collapsedProjects[id];
  localStorage.setItem('life-rpg-collapsed-projects',JSON.stringify(collapsedProjects));
  renderProjects();
  return;
 }
 if(t.dataset.moveProject){const[id,d]=t.dataset.moveProject.split('|');await moveProject(id,+d);return}
 if(t.dataset.moveNode){const[p,n,d]=t.dataset.moveNode.split('|');await moveNode(p,n,+d);return}
 if(t.dataset.action)await action(t.dataset.action);
 if(t.dataset.toggle){const[p,n]=t.dataset.toggle.split('|');await toggle(p,n)}
 if(t.dataset.change){const[p,n,d]=t.dataset.change.split('|');await change(p,n,+d)}
 if(t.dataset.workout){const[id,d]=t.dataset.workout.split('|');await workout(id,+d)}
 if(t.dataset.addNode)openNode(t.dataset.addNode,'');
 if(t.dataset.child){const[p,n]=t.dataset.child.split('|');openNode(p,n)}
 if(t.dataset.editNode){const[p,n]=t.dataset.editNode.split('|'),pr=state.projects.find(x=>x.id===p),node=find(pr.children,n);openNode(p,nodeParentId(pr.children,n)||'',node)}
 if(t.dataset.edit)openProj(state.projects.find(x=>x.id===t.dataset.edit));
 if(t.dataset.del&&confirm('Удалить проект?')){state.projects=state.projects.filter(x=>x.id!==t.dataset.del);await save('del-project')}
 if(t.dataset.addProject)openProj(null,t.dataset.addProject);
 if(t.dataset.editSection)openSection(state.sections.find(x=>x.id===t.dataset.editSection));
 if(t.dataset.deleteSection&&confirm('Удалить раздел вместе со всеми проектами?')){state.projects=state.projects.filter(x=>x.group!==t.dataset.deleteSection);state.sections=state.sections.filter(x=>x.id!==t.dataset.deleteSection);await save('delete-section')}
 if(t.dataset.moveSection){const[id,d]=t.dataset.moveSection.split('|'),i=state.sections.findIndex(x=>x.id===id),j=clamp(i+(+d),0,state.sections.length-1);if(i!==j){const[x]=state.sections.splice(i,1);state.sections.splice(j,0,x);await save('move-section')}}
};
 $('weekTabs').onclick=e=>{if(e.target.dataset.day!==undefined){selectedDay=+e.target.dataset.day;renderSport()}};
 $('settingsWeekTabs').onclick=e=>{if(e.target.dataset.settingsDay!==undefined){selectedDay=+e.target.dataset.settingsDay;renderProgressSettings();renderSport()}};
 $('progressSettingsRoot').onchange=async e=>{const box=e.target.closest('[data-settings-project],[data-settings-node]');if(!box)return;const days=checkedSchedule(box);if(box.dataset.settingsProject){const p=state.projects.find(x=>x.id===box.dataset.settingsProject);if(p)p.scheduleDays=days}else{const[pid,nid]=box.dataset.settingsNode.split('|'),p=state.projects.find(x=>x.id===pid),n=find(p?.children||[],nid);if(n)n.scheduleDays=days}await save('schedule-change')};
 $('addExpense').onclick=async()=>{const n=$('expenseName').value.trim(),a=+$('expenseAmount').value;if(!n||a<=0)return;state.expenses.unshift({id:uid(),date:dayKey(),name:n,amount:a,category:$('expenseCategory').value});$('expenseName').value='';$('expenseAmount').value='';await save('expense')};$('expenseList').onclick=async e=>{if(e.target.dataset.expdel){state.expenses=state.expenses.filter(x=>x.id!==e.target.dataset.expdel);await save('expense-del')}};$('expensePeriod').onchange=renderExpenses;$('manageCategories').onclick=categoriesDialog;
 $('categoryList').onclick=async e=>{if(e.target.dataset.catdel){state.expenseCategories=state.expenseCategories.filter(x=>x.id!==e.target.dataset.catdel);await save('cat-del');categoriesDialog()}};$('addCategory').onclick=async e=>{e.preventDefault();const n=$('newCategoryName').value.trim();if(!n)return;state.expenseCategories.push({id:uid(),name:n,color:$('newCategoryColor').value});$('newCategoryName').value='';await save('cat-add');categoriesDialog()};
 $('reportProject').onchange=drawReport;$('reportPeriod').onchange=drawReport;$('reportMetric').onchange=drawReport;$('exportBtn').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(state,null,2)],{type:'application/json'}));a.download='life-rpg-data.json';a.click()};$('importInput').onchange=async e=>{const f=e.target.files[0];if(!f)return;state={...defaultState(),...JSON.parse(await f.text())};migrate();await save('import')};
 $('settingsBtn').onclick=()=>{
 $('appearanceTitle').value=state.appTitle||'Моя жизнь — RPG';
 $('appearanceSubtitle').value=state.appSubtitle||'';
 $('syncUrl').value=state.sync.url||'';
 $('syncKey').value=state.sync.key||'';
 $('syncUser').value=state.sync.user||'';
 $('settingsDialog').showModal();
};
 $('pullServerBtn').onclick=()=>performSync({manual:true,mode:'pull'});
 $('pushServerBtn').onclick=()=>performSync({manual:true,mode:'push'});
 $('saveSync').onclick=async e=>{
  e.preventDefault();
  state.appTitle=$('appearanceTitle').value.trim()||'Моя жизнь — RPG';
  state.appSubtitle=$('appearanceSubtitle').value.trim();
  state.sync={...(state.sync||{}),url:$('syncUrl').value.trim(),key:$('syncKey').value.trim(),user:$('syncUser').value.trim()};
  $('settingsDialog').close();
  await save('settings');
 };
 $('saveSection').onclick=async e=>{e.preventDefault();const id=$('sectionId').value,name=$('sectionName').value.trim();if(!name)return;const s={id:id||uid(),name,sort:$('sectionSort').value};state.sections=id?state.sections.map(x=>x.id===id?s:x):[...state.sections,s];$('sectionDialog').close();await save('section-save')};
 $('saveProject').onclick=async e=>{
 e.preventDefault();
 const id=$('projectId').value,o=state.projects.find(x=>x.id===id);
 const p={id:id||uid(),group:$('projectGroup').value,name:$('projectName').value.trim(),type:$('projectType').value,color:$('projectColor').value,
 importance:+$('projectImportance').value||5,behavior:$('projectBehavior').value,scheduleDays:checkedSchedule($('projectSchedule')),scope:$('projectScope').value,financial:$('projectFinancial').checked,budget:$('projectFinancial').checked?(+$('projectBudget').value||0):0,
 current:+$('projectCurrent').value||0,target:+$('projectTarget').value||1,natural:+$('projectNatural').value||0,grace:+$('projectGrace').value||0,idle:+$('projectIdle').value||0,
 weekdays:$('projectWeekdays').checked,created:o?.created||dayKey(),last:o?.last||dayKey(),children:o?.children||[]};
 state.projects=id?state.projects.map(x=>x.id===id?p:x):[...state.projects,p];
 $('projectDialog').close();await save('project-save');
};
 $('saveNode').onclick=async e=>{
 e.preventDefault();
 const id=$('nodeId').value,pid=$('nodeProjectId').value,parent=$('nodeParentId').value,p=state.projects.find(x=>x.id===pid);
 const n={id:id||uid(),name:$('nodeName').value.trim(),type:$('nodeType').value,color:$('nodeColor').value,
 importance:+$('nodeImportance').value||5,financial:$('nodeFinancial').checked,budget:$('nodeFinancial').checked?(+$('nodeBudget').value||0):0,
 target:+$('nodeTarget').value||1,daily:$('nodeDaily').value,scheduleDays:checkedSchedule($('nodeSchedule')),children:id?(find(p.children,id)?.children||[]):[]};
 if(id){
  const container=parent?(find(p.children,parent)?.children||[]):p.children;
  const idx=container.findIndex(x=>x.id===id);if(idx>=0)container[idx]=n;
 }else{parent?find(p.children,parent).children.push(n):p.children.push(n)}
 $('nodeDialog').close();await save('node-save');
};window.addEventListener('online',()=>{net();scheduleAutoSync(300)});
 window.addEventListener('offline',()=>{net();setSync('offline')});
 window.addEventListener('focus',()=>scheduleAutoSync(250));
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')scheduleAutoSync(250)});
 window.addEventListener('pageshow',()=>scheduleAutoSync(250))
}
async function resetProgress(){if(!confirm('Обнулить только выполнение всех проектов? Проекты, подпроекты, цели и настройки останутся.'))return;state.projects.forEach(p=>p.current=0);state.marks={};state.values={};state.workoutMarks={};state.dailyCredits={};state.logs=[];state.snapshots=[];await save('reset-progress')}
async function resetExpenses(){if(!confirm('Удалить всю историю трат? Категории останутся.'))return;state.expenses=[];await save('reset-expenses')}
async function resetSport(){if(!confirm('Сбросить только выполненные подходы и повторения? Программа тренировок останется.'))return;const sport=state.projects.find(x=>x.name==='Спорт');if(sport?.behavior==='daily'){const credited=Object.entries(state.dailyCredits).filter(([k])=>k.includes(`project-credit|${sport.id}`)).reduce((a,[,v])=>a+(+v||0),0);sport.current=Math.max(0,(+sport.current||0)-credited);Object.keys(state.dailyCredits).filter(k=>k.includes(`project-credit|${sport.id}`)).forEach(k=>delete state.dailyCredits[k])}state.workoutMarks={};await save('reset-sport')}
async function resetReports(){if(!confirm('Очистить историю действий и графики отчётов? Текущий прогресс останется.'))return;state.logs=[];state.snapshots=[];await save('reset-reports')}
async function resetSchedules(){if(!confirm('Сделать все проекты и подпроекты доступными во все дни?'))return;const walk=ns=>ns.forEach(n=>{n.scheduleDays=ALL_DAYS.slice();walk(n.children||[])});state.projects.forEach(p=>{p.scheduleDays=ALL_DAYS.slice();walk(p.children||[])});await save('reset-schedules')}
function net(){$('networkStatus').textContent=navigator.onLine?'Интернет доступен':'Офлайн-режим';$('networkStatus').className='badge '+(navigator.onLine?'good':'bad')}
async function syncBadge(){const q=await getQueue();$('syncStatus').textContent=q.length?`Ожидает синхронизации: ${q.length}`:'Сохранено на устройстве';$('syncStatus').className='badge '+(q.length?'warn':'good')}
function setSync(s){
 const m={
  offline:['Офлайн — данные сохранены на устройстве','warn'],
  local:['Сервер не настроен','warn'],
  pulling:['Проверяем обновления…','warn'],
  pulled:['Данные с сервера обновлены','good'],
  merging:['Объединяем изменения…','warn'],
  syncing:['Сохраняем в облако…','warn'],
  synced:['Синхронизировано','good'],
  error:['Не синхронизировано — повторим позже','warn'],
  empty:['На сервере пока нет данных','warn']
 }[s]||['Синхронизация…','warn'];
 $('syncStatus').textContent=m[0];
 $('syncStatus').className='badge '+m[1];
}
await initDB();
state=await getState();
if(!state){state=defaultState();await putState(state)}
else state={...defaultState(),...state};
migrate();bind();render();net();await syncBadge();
if('serviceWorker'in navigator)navigator.serviceWorker.register('sw.js');
startPeriodicSync();
if(navigator.onLine)scheduleAutoSync(500);
