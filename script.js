import { firebaseConfig } from './firebase-config.js';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const screens=$$('.screen'); let state=null, history=[], mode='local', aiLevel='medium', busy=false, sound=true;
let db=null, roomRef=null, roomCode=null, myPlayer=null, unsubscribe=null;
let lastOnlineMoveNo=-1, applyingRemoteMove=false;
let previewMode=true, previewMove=null, animationSpeed='slow';
const SPEEDS={slow:{drop:520,action:680},normal:{drop:340,action:470},fast:{drop:190,action:280}};
// Parcours anti-horaire (sens contraire des aiguilles d'une montre) dans chaque camp.
const PATHS={1:[23,22,21,20,19,18,17,16,24,25,26,27,28,29,30,31],2:[8,9,10,11,12,13,14,15,7,6,5,4,3,2,1,0]};
// indices visuels: 0..7 J2 arrière, 8..15 J2 avant, 16..23 J1 avant, 24..31 J1 arrière.
function initial(){return {board:Array(32).fill(2),turn:1,winner:null,moveNo:0};}
function show(id){screens.forEach(x=>x.classList.remove('active'));$('#'+id).classList.add('active')}
function owner(i){return i>=16?1:2} function front(i,p){return p===1?i>=16&&i<24:i>=8&&i<16}
function legalMoves(s,p){return PATHS[p].filter(i=>s.board[i]>=2)}
// Capture obligatoire : si la dernière graine termine dans un trou occupé de la rangée avant,
// on capture automatiquement les deux trous adverses exactement en face (même colonne),
// à condition qu'ils soient tous les deux occupés.
function oppositePair(i,p){
 if(p===1){let c=i-16;return [8+c,c]}
 let c=i-8;return [16+c,24+c]
}
function clone(s){return JSON.parse(JSON.stringify(s))}
function applyMove(s,start,trace=false){let n=clone(s),p=n.turn;if(owner(start)!==p||n.board[start]<2)return null;let path=PATHS[p],pos=path.indexOf(start),hand=n.board[start];n.board[start]=0;let events=[];let guard=0;
 while(hand>0&&guard++<10000){while(hand>0){pos=(pos+1)%16;let idx=path[pos];n.board[idx]++;hand--;if(trace)events.push({type:'drop',idx,board:[...n.board]});}
 let last=path[pos], before=n.board[last]-1;if(before===0)break;
 if(front(last,p)){let [oa,ob]=oppositePair(last,p);if(n.board[oa]>0&&n.board[ob]>0){n.board[last]+=n.board[oa]+n.board[ob];n.board[oa]=0;n.board[ob]=0;if(trace)events.push({type:'capture',idx:last,others:[oa,ob],board:[...n.board]});}}
 hand=n.board[last];n.board[last]=0;if(trace)events.push({type:'pickup',idx:last,board:[...n.board]});
 }
 n.moveNo++;let other=3-p;if(legalMoves(n,other).length===0||PATHS[other].reduce((a,i)=>a+n.board[i],0)===0)n.winner=p;else n.turn=other;return {state:n,events};}
function render(tempBoard=null){if(!state)return;let b=tempBoard||state.board, board=$('#board');
 board.classList.remove('guest-view');
 board.innerHTML='';
 const displayOrder=(mode==='online'&&myPlayer===2)
   ? [31,30,29,28,27,26,25,24,23,22,21,20,19,18,17,16,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1,0]
   : [...Array(32).keys()];
 for(let di=0;di<32;di++){let i=displayOrder[di];let pit=document.createElement('button');pit.className='pit';pit.dataset.i=i;let can=!busy&&!state.winner&&state.turn===humanTurn()&&owner(i)===state.turn&&b[i]>=2;if(can)pit.classList.add('legal');if(previewMove?.drops?.includes(i))pit.classList.add('preview');if(previewMove?.final===i)pit.classList.add('preview-final');if(previewMove?.start===i)pit.classList.add('selected');let count=b[i];let shown=Math.min(count,12);for(let k=0;k<shown;k++){let seed=document.createElement('i');seed.className='seed';let ang=(k*137.5)*Math.PI/180,r=18+((k*13)%18),x=50+Math.cos(ang)*r,y=50+Math.sin(ang)*r;seed.style.left=`${x-8}%`;seed.style.top=`${y-8}%`;seed.style.transform=`rotate(${k*29}deg)`;pit.append(seed)}if(count){let c=document.createElement('span');c.className='count';c.textContent=count;pit.append(c)}pit.onclick=()=>play(i);board.append(pit)}
 $('#turnText').textContent=state.winner?'Partie terminée':`Tour : ${state.turn===1?$('#p1Label').textContent:$('#p2Label').textContent}`;$('#undoBtn').disabled=mode==='online'||busy||history.length===0;}
