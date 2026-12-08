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
// Hell square blocker (same as the app's HasAmbiguousHellSquare): a 2x2 of gaps filled by two
// dominoes lying fully inside it, where a diagonal repeats a number (2 or 4 of the four faces
// share a number, e.g. 2 3 / 3 2). Then the same two pieces fit both ways round, so the grid
// is thrown away and generated again.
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

// The numbers are unique (classic uniqueness above), but the dominoes could still tile the
// empty squares more than one way with the same set of pieces (a "hell square" or a longer
// "hell rectangle"). The game only accepts the original gaps, so any second tiling would
// punish a correct-looking move. Counts tilings of the empty squares by the given pieces.
function countTilings(initial, sol, doms, limit){
  const need=new Map(), key=(a,b)=>a<b?a*10+b:b*10+a;
  doms.forEach(d=>need.set(key(d.value1,d.value2),(need.get(key(d.value1,d.value2))||0)+1));
  const used=initial.map(r=>r.map(v=>!!v));
  let count=0;
  (function go(){
    if(count>=limit) return;
    let r=-1,c=-1;
    outer: for(let y=0;y<9;y++)for(let x=0;x<9;x++) if(!used[y][x]){ r=y;c=x; break outer; }
    if(r<0){ count++; return; }
    for(const [dy,dx] of [[0,1],[1,0]]){
      const y=r+dy, x=c+dx; if(y>8||x>8||used[y][x]) continue;
      const k=key(sol[r][c],sol[y][x]), n=need.get(k); if(!n) continue;
      need.set(k,n-1); used[r][c]=used[y][x]=true;
      go();
      need.set(k,n); used[r][c]=used[y][x]=false;
      if(count>=limit) return;
    }
  })();
  return count;
}

// Rectangle rule: the dominoes taken out may never make a rectangle bigger than a 2x2 square,
// i.e. no group of dominoes lying entirely inside a 2x3 / 3x2 (or larger) block and filling it
// exactly. Gaps may otherwise touch freely -- on the board the player can see they aren't a
// rectangle because the dominoes don't line up into one.
// own[r][c] = index of the removed domino covering that cell, -1 for a given number.
function makesDominoRectangle(own, doms, r1, c1, r2, c2){
  for(let h=2;h<=9;h++)for(let w=2;w<=9;w++){
    if(h*w<=4) continue;
    for(let y=Math.max(0,Math.max(r1,r2)-h+1); y<=Math.min(r1,r2) && y+h<=9; y++)
      for(let x=Math.max(0,Math.max(c1,c2)-w+1); x<=Math.min(c1,c2) && x+w<=9; x++){
        let ok=true;
        for(let i=0;i<h&&ok;i++)for(let j=0;j<w&&ok;j++){
          const id=own[y+i][x+j]; if(id<0){ ok=false; break; }
          const d=doms[id];   // that domino must lie fully inside the block
          for(const [rr,cc] of [[d.originalRow1,d.originalCol1],[d.originalRow2,d.originalCol2]])
            if(rr<y||rr>=y+h||cc<x||cc>=x+w){ ok=false; break; }
        }
        if(ok) return true;
      }
  }
  return false;
}

function attempt(set, target){
  const solution=fullGrid(), board=solution.map(r=>r.slice()), doms=[];
  const own=board.map(r=>r.map(()=>-1));   // which domino left each gap
  const pairs=[];
  for(let r=0;r<9;r++)for(let c=0;c<9;c++){ if(c<8) pairs.push([r,c,r,c+1]); if(r<8) pairs.push([r,c,r+1,c]); }
  shuffle(pairs);
  for(const [r1,c1,r2,c2] of pairs){
    if(doms.length>=target) break;
    if(!board[r1][c1]||!board[r2][c2]) continue;
    const v1=board[r1][c1], v2=board[r2][c2];
    board[r1][c1]=0; board[r2][c2]=0; own[r1][c1]=own[r2][c2]=doms.length;
    const ok = (set.allow2x2 || (!creates2x2Empty(board,r1,c1)&&!creates2x2Empty(board,r2,c2)))
      && (!set.maxRegion || regionSize(board,r1,c1)<=set.maxRegion)
      && !makesDominoRectangle(own, [...doms, {originalRow1:r1,originalCol1:c1,originalRow2:r2,originalCol2:c2}], r1, c1, r2, c2)
      && hasAllNumbers(board) && countSolutions(board,2)===1;
    if(!ok){ board[r1][c1]=v1; board[r2][c2]=v2; own[r1][c1]=own[r2][c2]=-1; continue; }
    doms.push({id:doms.length,value1:v1,value2:v2,originalRow1:r1,originalCol1:c1,originalRow2:r2,originalCol2:c2});
  }
  return {solution, initialBoard:board, dominoes:doms};
}

function generate(level){
  const key=(level||'medium').toLowerCase(), set=SETTINGS[key]||SETTINGS.medium;
  let best=null;
  for(let i=0;i<150 && (!best || best.dominoes.length<set.target);i++){
    const p=attempt(set,set.target);
    const vals=new Set(); p.dominoes.forEach(d=>{vals.add(d.value1);vals.add(d.value2);});
    if(vals.size<9 || hasHellSquare(p.solution,p.dominoes) || countTilings(p.initialBoard,p.solution,p.dominoes,2)!==1) continue;
    if(!best || p.dominoes.length>best.dominoes.length) best=p;
  }
  best.difficulty=key[0].toUpperCase()+key.slice(1);
  return best;
}

