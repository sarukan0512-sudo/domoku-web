/* DomoKu level generator for the web — a port of the app's PuzzleGenerator.
   Builds a random full sudoku, then lifts out pairs of neighbouring cells as dominoes,
   keeping the classic puzzle uniquely solvable after every lift. Difficulty sets how
   many dominoes come out and how clustered the empty areas may get (same targets as
   the app: Easy 16, Medium 19, Hard 25, Expert 28). */
(function(root){
'use strict';
const SETTINGS={
  easy:  {target:16, allow2x2:false, maxRegion:4},
  medium:{target:19, allow2x2:false, maxRegion:6},
  hard:  {target:25, allow2x2:true,  maxRegion:8},
  expert:{target:28, allow2x2:true,  maxRegion:0}
};
const rnd=n=>Math.floor(Math.random()*n);
function shuffle(a){ for(let i=a.length-1;i>0;i--){ const j=rnd(i+1); [a[i],a[j]]=[a[j],a[i]]; } return a; }
const BOX=(r,c)=>(r/3|0)*3+(c/3|0);

// ---- bitmask sudoku solver: counts solutions up to `limit` ----
function countSolutions(b, limit){
  const rows=new Array(9).fill(0), cols=new Array(9).fill(0), boxes=new Array(9).fill(0), empty=[];
  for(let r=0;r<9;r++)for(let c=0;c<9;c++){
    const v=b[r][c];
    if(v){ const m=1<<v; if((rows[r]|cols[c]|boxes[BOX(r,c)])&m) return 0; rows[r]|=m; cols[c]|=m; boxes[BOX(r,c)]|=m; }
    else empty.push(r*9+c);
  }
  let count=0;
  (function go(){
    if(count>=limit) return;
    // most constrained empty cell
    let best=-1, bestMask=0, bestN=10;
    for(let i=0;i<empty.length;i++){
      const p=empty[i]; if(p<0) continue;
      const r=p/9|0, c=p%9, m=~(rows[r]|cols[c]|boxes[BOX(r,c)]) & 0x3FE;
      let n=0, x=m; while(x){ x&=x-1; n++; }
      if(n<bestN){ bestN=n; best=i; bestMask=m; if(n<=1) break; }
    }
    if(best<0){ count++; return; }
    if(bestN===0) return;
    const p=empty[best], r=p/9|0, c=p%9, bx=BOX(r,c);
    empty[best]=-1;
    let m=bestMask;
    while(m){
      const bit=m&-m; m^=bit;
      rows[r]|=bit; cols[c]|=bit; boxes[bx]|=bit;
      go();
      rows[r]^=bit; cols[c]^=bit; boxes[bx]^=bit;
      if(count>=limit) break;
    }
    empty[best]=p;
  })();
  return count;
}

// ---- a random complete grid ----
function fullGrid(){
  const g=[...Array(9)].map(()=>new Array(9).fill(0));
  const rows=new Array(9).fill(0), cols=new Array(9).fill(0), boxes=new Array(9).fill(0);
  (function fill(i){
    if(i===81) return true;
    const r=i/9|0, c=i%9, bx=BOX(r,c);
    for(const v of shuffle([1,2,3,4,5,6,7,8,9])){
      const m=1<<v; if((rows[r]|cols[c]|boxes[bx])&m) continue;
      g[r][c]=v; rows[r]|=m; cols[c]|=m; boxes[bx]|=m;
      if(fill(i+1)) return true;
      g[r][c]=0; rows[r]^=m; cols[c]^=m; boxes[bx]^=m;
    }
    return false;
  })(0);
  return g;
}

function hasAllNumbers(b){ const s=new Set(); b.forEach(r=>r.forEach(v=>v&&s.add(v))); return s.size===9; }
function creates2x2Empty(b,r,c){
  for(let dr=-1;dr<=0;dr++)for(let dc=-1;dc<=0;dc++){
    const r0=r+dr, c0=c+dc; if(r0<0||c0<0||r0>7||c0>7) continue;
    if(!b[r0][c0]&&!b[r0+1][c0]&&!b[r0][c0+1]&&!b[r0+1][c0+1]) return true;
  }
  return false;
}
function regionSize(b,r,c){
  const seen=new Set([r*9+c]), st=[[r,c]];
  while(st.length){ const [y,x]=st.pop();
    for(const [ny,nx] of [[y+1,x],[y-1,x],[y,x+1],[y,x-1]]){
      if(ny<0||nx<0||ny>8||nx>8||b[ny][nx]) continue; const k=ny*9+nx; if(seen.has(k)) continue; seen.add(k); st.push([ny,nx]); } }
  return seen.size;
}
// Two dominoes tiling a 2x2 square where a diagonal matches can be placed either way round.
function hasHellSquare(sol, doms){
  const own=[...Array(9)].map(()=>new Array(9).fill(-1));
  doms.forEach((d,i)=>{ own[d.originalRow1][d.originalCol1]=i; own[d.originalRow2][d.originalCol2]=i; });
  for(let r=0;r<8;r++)for(let c=0;c<8;c++){
    const tl=own[r][c], tr=own[r][c+1], bl=own[r+1][c], br=own[r+1][c+1];
    if(tl<0||tr<0||bl<0||br<0) continue;
    const h = tl===tr && bl===br && tl!==bl, v = tl===bl && tr===br && tl!==tr;
    if(!h&&!v) continue;
    if(sol[r][c]===sol[r+1][c+1] || sol[r][c+1]===sol[r+1][c]) return true;
  }
  return false;
}

function attempt(set, target){
  const solution=fullGrid(), board=solution.map(r=>r.slice()), doms=[];
  const pairs=[];
  for(let r=0;r<9;r++)for(let c=0;c<9;c++){ if(c<8) pairs.push([r,c,r,c+1]); if(r<8) pairs.push([r,c,r+1,c]); }
  shuffle(pairs);
  for(const [r1,c1,r2,c2] of pairs){
    if(doms.length>=target) break;
    if(!board[r1][c1]||!board[r2][c2]) continue;
    const v1=board[r1][c1], v2=board[r2][c2];
    board[r1][c1]=0; board[r2][c2]=0;
    const ok = (set.allow2x2 || (!creates2x2Empty(board,r1,c1)&&!creates2x2Empty(board,r2,c2)))
      && (!set.maxRegion || regionSize(board,r1,c1)<=set.maxRegion)
      && hasAllNumbers(board) && countSolutions(board,2)===1;
    if(!ok){ board[r1][c1]=v1; board[r2][c2]=v2; continue; }
    doms.push({id:doms.length,value1:v1,value2:v2,originalRow1:r1,originalCol1:c1,originalRow2:r2,originalCol2:c2});
  }
  return {solution, initialBoard:board, dominoes:doms};
}

function generate(level){
  const key=(level||'medium').toLowerCase(), set=SETTINGS[key]||SETTINGS.medium;
  let best=null;
  for(let i=0;i<60;i++){
    const p=attempt(set,set.target);
    const vals=new Set(); p.dominoes.forEach(d=>{vals.add(d.value1);vals.add(d.value2);});
    if(vals.size<9 || hasHellSquare(p.solution,p.dominoes)) continue;
    if(!best || p.dominoes.length>best.dominoes.length) best=p;
    if(p.dominoes.length>=set.target) break;
  }
  best.difficulty=key[0].toUpperCase()+key.slice(1);
  return best;
}

root.DomoKuGen={generate, countSolutions, SETTINGS};
})(typeof window!=='undefined'?window:globalThis);
