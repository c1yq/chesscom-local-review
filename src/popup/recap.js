/* A local PNG of a replayed, finished game. No profile images or web requests. */
window.canDownloadGameRecap = function (payload, game) {
  const normalize = value => String(value).trim().replace('½-½', '1/2-1/2');
  const result = normalize(payload?.result);
  return payload?.isFinished === true && !!game?.moves?.length &&
    ['1-0','0-1','1/2-1/2'].includes(result) && normalize(game.result) === result &&
    (!game.headers?.Result || normalize(game.headers.Result) === result);
};
window.downloadGameRecap = async function (payload) {
  const game = ChessCore.parsePgn(payload.pgn);
  const last = game.moves.at(-1);
  const result = String(payload.result).trim().replace('½-½', '1/2-1/2');
  if (!window.canDownloadGameRecap(payload, game)) throw Error('Game is not finished');
  const white = result === '1-0', black = result === '0-1';
  const draw = !white && !black;
  const { reviewSettings } = await chrome.storage.local.get('reviewSettings');
  const settings = reviewSettings?.nightDarkMode ? reviewSettings : { nightTheme: 'grove' };
  const colors = CLGRNight.palette(settings);
  const map = CLGRNight.pieces(settings);
  const board = new ChessCore.ChessGame(last.fenAfter).board;
  const flip = payload.orientation === 'black';
  const images = {};
  await Promise.all(Object.entries({ ...map, board: CLGRNight.board(settings),
    logo: chrome.runtime.getURL('icons/icon128.png') }).map(async ([key, url]) => {
    const img = new Image();
    img.src = url;
    await img.decode();
    images[key] = img;
  }));
  const c = document.createElement('canvas');
  c.width = 1440;
  c.height = 864;
  const ctx = c.getContext('2d');
  const green = '#ace070', text = '#fbfaf7', muted = '#bebfba';
  function rect(x,y,w,h,r,fill) {
    ctx.beginPath();
    ctx.roundRect(x,y,w,h,r);
    ctx.fillStyle = fill;
    ctx.fill();
  }
  function label(value,x,y,size,weight,fill,width,align = 'left') {
    ctx.fillStyle = fill;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    let str = String(value).replace(/[\x00-\x1f]/g, ' ').slice(0,100);
    ctx.font = weight + ' ' + size + 'px "Segoe UI",Arial,sans-serif';
    while (ctx.measureText(str).width > width && size > 22) {
      ctx.font = weight + ' ' + (--size) + 'px "Segoe UI",Arial,sans-serif';
    }
    if (ctx.measureText(str).width > width) {
      while (str && ctx.measureText(str + '…').width > width) str = str.slice(0,-1);
      str += '…';
    }
    ctx.fillText(str,x,y,width);
  }
  const bg = ctx.createLinearGradient(0,0,1440,864);
  bg.addColorStop(0, '#344336');
  bg.addColorStop(.58, '#242522');
  bg.addColorStop(1, '#1e1e1c');
  rect(0,0,1440,864,0,bg);
  ctx.save();
  rect(48,48,768,768,18,colors.dark);
  ctx.clip();
  ctx.drawImage(images.board,48,48,768,768);
  for (let i=0;i<64;i++) {
    const pos = flip ? 63-i : i;
    const x = 48 + pos%8*96, y = 48 + Math.floor(pos/8)*96;
    if (i === last.fromSq || i === last.toSq) rect(x,y,96,96,0,colors.highlight);
    if (board[i]) ctx.drawImage(images[board[i]],x,y,96,96);
  }
  ctx.restore();
  ctx.drawImage(images.logo,874,64,58,58);
  label('Local Game Review',948,94,32,650,text,426);
  label(white ? 'White won' : black ? 'Black won' : 'Draw',874,223,84,750,green,513);
  const details = [];
  if (last.isCheckmate) details.push('Checkmate');
  if (last.isStalemate) details.push('Stalemate');
  const count = new Set(game.moves.map(m => m.moveNumber)).size;
  details.push(count + (count === 1 ? ' move' : ' moves'));
  const time = /^(\d+)(?:\+(\d+))?$/.exec(game.headers.TimeControl || '');
  if (time && +time[1] > 0) details.push((+time[1]%60 ? time[1]+'s' : +time[1]/60+' min') +
    (+time[2] ? ' + '+time[2]+'s' : ''));
  label(details.join('   ·   '),877,305,31,500,muted,507);
  for (const [i,side] of ['white','black'].entries()) {
    const player = payload.players?.[side];
    const won = i ? black : white;
    const y = 362+i*134;
    rect(874,y,514,120,14,won ? '#3d4935' : '#343532');
    ctx.drawImage(images[i ? 'p' : 'P'],890,y+25,68,68);
    label(player?.username || (i ? game.headers.Black || 'Black' : game.headers.White || 'White'),
      968,y+43,32,650,text,320);
    label([i ? 'Black' : 'White',player?.rating || (i ? game.headers.BlackElo : game.headers.WhiteElo)].filter(Boolean).join('  ·  '),969,y+84,23,500,muted,320);
    label(draw ? '½' : won ? '1' : '0',1343,y+58,47,700,won ? green : text,70,'center');
  }
  label('FINAL MOVE',876,691,21,700,muted,192);
  label(last.moveNumber + (last.color === 'b' ? '... ' : '. ') + last.san,874,755,50,700,text,235);
  const date = game.headers.Date;
  const opening = game.headers.Opening || game.headers.ECO;
  if (opening || (date && !date.includes('?'))) {
    label(opening ? 'OPENING' : 'PLAYED',1385,691,21,700,muted,214,'right');
    label(opening || date,1386,753,32,600,text,284,'right');
  }
  const link = document.createElement('a');
  link.href = c.toDataURL('image/png');
  link.download = 'game-recap-' + ['white','black'].map(side =>
    String(payload.players?.[side]?.username || side).replace(/[^a-z0-9_-]/gi,'').slice(0,32)).join('-vs-') + '.png';
  link.click();
};