// ---- dev test boards: a grid with one deliberate ambiguity and everything else given ----
// square: a 2x2 reading 2 3 / 3 2, tiled by two flat dominoes (it can also be tiled upright).
// rect:   a 2x3 reading a b c / d c f, tiled by three upright dominoes; the same three pieces
//         also fit as one upright + two flat.
function devPuzzle(kind){
  for(let tries=0;tries<5000;tries++){
    const g=fullGrid();
    let spot=null;
    if(kind==='square'){
      for(let r=0;r<8&&!spot;r++)for(let c=0;c<8&&!spot;c++)
        if(g[r][c]===g[r+1][c+1] && g[r][c+1]===g[r+1][c]) spot={r,c};
      if(!spot) continue;
      const {r,c}=spot, A=g[r][c], B=g[r][c+1];
      relabel(g,{[A]:2,[B]:3});
      const doms=[mk(0,r,c,r,c+1,g), mk(1,r+1,c,r+1,c+1,g)];
      return finish(g,doms,'Hell square');
    } else {
      for(let r=0;r<8&&!spot;r++)for(let c=0;c<7&&!spot;c++)
        if(g[r][c+2]===g[r+1][c+1] && new Set([g[r][c],g[r][c+1],g[r][c+2],g[r+1][c],g[r+1][c+2]]).size===5) spot={r,c};
      if(!spot) continue;
      const {r,c}=spot;
      const vals=[g[r][c],g[r][c+1],g[r][c+2],g[r+1][c],g[r+1][c+2]];
      const map={}; vals.forEach((v,i)=>map[v]=[2,3,4,5,6][i]);
      relabel(g,map);
      const doms=[mk(0,r,c,r+1,c,g), mk(1,r,c+1,r+1,c+1,g), mk(2,r,c+2,r+1,c+2,g)];
      return finish(g,doms,'Hell rectangle');
    }
  }
  return null;
  function mk(id,r1,c1,r2,c2,g){ return {id,value1:g[r1][c1],value2:g[r2][c2],originalRow1:r1,originalCol1:c1,originalRow2:r2,originalCol2:c2}; }
  function relabel(g,map){
    // swap digits so the chosen ones become the wanted labels (a permutation keeps it a valid sudoku)
    const perm={}; const used=new Set(Object.values(map).map(Number));
    Object.keys(map).forEach(k=>perm[k]=map[k]);
    const free=[1,2,3,4,5,6,7,8,9].filter(v=>!used.has(v));
    [1,2,3,4,5,6,7,8,9].forEach(v=>{ if(perm[v]===undefined) perm[v]=free.shift(); });
    for(let r=0;r<9;r++)for(let c=0;c<9;c++) g[r][c]=perm[g[r][c]];
  }
  function finish(g,doms,name){
    const initial=g.map(r=>r.slice());
    doms.forEach(d=>{ initial[d.originalRow1][d.originalCol1]=0; initial[d.originalRow2][d.originalCol2]=0; });
    return {solution:g, initialBoard:initial, dominoes:doms, difficulty:'Easy', devName:name,
            tilings: countTilings(initial,g,doms,10)};
  }
}

// ---- hell squares ----
// A hell square is a 2x2 block of empty cells that is filled by exactly TWO dominoes lying
// fully inside it (two flat ones on top of each other, or two upright ones side by side).
// It only matters when the same two pieces also fit the other way round, i.e. turning the
// pair 90 degrees gives the same two dominoes (2 3 / 3 2 is the classic one). A block that
// three or four dominoes poke into is not a hell square. Other copies of the same domino
// elsewhere on the board don't change anything: these two pieces cover the square either way.
// Returns [{r,c, gaps:[[r1,c1,r2,c2],..] (the intended pair), alt:[[...],[...]] (the other way)}]
function findHellSquares(P){
  const owner=[...Array(9)].map(()=>Array(9).fill(-1));
  P.dominoes.forEach((d,i)=>{ owner[d.originalRow1][d.originalCol1]=i; owner[d.originalRow2][d.originalCol2]=i; });
  const S=P.solution, key=(a,b)=>a<b?a*10+b:b*10+a, out=[];
  for(let r=0;r<8;r++)for(let c=0;c<8;c++){
    const tl=owner[r][c], tr=owner[r][c+1], bl=owner[r+1][c], br=owner[r+1][c+1];
    if(tl<0||tr<0||bl<0||br<0) continue;                       // a given number sits in it
    const flat = tl===tr && bl===br && tl!==bl;                // two flat dominoes
    const upright = tl===bl && tr===br && tl!==tr;             // two upright dominoes
    if(!flat && !upright) continue;                            // 3+ dominoes, or one pokes out
    const gaps = flat ? [[r,c,r,c+1],[r+1,c,r+1,c+1]] : [[r,c,r+1,c],[r,c+1,r+1,c+1]];
    const alt  = flat ? [[r,c,r+1,c],[r,c+1,r+1,c+1]] : [[r,c,r,c+1],[r+1,c,r+1,c+1]];
    const pk = g=>key(S[g[0]][g[1]],S[g[2]][g[3]]);
    const now=gaps.map(pk).sort().join(), other=alt.map(pk).sort().join();
    if(now===other) out.push({r,c,gaps,alt});                  // same two pieces either way
  }
  return out;
}

root.DomoKuGen={makesDominoRectangle, generate, countSolutions, countTilings, devPuzzle, findHellSquares, SETTINGS};
})(typeof window!=='undefined'?window:globalThis);
