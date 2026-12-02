(()=>{
'use strict';

// 웹앱 주소는 config.js 에서 설정합니다
const API_URL=String(window.SEAT_CONFIG?.API_URL||'').trim();

const KEY='sasw_seat_editor_1_to_11_v1';
const MAX=16;
const TABLES=11;
const rows=[[1,2,3,4,5],[6,7,8,9,10,11]];
const $=id=>document.getElementById(id);
let selected=1;
const tables={};
const blank=()=>({label:'',name:''});

const SHEET_MODE=/^https:\/\//.test(API_URL);

const dirty=new Set();      // 시트에 아직 보내지 않은 테이블
const inflight=new Set();   // 지금 저장 중인 테이블
let syncTimer=null;
let currentSync=null;

for(let i=1;i<=TABLES;i++){
  tables[i]={seatCount:10,tableName:'',seats:Array.from({length:10},blank)};
}

/* ---------- 데이터 정리 ---------- */
function sanitizeSeat(v){
  if(typeof v==='string')return {label:'',name:v};
  if(v&&typeof v==='object')
    return {label:String(v.label??v.category??''),name:String(v.name??v.value??'')};
  return blank();
}

function normalizeTable(t){
  let count=Math.max(1,Math.min(MAX,Number(t?.seatCount)||10));
  let seats=Array.isArray(t?.seats)?t.seats.slice(0,count).map(sanitizeSeat):[];
  while(seats.length<count)seats.push(blank());
  return {seatCount:count,seats,tableName:String(t?.tableName??t?.name??'')};
}

function loadData(data){
  if(!data||typeof data!=='object'||!data.tables)return false;
  for(let i=1;i<=TABLES;i++)
    if(data.tables[i])tables[i]=normalizeTable(data.tables[i]);
  if(Number(data.selectedTable)>=1&&Number(data.selectedTable)<=TABLES)
    selected=Number(data.selectedTable);
  return true;
}

/* ---------- 브라우저 저장(오프라인 대비) ---------- */
try{
  const raw=localStorage.getItem(KEY);
  if(raw){
    const d=JSON.parse(raw);
    loadData(d);
    // 지난번에 시트로 못 보낸 테이블은 다시 보낼 목록에 올림
    if(SHEET_MODE&&Array.isArray(d.pending))
      d.pending.map(Number).filter(n=>n>=1&&n<=TABLES).forEach(n=>dirty.add(n));
  }
}catch(e){}

function persistLocal(){
  try{
    localStorage.setItem(KEY,JSON.stringify({
      selectedTable:selected,
      tables,
      pending:[...new Set([...dirty,...inflight])]
    }));
  }catch(e){
    setStatus('브라우저 저장 실패: JSON 백업을 이용해주세요');
  }
}

function setStatus(msg){ $('status').textContent=msg; }
function clock(){
  const d=new Date(),p=n=>String(n).padStart(2,'0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function setSync(state,text){
  const el=$('syncState');
  el.className='sync '+state;
  el.textContent=text;
}

/* ---------- 스프레드시트 통신 ---------- */
async function callApi(action,payload={}){
  let r,res;
  try{
    r=action==='load'
      ? await fetch(API_URL+(API_URL.includes('?')?'&':'?')+'action=load',{cache:'no-store'})
      : await fetch(API_URL,{
          method:'POST',
          headers:{'Content-Type':'text/plain;charset=utf-8'},   // CORS 사전요청 방지
          body:JSON.stringify({action,...payload})
        });
  }catch(e){ throw new Error('네트워크 연결 실패'); }
  try{ res=await r.json(); }
  catch(e){ throw new Error('응답 형식 오류 — 웹앱 액세스 권한을 “모든 사용자”로 배포했는지 확인하세요'); }
  if(!res||!res.ok)throw new Error(res&&res.error||'알 수 없는 오류');
  return res;
}

/** 테이블이 바뀌었을 때 호출: 브라우저에 즉시 보관 + 시트 저장 예약 */
function changed(i){
  if(SHEET_MODE){
    dirty.add(i);
    scheduleSync();
  }
  persistLocal();
  if(!SHEET_MODE)setStatus('브라우저에 자동 저장되었습니다');
}

function scheduleSync(delay=1000){
  if(!SHEET_MODE)return;
  clearTimeout(syncTimer);
  syncTimer=setTimeout(syncNow,delay);
  if(!inflight.size)setSync('pending','저장 대기 중');
}

/** 바뀐 테이블만 시트에 저장. 성공하면 true */
function syncNow(){
  clearTimeout(syncTimer);
  if(!SHEET_MODE)return Promise.resolve(false);
  if(currentSync)return currentSync.then(()=>dirty.size?syncNow():true);
  if(!dirty.size)return Promise.resolve(true);

  const ids=[...dirty];
  dirty.clear();
  ids.forEach(i=>inflight.add(i));
  const payload={};
  ids.forEach(i=>payload[i]=tables[i]);
  setSync('saving','시트에 저장 중…');

  currentSync=callApi('saveTables',{tables:payload})
    .then(()=>{
      inflight.clear();
      persistLocal();
      if(dirty.size){
        setSync('pending','저장 대기 중');
        scheduleSync(400);
      }else{
        setSync('saved','시트 저장 완료 · '+clock());
      }
      return true;
    })
    .catch(err=>{
      inflight.forEach(i=>dirty.add(i));
      inflight.clear();
      persistLocal();
      setSync('error','시트 저장 실패 · 10초 후 재시도');
      setStatus('시트 저장 실패: '+err.message);
      clearTimeout(syncTimer);
      syncTimer=setTimeout(syncNow,10000);
      return false;
    })
    .finally(()=>{ currentSync=null; });
  return currentSync;
}

async function loadFromSheet(){
  if(!SHEET_MODE)return false;
  setSync('loading','시트에서 불러오는 중…');
  try{
    const res=await callApi('load');
    for(let i=1;i<=TABLES;i++){
      if(dirty.has(i)||inflight.has(i))continue;   // 아직 저장 안 된 내 변경은 보존
      if(res.tables&&res.tables[i])tables[i]=normalizeTable(res.tables[i]);
    }
    if(res.spreadsheetUrl){
      $('sheetLink').href=res.spreadsheetUrl;
      $('sheetLink').hidden=false;
    }
    renderAll();
    persistLocal();
    if(dirty.size){
      setSync('pending','저장 대기 중');
      scheduleSync(300);
    }else{
      setSync('saved','시트와 동기화됨 · '+clock());
    }
    setStatus('스프레드시트에서 불러왔습니다');
    return true;
  }catch(err){
    setSync('error','시트 불러오기 실패');
    setStatus('시트를 불러오지 못해 브라우저에 보관된 내용을 표시합니다 ('+err.message+')');
    return false;
  }
}

/* ---------- 화면 그리기 ---------- */
function isFilled(s){ return String(s.name).trim().length>0; }

function progress(i){
  let t=tables[i],filled=t.seats.filter(isFilled).length;
  return {filled,count:t.seatCount,done:filled===t.seatCount};
}

function renderSelect(){
  let sel=$('tableSelect');
  sel.replaceChildren();
  for(let i=1;i<=TABLES;i++){
    sel.add(new Option(
      i+'번 테이블'+(tables[i].tableName?' · '+tables[i].tableName:''),
      i,i===selected,i===selected
    ));
  }
}

function renderTableProgress(){
  let p=progress(selected);
  $('tableProgress').textContent=`${p.filled} / ${p.count}석 배정 ${p.done?'· 완료':''}`;
  $('tableProgress').className='pill'+(p.done?' complete':'');
}

function renderEditor(){
  const tableNo=selected;
  let t=tables[tableNo];
  $('seatCount').value=t.seatCount;
  $('tableName').value=t.tableName||'';
  let list=$('seatList');
  list.replaceChildren();

  t.seats.forEach((seat,index)=>{
    let item=document.createElement('div');
    item.className='edit-seat';

    let n=document.createElement('span');
    n.className='idx';
    n.textContent=String(index+1).padStart(2,'0');

    let input=document.createElement('input');
    input.placeholder='성함 / 배정명 입력';
    input.maxLength=60;
    input.value=seat.name;
    input.setAttribute('aria-label',`${tableNo}번 테이블 ${index+1}번 좌석 성함`);
    input.addEventListener('input',()=>{
      seat.name=input.value;
      renderLayout();
      changed(tableNo);
    });

    item.append(n,input);
    list.appendChild(item);
  });
  renderTableProgress();
}

function makeSeat(i,index,total,s){
  let angle=(-90+index*360/total)*Math.PI/180;
  let radius=118;
  let e=document.createElement('div');
  e.className='seat'+(isFilled(s)?' filled':'');
  e.style.setProperty('--x',Math.round(Math.cos(angle)*radius)+'px');
  e.style.setProperty('--y',Math.round(Math.sin(angle)*radius)+'px');

  let num=document.createElement('div');
  num.className='number';
  num.textContent=`좌석 ${String(index+1).padStart(2,'0')}`;
  e.appendChild(num);

  let who=document.createElement('div');
  who.className=isFilled(s)?'who':'empty';
  who.textContent=isFilled(s)?s.name:'이름 입력';
  e.appendChild(who);

  e.title=`${i}번 테이블 ${index+1}번 좌석 ${s.label} ${s.name}`;
  e.addEventListener('click',()=>{
    selected=i;
    renderAll();
    persistLocal();
    $('seatList').querySelectorAll('input')[index]?.focus();
  });
  return e;
}

function renderLayout(){
  let root=$('rows');
  root.replaceChildren();
  let totalFilled=0,totalSeats=0;

  rows.forEach(rowNums=>{
    let row=document.createElement('div');
    row.className='tables-row';

    rowNums.forEach(i=>{
      let t=tables[i],p=progress(i);
      totalFilled+=p.filled;
      totalSeats+=p.count;

      let wrap=document.createElement('div');
      wrap.className='table-wrap';

      let circle=document.createElement('div');
      circle.className='table-circle'+(i===3?' vip':'')+(p.done?' done':'')+(selected===i?' selected':'');

      let no=document.createElement('div');
      no.className='tn';
      no.textContent=i+'번';
      circle.append(no);

      if(t.tableName){
        let title=document.createElement('div');
        title.className='table-name';
        title.textContent=t.tableName;
        circle.appendChild(title);
      }

      let count=document.createElement('div');
      count.className='count';
      count.textContent=`${p.filled}/${p.count}석 배정`;
      circle.append(count);

      circle.addEventListener('click',()=>{
        selected=i;
        renderAll();
        persistLocal();
      });

      wrap.appendChild(circle);
      t.seats.forEach((s,k)=>wrap.appendChild(makeSeat(i,k,t.seatCount,s)));
      row.appendChild(wrap);
    });
    root.appendChild(row);
  });

  $('totalProgress').textContent=`전체 ${totalFilled}/${totalSeats}석`;
  renderTableProgress();
  syncScrollbar();
}

function renderAll(){
  renderSelect();
  renderEditor();
  renderLayout();
}

/* ---------- 스크롤 ---------- */
function syncScrollbar(){ $('topInner').style.width=$('viewport').scrollWidth+'px'; }

let busy=false;
$('topScroll').addEventListener('scroll',()=>{
  if(busy)return; busy=true;
  $('viewport').scrollLeft=$('topScroll').scrollLeft;
  busy=false;
});
$('viewport').addEventListener('scroll',()=>{
  if(busy)return; busy=true;
  $('topScroll').scrollLeft=$('viewport').scrollLeft;
  busy=false;
});
$('viewport').addEventListener('wheel',e=>{
  if(e.shiftKey){
    e.preventDefault();
    $('viewport').scrollLeft+=e.deltaY||e.deltaX;
  }
},{passive:false});
window.addEventListener('resize',syncScrollbar);

/* ---------- 편집 이벤트 ---------- */
$('tableName').addEventListener('input',e=>{
  tables[selected].tableName=e.target.value;
  renderSelect();
  renderLayout();
  changed(selected);
});

$('tableSelect').addEventListener('change',e=>{
  selected=Number(e.target.value);
  renderAll();
  persistLocal();
});

$('applyCount').addEventListener('click',()=>{
  tables[selected]=normalizeTable({...tables[selected],seatCount:Number($('seatCount').value)});
  renderAll();
  changed(selected);
  setStatus('좌석 수를 변경했습니다');
});

$('reset').addEventListener('click',()=>{
  if(!confirm(`${selected}번 테이블 좌석 정보를 초기화할까요?`))return;
  tables[selected]=normalizeTable({seatCount:10,seats:[]});
  renderAll();
  changed(selected);
  setStatus('현재 테이블을 초기화했습니다');
});

/* ---------- 시트 버튼 ---------- */
$('syncNow').addEventListener('click',async()=>{
  if(!SHEET_MODE){
    alert('스프레드시트가 연결되지 않았습니다.\nconfig.js의 API_URL에 Apps Script 웹앱 주소를 넣어주세요.');
    return;
  }
  // 바뀐 테이블이 없으면 11개 테이블 전체를 다시 기록
  if(!dirty.size&&!inflight.size)for(let i=1;i<=TABLES;i++)dirty.add(i);
  $('syncNow').disabled=true;
  const ok=await syncNow();
  $('syncNow').disabled=false;
  setStatus(ok?'스프레드시트에 저장했습니다':'저장에 실패했습니다. 잠시 후 자동으로 다시 시도합니다');
});

$('reload').addEventListener('click',async()=>{
  if(!SHEET_MODE){
    alert('스프레드시트가 연결되지 않았습니다.\nconfig.js의 API_URL에 Apps Script 웹앱 주소를 넣어주세요.');
    return;
  }
  $('reload').disabled=true;
  if(dirty.size||inflight.size){
    setStatus('저장되지 않은 변경을 먼저 시트에 저장합니다');
    if(!await syncNow()){
      $('reload').disabled=false;
      alert('저장되지 않은 변경이 있어 불러오기를 멈췄습니다. 인터넷 연결을 확인해주세요.');
      return;
    }
  }
  await loadFromSheet();
  $('reload').disabled=false;
});

/* ---------- 백업 / 이미지 ---------- */
function download(blob,name){
  let url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url; a.download=name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1500);
}

$('export').addEventListener('click',()=>
  download(
    new Blob([JSON.stringify({selectedTable:selected,tables},null,2)],{type:'application/json'}),
    '좌석배치도_1-11_백업.json'
  )
);

$('import').addEventListener('change',async e=>{
  let file=e.target.files?.[0];
  if(!file)return;
  try{
    if(!loadData(JSON.parse(await file.text())))throw Error('형식 오류');
    renderAll();
    if(SHEET_MODE){
      for(let i=1;i<=TABLES;i++)dirty.add(i);   // 불러온 내용을 시트에도 반영
      scheduleSync(200);
    }
    persistLocal();
    setStatus('JSON을 불러왔습니다'+(SHEET_MODE?' · 시트에 저장합니다':''));
  }catch(err){
    alert('좌석 배치 JSON을 읽을 수 없습니다.');
  }
  e.target.value='';
});

$('png').addEventListener('click',async()=>{
  if(typeof html2canvas==='undefined'){
    alert('이미지 저장 기능을 불러오지 못했습니다. 인터넷 연결을 확인해주세요.');
    return;
  }
  try{
    setStatus('이미지 생성 중');
    let canvas=await html2canvas($('artboard'),{
      backgroundColor:'#fff',scale:2,scrollX:0,scrollY:0,
      windowWidth:$('artboard').scrollWidth
    });
    canvas.toBlob(blob=>{
      if(blob)download(blob,'좌석배치도_1-11.png');
      setStatus('이미지를 저장했습니다');
    },'image/png');
  }catch(err){
    alert('이미지 저장에 실패했습니다');
  }
});

/* ---------- 창을 닫거나 숨길 때 ---------- */
window.addEventListener('beforeunload',e=>{
  if(SHEET_MODE&&(dirty.size||inflight.size)){
    e.preventDefault();
    e.returnValue='';
  }
});
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='hidden'&&dirty.size)syncNow();
});

/* ---------- 시작 ---------- */
renderAll();
new ResizeObserver(syncScrollbar).observe($('artboard'));
if(SHEET_MODE){
  loadFromSheet();
}else{
  setSync('off','시트 미연결 · 브라우저에만 저장');
}
})();
