/* Run node scripts/build-night-preview.js to create the offline palette preview. */
const fs = require('node:fs');
const path = require('node:path');
const { ChessGame } = require('../src/review/js/chess.js');
const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, 'src', file), 'utf8');
const game = new ChessGame();
const start = game.board.slice();
const line = 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Nb8 d4 Nbd7'.split(' ');
for (const move of line) if (!game.move(move)) throw new Error(move);
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Night board · Local Game Review</title>
<style>
${read('night.css')}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:clamp(16px,4vw,70px);font:15px/1.5 "Segoe UI",system-ui,sans-serif;color:var(--text-primary)}
main{display:grid;grid-template-columns:minmax(0,1fr) 350px;gap:clamp(26px,5vw,72px);max-width:1090px;width:100%;align-items:center}
#board{width:100%;aspect-ratio:1;display:grid;grid-template-columns:repeat(8,1fr);grid-template-rows:repeat(8,1fr);border-radius:12px;box-shadow:0 20px 60px #0005,0 0 0 1px #ffffff20;background-size:cover;overflow:hidden}
#board div{position:relative;min-width:0;min-height:0}
#board img{width:100%;height:100%;image-rendering:auto;display:block}
#board.closeup{grid-template-columns:repeat(4,1fr);grid-template-rows:repeat(4,1fr);background-size:200%}
#board small{position:absolute;font:bold clamp(8px,1vw,12px) "Segoe UI",sans-serif;line-height:1}
.rank{left:4%;top:5%}.file{right:4%;bottom:4%}
aside>small{font-size:11px;text-transform:uppercase;letter-spacing:2px;color:var(--night-accent);font-weight:700}
h1{font-size:clamp(34px,4vw,56px);font-weight:600;letter-spacing:-.05em;line-height:1.04;margin:12px 0}
p{margin:0 0 24px;color:var(--text-secondary)}
#editor{padding:16px 12px 12px;background:var(--bg-panel);border:1px solid var(--border-subtle);border-radius:14px;gap:16px}
.night-preview,.night-foot label{display:none}.night-foot{justify-content:flex-end}
.night-foot:before{content:attr(data-caption);margin-right:auto;color:var(--night-accent);font-weight:650}
.actions{display:flex;gap:10px;margin-top:18px}
.actions button{cursor:pointer;flex:1;background:transparent;color:var(--night-accent);border:1px solid var(--border-subtle);border-radius:8px;font:600 13px "Segoe UI",sans-serif;padding:11px 6px}
.actions button:first-child{flex:1.55;background:var(--night-accent);color:var(--night-ink)}
.actions button:hover{border-color:var(--night-accent);filter:brightness(1.09)}
@media(max-width:820px){main{grid-template-columns:1fr;max-width:530px}aside>small{display:none}h1{font-size:30px;margin:0 0 5px}p{font-size:13px;margin:0 0 12px}body{align-items:start}}
</style></head>
<body><main><div id="board" role="img" aria-label="Sample chess position"></div>
<aside><small>Local Game Review &nbsp; / &nbsp; 2.9.3</small><h1>Night board</h1>
<p>Try a palette and adjust the square brightness. Your extension settings stay unchanged.</p>
<input hidden id="toggle" type="checkbox" checked><div class="night-editor" id="editor"></div>
<div class="actions"><button id="position">Starting position</button><button id="flip">Flip board</button><button id="zoom" aria-pressed="false">Close-up</button></div></aside></main>
<script>${read('night.js')}</script><script>${read('night-editor.js')}</script>
<script>
const positions=${JSON.stringify([start,game.board])};
const board=document.querySelector('#board');
let flipped=false,position=1,closeup=false;
function render(s){
 const p=CLGRNight.apply(document.documentElement,s), urls=CLGRNight.pieces(s);
 document.querySelector('.night-foot').dataset.caption=p.name;
 board.style.backgroundImage='url("'+CLGRNight.board(s)+'")';
 board.replaceChildren();
 board.classList.toggle('closeup',closeup);
 board.setAttribute('aria-label',closeup?'Close-up of both piece sets':'Sample chess position');
 if(closeup){
  const pieces='rnqkpbnpPBNPRNQK';
  for(const piece of flipped?[...pieces].reverse():pieces){
   const box=document.createElement('div'), img=new Image();
   img.src=urls[piece];img.alt=piece;box.append(img);board.append(box);
  }
  return;
 }
 for(let i=0;i<64;i++){
  const index=flipped?63-i:i, piece=positions[position][index], box=document.createElement('div');
  if(position && [1,11].includes(index))box.style.backgroundColor=p.highlight;
  box.style.color=(i%8+Math.floor(i/8))%2?p.coordDark:p.coordLight;
  if(piece){const img=new Image();img.src=urls[piece];img.alt=piece;box.append(img)}
  if(i%8===0)box.insertAdjacentHTML('beforeend','<small class="rank">'+(8-Math.floor(index/8))+'</small>');
  if(i>=56)box.insertAdjacentHTML('beforeend','<small class="file">'+'abcdefgh'[index%8]+'</small>');
  board.append(box);
 }
}
const editor=createNightEditor(document.querySelector('#editor'),document.querySelector('#toggle'),{nightDarkMode:true},render);
document.querySelector('#flip').onclick=()=>{flipped=!flipped;render(editor.read())};
function setZoom(value){
 closeup=value;
 const zoom=document.querySelector('#zoom');
 zoom.setAttribute('aria-pressed',String(value));
 zoom.textContent=value?'Full board':'Close-up';
}
document.querySelector('#zoom').onclick=()=>{setZoom(!closeup);render(editor.read())};
document.querySelector('#position').onclick=(e)=>{setZoom(false);position=1-position;e.target.textContent=position?'Starting position':'Ruy Lopez';render(editor.read())};
render(editor.read());
</script></body></html>`;
fs.writeFileSync(path.join(root, 'night-board-preview-v2.9.3.html'), html);