function humanTurn(){if(mode==='ai')return 1;if(mode==='online')return myPlayer;return state?.turn}
async function animate(events){busy=true;previewMove=null;const sp=SPEEDS[animationSpeed];for(let e of events){render(e.board);let p=$(`.pit[data-i="${e.idx}"]`);p?.classList.add(e.type==='capture'?'capture-flash':'flash');if(e.type==='drop')soundDrop();else if(e.type==='capture')soundCapture();await new Promise(r=>setTimeout(r,e.type==='drop'?sp.drop:sp.action))}busy=false}
async function executeMove(i,actor){if(busy||!state||state.winner||state.turn!==actor)return;let res=applyMove(state,i,true);if(!res)return;history.push(clone(state));await animate(res.events);state=res.state;render();saveLocal();if(mode==='online'){
 const movePacket={moveNo:res.state.moveNo,actor,start:i,events:res.events,finalState:res.state,createdAt:Date.now()};
 await pushOnline(movePacket);
}
finishCheck();if(mode==='ai'&&!state.winner&&state.turn===2)setTimeout(aiPlay,650)}
async function play(i){if(busy||!state||state.winner||state.turn!==humanTurn())return;if(previewMode&&previewMove&&i===previewMove.final){let start=previewMove.start;previewMove=null;render();await executeMove(start,state.turn);return;}let res=applyMove(state,i,true);if(!res)return;if(previewMode){let drops=res.events.filter(e=>e.type==='drop').map(e=>e.idx);previewMove={start:i,drops:[...new Set(drops)],final:drops.at(-1)};render();$('#message').textContent='Trajet prévisualisé : touchez le trou VERT pour lancer l’essaimage.';return;}await executeMove(i,state.turn)}
function score(s,p){let mine=PATHS[p].reduce((a,i)=>a+s.board[i],0),opp=PATHS[3-p].reduce((a,i)=>a+s.board[i],0);return mine-opp+(legalMoves(s,p).length-legalMoves(s,3-p).length)*.3}
function aiPlay(){if(busy||state.turn!==2)return;let moves=legalMoves(state,2);if(!moves.length)return;let pick=moves[Math.floor(Math.random()*moves.length)];if(aiLevel!=='easy'){let best=-1e9;for(let m of moves){let r=applyMove(state,m).state,v=r.winner===2?1e6:score(r,2);if(aiLevel==='hard'&&!r.winner){let replies=legalMoves(r,1);if(replies.length)v-=Math.max(...replies.map(x=>score(applyMove(r,x).state,1)))*.7}if(v>best){best=v;pick=m}}}executeMove(pick,2)}
function finishCheck(){if(state.winner){$('#winnerTitle').textContent='Victoire !';$('#winnerText').textContent=(state.winner===1?$('#p1Label').textContent:$('#p2Label').textContent)+' remporte la partie.';$('#winner').classList.remove('hidden');soundVictory()}}
function start(m){mode=m;state=initial();history=[];$('#p1Label').textContent=m==='ai'?'Vous':'Joueur 1';$('#p2Label').textContent=m==='ai'?'IA':'Joueur 2';show('game');render();saveLocal()}
function saveLocal(){if(mode!=='online'&&state)localStorage.setItem('igisoro-save',JSON.stringify({mode,aiLevel,state}))}
// Audio persistant : un seul AudioContext est déverrouillé lors de la première interaction.
// Cela permet aussi aux coups de l'IA (déclenchés après un délai) d'avoir exactement les mêmes sons.
let audioCtx=null;
function ensureAudio(){
 if(!sound)return null;
 try{
  if(!audioCtx) audioCtx=new (window.AudioContext||window.webkitAudioContext)();
  if(audioCtx.state==='suspended') audioCtx.resume().catch(()=>{});
  return audioCtx;
 }catch{return null}
}
async function unlockAudio(){
 const a=ensureAudio();
 if(a&&a.state==='suspended'){try{await a.resume()}catch{}}
}
['pointerdown','touchstart','click','keydown'].forEach(ev=>
 window.addEventListener(ev,unlockAudio,{capture:true,passive:true})
);
function synth(notes,volume=.075,type='sine'){
 if(!sound)return;
 const a=ensureAudio(); if(!a)return;
 const now=a.currentTime+.005;
 notes.forEach(([freq,at,dur])=>{
  let o=a.createOscillator(),g=a.createGain();
  o.type=type;o.frequency.setValueAtTime(freq,now+at);
  g.gain.setValueAtTime(Math.max(volume,.001),now+at);
  g.gain.exponentialRampToValueAtTime(.001,now+at+dur);
  o.connect(g);g.connect(a.destination);o.start(now+at);o.stop(now+at+dur+.02)
 })
}
function soundDrop(){synth([[235,0,.10],[315,.045,.09]],.09,'triangle')}
function soundCapture(){synth([[180,0,.13],[280,.08,.14],[430,.16,.16],[610,.24,.18]],.11,'sawtooth')}
function soundVictory(){synth([[392,0,.22],[523,.18,.24],[659,.36,.25],[784,.56,.42]],.10,'triangle')}
$$('[data-mode]').forEach(b=>b.onclick=()=>{let m=b.dataset.mode;if(m==='local')start('local');else show(m==='ai'?'aiSetup':'online')});$$('[data-ai]').forEach(b=>b.onclick=()=>{aiLevel=b.dataset.ai;start('ai')});$$('.back').forEach(b=>b.onclick=()=>show('home'));$('#rulesBtn').onclick=()=>show('rules');$('#homeBtn').onclick=()=>show('home');$('#soundBtn').onclick=()=>{sound=!sound;$('#soundBtn').textContent=sound?'♪':'×';if(sound)ensureAudio()};$('#undoBtn').onclick=()=>{previewMove=null;$('#confirmMove').classList.add('hidden');if(history.length){state=history.pop();render()}};$('#newBtn').onclick=()=>{if(mode==='online'){if(myPlayer===1){state=initial();pushOnline()}}else start(mode)};$('#quitBtn').onclick=()=>{previewMove=null;$('#confirmMove').classList.add('hidden');show('home')};$('#playAgain').onclick=()=>{$('#winner').classList.add('hidden');if(mode==='online'){if(myPlayer===1){state=initial();pushOnline()}}else start(mode)};$('#winnerHome').onclick=()=>{$('#winner').classList.add('hidden');show('home')};
$('#previewToggle').checked=previewMode;$('#previewToggle').onchange=e=>{previewMode=e.target.checked;previewMove=null;$('#confirmMove').classList.add('hidden');render()};
$('#cancelMove').onclick=()=>{previewMove=null;$('#confirmMove').classList.add('hidden');render()};
$('#okMove').onclick=async()=>{if(!previewMove)return;let i=previewMove.start;previewMove=null;$('#confirmMove').classList.add('hidden');await executeMove(i,state.turn)};
// Firebase multijoueur — activé automatiquement dès que firebase-config.js est renseigné.
async function initFirebase(){
 if(db)return;
 if(!firebaseConfig.apiKey||!firebaseConfig.databaseURL)throw new Error('Firebase n’est pas encore configuré dans firebase-config.js.');
 const appMod=await import('https://www.gstatic.com/firebasejs/12.17.1/firebase-app.js');
 const dbMod=await import('https://www.gstatic.com/firebasejs/12.17.1/firebase-database.js');
 const app=appMod.getApps().length?appMod.getApp():appMod.initializeApp(firebaseConfig);
 db={...dbMod,instance:dbMod.getDatabase(app)};
}
function code(){return Math.random().toString(36).slice(2,6).toUpperCase()+Math.floor(10+Math.random()*90)}
async function createRoom(){
 try{
  await unlockAudio();
  $('#onlineError').textContent=''; await initFirebase();
  roomCode=code(); myPlayer=1; lastOnlineMoveNo=-1; roomRef=db.ref(db.instance,'rooms/'+roomCode);
  await db.set(roomRef,{state:initial(),players:{p1:{joined:true},p2:{joined:false}},status:'waiting',createdAt:Date.now()});
  openRoom(); listenRoom();
 }catch(e){$('#onlineError').textContent=e.message}
}
async function joinRoom(){
 try{
  await unlockAudio();
  $('#onlineError').textContent=''; await initFirebase();
  roomCode=$('#roomInput').value.trim().toUpperCase();
  if(!roomCode)throw new Error('Saisissez le code du salon.');
  roomRef=db.ref(db.instance,'rooms/'+roomCode);
  const snap=await db.get(roomRef); if(!snap.exists())throw new Error('Salon introuvable.');
  const d=snap.val(), occupied=d.players?.p2===true||d.players?.p2?.joined===true;
  if(occupied)throw new Error('Ce salon est déjà complet.');
  const p2Ref=db.ref(db.instance,'rooms/'+roomCode+'/players/p2');
  const tx=await db.runTransaction(p2Ref,current=>{
   if(current===true||current?.joined===true)return;
   return {joined:true,joinedAt:Date.now()};
  });
  if(!tx.committed)throw new Error('Ce salon est déjà complet.');
  myPlayer=2; lastOnlineMoveNo=Number(d.state?.moveNo||0); await db.update(roomRef,{status:'ready'}); openRoom(); listenRoom();
 }catch(e){$('#onlineError').textContent=e.message}
}
function openRoom(){$('#roomBox').classList.remove('hidden');$('#roomCode').textContent=roomCode;let u=new URL(location.href);u.searchParams.set('room',roomCode);window.history.replaceState(null,'',u);}
function listenRoom(){
 if(unsubscribe)unsubscribe();
 unsubscribe=db.onValue(roomRef,async snap=>{
  const d=snap.val(); if(!d)return;
  const p2Joined=d.players?.p2===true||d.players?.p2?.joined===true;
  $('#roomStatus').textContent=p2Joined?'Joueur 2 connecté — partie prête !':'En attente du joueur 2…';
  if(!d.state||!p2Joined)return;

  mode='online';
  $('#p1Label').textContent=myPlayer===1?'Vous':'Joueur 1';
  $('#p2Label').textContent=myPlayer===2?'Vous':'Joueur 2';

  const packet=d.lastMove;
  const isNewPacket=packet && Number(packet.moveNo)>lastOnlineMoveNo;
  const isOpponentMove=isNewPacket && Number(packet.actor)!==Number(myPlayer);

  if(isOpponentMove && Array.isArray(packet.events) && !applyingRemoteMove){
   applyingRemoteMove=true;
   await unlockAudio();
   // Start from the board before the opponent's move when possible.
   let first=packet.events[0]?.board;
   if(first){
    state={...d.state,board:[...first],winner:null};
    show('game'); render();
   }
   // Same animation and same audio as on the device that played the move.
   await animate(packet.events);
   state=packet.finalState||d.state;
   lastOnlineMoveNo=Number(packet.moveNo);
   applyingRemoteMove=false;
   show('game'); render(); finishCheck();
   return;
  }

  if(isNewPacket)lastOnlineMoveNo=Number(packet.moveNo);
  if(!applyingRemoteMove){
   state=d.state; show('game'); render(); finishCheck();
  }
 })
}
async function pushOnline(movePacket=null){
 if(!roomRef||!state)return;
 const patch={state};
 if(movePacket)patch.lastMove=movePacket;
 await db.update(roomRef,patch);
}
$('#createRoom').onclick=createRoom;$('#joinRoom').onclick=joinRoom;$('#copyCode').onclick=()=>navigator.clipboard?.writeText(roomCode);$('#shareLink').onclick=async()=>{let u=new URL(location.href);u.searchParams.set('room',roomCode);if(navigator.share)await navigator.share({title:'Igisoro',text:`Rejoins ma partie Igisoro — code ${roomCode}`,url:u.href});else navigator.clipboard?.writeText(u.href)};
const incoming=new URL(location.href).searchParams.get('room');if(incoming){show('online');$('#roomInput').value=incoming.toUpperCase();}

const speedSelect=$('#speedSelect');if(speedSelect){speedSelect.value=animationSpeed;speedSelect.onchange=e=>{animationSpeed=e.target.value;localStorage.setItem('igisoro-speed',animationSpeed)}}animationSpeed=localStorage.getItem('igisoro-speed')||'slow';if(speedSelect)speedSelect.value=animationSpeed;
