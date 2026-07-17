export const uid=()=>crypto.randomUUID();
export const dayKey=(d=new Date())=>d.toISOString().slice(0,10);
export function defaultState(){
 const child=(name,type='check',weight=1,target=1,daily='daily',budget=0,color='#ff8a3d',children=[])=>({id:uid(),name,type,weight,importance:Math.max(1,Math.min(10,Math.round(weight))),target,daily,budget,financial:type==='money'||budget>0,color,children});
 const p=(group,name,type,weight,current,target,budget,color,natural=0,grace=7,idle=.05,weekdays=false,children=[])=>({id:uid(),group,name,type,weight,importance:Math.max(1,Math.min(10,Math.round(weight))),scope:'core',current,target,budget,financial:type==='money'||budget>0,color,natural,grace,idle,weekdays,created:dayKey(),last:dayKey(),children});
 return {schemaVersion:5,appTitle:'Моя жизнь — RPG',appSubtitle:'Личная система прокачки',sections:[{id:'life',name:'Прогресс всего',sort:'importance'},{id:'business',name:'Прогресс бизнеса',sort:'importance'}],
 projects:[
  p('life','Венер','money',8,0,300000,300000,'#4b8edb',.001,0,0),
  p('life','Зубы','money',12,18000,900000,900000,'#4fa06d',.001,0,0),
  p('life','Спорт','steps',8,0,72,0,'#e9573f',0,7,.05),
  p('life','БАДы','check',4,0,100,0,'#8f63c7',0,1,.02,false,[child('Магний','check',1,1,'daily',0,'#7b58b8'),child('Омега-3','check',1,1,'daily',0,'#6b8ee5')]),
  p('life','Автомобиль','money',10,0,1000000,1000000,'#d88a2d',.001,30,.005,false,[child('Ремонт двигателя','money',4,400000,'cumulative',400000,'#cb6f2b',[child('Диагностика','check',1,1,'cumulative',0,'#b75e29'),child('Покупка деталей','money',3,250000,'cumulative',250000,'#d98a30'),child('Работа мастера','money',3,150000,'cumulative',150000,'#e19f4d')]),child('Покраска','money',2,200000,'cumulative',200000,'#bb6b44'),child('Тюнинг','money',2,200000,'cumulative',200000,'#7d7db6')]),
  p('business','Финансовый учёт','check',8,0,100,0,'#2865c7',0,1,.08,true),
  p('business','Учёт остатков','check',6,0,100,0,'#5b7fd1',0,1,.08,true),
  p('business','Прибыль','money',10,0,1000000,1000000,'#2f9b68',0,30,.01,true)
 ],marks:{},values:{},logs:[],snapshots:[],expenses:[],
 expenseCategories:[{id:uid(),name:'Еда',color:'#ff8a3d'},{id:uid(),name:'Здоровье',color:'#4fa06d'},{id:uid(),name:'Авто',color:'#d88a2d'},{id:uid(),name:'Дом',color:'#7d7db6'},{id:uid(),name:'Бизнес',color:'#2865c7'},{id:uid(),name:'Прочее',color:'#888888'}],
 sportPlan:{1:{title:'Грудь + трицепс',ex:[{id:uid(),name:'Жим / отжимания',sets:4,reps:12},{id:uid(),name:'Трицепс',sets:3,reps:12}]},3:{title:'Спина + бицепс',ex:[{id:uid(),name:'Подтягивания',sets:4,reps:8},{id:uid(),name:'Бицепс',sets:3,reps:12}]},5:{title:'Ноги + плечи',ex:[{id:uid(),name:'Приседания',sets:4,reps:15},{id:uid(),name:'Плечи',sets:3,reps:12}]}},
 workoutMarks:{},sync:{url:'https://xghlsmidalmnxsvcsrqz.supabase.co',key:'sb_publishable_QtOxp5e4EDSvNio5zcAxmQ_SiO6r5uh',user:'Kot'},updatedAt:new Date().toISOString()};
}
