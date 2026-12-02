import {HISTORY_API,COURSE_HISTORY_API,COURSE_HISTORY_KEY} from './history-config.js';
import {ACTIVITY_TYPES,periodRange,periodMonths,activityType,inRange,sheetRecords,jumpRecords,maskName} from './activity-model.js';
const root=document.querySelector('#allActivity');
const state={period:'today',records:[],status:[],live:null,jump:null,area:'all',limit:20,sequence:0};
const $=s=>root.querySelector(s),label={yesterday:'어제',today:'오늘',week:'이번 주',month:'이번 달'};
function node(tag,cls,text){const n=document.createElement(tag);n.className=cls||'';if(text!=null)n.textContent=text;return n}
const cards=new Map();
for(const [id,title,,english] of ACTIVITY_TYPES){const article=node('article','stat stat--blue activity-stat');const number=node('strong','activity-number','—');const name=node('p','stat-ko',title);article.append(number,name,node('p','stat-en',english));article.dataset.activityStat=id;document.querySelector('.stats').append(article);cards.set(id,number)}
function validRecord(r){return r&&typeof r.id==='string'&&typeof r.activity==='string'&&typeof r.area==='string'&&typeof r.student==='string'&&Number.isFinite(Date.parse(r.at))?{id:r.id,student:maskName(r.student),area:r.area,activity:r.activity,course:String(r.course??''),unit:String(r.unit??''),at:r.at,type:activityType(r)}:null}
function render(){
 const range=periodRange(state.period),all=[...state.records,...sheetRecords(state.live),...jumpRecords(state.jump)].filter(r=>inRange(r,range)).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
 const complete=id=>state.status.length&&state.status.every(s=>s[id]===true);
 for(const [id]of ACTIVITY_TYPES){let count=null;
  if(['school','mock'].includes(id)){const source=state.live?.[id];if(source?.status==='ok')count=source.periods?.[state.period]?.done??null}
  else if(id==='jump'){if(state.period==='today'&&state.jump?.ok&&state.jump.view==='recent')count=state.jump.plays}
  else if(complete(id))count=all.filter(r=>r.type===id).length;
  cards.get(id).textContent=count==null?'—':Number(count).toLocaleString('ko-KR');
  cards.get(id).closest('article').title=count==null?(id==='jump'&&state.period!=='today'?'기간별 랭킹은 아래 벨루가의 계단에서 확인하세요.':'기록 연결 확인 중'):`${label[state.period]} 저장된 기록 ${count}건`;
 }
 const records=all.filter(r=>state.area==='all'||r.type===state.area);
 $('#activityPeriod').textContent=label[state.period];
 $('#activityList').replaceChildren(...records.slice(0,state.limit).map(r=>{const li=node('li','ha-record');const date=node('time','',new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(r.at)));date.dateTime=r.at;const copy=node('div','ha-record-copy');copy.append(node('strong','',r.student+' · '+r.course),node('span','',r.unit));li.append(date,copy,node('span','ha-tag',r.activity));return li}));
 $('#activityEmpty').hidden=records.length>0;
 $('#activityMore').hidden=records.length<=state.limit;
 $('#activityMore').textContent=`더 보기 (${Math.min(state.limit,records.length)} / ${records.length})`;
 const failures=[...new Set(state.status.flatMap(s=>s.failures))];
 $('#activityStatus').textContent=failures.length?'일부 기록 연결 지연: '+failures.join(' · '):state.status.length?'연결된 학습 기록을 시간순으로 표시합니다.':'학습 기록 연결 중…';
 $('#activityStatus').dataset.error=String(failures.length>0);
 $('#activityEmpty').textContent=state.status.length&&!failures.length?'선택한 기간의 공개 학습 기록이 없습니다.':'기록을 연결하고 있습니다. 연결되지 않은 항목은 —로 표시합니다.';
 // API recent lists can be shorter than period totals. Never describe a preview as complete history.
 $('#activityNote').textContent='이름은 가려서 표시합니다. DRILL·모의고사·학교 시험 대비·벨루가의 계단의 최근 내역은 각 서비스에서 제공하는 범위이며, 상단 기간별 집계와 건수가 다를 수 있습니다. 벨루가의 계단 횟수는 오늘 기준이며 기간별 순위는 아래에서 확인하세요.';
 root.querySelectorAll('[data-activity-filter]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.activityFilter===state.area)));
}
async function get(url,headers,signal){const r=await fetch(url,{headers,signal});if(!r.ok)throw Error();const d=await r.json();if(d.version!==1||!Array.isArray(d.records))throw Error();return d}
async function load(){const sequence=++state.sequence;state.controller?.abort();const controller=new AbortController();state.controller=controller;const timer=setTimeout(()=>controller.abort(),25000);root.setAttribute('aria-busy','true');
 const months=periodMonths(periodRange(state.period));
 const requests=months.flatMap(p=>{const query=new URLSearchParams(p);return [[HISTORY_API+'?'+query,{},'기본 학습 기록'],[COURSE_HISTORY_API+'?'+query,{Authorization:'Bearer '+COURSE_HISTORY_KEY},'파닉스·단어장 퀴즈·문법']].map(async([url,headers,name])=>{try{const data=await get(url,headers,controller.signal);return {name,data}}catch{return {name,data:null}}})});
 try{const results=await Promise.all(requests);if(sequence!==state.sequence)return;const seen=new Set();state.records=[];state.status=[];
  for(let i=0;i<results.length;i+=2){const pair=results.slice(i,i+2),local=pair[0].data,course=pair[1].data;const ok=(d,id)=>d?.sources?.some(s=>s.id===id&&s.status==='ok')===true;
   state.status.push({phonics:ok(local,'test')&&ok(course,'phonics')&&ok(course,'dayquiz'),quiz:ok(course,'dayquiz'),reading:ok(local,'reading'),newsdesk:ok(local,'desk'),grammar:ok(local,'assignment')&&ok(course,'grammar'),failures:pair.flatMap(r=>r.data?(r.data.sources||[]).filter(s=>s.status!=='ok').map(s=>s.label):[r.name])});
   for(const r of pair.flatMap(r=>r.data?.records||[]).map(validRecord).filter(Boolean))if(!seen.has(r.id)){seen.add(r.id);state.records.push(r)}
  }render();
 }finally{clearTimeout(timer);if(sequence===state.sequence)root.removeAttribute('aria-busy')}
}
const filters=[['all','전체'],['drill','DRILL'],['test','TEST'],...ACTIVITY_TYPES.map(([id,title])=>[id,title])];
for(const [id,title]of filters){const b=node('button','',title);b.type='button';b.dataset.activityFilter=id;b.addEventListener('click',()=>{state.area=id;state.limit=20;render()});$('#activityFilters').append(b)}
$('#activityMore').addEventListener('click',()=>{state.limit+=20;render()});$('#activityReload').addEventListener('click',load);
window.addEventListener('gorae:live-data',e=>{state.live=e.detail;render()});
window.addEventListener('gorae:jump-data',e=>{state.jump=e.detail;render()});
window.addEventListener('gorae:period',e=>{state.period=e.detail;state.limit=20;render();load()});
state.live=window.goraeLiveRaw??null;state.jump=window.goraeJumpRaw??null;
const frame=document.querySelector('#jumpRankingFrame');
window.addEventListener('message',e=>{if(e.origin===location.origin&&e.source===frame.contentWindow&&e.data?.type==='gorae:jump-height'&&Number.isFinite(e.data.height))frame.style.height=Math.max(420,Math.min(12000,e.data.height))+'px'});
let day=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Seoul'});
setInterval(()=>{if(document.hidden)return;const next=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Seoul'});if(next!==day){day=next;load()}},60000);
setInterval(()=>{if(!document.hidden)load()},60000);
render();load();
