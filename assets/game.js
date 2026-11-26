/* DomoKu web daily — plain JS, no dependencies. Designed so the same core can move to Devvit. */
(function(){
'use strict';
const PACK_URL = m => `https://raw.githubusercontent.com/sarukan0512-sudo/domoku-daily-levels/main/daily/${m}.json`;
const $ = id => document.getElementById(id);
const boardEl=$('board'), trayEl=$('tray');

// ---------- storage (best effort) ----------
const store={get(k){try{return JSON.parse(localStorage.getItem(k))}catch(e){return null}},
             set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}};

// ---------- date: the daily turns over at UK midnight ----------
function londonDate(d=new Date()){
  try{return new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(d)}
  catch(e){return d.toISOString().slice(0,10)}
}
const params=new URLSearchParams(location.search);
const today = /^\d{4}-\d{2}-\d{2}$/.test(params.get('d')||'') ? params.get('d') : londonDate();

// ---------- state ----------
let P=null;            // puzzle {solution, initialBoard, dominoes, difficulty}
let dayNumber=null;
let board, owner;      // board values; owner[r][c] = domino id placed there (or -1)
let doms=[];           // playable dominoes {id,v1,v2,rot,placed:null|{r,c,rot,ok}}
let mistakes=0, maxMistakes=3, elapsed=0, running=false, done=false, failed=false;
let cells=[], tick=null, lastT=0;
const SAVE_KEY='domoku-web-'+today;

function halves(d,rot){ // [first value, second value, dr, dc]
  rot = rot ?? d.rot;
  const a = rot<2 ? d.v1 : d.v2, b = rot<2 ? d.v2 : d.v1;
  return rot%2===0 ? [a,b,1,0] : [a,b,0,1];
}

// ---------- boot ----------
async function boot(){
  try{
    const res=await fetch(PACK_URL(today.slice(0,7)),{cache:'no-cache'});
    if(!res.ok) throw new Error('HTTP '+res.status);
    const pack=await res.json();
    const lvl=pack.levels && pack.levels[today];
    if(!lvl) throw new Error('missing');
    P=lvl.puzzle; dayNumber=lvl.dayNumber;
  }catch(e){
    $('loading').innerHTML="Today's puzzle couldn't load. Check your connection and <a href=''>try again</a>.";
    return;
  }
  $('loading').hidden=true;
  setup();
}

function setup(){
  const diff=(P.difficulty||'Medium');
  maxMistakes = /easy/i.test(diff) ? 0 : 3;
  const n={easy:1,medium:2,hard:3,expert:4}[diff.toLowerCase()]||2;
  const pat={1:[4],2:[0,8],3:[0,4,8],4:[0,2,6,8]}[n];
  $('pips').innerHTML=[...Array(9)].map((_,i)=>`<i class="${pat.includes(i)?'':'off'}"></i>`).join('');
  $('pips').setAttribute('aria-label',diff);
  $('dayNo').textContent = dayNumber ? '#'+dayNumber : today.slice(5);

  board=P.initialBoard.map(r=>r.slice());
  owner=board.map(r=>r.map(()=>-1));
  doms=P.dominoes.filter(d=>P.initialBoard[d.originalRow1][d.originalCol1]===0 && P.initialBoard[d.originalRow2][d.originalCol2]===0)
    .map(d=>({id:d.id,v1:d.value1,v2:d.value2,rot:(d.originalRow1===d.originalRow2)?1:0,placed:null}));
  // vary the starting turn a little so the tray isn't a giveaway
  doms.forEach((d,i)=>{ if(i%3===1) d.rot=(d.rot+1)%4; });

  buildBoard();
  restore();
  renderAll();
  updateStats();
  if(done){ showWin(true); return; }
  startTimer();
}

function buildBoard(){
  boardEl.innerHTML=''; cells=[];
  for(let r=0;r<9;r++){ cells[r]=[]; for(let c=0;c<9;c++){
    const el=document.createElement('div'); el.className='cell';
    if(((r/3|0)+(c/3|0))%2) el.classList.add('alt');
    if(c===2||c===5) el.classList.add('bR');
    if(r===2||r===5) el.classList.add('bB');
    el.setAttribute('role','gridcell');
    boardEl.appendChild(el); cells[r][c]=el;
  }}
}

// ---------- rendering ----------
function renderAll(){ renderBoard(); renderTray(); }
function renderBoard(){
  boardEl.querySelectorAll('.pd').forEach(e=>e.remove());
  for(let r=0;r<9;r++)for(let c=0;c<9;c++){
    const el=cells[r][c], v=board[r][c], o=owner[r][c];
    el.textContent=v||'';
    el.classList.toggle('given', v && o===-1);
    const d = o>=0 ? doms.find(x=>x.id===o) : null;
    el.classList.toggle('placed', !!(d && d.placed.ok));
    el.classList.toggle('wrong', !!(d && !d.placed.ok));
  }
  doms.filter(d=>d.placed).forEach(d=>{
    const [, , dr, dc]=halves(d,d.placed.rot);
    const o=document.createElement('div'); o.className='pd'+(d.placed.ok?'':' bad');
    o.style.cssText=`left:calc(var(--cs)*${d.placed.c} + 2px);top:calc(var(--cs)*${d.placed.r} + 2px);width:calc(var(--cs)*${dc?2:1} - 4px);height:calc(var(--cs)*${dr?2:1} - 4px)`;
    if(!d.placed.ok){ o.addEventListener('pointerdown',e=>startPress(e,d,true)); o.setAttribute('aria-label','Wrong domino — drag it out'); }
    boardEl.appendChild(o);
  });
}
function domHTML(d){ const [a,b]=halves(d); return `<i>${a}</i><i>${b}</i>`; }
function renderTray(){
  trayEl.innerHTML='';
  doms.filter(d=>!d.placed).forEach(d=>{
    const el=document.createElement('div');
    el.className='dm '+(d.rot%2===0?'v':'h'); el.dataset.id=d.id; el.innerHTML=domHTML(d);
    el.setAttribute('role','button'); el.setAttribute('aria-label',`Domino ${d.v1} and ${d.v2}`);
    el.addEventListener('pointerdown',e=>startPress(e,d,false));
    trayEl.appendChild(el);
  });
  const left=doms.filter(d=>!d.placed||!d.placed.ok).length;
  $('hint').textContent = left ? 'Tap a domino to turn it. Drag it onto two empty squares.' : '';
}
function updateStats(){
  const m=$('mistakes'); m.textContent = maxMistakes ? `${mistakes}/${maxMistakes}` : `${mistakes}`;
  m.classList.toggle('bad', maxMistakes && mistakes>=maxMistakes-1 && mistakes>0);
  $('timer').textContent=fmt(elapsed);
}
const fmt=s=>{s=Math.floor(s);const h=Math.floor(s/3600),m=Math.floor(s%3600/60),x=s%60;return (h?h+':'+String(m).padStart(2,'0'):m)+':'+String(x).padStart(2,'0')};

// ---------- timer ----------
function startTimer(){ if(running||done) return; running=true; lastT=performance.now(); tick=setInterval(()=>{const t=performance.now(); elapsed+=(t-lastT)/1000; lastT=t; $('timer').textContent=fmt(elapsed); if(Math.floor(elapsed)%5===0) save();},250); }
function stopTimer(){ if(!running) return; elapsed+=(performance.now()-lastT)/1000; running=false; clearInterval(tick); save(); }
document.addEventListener('visibilitychange',()=>{ if(document.hidden) stopTimer(); else if(P&&!done&&!failed) startTimer(); });

// ---------- drag & drop ----------
let press=null;
function startPress(e,d,fromGrid){
  if(done||failed) return;
  e.preventDefault();
  const src=e.currentTarget;
  press={d,fromGrid,src,x:e.clientX,y:e.clientY,dragging:false,pid:e.pointerId,target:null};
  // listen on window: a grid domino's outline is rebuilt mid-drag, so the source element can't own the pointer
  window.addEventListener('pointermove',onMove);
  window.addEventListener('pointerup',onUp);
  window.addEventListener('pointercancel',onCancel);
}
function cs(){ return boardEl.getBoundingClientRect().width/9 - 0.67; }
function beginDrag(){
  const {d,fromGrid}=press;
  if(fromGrid){ // lift a wrong domino off the grid; its digits go back to normal ink
    const {r,c,rot}=d.placed, [, , dr, dc]=halves(d,rot);
    board[r][c]=0; board[r+dr][c+dc]=0; owner[r][c]=-1; owner[r+dr][c+dc]=-1;
    d.rot=rot; d.placed=null; renderBoard();
  } else press.src.classList.add('lifted');
  const s=boardEl.getBoundingClientRect().width/9, [a,b,dr]=halves(d);
  const el=document.createElement('div'); el.className='drag';
  el.style.width=(dr?s:2*s)+'px'; el.style.height=(dr?2*s:s)+'px';
  el.style[dr?'gridTemplateRows':'gridTemplateColumns']='1fr 1fr';
  el.innerHTML=`<i style="font-size:${s*.5}px">${a}</i><i style="font-size:${s*.5}px;${dr?'border-top':'border-left'}:1.5px solid var(--tile-edge)">${b}</i>`;
  document.body.appendChild(el); press.el=el; press.s=s; press.dragging=true;
  haptic(8);
}
function onMove(e){
  if(!press||e.pointerId!==press.pid) return;
  if(!press.dragging){ if(Math.hypot(e.clientX-press.x,e.clientY-press.y)<7) return; beginDrag(); }
  const {el,s,d}=press, [, , dr]=halves(d);
  // hold the domino a little above the finger so it isn't hidden on phones
  const lift = e.pointerType==='touch' ? s*1.1 : 0;
  const w=dr?s:2*s, h=dr?2*s:s, left=e.clientX-w/2, top=e.clientY-h/2-lift;
  el.style.left=left+'px'; el.style.top=top+'px';
  // first half's centre picks the anchor cell
  const br=boardEl.getBoundingClientRect(), cell=br.width/9;
  const c=Math.floor((left+s/2-br.left)/cell), r=Math.floor((top+s/2-br.top)/cell);
  setTarget(valid(r,c,d)?{r,c}:null);
}
function valid(r,c,d){
  const [, , dr, dc]=halves(d), r2=r+dr, c2=c+dc;
  return r>=0&&c>=0&&r2<9&&c2<9&&board[r][c]===0&&board[r2][c2]===0;
}
let ghostEl=null;
function setTarget(t){
  const p=press, same = (t&&p.target&&t.r===p.target.r&&t.c===p.target.c) || (!t&&!p.target);
  if(same) return; p.target=t;
  if(ghostEl){ghostEl.remove();ghostEl=null;}
  if(!t) return;
  const [a,b,dr,dc]=halves(p.d);
  ghostEl=document.createElement('div'); ghostEl.className='ghost';
  ghostEl.style.cssText=`left:calc(var(--cs)*${t.c} + 2px);top:calc(var(--cs)*${t.r} + 2px);width:calc(var(--cs)*${dc?2:1} - 4px);height:calc(var(--cs)*${dr?2:1} - 4px);grid-template-${dr?'rows':'columns'}:1fr 1fr`;
  ghostEl.innerHTML=`<i>${a}</i><i>${b}</i>`;
  boardEl.appendChild(ghostEl);
}
function endPress(){
  const p=press; if(!p) return;
  window.removeEventListener('pointermove',onMove); window.removeEventListener('pointerup',onUp); window.removeEventListener('pointercancel',onCancel);
  if(p.el) p.el.remove(); if(ghostEl){ghostEl.remove();ghostEl=null;}
  press=null;
}
function onUp(){
  const p=press; if(!p) return;
  if(!p.dragging){ // a tap turns it
    if(!p.fromGrid){ p.d.rot=(p.d.rot+1)%4; endPress(); renderTray(); const el=trayEl.querySelector(`[data-id="${p.d.id}"]`); if(el) el.classList.add('turn'); haptic(5); save(); }
    else endPress();
    return;
  }
  const t=p.target; endPress();
  if(t) place(p.d,t.r,t.c); else { renderAll(); save(); }
}
function onCancel(){ const p=press; endPress(); if(p&&p.dragging) renderAll(); }

// ---------- rules ----------
function place(d,r,c,silent){
  const [a,b,dr,dc]=halves(d), r2=r+dr, c2=c+dc;
  const ok = P.solution[r][c]===a && P.solution[r2][c2]===b;
  board[r][c]=a; board[r2][c2]=b; owner[r][c]=d.id; owner[r2][c2]=d.id;
  d.placed={r,c,rot:d.rot,ok};
  if(silent) return;
  renderAll();
  if(ok){
    [cells[r][c],cells[r2][c2]].forEach(el=>{el.classList.remove('pop');void el.offsetWidth;el.classList.add('pop');});
    haptic(12); celebrate([[r,c],[r2,c2]]);
    if(doms.every(x=>x.placed&&x.placed.ok)) return win();
  } else {
    mistakes++; updateStats(); haptic([20,40,20]);
    boardEl.classList.remove('shake'); void boardEl.offsetWidth; boardEl.classList.add('shake');
    if(maxMistakes && mistakes>=maxMistakes) return lose();
  }
  save();
}
function solvedLine(list){ return list.every(([r,c])=>board[r][c]===P.solution[r][c] && board[r][c]!==0); }
function celebrate(pos){
  const groups=[], seen=new Set();
  pos.forEach(([r,c])=>{
    const row=[...Array(9)].map((_,i)=>[r,i]), col=[...Array(9)].map((_,i)=>[i,c]);
    const br=r-r%3, bc=c-c%3, box=[...Array(9)].map((_,i)=>[br+(i/3|0),bc+i%3]);
    [['r'+r,row],['c'+c,col],['b'+br+bc,box]].forEach(([k,l])=>{ if(!seen.has(k)&&solvedLine(l)){seen.add(k);groups.push(l);} });
  });
  groups.forEach((g,gi)=>g.forEach(([r,c],i)=>setTimeout(()=>{const el=cells[r][c];el.classList.remove('flash');void el.offsetWidth;el.classList.add('flash');},gi*120+i*35)));
}
function win(){
  done=true; stopTimer(); save();
  for(let r=0;r<9;r++)for(let c=0;c<9;c++) setTimeout(()=>{cells[r][c].classList.add('win')},(r+c)*45);
  haptic([15,60,25]);
  setTimeout(()=>showWin(false),1300);
}
function lose(){
  failed=true; stopTimer(); save();
  openSheet({icon:'x',title:'Out of mistakes',text:`That was ${maxMistakes} wrong dominoes. The puzzle resets so you can have another go.`,
    stats:[['Day',dayNumber?'#'+dayNumber:'–'],['Time',fmt(elapsed)],['Placed',doms.filter(d=>d.placed&&d.placed.ok).length+'/'+doms.length]],
    actions:[['Try again','primary',reset],['Home','ghost',()=>location.href='/']]});
}
function reset(){
  closeSheet(); failed=false; mistakes=0; elapsed=0;
  board=P.initialBoard.map(r=>r.slice()); owner=board.map(r=>r.map(()=>-1));
  doms.forEach(d=>d.placed=null); renderAll(); updateStats(); save(); startTimer();
}

// ---------- end sheets ----------
const ICONS={check:'<path d="M5 12.5l4.5 4.5L19 7.5"/>',x:'<path d="M7 7l10 10M17 7L7 17"/>'};
function openSheet({icon,title,text,stats,actions}){
  $('sheetBadge').innerHTML=`<svg viewBox="0 0 24 24">${ICONS[icon]}</svg>`;
  $('sheetTitle').textContent=title; $('sheetText').textContent=text;
  $('sheetStats').innerHTML=stats.map(([k,v])=>`<div><small>${k}</small><b>${v}</b></div>`).join('');
  const box=$('sheetActions'); box.innerHTML='';
  actions.forEach(([label,kind,fn])=>{const b=document.createElement('button');b.className='btn btn-'+kind;b.textContent=label;b.onclick=fn;box.appendChild(b);});
  $('sheet').hidden=false;
}
function closeSheet(){ $('sheet').hidden=true; }
function nextPuzzleIn(){
  // seconds until the next UK midnight
  const now=new Date(); let s=0;
  for(let m=1;m<=26*60;m++){ const t=new Date(now.getTime()+m*60000); if(londonDate(t)!==today){ s=m*60; break; } }
  const h=Math.floor(s/3600), mm=Math.floor(s%3600/60); return h?`${h}h ${mm}m`:`${mm}m`;
}
function shareText(){ return `DomoKu Daily ${dayNumber?'#'+dayNumber:today}\n⏱ ${fmt(elapsed)} · ${mistakes===0?'no mistakes ✨':'❌ '+mistakes}\nhttps://domoku.app/play/`; }
async function share(){
  const text=shareText();
  if(navigator.share){ try{ await navigator.share({text}); return; }catch(e){ if(e&&e.name==='AbortError') return; } }
  try{ await navigator.clipboard.writeText(text); toast('Result copied'); }
  catch(e){ toast('Copy failed — select and copy:\n'+text); }
}
function showWin(revisit){
  openSheet({icon:'check',title: revisit?'Already solved today':'Solved!',
    text: `Next daily in ${nextPuzzleIn()}.`,
    stats:[['Day',dayNumber?'#'+dayNumber:'–'],['Time',fmt(elapsed)],['Mistakes',String(mistakes)]],
    actions:[['Share result','primary',share],['Close','ghost',closeSheet]]});
}
let toastT=null;
function toast(msg){ const t=$('toast'); t.textContent=msg; t.hidden=false; clearTimeout(toastT); toastT=setTimeout(()=>t.hidden=true,2200); }
function haptic(p){ try{ if(navigator.vibrate) navigator.vibrate(p); }catch(e){} }

// ---------- save / restore ----------
function save(){
  if(!P) return;
  store.set(SAVE_KEY,{v:1,mistakes,elapsed:Math.floor(elapsed),done,failed,
    rots:Object.fromEntries(doms.map(d=>[d.id,d.rot])),
    placed:doms.filter(d=>d.placed).map(d=>({id:d.id,r:d.placed.r,c:d.placed.c,rot:d.placed.rot}))});
}
function restore(){
  const s=store.get(SAVE_KEY); if(!s||s.v!==1) return;
  if(s.failed){ return; } // a lost game starts fresh
  mistakes=s.mistakes|0; elapsed=s.elapsed|0; done=!!s.done;
  doms.forEach(d=>{ if(s.rots&&s.rots[d.id]!=null) d.rot=s.rots[d.id]; });
  (s.placed||[]).forEach(p=>{ const d=doms.find(x=>x.id===p.id); if(!d) return; d.rot=p.rot; if(valid(p.r,p.c,d)) place(d,p.r,p.c,true); });
}

window.addEventListener('resize',()=>{ if(P) renderBoard(); });
boot();
})();
