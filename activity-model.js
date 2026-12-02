// Read-only projections shared by the overview and its boundary tests.
export const ACTIVITY_TYPES = [
 ['phonics','파닉스','phonics','PHONICS'],
 ['quiz','단어장 퀴즈','vocabulary','WORD QUIZ'],
 ['reading','읽기 연습','newspaper','READING'],
 ['newsdesk','뉴스데스크','newsdesk','NEWS DESK'],
 ['grammar','문법 학습','grammar','GRAMMAR'],
 ['school','학교 시험 대비','school','SCHOOL'],
 ['mock','모의고사','school','MOCK'],
 ['jump','벨루가의 계단','jump','BELUGA JUMP'],
];
export function periodRange(period, now=new Date()) {
 const d=new Date(now.getTime()+9*3600000);let start=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate())-9*3600000;
 let end=start+86400000;
 if(period==='yesterday'){end=start;start-=86400000}
 if(period==='week')start-=((d.getUTCDay()+6)%7)*86400000;
 if(period==='month')start=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),1)-9*3600000;
 return {start,end};
}
export function periodMonths(range){
 const result=[];let d=new Date(range.start+9*3600000);
 while(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),1)-9*3600000<range.end){result.push({year:d.getUTCFullYear(),month:d.getUTCMonth()+1});d=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1))}
 return result;
}
export function maskName(value){const s=String(value??'').replace(/\(.*?\)|\[.*?\]/g,'').replace(/\s+/g,'');if(/[○◯*]/.test(s))return s.replace(/[◯*]/g,'○');const a=Array.from(s);return a.length<2?'○':a[0]+'○'.repeat(Math.max(1,a.length-2))+(a.length>2?a.at(-1):'')}
export function activityType(r){if(r.area==='phonics')return 'phonics';if(/퀴즈/.test(r.activity))return 'quiz';if(r.area==='newsdesk')return 'newsdesk';if(r.area==='grammar')return 'grammar';if(r.area==='jump')return 'jump';if(/모의고사/.test(r.activity))return 'mock';if(r.area==='school'&&!/읽기/.test(r.activity))return 'school';return /읽기/.test(r.activity)?'reading':'test'}
export function inRange(record,range){const at=Date.parse(record.at);return at>=range.start&&at<range.end}
export function sheetRecords(raw){
 if(!raw)return [];
 const day=new Date(raw.generatedAt);if(!Number.isFinite(+day))return [];
 const today=new Date(+day+9*3600000).toISOString().slice(0,10),yesterday=new Date(+day+9*3600000-86400000).toISOString().slice(0,10),out=[];
 function add(rows,type,date,activity,mapper){for(const [index,p]of (Array.isArray(rows)?rows:[]).entries()){
  if(!p.student||!/^\d{2}:\d{2}/.test(p.time??''))continue;
  const r={id:`live:${type}:${date}:${index}`,student:maskName(p.student),area:type==='drill'?'vocabulary':'school',activity,...mapper(p),at:`${p.date||date}T${p.time.slice(0,5)}:00+09:00`,type};
  if(Number.isFinite(Date.parse(r.at)))out.push(r);
 }}
 for(const [date,details]of [[today,raw.details],[raw.yesterdayDetails?.date||yesterday,raw.yesterdayDetails]]){
  add(details?.drills,'drill',date,'단어 DRILL',p=>({course:p.course||'단어장',unit:[p.unit,p.set?`SET ${p.set}${p.setCount?'/'+p.setCount:''}`:''].filter(Boolean).join(' · ')}));
  // TEST comes from the authoritative history endpoint; do not count the same PASS twice.
 }
 for(const date of [today,yesterday])add(raw.mock?.details?.[date===today?'today':'yesterday'],'mock',date,'모의고사 완료',p=>({course:p.passageNo||'모의고사',unit:p.title||'지문 완료'}));
 add(raw.school?.recent,'school',today,'학교 시험 대비',p=>({course:String(p.exam||'학교 시험 대비').replace(/^hansol-(\d)-(\d)$/,'한솔초 $1-$2'),unit:`${p.lesson}과 · ${{learn:'배우기',drill:'반복 연습',practice:'연습문제'}[p.stage]||'단계 완료'}`}));
 return out;
}
export function jumpRecords(raw){if(!raw?.ok||raw.view!=='recent'||!/^\d{4}-\d{2}-\d{2}$/.test(raw.today))return [];
 return (raw.recent||[]).map((p,index)=>({id:`jump:${raw.today}:${index}`,student:maskName(p.name),area:'jump',type:'jump',activity:'벨루가의 계단',course:p.book||'벨루가의 계단',unit:`${p.stage?'STAGE '+p.stage+' · ':''}${p.mode==='practice'?'연습':p.mode==='survival'?'서바이벌':p.cleared?'클리어':'평가 도전'} · ${Math.max(0,Number(p.stairs)||0)}계단`,at:`${raw.today}T${p.time}:00+09:00`})).filter(r=>Number.isFinite(Date.parse(r.at)));
}
