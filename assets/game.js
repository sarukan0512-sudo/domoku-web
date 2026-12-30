/* DomoKu web daily — plain JS, no dependencies. Designed so the same core can move to Devvit. */
(function(){
'use strict';
const PACK_URL = m => `https://raw.githubusercontent.com/sarukan0512-sudo/domoku-daily-levels/main/daily/${m}.json`;
const $ = id => document.getElementById(id);
const boardEl=$('board'), trayTop=$('trayTop'), trayOver=$('trayOver'), numbarEl=$('numbar');
// The house: desktop shows two rows of standing dominoes (6 a row). Phones match the app:
// 7 standing in the first row, the rest lie flat underneath with the picked number on the left.
const WIDE=matchMedia('(min-width:860px) and (min-aspect-ratio:1/1)');
const rowMax=()=>WIDE.matches?6:7;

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
// ?level=easy|medium|hard|expert plays a freshly generated level instead of the daily
const LEVELS=['easy','medium','hard','expert'];
const LEVEL=(params.get('level')||'').toLowerCase();
const FREE=LEVELS.includes(LEVEL);
const LEVEL_NAME=FREE?LEVEL[0].toUpperCase()+LEVEL.slice(1):'';

// ---------- state ----------
let P=null;            // puzzle {solution, initialBoard, dominoes, difficulty}
let dayNumber=null;
let board, owner;      // board values; owner[r][c] = domino id placed there (or -1)
let doms=[];           // playable dominoes {id,v1,v2,rot,placed:null|{r,c,rot,ok}}
let mistakes=0, maxMistakes=3, elapsed=0, running=false, done=false, failed=false;
let cells=[], tick=null, lastT=0;
let sel=0, shownFor=-1;   // the house: which number is picked, and which number the tray rotations were last set for
let hl=0;                 // the highlighted number (picked in the bar or tapped on the grid); 0 = none
let pencil=false, notes=null; // pencil mode, and notes[r][c] = bitmask of noted numbers (bit n = number n)
// Selected squares (outlined). Desktop: click, drag to grab many, Shift to add more. Phones: one at a time.
let picked=new Set(), pickByMouse=false, msel=null, skipClick=false;
const SAVE_KEY = FREE ? 'domoku-web-free-'+LEVEL : 'domoku-web-'+today;

function halves(d,rot){ // [first value, second value, dr, dc]
  rot = rot ?? d.rot;
  const a = rot<2 ? d.v1 : d.v2, b = rot<2 ? d.v2 : d.v1;
  return rot%2===0 ? [a,b,1,0] : [a,b,0,1];
}

// ---------- player counter ----------
// Anonymous: a random id kept in this browser, so the same person isn't counted twice in a day.
// Only "opened a game" and "finished it" are sent, with the mode and difficulty. Never blocks the game.
const SB_URL='https://vvkqingrictzpiwqwlry.supabase.co/rest/v1/rpc/log_web';
const SB_KEY='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZ2a3FpbmdyaWN0enBpd3F3bHJ5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY1MTMwNjIsImV4cCI6MjA5MjA4OTA2Mn0.POswRyOzuN-GGE0kPt3gg4gHHvuCVfcFgPj4Pa7w7SQ';
function visitorId(){
  let v=null; try{ v=localStorage.getItem('domoku-web-visitor'); }catch(e){}
  if(!v){ v=(crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2,12));
    try{ localStorage.setItem('domoku-web-visitor',v); }catch(e){} }
  return v;
}
function track(ev){
  try{
    fetch(SB_URL,{method:'POST',keepalive:true,headers:{'Content-Type':'application/json',apikey:SB_KEY,Authorization:'Bearer '+SB_KEY},
      body:JSON.stringify({p_visitor:visitorId(),p_event:ev,p_mode:FREE?'level':'daily',p_difficulty:(P&&P.difficulty)||LEVEL||null})}).catch(()=>{});
  }catch(e){}
}

// ---------- boot ----------
async function boot(){
  if(FREE){
    const s=store.get(SAVE_KEY);
    if(s && s.v===1 && s.puzzle && !s.done) P=s.puzzle;   // carry on the unfinished one
    else { store.set(SAVE_KEY,null); P=window.DomoKuGen.generate(LEVEL); }
    $('loading').hidden=true;
    setup();
    return;
  }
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
  track('start');
  const diff=(P.difficulty||'Medium');
  maxMistakes = 0;   // no limit: the mistake counter just keeps counting; only a win shows a screen
  const n={easy:1,medium:2,hard:3,expert:4}[diff.toLowerCase()]||2;
  const pat={1:[4],2:[0,8],3:[0,4,8],4:[0,2,6,8]}[n];
  $('pips').innerHTML=[...Array(9)].map((_,i)=>`<i class="${pat.includes(i)?'':'off'}"></i>`).join('');
  $('pips').setAttribute('aria-label',diff);
  $('dayNo').textContent = FREE ? LEVEL_NAME : (dayNumber ? '#'+dayNumber : today.slice(5));
  if(FREE){ $('dayLbl').textContent='Level'; $('modeName').textContent=LEVEL_NAME;
    document.title=`DomoKu ${LEVEL_NAME}: Play a level`; }

  board=P.initialBoard.map(r=>r.slice());
  owner=board.map(r=>r.map(()=>-1));
  notes=board_blank();
  doms=P.dominoes.filter(d=>P.initialBoard[d.originalRow1][d.originalCol1]===0 && P.initialBoard[d.originalRow2][d.originalCol2]===0)
    .map(d=>({id:d.id,v1:d.value1,v2:d.value2,rot:(d.originalRow1===d.originalRow2)?1:0,placed:null}));
  hellSquares=window.DomoKuGen.findHellSquares(P);
  // vary the starting turn a little so the tray isn't a giveaway

  buildBoard();
  buildNumbar();
  restore();
  if(!sel||!countFor(sel)) sel=nextDigit(1);
  renderAll();
  updateStats();
  bindBoard();
  if(done){ showWin(true); return; }
  startTimer();
  if(!store.get('domoku-how-seen') || params.get('how')) openHow();
}
function board_blank(){ return [...Array(9)].map(()=>new Array(9).fill(0)); }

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
function renderAll(){ renderBoard(); renderTray(); updateHint(); }
// the help line under the buttons is only for getting started: gone once a domino is placed correctly
function updateHint(){ const h=$('hint'); if(h) h.hidden = doms.some(d=>d.placed&&d.placed.ok); }
// Autofill (levels only): every empty square shows the numbers that could still go there
function fillNotes(){
  for(let r=0;r<9;r++)for(let c=0;c<9;c++){
    if(board[r][c]){ notes[r][c]=0; continue; }
    let m=0x3FE; const br=r-r%3, bc=c-c%3;
    for(let i=0;i<9;i++){ m&=~(1<<board[r][i]); m&=~(1<<board[i][c]); m&=~(1<<board[br+(i/3|0)][bc+i%3]); }
    notes[r][c]=m&0x3FE;
  }
}
// one tap (after a yes/no check): fill every empty square's notes once; after that the
// notes are yours to edit with Pencil, nothing refills them behind your back
function askAutofill(){
  if(done||failed) return;
  openSheet({icon:'pencil',title:'Autofill?',text:'Fill every empty square with the numbers that could still go there. This replaces your current notes.',
    stats:[], actions:[['Yes','primary',()=>{ closeSheet(); fillNotes(); renderBoard(); save(); toast('Notes filled in'); }],['No','ghost',closeSheet]]});
}
function renderBoard(){
  boardEl.querySelectorAll('.pd').forEach(e=>e.remove());
  for(let r=0;r<9;r++)for(let c=0;c<9;c++){
    const el=cells[r][c], v=board[r][c], o=owner[r][c], hn=hl;
    const nm = !v && notes ? notes[r][c] : 0;
    if(nm){ let h='<span class="notes">'; for(let n=1;n<=9;n++) h+= (nm>>n)&1 ? `<i${n===hn?' class="on"':''}><b>${n}</b></i>` : '<i></i>'; el.innerHTML=h+'</span>'; }
    else el.textContent=v||'';
    el.classList.toggle('given', v && o===-1);
    const d = o>=0 ? doms.find(x=>x.id===o) : null;
    el.classList.toggle('placed', !!(d && d.placed.ok));
    el.classList.toggle('wrong', !!(d && !d.placed.ok));
    el.classList.toggle('same', !!hn && v===hn);
  }
  doms.filter(d=>d.placed&&!d.placed.ok).forEach(d=>{
    const [, , dr, dc]=halves(d,d.placed.rot);
    const o=document.createElement('div'); o.className='pd'+(d.placed.ok?'':' bad'); o.dataset.id=d.id;
    o.style.cssText=`left:calc(var(--cs)*${d.placed.c} + 2px);top:calc(var(--cs)*${d.placed.r} + 2px);width:calc(var(--cs)*${dc?2:1} - 4px);height:calc(var(--cs)*${dr?2:1} - 4px)`;
    if(!d.placed.ok){ o.addEventListener('pointerdown',e=>startPress(e,d,true)); o.setAttribute('aria-label','Wrong domino: tap to turn it, or drag it out'); }
    boardEl.appendChild(o);
  });
}
function domHTML(d){ const [a,b]=halves(d); return `<i>${a}</i><i>${b}</i>`; }
// ---------- the house ----------
const inHouse = d => !d.placed;                      // wrong ones on the grid stay out until lifted
const countFor = n => doms.filter(d=>inHouse(d)&&(d.v1===n||d.v2===n)).length;
function nextDigit(from){ for(let k=0;k<9;k++){ const n=((from-1+k)%9)+1; if(countFor(n)) return n; } return 0; }
function buildNumbar(){
  numbarEl.innerHTML='';
  for(let n=1;n<=9;n++){
    const b=document.createElement('button'); b.type='button'; b.dataset.n=n; b.setAttribute('role','tab');
    b.innerHTML=n+'<small></small>';
    numbarEl.appendChild(b);
  }
  // tap a number, or press and slide along the bar to scrub through 1-9 (like the app)
  let scrubbing=false;
  const pickAt=x=>{
    for(const b of numbarEl.querySelectorAll('button')){
      const r=b.getBoundingClientRect();
      if(x>=r.left&&x<r.right){ const n=+b.dataset.n; if(!b.disabled&&n!==sel){ pick(n); haptic(4); } return; }
    }
  };
  numbarEl.addEventListener('pointerdown',e=>{ if(done||failed) return; e.preventDefault();
    if(noteMode()){ const b=e.target.closest&&e.target.closest('button'); if(b) noteSelection(+b.dataset.n); return; } scrubbing=true; try{numbarEl.setPointerCapture(e.pointerId)}catch(_){} pickAt(e.clientX); });
  numbarEl.addEventListener('pointermove',e=>{ if(scrubbing) pickAt(e.clientX); });
  const stop=()=>{ scrubbing=false; };
  numbarEl.addEventListener('pointerup',stop); numbarEl.addEventListener('pointercancel',stop);
}
function pick(n){ if(n===sel && hl===n) return; deselect(false); sel=n; hl=n; renderAll(); save(); }
function renderNumbar(){
  numbarEl.querySelectorAll('button').forEach(b=>{
    const n=+b.dataset.n, c=countFor(n);
    b.disabled=!c && !pencil; b.setAttribute('aria-selected', n===sel?'true':'false');
    b.querySelector('small').textContent = c>1 ? c : '';
    b.setAttribute('aria-label', `${n}: ${c} domino${c===1?'':'es'} left`);
  });
  const nm=noteMode(); document.body.classList.toggle('pknotes',pencil);   // maroon bar = Pencil is on
  const empt=nm?pickedEmpty():[];
  numbarEl.querySelectorAll('button').forEach(b=>{ const bit=1<<+b.dataset.n;
    b.classList.toggle('has', nm && empt.every(k=>notes[k/9|0][k%9]&bit)); });
}
function uprightRot(d,n,flat){ const first = d.v1===n; return flat ? (first?1:3) : (first?0:2); }
const restRot = d => uprightRot(d, sel, !!d.trayFlat);   // how a domino sits in the house before it's turned
// d.turns = clockwise quarter turns the player has given it in the house. They stay through pencil mode,
// taps elsewhere and drags back to the house; they only reset when the player picks a different number.
const rotN = (r,k) => { for(let i=0;i<((k%4)+4)%4;i++) r=(r+3)%4; return r; };
const curRot = d => rotN(restRot(d), d.turns||0);
const houseEl = d => document.querySelector(`#house .dm[data-id="${d.id}"]`);
function domEl(d,rot){
  const el=document.createElement('div'), [ia,ib]=halves(d,rot);
  el.className='dm '+(rot%2?'h':'v'); el.dataset.id=d.id; el.innerHTML=`<i>${ia}</i><i>${ib}</i>`;
  el.setAttribute('role','button'); el.setAttribute('aria-label',`Domino ${d.v1} and ${d.v2}`);
  el.addEventListener('pointerdown',e=>startPress(e,d,false));
  return el;
}
function renderTray(){
  if(sel && !countFor(sel) && !pencil) sel=nextDigit(sel);
  const list=doms.filter(d=>inHouse(d)&&(d.v1===sel||d.v2===sel))
    .sort((a,b)=>(a.v1===sel?a.v2:a.v1)-(b.v1===sel?b.v2:b.v1));
  // a new number picked: stand every domino up with that number on top (overflow lies flat, number on the left)
  const per=rowMax();
  if(shownFor!==sel){ doms.forEach(d=>{ d.turns=0; }); shownFor=sel; }   // new number: everything stands back up
  list.forEach((d,i)=>{ const f = !WIDE.matches && i>=per; if(f!==!!d.trayFlat) d.trayFlat=f; if(d!==selD) d.rot=curRot(d); });
  if(selD && !list.includes(selD)) { selD=null; selEl=null; }
  trayTop.innerHTML=''; trayOver.innerHTML='';
  list.forEach((d,i)=>{
    const el=domEl(d, d===selD ? selBase : curRot(d));
    if(d===selD){ selEl=el; applyTurn(el,selAngle,true,false); }
    (i<per?trayTop:trayOver).appendChild(el);
  });
  if(!list.length && !done){ trayTop.innerHTML = sel && doms.filter(d=>d.v1===sel||d.v2===sel).every(d=>d.placed&&d.placed.ok)
      ? `<div class="empty done">✓ ${sel} completed</div>`
      : '<div class="empty">Lift the red domino off the grid to try it again.</div>'; }
  renderNumbar();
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
  press={d,fromGrid,src,x:e.clientX,y:e.clientY,cx:e.clientX,cy:e.clientY,ptype:e.pointerType,dragging:false,pid:e.pointerId,target:null};
  // listen on window: a grid domino's outline is rebuilt mid-drag, so the source element can't own the pointer
  window.addEventListener('pointermove',onMove);
  window.addEventListener('pointerup',onUp);
  window.addEventListener('pointercancel',onCancel);
}
function cs(){ return boardEl.getBoundingClientRect().width/9 - 0.67; }
function beginDrag(){
  const {d,fromGrid}=press;
  press.grab={x:0,y:0}; press.home=null;
  // Turned on the grid but not set down yet: pick it up the way it's facing now, not the old way.
  let turned=null;
  if(fromGrid && gsel && gsel.d===d){
    const k=((gsel.angle/90)%4+4)%4;
    if(k){
      let dy=gsel.or-gsel.pr, dx=gsel.oc-gsel.pc; for(let i=0;i<k;i++){ const t=dy; dy=dx; dx=-t; }
      const first = dy>0||dx>0;   // the pivot is the first (top/left) half when the other face is below/right of it
      for(let ro=0;ro<4&&!turned;ro++){
        const [a,b,dr2,dc2]=halves(d,ro);
        if(first ? (a===gsel.pv&&b===gsel.ov&&dr2===dy&&dc2===dx) : (a===gsel.ov&&b===gsel.pv&&dr2===-dy&&dc2===-dx))
          turned={r:first?gsel.pr:gsel.pr+dy, c:first?gsel.pc:gsel.pc+dx, rot:ro};
      }
    }
    clearGridSel(false);
  }
  if(fromGrid){ // lift a wrong domino off the grid; its digits go back to normal ink
    const {r:r0,c:c0,rot:rot0}=d.placed, [, , dr0, dc0]=halves(d,rot0);
    const {r,c,rot}=turned||d.placed, [, , dr, dc]=halves(d,rot);
    // keep it exactly where it sat relative to the finger (like the app), at most 1.2 cells away
    const br=boardEl.getBoundingClientRect(), cell=br.width/9;
    let gx=br.left+cell*(c+(dc?1:.5))-press.x, gy=br.top+cell*(r+(dr?1:.5))-press.y;
    const m=Math.hypot(gx,gy), cap=cell*1.2; if(m>cap){ gx*=cap/m; gy*=cap/m; }
    press.grab={x:gx,y:gy}; press.home={r:r0,c:c0,rot:rot0};
    board[r0][c0]=0; board[r0+dr0][c0+dc0]=0; owner[r0][c0]=-1; owner[r0+dr0][c0+dc0]=-1;
    d.rot=rot; d.placed=null; renderBoard();
  } else { if(!press.src.isConnected) press.src=houseEl(d)||press.src; press.src.classList.add('lifted'); }
  const s=boardEl.getBoundingClientRect().width/9, [a,b,dr]=halves(d);
  const el=document.createElement('div'); el.className='drag';
  el.style.width=(dr?s:2*s)+'px'; el.style.height=(dr?2*s:s)+'px';
  el.style[dr?'gridTemplateRows':'gridTemplateColumns']='1fr 1fr';
  el.innerHTML=`<i style="font-size:${s*.5}px">${a}</i><i style="font-size:${s*.5}px;${dr?'border-top':'border-left'}:1.5px solid var(--tile-edge)">${b}</i>`;
  document.body.appendChild(el); press.el=el; press.s=s; press.dragging=true;
  // Touch: lift the domino half an inch above the finger so the thumb doesn't hide it.
  // From the house it pops up in 0.1s. Picked back up off the grid it stays under the finger
  // and only gains that lift as the finger moves DOWN, so small nudges don't make it jump.
  press.touch = press.ptype!=='mouse';
  press.liftMax = press.touch ? 48 : 0;           // 0.5in in CSS px
  press.t0=performance.now(); press.gentle=0; press.prevY=press.cy=press.y; press.cx=press.x;
  press.raf=requestAnimationFrame(follow);
  haptic(8);
}
function follow(){
  const p=press; if(!p||!p.dragging) return;
  const {el,s,d}=p, [, , dr]=halves(d);
  let ox, oy;
  if(p.home){
    const dy=p.cy-p.prevY; p.prevY=p.cy;
    if(dy>0) p.gentle=Math.min(p.liftMax, p.gentle+dy);       // finger moving down the screen
    const blend = p.liftMax ? p.gentle/p.liftMax : 1;
    ox=p.grab.x*(1-blend); oy=p.grab.y*(1-blend)-p.gentle;
  } else {
    const k=Math.min(1,(performance.now()-p.t0)/100), e=1-(1-k)*(1-k);
    ox=0; oy=-p.liftMax*e;
  }
  const w=dr?s:2*s, h=dr?2*s:s, left=p.cx+ox-w/2, top=p.cy+oy-h/2;
  el.style.left=left+'px'; el.style.top=top+'px';
  // Same as the app (TryFindBestPlacement): ANY overlap between the dragged domino and a free
  // pair of squares facing the same way shows the placeholder there -- even 1% over connects.
  // With several candidates, the pair it covers most wins.
  const br=boardEl.getBoundingClientRect(), cell=br.width/9, [, , ddr, ddc]=halves(d);
  let best=null, bestArea=0;
  for(let r=0;r<9;r++)for(let c=0;c<9;c++){
    if(!valid(r,c,d)) continue;
    const px=br.left+c*cell, py=br.top+r*cell, pw=cell*(ddc?2:1), ph=cell*(ddr?2:1);
    const ox=Math.min(left+w,px+pw)-Math.max(left,px), oy=Math.min(top+h,py+ph)-Math.max(top,py);
    if(ox<=0||oy<=0) continue;
    if(ox*oy>bestArea){ bestArea=ox*oy; best={r,c}; }
  }
  setTarget(best);
  p.raf=requestAnimationFrame(follow);
}
function onMove(e){
  if(!press||e.pointerId!==press.pid) return;
  press.cx=e.clientX; press.cy=e.clientY;
  if(!press.dragging){ if(Math.hypot(e.clientX-press.x,e.clientY-press.y)<7) return; beginDrag(); }
}
// picked up off the grid and dropped straight back on the same two cells: not a new move
// (the same two cells either way round, like the app -- turning it there isn't a new mistake)
function sameSpot(d,t,home){
  const [, , dr, dc]=halves(d), [, , hr, hc]=halves(d,home.rot);
  const a=[t.r,t.c,t.r+dr,t.c+dc], b=[home.r,home.c,home.r+hr,home.c+hc];
  return (a[0]===b[0]&&a[1]===b[1]&&a[2]===b[2]&&a[3]===b[3]) || (a[0]===b[2]&&a[1]===b[3]&&a[2]===b[0]&&a[3]===b[1]);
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
  if(p.raf) cancelAnimationFrame(p.raf);
  if(p.el) p.el.remove(); if(ghostEl){ghostEl.remove();ghostEl=null;}
  press=null;
}
function onUp(){
  const p=press; if(!p) return;
  if(!p.dragging){ // a tap turns it
    if(!p.fromGrid){ endPress(); tapDomino(p.d, p.src); }
    else { endPress(); tapGrid(p.d); }
    return;
  }
  const t=p.target, home=p.home; endPress();
  if(t && home && sameSpot(p.d,t,home)){
    place(p.d,t.r,t.c,true);
    if(p.d.placed.ok){ p.d.placed=null; board[t.r][t.c]=0; const [, , dr, dc]=halves(p.d); board[t.r+dr][t.c+dc]=0; owner[t.r][t.c]=owner[t.r+dr][t.c+dc]=-1; place(p.d,t.r,t.c); return; }
    renderAll(); save(); return;
  }
  if(t){ if(selD===p.d){ selD=null; selEl=null; } place(p.d,t.r,t.c); } else { renderAll(); save(); }
}
// ---------- tray select + turn (mirrors the app) ----------
// Tap: the domino lifts a little, grows to 1.08 and turns 90 degrees clockwise; each further
// tap turns it again. It floats over its neighbours instead of pushing them aside, and its
// numbers counter-rotate so they always read upright. Tap anywhere else (another domino,
// an empty cell, the background) and it turns back to its resting spot the short way round.
let selD=null, selEl=null, selAngle=0, selBase=0;
const EASE='cubic-bezier(.25,1,.5,1)'; // ease-out-quart, 0.28s like the app
// The shadow always falls straight down: the tile is turned with CSS, so its shadow offset is
// counter-turned to match (otherwise a sideways domino would have its shadow on its side).
function downShadow(angle,dist,blur,color){
  const a=angle*Math.PI/180, x=(dist*Math.sin(a)).toFixed(2), y=(dist*Math.cos(a)).toFixed(2);
  return `${x}px ${y}px ${blur}px ${color}`;
}
function applyTurn(el,angle,selected,animate){
  const t = animate ? `transform .28s ${EASE}, box-shadow .28s ${EASE}` : 'none';
  el.style.transition=t;
  el.style.transform=`translateY(${selected?-5:0}px) scale(${selected?1.08:1}) rotate(${angle}deg)`;
  el.style.boxShadow = angle%360===0 && !selected ? '' :
    selected ? `0 0 0 2px var(--maroon), ${downShadow(angle,8,16,'rgba(0,0,0,.18)')}` : downShadow(angle,3,0,'var(--tile-edge)');
  el.classList.toggle('sel',!!selected);
  el.querySelectorAll('i').forEach(n=>{ n.style.transition=animate?`transform .28s ${EASE}`:'none'; n.style.transform=`rotate(${-angle}deg)`; });
}
function tapDomino(d,el){
  if(!el||!el.isConnected) el=houseEl(d)||el;
  if(selD!==d){ deselect(true); selD=d; selEl=el; selAngle=0; selBase=curRot(d); }
  selAngle+=90;
  d.turns=((d.turns||0)+1)%4;      // clockwise quarter turn, kept until the number changes
  d.rot=curRot(d);
  applyTurn(el,selAngle,true,true);
  haptic(5);
}
function deselect(animate){
  if(!selD) return;
  const d=selD, el=selEl, angle=selAngle; selD=null; selEl=null;
  d.rot=curRot(d);                  // it stays the way it was turned
  if(!el||!el.isConnected) return;
  if(!animate){ el.replaceWith(domEl(d,d.rot)); return; }
  // settle back down (keeping the turn), then swap in a tile that's laid out that way round
  applyTurn(el,angle,false,true);
  setTimeout(()=>{ if(el.isConnected && el!==selEl && d!==selD && !d.placed && !(press&&press.d===d)) el.replaceWith(domEl(d,curRot(d))); },290);
}
// phone <-> desktop (rotating a tablet, resizing a window): re-lay the house
(WIDE.addEventListener?WIDE.addEventListener('change',()=>{ deselect(false); if(P) renderTray(); }):0);
document.addEventListener('pointerdown',e=>{
  if(!gsel) return;
  const pd=e.target.closest && e.target.closest('.pd');
  if(!(pd && +pd.dataset.id===gsel.d.id)) commitGrid();
},true);
document.addEventListener('pointerdown',e=>{ if(selEl && !selEl.contains(e.target)) deselect(true); },true);
function onCancel(){ const p=press; endPress(); if(p&&p.dragging) renderAll(); }

// ---------- grid select + turn (mirrors the app) ----------
// Tap a wrong domino on the grid: it lifts (1.12, maroon ring) and is selected. Each further tap
// turns it 90 degrees clockwise about its pivot face (the lower number). Tap anywhere else to
// set it down: if the new spot is free it stays (and locks in if it's now right, no mistake
// either way); if it would cover something or leave the grid it turns back the short way.
let gsel=null; // {d, el, pr, pc, pv, or, oc, ov, angle}
function tapGrid(d){
  if(done||failed||!d.placed||d.placed.ok) return;
  if(gsel && gsel.d===d){ gsel.angle+=90; turnGrid(true); haptic(5); return; }
  if(gsel) commitGrid();
  deselect(true);
  const {r,c,rot}=d.placed, [a,b,dr,dc]=halves(d,rot);
  const firstIsPivot = a<=b;
  gsel={d, angle:0,
    pr: firstIsPivot?r:r+dr, pc: firstIsPivot?c:c+dc, pv: firstIsPivot?a:b,
    or: firstIsPivot?r+dr:r, oc: firstIsPivot?c+dc:c, ov: firstIsPivot?b:a};
  const el=document.createElement('div'); el.className='gsel';
  const dy=gsel.or-gsel.pr, dx=gsel.oc-gsel.pc;
  // drawn in the board's wrapper (not clipped by the board), positioned from layout values so
  // pinch-zoom and scrolling can't shift it. The outer layer turns about the pivot face; the
  // inner layer grows about the domino's centre so it stays centred over its two squares.
  const wrap=boardEl.parentElement, cs=boardEl.clientWidth/9;
  const ox=boardEl.offsetLeft+boardEl.clientLeft, oy=boardEl.offsetTop+boardEl.clientTop;
  el.style.cssText=`--cs:${cs}px;left:${ox+cs*gsel.pc}px;top:${oy+cs*gsel.pr}px`;
  el.innerHTML=`<div class="in" style="transform-origin:${(dx/2+.5)*cs}px ${(dy/2+.5)*cs}px"><div class="t" style="left:calc(var(--cs)*${Math.min(0,dx)} + 2px);top:calc(var(--cs)*${Math.min(0,dy)} + 2px);width:calc(var(--cs)*${Math.abs(dx)+1} - 4px);height:calc(var(--cs)*${Math.abs(dy)+1} - 4px)"></div>`+
    `<span class="dv ${dy?'v':'h'}" style="left:calc(var(--cs)*${dx/2});top:calc(var(--cs)*${dy/2})"></span>`+
    `<i style="left:0;top:0">${gsel.pv}</i><i style="left:calc(var(--cs)*${dx});top:calc(var(--cs)*${dy})">${gsel.ov}</i></div>`;
  wrap.appendChild(el); gsel.el=el; gsel.inner=el.firstChild;
  // snap exactly onto the pivot square: measure both on screen (same zoom/scroll), nudge the difference
  { const er=el.getBoundingClientRect(), cr=cells[gsel.pr][gsel.pc].getBoundingClientRect(), k=er.width/cs||1;
    el.style.left=(ox+cs*gsel.pc+(cr.left-er.left)/k)+'px'; el.style.top=(oy+cs*gsel.pr+(cr.top-er.top)/k)+'px'; }
  [[gsel.pr,gsel.pc],[gsel.or,gsel.oc]].forEach(([y,x])=>cells[y][x].classList.add('seating'));
  turnGrid(false); requestAnimationFrame(()=>turnGrid(true,true));
  haptic(6);
}
function turnGrid(animate,lift){
  const g=gsel; if(!g) return;
  const t = animate ? `transform .28s ${EASE}` : 'none';
  const up = lift!==false && (animate||lift);
  g.el.style.transition=t; g.inner.style.transition=t;
  g.el.style.transform=`rotate(${g.angle}deg)`;
  g.inner.style.transform=`scale(${up?1.12:1})`;
  g.el.querySelectorAll('i').forEach(n=>{ n.style.transition=t; n.style.transform=`rotate(${-g.angle}deg)`; });
}
function clearGridSel(){
  const g=gsel; if(!g) return; gsel=null;
  if(g.el) g.el.remove();
  [[g.pr,g.pc],[g.or,g.oc]].forEach(([y,x])=>cells[y][x].classList.remove('seating'));
}
function commitGrid(){
  const g=gsel; if(!g) return;
  const k=((g.angle/90)%4+4)%4;
  if(!k){ g.angle=0; g.el.style.transition=g.inner.style.transition=`transform .2s ${EASE}`; g.el.style.transform='rotate(0deg)'; g.inner.style.transform='scale(1)'; setTimeout(clearGridSel,200); return; }
  // where the other face ends up after k clockwise quarter turns about the pivot
  let dy=g.or-g.pr, dx=g.oc-g.pc; for(let i=0;i<k;i++){ const t=dy; dy=dx; dx=-t; }
  const nr=g.pr+dy, nc=g.pc+dx;
  const free = nr>=0&&nr<9&&nc>=0&&nc<9 && (board[nr][nc]===0 || (nr===g.or&&nc===g.oc));
  if(!free){
    // can't go there: turn back the short way, with a small shake
    const m=((g.angle%360)+360)%360; g.angle += (m<=180 ? -m : 360-m);
    turnGrid(true,false); haptic([10,30,10]);
    const el=g.el; setTimeout(()=>{ if(el.animate) el.animate([{translate:'0 0'},{translate:'-4px 0'},{translate:'3px 0'},{translate:'0 0'}],{duration:300}); },280);
    setTimeout(()=>{ if(gsel===g) clearGridSel(); },600);
    return;
  }
  // free: move the other face, keep the pivot, and see if it's right now
  const d=g.d, {r,c,rot}=d.placed, [, , odr, odc]=halves(d,rot);
  board[r][c]=0; board[r+odr][c+odc]=0; owner[r][c]=-1; owner[r+odr][c+odc]=-1;
  let spot=null;
  for(let ro=0;ro<4&&!spot;ro++){
    const [a,b,dr2,dc2]=halves(d,ro);
    if(a===g.pv&&b===g.ov&&g.pr+dr2===nr&&g.pc+dc2===nc) spot={r:g.pr,c:g.pc,rot:ro};
    else if(a===g.ov&&b===g.pv&&nr+dr2===g.pr&&nc+dc2===g.pc) spot={r:nr,c:nc,rot:ro};
  }
  clearGridSel();
  d.rot=spot.rot; place(d,spot.r,spot.c,true);
  renderAll();
  if(d.placed.ok){
    seat(d,spot.r,spot.c);
    const [, , dr3, dc3]=halves(d,spot.rot);
    setTimeout(()=>celebrate([[spot.r,spot.c],[spot.r+dr3,spot.c+dc3]]),420);
    if(doms.every(x=>x.placed&&x.placed.ok)) return win();
  }
  save();
}

// ---------- seat: the domino drops in, then its border dissolves into the cells ----------
// Same timings as the app: 0.1s drop (1.09 -> 0.95, ease-in), a soft halo, then 0.4s settle
// with a decaying shake while the border, divider and tile fade away.
function seat(d,r,c){
  const [a,b,dr,dc]=halves(d,d.placed.rot);
  const el=document.createElement('div'); el.className='seat';
  el.style.cssText=`left:calc(var(--cs)*${c} + 1px);top:calc(var(--cs)*${r} + 1px);width:calc(var(--cs)*${dc?2:1} - 2px);height:calc(var(--cs)*${dr?2:1} - 2px);grid-template-${dr?'rows':'columns'}:1fr 1fr`;
  el.innerHTML=`<i>${a}</i><i class="${dr?'dv':'dh'}">${b}</i>`;
  const halo=document.createElement('div'); halo.className='halo'; halo.style.cssText=el.style.cssText;
  boardEl.appendChild(halo); boardEl.appendChild(el);
  // hide the cells' own digits while the tile is on top, so the shake never shows a double image
  const under=[cells[r][c],cells[r+dr][c+dc]]; under.forEach(u=>u.classList.add('seating'));
  const done_=()=>{ el.remove(); halo.remove(); under.forEach(u=>u.classList.remove('seating')); };
  const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
  if(reduce){ done_(); return; }
  const t0=performance.now(); let tapped=false;
  const ss=t=>t*t*(3-2*t);
  (function frame(now){
    const t=(now-t0)/1000;
    if(t<0.1){ const k=t/0.1; const s=1.09+(0.95-1.09)*k*k; el.style.transform=`scale(${s})`; }
    else{
      if(!tapped){ tapped=true; haptic(12); }
      const k=Math.min(1,(t-0.1)/0.4), e=ss(k), decay=1-e;
      const s=0.95+0.05*e;
      const x=Math.sin((t-0.1)*45*Math.PI*2)*2.5*decay, y=Math.cos((t-0.1)*45*0.7*Math.PI*2)*1.5*decay;
      el.style.transform=`translate(${x}px,${y}px) scale(${s})`;
      el.style.setProperty('--a',1-e);
    }
    const hk=Math.min(1,Math.max(0,(t-0.1)/0.34)), grow=1-(1-hk)*(1-hk);
    halo.style.transform=`scale(${1+grow*0.18})`; halo.style.opacity=t<0.1?0:0.35*(1-hk);
    if(t<0.5) requestAnimationFrame(frame); else done_();
  })(t0);
}

// ---------- rules ----------
// A domino counts as right when its numbers match the answer AND it sits in one of the
// puzzle's domino holes -- or, inside a hell square, in the other-way-round layout of that
// square (the same two pieces fit both ways, so both count). Same rule as the app.
let hellSquares=[];
const samePair=(g,r,c,r2,c2)=>(g[0]===r&&g[1]===c&&g[2]===r2&&g[3]===c2)||(g[0]===r2&&g[1]===c2&&g[2]===r&&g[3]===c);
function isGap(r,c,r2,c2){
  return P.dominoes.some(o=>samePair([o.originalRow1,o.originalCol1,o.originalRow2,o.originalCol2],r,c,r2,c2));
}
function inHellSquare(r,c,r2,c2){ return hellSquares.some(h=>h.alt.some(g=>samePair(g,r,c,r2,c2))); }
function place(d,r,c,silent){
  const [a,b,dr,dc]=halves(d), r2=r+dr, c2=c+dc;
  const ok = P.solution[r][c]===a && P.solution[r2][c2]===b && (isGap(r,c,r2,c2) || inHellSquare(r,c,r2,c2));
  board[r][c]=a; board[r2][c2]=b; owner[r][c]=d.id; owner[r2][c2]=d.id;
  d.placed={r,c,rot:d.rot,ok};
  if(notes){ notes[r][c]=0; notes[r2][c2]=0; if(ok){ clearPeers(r,c,a); clearPeers(r2,c2,b); } }
  if(silent) return;
  renderAll();
  if(ok){
    seat(d,r,c);
    setTimeout(()=>celebrate([[r,c],[r2,c2]]),420);
    if(doms.every(x=>x.placed&&x.placed.ok)) return win();
  } else {
    mistakes++; updateStats(); haptic([20,40,20]);
    boardEl.classList.remove('shake'); void boardEl.offsetWidth; boardEl.classList.add('shake');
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
  done=true; stopTimer(); save(); track('win');
  for(let r=0;r<9;r++)for(let c=0;c<9;c++) setTimeout(()=>{cells[r][c].classList.add('win')},(r+c)*45);
  haptic([15,60,25]);
  setTimeout(()=>showWin(false),1300);
}
function reset(){
  clearGridSel(); deselect(false);
  closeSheet(); failed=false; mistakes=0; elapsed=0;
  maxMistakes = 0;
  board=P.initialBoard.map(r=>r.slice()); owner=board.map(r=>r.map(()=>-1));
  doms.forEach(d=>d.placed=null); notes=board_blank(); hl=0; picked.clear(); paintPicked(); shownFor=-1; sel=nextDigit(1); renderAll(); updateStats(); save(); startTimer();
}

// ---------- end sheets ----------
const ICONS={check:'<path d="M5 12.5l4.5 4.5L19 7.5"/>',x:'<path d="M7 7l10 10M17 7L7 17"/>',pencil:'<path d="M4 20l1-4L16 5l3 3L8 19l-4 1z"/><path d="M14 7l3 3"/>'};
function openSheet({icon,title,text,stats,actions}){
  document.querySelector('.sheet-app').hidden = icon==='pencil';
  $('sheetBadge').innerHTML=`<svg viewBox="0 0 24 24">${ICONS[icon]}</svg>`;
  $('sheetTitle').textContent=title; $('sheetText').textContent=text;
  $('sheetStats').hidden=!stats.length;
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
function newFree(){ store.set(SAVE_KEY,null); location.reload(); }
function showWin(revisit){
  if(FREE){
    if(revisit){ newFree(); return; }
    openSheet({icon:'check',title:'Solved!',text:`Nice one. Fancy another ${LEVEL_NAME} level?`,
      stats:[['Level',LEVEL_NAME],['Time',fmt(elapsed)],['Mistakes',String(mistakes)]],
      actions:[['New puzzle','primary',newFree],['Home','ghost',()=>location.href='/']]});
    return;
  }
  openSheet({icon:'check',title: revisit?'Already solved today':'Solved!',
    text: `Next daily in ${nextPuzzleIn()}.`,
    stats:[['Day',dayNumber?'#'+dayNumber:'–'],['Time',fmt(elapsed)],['Mistakes',String(mistakes)]],
    actions:[['Share result','primary',share],['Close','ghost',closeSheet]]});
}
let toastT=null;
function toast(msg){ const t=$('toast'); t.textContent=msg; t.hidden=false; clearTimeout(toastT); toastT=setTimeout(()=>t.hidden=true,2200); }
function haptic(p){ try{ if(navigator.vibrate) navigator.vibrate(p); }catch(e){} }

// ---------- tapping the grid: highlight a number, or pencil a note ----------
function clearPeers(r,c,v){
  const bit=1<<v, br=r-r%3, bc=c-c%3;
  for(let i=0;i<9;i++){ notes[r][i]&=~bit; notes[i][c]&=~bit; notes[br+(i/3|0)][bc+i%3]&=~bit; }
}
// ---------- selecting squares ----------
const pickedEmpty=()=>[...picked].filter(k=>!board[k/9|0][k%9]);
// desktop + pencil + something selected: the number bar turns maroon and writes notes into the selection
const noteMode=()=>pencil && pickByMouse && pickedEmpty().length>0;
function paintPicked(){
  for(let r=0;r<9;r++)for(let c=0;c<9;c++) cells[r][c].classList.toggle('pk',picked.has(r*9+c));
  drawOutline();
  renderNumbar();
}
// The outline is one shape drawn over the grid, centred on the grid lines, so every side (top,
// bottom, box borders, inside corners) sits on its line the same way.
let outlineSvg=null;
function drawOutline(){
  if(!outlineSvg || !outlineSvg.isConnected){
    outlineSvg=document.createElementNS('http://www.w3.org/2000/svg','svg'); outlineSvg.setAttribute('class','pkline');
    boardEl.appendChild(outlineSvg);
  }
  if(!picked.size){ outlineSvg.innerHTML=''; return; }
  const cs=boardEl.clientWidth/9, W=3.5;
  // where each grid line's middle is: thin lines sit on the boundary, 3x3 borders (2px drawn inside the
  // square before them, 0.5px after) are centred 0.75px earlier, and the outer edge tucks inside the frame
  const pos=k=> k===0 ? W/2 : k===9 ? 9*cs-W/2 : k*cs-(k===3||k===6 ? .75 : 0);
  const has=(r,c)=>r>=0&&c>=0&&r<9&&c<9&&picked.has(r*9+c);
  // clockwise edges (inside on the right), keyed by their start corner
  const out=new Map(), add=(a,b)=>{ const k=a.join(); if(!out.has(k)) out.set(k,[]); out.get(k).push(b); };
  picked.forEach(k=>{ const r=k/9|0, c=k%9;
    if(!has(r-1,c)) add([r,c],[r,c+1]);
    if(!has(r,c+1)) add([r,c+1],[r+1,c+1]);
    if(!has(r+1,c)) add([r+1,c+1],[r+1,c]);
    if(!has(r,c-1)) add([r+1,c],[r,c]);
  });
  let d='';
  const take=(k,prev)=>{ const list=out.get(k); if(!list||!list.length) return null;
    let i=0;
    if(list.length>1 && prev){ // two shapes touching only at a corner: turn right so each closes on itself
      const [pr,pc]=prev, [r,c]=k.split(',').map(Number);
      const dir=[r-pr,c-pc], right=[dir[1],-dir[0]];
      i=Math.max(0,list.findIndex(b=>b[0]-r===right[0]&&b[1]-c===right[1]));
    }
    const b=list.splice(i,1)[0]; if(!list.length) out.delete(k); return b; };
  while(out.size){
    const k0=out.keys().next().value; let cur=k0.split(',').map(Number), prev=null;
    const pts=[cur];
    for(let guard=0;guard<400;guard++){
      const nxt=take(cur.join(),prev); if(!nxt) break;
      prev=cur; cur=nxt; if(cur.join()===k0) break; pts.push(cur);
    }
    // keep only the corners
    const corners=pts.filter((p,i)=>{ const a=pts[(i-1+pts.length)%pts.length], b=pts[(i+1)%pts.length];
      return (p[0]-a[0])*(b[1]-p[1])-(p[1]-a[1])*(b[0]-p[0])!==0; });
    d+='M'+corners.map(([r,c])=>pos(c).toFixed(2)+' '+pos(r).toFixed(2)).join('L')+'Z';
  }
  outlineSvg.setAttribute('viewBox',`0 0 ${9*cs} ${9*cs}`);
  outlineSvg.innerHTML=`<path d="${d}" fill="none" stroke="var(--maroon)" stroke-width="${W}" stroke-linejoin="miter"/>`;
}
function clearPicked(){ if(!picked.size) return; picked.clear(); paintPicked(); }
function cellAt(x,y){
  const br=boardEl.getBoundingClientRect(), cell=br.width/9;
  const c=Math.floor((x-br.left)/cell), r=Math.floor((y-br.top)/cell);
  return (r<0||c<0||r>8||c>8) ? null : {r,c};
}
// Dragging: a square joins only when the pointer passes near its middle, so a diagonal drag
// takes the diagonal squares and skips the ones it only clips at the corners.
function sweep(x0,y0,x1,y1){
  const br=boardEl.getBoundingClientRect(), cell=br.width/9, R=cell*0.42;
  const n=Math.max(1,Math.ceil(Math.hypot(x1-x0,y1-y0)/(cell*0.12)));
  let added=false;
  for(let i=1;i<=n;i++){
    const x=x0+(x1-x0)*i/n, y=y0+(y1-y0)*i/n, h=cellAt(x,y); if(!h) continue;
    const cx=br.left+(h.c+.5)*cell, cy=br.top+(h.r+.5)*cell, k=h.r*9+h.c;
    if(Math.hypot(x-cx,y-cy)<=R && !picked.has(k)){ picked.add(k); added=true; }
  }
  return added;
}
function noteSelection(n){
  const empt=pickedEmpty(); if(!empt.length) return;
  const bit=1<<n, all=empt.every(k=>notes[k/9|0][k%9]&bit);
  empt.forEach(k=>{ const r=k/9|0, c=k%9; notes[r][c] = all ? notes[r][c]&~bit : notes[r][c]|bit; });
  if(n!==sel){ deselect(false); sel=n; }
  hl=n; renderAll(); haptic(4); save();
}
let boardBound=false;
function bindBoard(){
  if(boardBound) return; boardBound=true;
  boardEl.addEventListener('pointerdown',e=>{
    if(done||failed||press) return;
    if(e.target.closest && e.target.closest('.pd,.gsel')) return;
    if(e.pointerType==='mouse' && e.button!==0) return;
    const h=cellAt(e.clientX,e.clientY); if(!h) return;
    const k=h.r*9+h.c;
    pickByMouse = e.pointerType==='mouse';
    if(!pickByMouse){ picked=new Set([k]); paintPicked(); return; }   // phones: one square at a time
    // Shift keeps what's already selected (and a Shift-click on a selected square takes it off)
    const had=picked.has(k);
    if(!e.shiftKey) picked=new Set();
    picked.add(k);
    msel={pid:e.pointerId, x:e.clientX, y:e.clientY, k, shift:e.shiftKey, had, moved:false};
    try{ boardEl.setPointerCapture(e.pointerId); }catch(_){}
    paintPicked();
  });
  boardEl.addEventListener('pointermove',e=>{
    if(!msel||e.pointerId!==msel.pid) return;
    if(sweep(msel.x,msel.y,e.clientX,e.clientY)){ msel.moved=true; paintPicked(); }
    else if(!msel.moved){ const h=cellAt(e.clientX,e.clientY); if(h && h.r*9+h.c!==msel.k) msel.moved=true; }
    msel.x=e.clientX; msel.y=e.clientY;
  });
  const endSel=e=>{
    if(!msel||e.pointerId!==msel.pid) return;
    const m=msel; msel=null;
    if(m.moved){ skipClick=true; return; }          // a drag: don't also treat it as a tap
    if(m.shift && m.had){ picked.delete(m.k); paintPicked(); skipClick=true; }
  };
  boardEl.addEventListener('pointerup',endSel); boardEl.addEventListener('pointercancel',endSel);
  boardEl.addEventListener('click',e=>{
    if(skipClick){ skipClick=false; return; }
    if(done||failed||press) return;
    if(e.target.closest && e.target.closest('.pd,.gsel')) return;
    const br=boardEl.getBoundingClientRect(), cell=br.width/9;
    const c=Math.floor((e.clientX-br.left)/cell), r=Math.floor((e.clientY-br.top)/cell);
    if(r<0||c<0||r>8||c>8) return;
    const v=board[r][c];
    if(v){
      // tap a number on the grid: highlight every copy of it (tap again to clear)
      if(hl===v){ hl=0; }
      else { if(countFor(v) && v!==sel){ deselect(false); sel=v; } hl=v; }
      renderAll(); haptic(4); save(); return;
    }
    if(pencil && sel && !pickByMouse){ notes[r][c]^=(1<<sel); renderBoard(); haptic(4); save(); return; }
    if(hl){ hl=0; renderBoard(); }
  });
  document.addEventListener('pointerdown',e=>{
    if(!picked.size || !e.target.closest) return;
    if(e.target.closest('#board,#numbar,.tools,.sheet,.gsel')) return;
    clearPicked();
  },true);
  // tap anywhere that isn't the grid, the number bar or the house: the highlight goes away
  document.addEventListener('click',e=>{
    if(!hl || !e.target.closest) return;
    if(e.target.closest('#board,#numbar,#house,.tools,.sheet,.gsel')) return;
    hl=0; renderBoard();
  });
  const pb=$('pencilBtn');
  pb.addEventListener('click',()=>setPencil(!pencil));
  if(FREE){ const ab=$('autoBtn'); ab.hidden=false; ab.addEventListener('click',askAutofill); }
  $('howBtn2').addEventListener('click',openHow);
  $('howClose').addEventListener('click',closeHow);
  $('how').addEventListener('click',e=>{ if(e.target===$('how')) closeHow(); });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'){ if(!$('how').hidden) closeHow(); else clearPicked(); }
    if(e.target && /input|textarea/i.test(e.target.tagName)) return;
    const dk=(e.code||'').match(/^(?:Digit|Numpad)([1-9])$/), key=dk?dk[1]:e.key;   // Shift+number still reads as the number
    if(/^[1-9]$/.test(key) && !done && !failed){ const n=+key;
      if(noteMode()) noteSelection(n); else if(countFor(n)||pencil) pick(n); }
    if((e.key==='p'||e.key==='P') && !done && !failed) setPencil(!pencil);
  });
}
function setPencil(on){
  pencil=on;
  const pb=$('pencilBtn'); pb.setAttribute('aria-pressed',on?'true':'false'); pb.querySelector('span').textContent=on?'On':'Off';
  document.body.classList.toggle('pencil',on);
  const fine=matchMedia('(hover:hover) and (pointer:fine)').matches;
  $('hint').textContent = on ? (fine ? 'Pencil is on: select squares (drag across them, Shift to add more), then pick a number to note it. Pick it again to remove.'
                                     : 'Pencil is on: pick a number, then tap empty squares to note it. Tap again to remove.')
                             : 'Pick a number, then drag a domino onto two empty squares. Tap a domino to turn it.';
  if(!on && sel && !countFor(sel)) sel=nextDigit(sel);
  renderAll();
}
// ---------- how to play ----------
let howWasRunning=false;
function openHow(){ howWasRunning=running; stopTimer(); $('how').hidden=false; $('howScroll').scrollTop=0; requestAnimationFrame(syncPill); }
// the how-to card scrolls with its own slim oval bar inside the card (no browser scrollbar)
function syncPill(){
  const sc=$('howScroll'), tr=$('howTrack'), th=$('howThumb'); if(!sc||!tr) return;
  const ratio=sc.clientHeight/sc.scrollHeight;
  tr.hidden = ratio>=0.999;
  const H=tr.clientHeight, h=Math.max(36,H*ratio), max=sc.scrollHeight-sc.clientHeight;
  th.style.height=h+'px'; th.style.transform=`translateY(${max?(H-h)*sc.scrollTop/max:0}px)`;
}
(function(){
  const sc=$('howScroll'), tr=$('howTrack'), th=$('howThumb'); if(!sc) return;
  sc.addEventListener('scroll',syncPill,{passive:true});
  window.addEventListener('resize',syncPill);
  let drag=null;
  th.addEventListener('pointerdown',e=>{ e.preventDefault(); drag={y:e.clientY,top:sc.scrollTop}; th.setPointerCapture(e.pointerId); th.classList.add('on'); });
  th.addEventListener('pointermove',e=>{ if(!drag) return; const H=tr.clientHeight-th.offsetHeight, max=sc.scrollHeight-sc.clientHeight; sc.scrollTop=drag.top+(e.clientY-drag.y)*(H?max/H:0); });
  const end=()=>{ drag=null; th.classList.remove('on'); };
  th.addEventListener('pointerup',end); th.addEventListener('pointercancel',end);
  tr.addEventListener('pointerdown',e=>{ if(e.target!==tr) return; const r=tr.getBoundingClientRect(); sc.scrollTop=(e.clientY-r.top)/r.height*(sc.scrollHeight-sc.clientHeight); });
})();
function closeHow(){ $('how').hidden=true; store.set('domoku-how-seen',1); if(howWasRunning && P && !done && !failed) startTimer(); }

// ---------- save / restore ----------
function save(){
  if(!P) return;
  store.set(SAVE_KEY,{v:1,mistakes,elapsed:Math.floor(elapsed),done,failed,
    sel, puzzle: FREE?P:undefined, notes: notes?notes.flat():undefined,
    placed:doms.filter(d=>d.placed).map(d=>({id:d.id,r:d.placed.r,c:d.placed.c,rot:d.placed.rot}))});
}
function restore(){
  const s=store.get(SAVE_KEY); if(!s||s.v!==1) return;
  mistakes=s.mistakes|0; elapsed=s.elapsed|0; done=!!s.done;
  failed=false;   // older saves could be marked lost; there's no limit any more, so just carry on
  if(s.sel) sel=s.sel;
  if(Array.isArray(s.notes) && s.notes.length===81) notes=[...Array(9)].map((_,r)=>s.notes.slice(r*9,r*9+9));
  (s.placed||[]).forEach(p=>{ const d=doms.find(x=>x.id===p.id); if(!d) return; d.rot=p.rot; if(valid(p.r,p.c,d)) place(d,p.r,p.c,true); });
}

window.addEventListener('resize',()=>{
  if(!P) return;
  renderBoard(); drawOutline();
  if(gsel){ const d=gsel.d, a=gsel.angle; clearGridSel(); tapGrid(d); if(gsel){ gsel.angle=a; turnGrid(false,true); } }
});
boot();
})();
