/**
 * The self-contained phone page the remote server hands a paired device.
 *
 * One string, no build step: it is served as-is by `server.ts` and talks to it
 * over the `/ws` socket. Kept apart from the server so the transport and the
 * page can each be read on their own.
 */
export const CLIENT_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
<meta name="theme-color" content="#211f1c" />
<link rel="manifest" href="/manifest.webmanifest" />
<link rel="icon" href="/icon.svg" />
<meta name="mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-status-bar-style" content="black" />
<meta name="apple-mobile-web-app-title" content="DevDeck" />
<title>DevDeck Remote</title>
<link rel="stylesheet" href="/xterm.css" />
<style>
  :root{--bg:#1b1a18;--bg2:#211f1c;--bg3:#141312;--bd:#322e28;--tx:#e4ddcf;--mu:#8f8678;--ac:#b8895c;--moss:#8c9a68;--clay:#c4855d;}
  *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
  html,body{margin:0;height:100%;background:var(--bg);color:var(--tx);font-family:system-ui,sans-serif;font-size:15px}
  /* dvh, not vh: opening the phone keyboard does not shrink the layout
     viewport on iOS Safari or Chrome Android, so a 100vh column never
     re-lays-out and anything the keyboard covers cannot be scrolled back.
     Orca shipped the same bug and had to add a visualViewport handler for it
     (#16930); two units are the whole fix here, and vh stays as the fallback
     for anything that does not know dvh. */
  #app{display:flex;flex-direction:column;height:100vh;height:100dvh}
  header{display:flex;align-items:center;gap:10px;padding:12px 14px;background:var(--bg2);border-bottom:1px solid var(--bd)}
  header .brand{font-weight:600;letter-spacing:1px;color:var(--ac);flex:0 1 auto;min-width:0;max-width:32%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  header button{background:transparent;border:1px solid var(--bd);color:var(--tx);border-radius:8px;padding:6px 12px;font-size:15px}
  #status{margin-left:auto;font-size:12px;color:var(--mu);flex:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #list{flex:1;overflow:auto;padding:10px}
  .proj{font-size:11px;letter-spacing:1px;color:var(--mu);margin:14px 6px 6px}
  .sess{display:flex;align-items:center;gap:10px;padding:14px;border:1px solid var(--bd);border-radius:10px;margin-bottom:8px;background:var(--bg2)}
  .dot{width:9px;height:9px;border-radius:50%;flex:none}
  .dot.shell{background:var(--moss)} .dot.agent{background:var(--clay)}
  .dot.attention{background:var(--ac);box-shadow:0 0 0 3px rgba(184,137,92,.25)}
  .dot.waiting{background:var(--ac);animation:b 2s ease-in-out infinite}
  @keyframes b{0%,100%{box-shadow:0 0 0 0 rgba(184,137,92,.30)}50%{box-shadow:0 0 0 4px rgba(184,137,92,.06)}}
  .dot.idle{opacity:.4} .dot.working{animation:p 1.2s infinite}
  @keyframes p{0%,100%{opacity:.4}50%{opacity:1}}
  .sess .meta{flex:1} .sess .st{font-size:11px;color:var(--mu)}
  .badge{font-size:9px;letter-spacing:1px;color:var(--clay);border:1px solid var(--bd);border-radius:5px;padding:2px 6px}
  .new{color:var(--clay);border-color:var(--clay)!important}
  #term-view{flex:1;display:none;flex-direction:column;min-height:0}
  /* overflow:hidden, because xterm sizes .xterm to rows x cell-height and
     nothing refits it when the decision card appears. On a short viewport
     (a phone in landscape: #term measured 12px tall against a 120px canvas)
     the canvas overflowed and painted 114px of terminal output straight over
     the card's question and raw excerpt, while Approve/Deny stayed tappable -
     you could answer a prompt you could not read. Clipping the terminal is
     the lesser harm; refitting it would resize the HOST pty (see fit()). */
  /* overflow:auto rather than hidden: the phone mirrors the HOST's grid (it
     does not resize the desktop pane), so a wide terminal at a readable zoom
     is wider than the screen - it scrolls sideways instead of being cut off.
     Still clipped to its box, so it never paints over the decision card. */
  #term{flex:1;min-height:0;overflow:auto;-webkit-overflow-scrolling:touch;background:var(--bg3);padding:6px}
  #bar{display:flex;gap:6px;padding:8px;background:var(--bg2);border-top:1px solid var(--bd)}
  #bar input{flex:1;background:var(--bg3);border:1px solid var(--bd);color:var(--tx);border-radius:8px;padding:10px;font-size:15px}
  #bar button,.keys button{background:var(--bg3);border:1px solid var(--bd);color:var(--tx);border-radius:8px;padding:10px 12px}
  .keys{display:flex;gap:6px;padding:0 8px 8px;background:var(--bg2);overflow-x:auto;flex:none}
  .keys{scrollbar-width:none} .keys::-webkit-scrollbar{display:none}
  .keys button{flex:none;font-size:13px;color:var(--mu);min-width:40px;min-height:38px}
  /* A latched modifier is shown in form (outline) as well as colour. */
  .keys button.on,#tools button.on{color:var(--ac);border-color:var(--ac);box-shadow:inset 0 0 0 1px var(--ac)}
  #tools{display:none;gap:4px;flex:none}
  #tools button{padding:5px 9px;font-size:13px}
  header button,#tools button,nav#nav button{min-height:40px;min-width:40px}
  .newrow{display:flex;gap:8px;margin-bottom:8px}
  .newrow .sess{flex:1;margin:0}
  /* Standalone (home-screen) mode draws under the notch and the home bar. */
  header{padding-top:max(12px, env(safe-area-inset-top))}
  #bar{padding-bottom:max(8px, env(safe-area-inset-bottom))}
  .empty{color:var(--mu);text-align:center;padding:40px 20px;line-height:1.6}
  /* flex:1 + min-width:0 + its own overflow, or the five tabs push #status
     off the right edge of every portrait phone: the header's content was a
     fixed 431px against a 320-390px viewport, so the whole PAGE scrolled
     sideways and 'disconnected - retrying' - the one thing that explains a
     tap that did nothing - was never on screen. The tabs scroll inside the
     header now; the brand and the status never move. */
  nav#nav{display:flex;gap:4px;margin-left:8px;flex:1;min-width:0;overflow-x:auto;scrollbar-width:none}
  /* Narrow phones: the tabs get their own row (hidden in the terminal view, so no terminal space is lost). */
  /* Basis 0 on the status: a long one shrinks to an ellipsis instead of wrapping the header or pushing the tools off. */
  @media (max-width:440px){ header{flex-wrap:wrap;row-gap:8px} nav#nav{order:9;flex-basis:100%;margin-left:0} #status{flex:1 1 0;min-width:0;margin-left:0;text-align:right} }
  nav#nav::-webkit-scrollbar{display:none}
  nav#nav button{flex:none;padding:5px 10px;font-size:13px;color:var(--mu);border-color:transparent}
  nav#nav button.active{color:var(--tx);border-color:var(--bd)}
  #http-view,#files-view,#ai-view{flex:1;display:none;flex-direction:column;min-height:0;overflow:auto;padding:12px;gap:8px}
  #http-view .row{display:flex;gap:6px;margin-bottom:8px}
  .crumb{font-size:12px;color:var(--mu);font-family:monospace;padding:2px 4px;word-break:break-all}
  #f-content{min-height:52vh;font-family:monospace;font-size:13px}
  #f-editor{gap:8px}
  #a-prompt{min-height:120px}
  .mention{border:1px solid var(--bd);border-radius:8px;padding:8px;max-height:42vh;overflow:auto;display:flex;flex-direction:column;gap:6px}
  .ghost{background:var(--bg3);border:1px solid var(--bd);color:var(--tx);border-radius:8px;padding:10px 12px;flex:none}
  select,textarea,input.f{background:var(--bg3);border:1px solid var(--bd);color:var(--tx);border-radius:8px;padding:10px;font-size:15px;font-family:inherit}
  input.f,textarea{width:100%}
  textarea{min-height:70px;font-family:monospace;font-size:13px}
  .send-btn{background:var(--ac);color:#14110d;border:none;border-radius:8px;padding:10px 16px;font-weight:600}
  .lbl{font-size:11px;color:var(--mu);margin:8px 0 4px}
  .res{margin-top:10px;background:var(--bg3);border:1px solid var(--bd);border-radius:8px;padding:10px;font-family:monospace;font-size:12px;white-space:pre-wrap;word-break:break-word;overflow:auto}
  .gridtbl{border-collapse:collapse;font-size:12px;font-family:monospace;width:max-content;min-width:100%}
  .gridtbl th,.gridtbl td{border:1px solid var(--bd);padding:4px 8px;text-align:left;white-space:nowrap}
  .gridtbl th{color:var(--ac)}
  .tbl-item{padding:8px 6px;border-bottom:1px solid var(--bd);color:var(--mu);font-size:13px}
  /* The pending-decision card. Sits above the quick keys so the answer is the
     nearest thing to your thumb, and shows the raw screen under the parsed
     question - the question is the string an agent controls. */
  /* flex:none: the answer is never what gets squeezed when the column runs
     short. Before this the quick-keys row was compressed from 45px to 8px on
     a 320px-wide phone. */
  #decision{background:var(--bg2);padding:0 8px;flex:none}
  #decision .card{border:1px solid var(--ac);border-radius:10px;padding:10px;margin:8px 0;background:var(--bg3)}
  #decision .q{font-weight:600;margin-bottom:6px;line-height:1.35}
  #decision .tail{margin:0 0 8px;padding:8px;background:var(--bg);border:1px solid var(--bd);border-radius:8px;color:var(--mu);font-family:monospace;font-size:12px;line-height:1.45;white-space:pre-wrap;word-break:break-word;max-height:30vh;max-height:30dvh;overflow:auto}
  #decision .acts{display:flex;gap:8px}
  #decision .acts button{flex:1;min-height:44px;border-radius:8px;font-size:15px;font-weight:600}
  #decision .acts .approve{background:var(--ac);color:#14110d;border:none}
  #decision .acts .deny{background:var(--bg3);border:1px solid var(--bd);color:var(--tx)}
  #decision .acts button[disabled]{opacity:.45}
  #decision .dnote{margin:0 0 8px;font-size:13px;color:var(--mu);line-height:1.4}
  #decision .dnote.bad{color:var(--clay)}
  .badge.needs{color:var(--ac);border-color:var(--ac)!important}
</style>
</head>
<body>
<div id="app">
  <header>
    <button id="back" style="display:none">‹</button>
    <span class="brand" id="title">DevDeck</span>
    <nav id="nav">
      <button data-v="list" class="active">Sessions</button>
      <button data-v="files">Files</button>
      <button data-v="ai">AI</button>
      <button data-v="http">HTTP</button>
    </nav>
    <span id="status">connecting…</span>
    <span id="tools">
      <button id="zoom-out" title="Smaller text">A−</button>
      <button id="zoom-in" title="Larger text">A+</button>
      <button id="fitbtn" title="Resize this terminal to the phone screen. The desktop size is put back when you leave.">Fit</button>
    </span>
  </header>
  <div id="list"></div>
  <div id="http-view">
    <div class="row">
      <select id="h-method"><option>GET</option><option>POST</option><option>PUT</option><option>PATCH</option><option>DELETE</option></select>
      <input class="f" id="h-url" placeholder="https://api.example.com" />
    </div>
    <div class="lbl">Headers (one per line, Key: Value)</div>
    <textarea id="h-headers"></textarea>
    <div class="lbl">Body</div>
    <textarea id="h-body"></textarea>
    <button class="send-btn" id="h-send">Send</button>
    <div class="res" id="h-res" style="display:none"></div>
  </div>
  <div id="files-view">
    <div class="row" id="f-projrow">
      <select id="f-proj"><option value="">Select project…</option></select>
    </div>
    <div class="crumb" id="f-crumb"></div>
    <div id="f-tree"></div>
    <div id="f-editor" style="display:none">
      <div class="lbl" id="f-name"></div>
      <textarea id="f-content" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off"></textarea>
      <div class="row">
        <button class="send-btn" id="f-save">Save</button>
        <button class="ghost" id="f-close">Close</button>
      </div>
      <div class="res" id="f-status" style="display:none"></div>
    </div>
  </div>
  <div id="ai-view">
    <div class="lbl">Send to agent session</div>
    <select id="a-sess"><option value="">Select an agent session…</option></select>
    <div class="lbl">Prompt</div>
    <textarea id="a-prompt" placeholder="Ask the agent…" autocapitalize="off"></textarea>
    <div class="row">
      <button class="ghost" id="a-mention">@ file</button>
      <button class="send-btn" id="a-send">Send</button>
    </div>
    <div class="mention" id="a-files" style="display:none">
      <input class="f" id="a-filter" placeholder="filter files…" autocapitalize="off" autocomplete="off" autocorrect="off" />
      <div id="a-filelist"></div>
    </div>
    <div class="res" id="a-status" style="display:none"></div>
  </div>
  <div id="term-view">
    <div id="term"></div>
    <div id="decision"></div>
    <div class="keys">
      <button data-mod="ctrl" title="Ctrl - applies to the next key">ctrl</button>
      <button data-mod="alt" title="Alt - applies to the next key">alt</button>
      <button data-k="esc">esc</button>
      <button data-k="tab">⇥</button>
      <button data-k="ctrlc">⌃C</button>
      <button data-k="up">↑</button>
      <button data-k="down">↓</button>
      <button data-k="left">←</button>
      <button data-k="right">→</button>
      <button data-k="enter">⏎</button>
      <button id="paste">paste</button>
      <button data-k="home">home</button>
      <button data-k="end">end</button>
      <button data-k="pgup">pgup</button>
      <button data-k="pgdn">pgdn</button>
      <button data-k="|">|</button>
      <button data-k="~">~</button>
      <button data-k="/">/</button>
      <button data-k="-">-</button>
      <button data-k=":">:</button>
    </div>
    <div id="bar">
      <input type="file" id="file" style="display:none" />
      <button id="attach" title="Attach a screenshot or file">📎</button>
      <input id="inp" placeholder="type, then Send (adds Enter)" autocapitalize="off" autocomplete="off" autocorrect="off" />
      <button id="send">Send</button>
    </div>
  </div>
</div>
<script src="/xterm.js"></script>
<script>
  // The device token now travels as an HttpOnly cookie, set on enrolment and
  // sent automatically on every request - this page never sees it. All that's
  // left to do here is drop a first-time pairing '?token=' from the address
  // bar so it doesn't linger in history or a screenshot.
  if (location.search) history.replaceState(null, '', location.pathname);
  var statusEl = document.getElementById('status');
  var listEl = document.getElementById('list');
  var termView = document.getElementById('term-view');
  var titleEl = document.getElementById('title');
  var backBtn = document.getElementById('back');
  var httpView=document.getElementById('http-view');
  var filesView=document.getElementById('files-view'), aiView=document.getElementById('ai-view');
  var ws, term, attachedId = null, sessions = [], prevStatus = {}, notifyAsked = false;
  var projs=[], froot='', fcur='', fpath='', aFiles=[];
  // The decision currently on screen, whether a tap is in flight, and the last
  // thing the server said about one. 'submitting' is the double-tap guard: a
  // second tap is how the wrong digit reaches a live agent.
  var pendingId=null, submitting=false, dnote='', dnoteBad=false, dnoteTimer=null, submitTimer=null;
  // Terminal sizing. With 'Fit' on (the default) the pty is resized to this
  // screen while the phone is looking at it, and put back when it leaves -
  // a 180-column desktop pane mirrored onto a phone is a 6px font. With Fit
  // off the phone mirrors the host's grid (hostSize) and resizes nothing.
  // zoom is an explicit font size, or 0 for 'as large as fits'. Both persist.
  function pref(k,d){ try{ var v=localStorage.getItem(k); return v==null?d:v; }catch(e){ return d; } }
  function setPref(k,v){ try{ localStorage.setItem(k,String(v)); }catch(e){} }
  var hostSize=null, fitMode=pref('dd.fit','1')==='1', zoom=Number(pref('dd.zoom','0'))||0;
  // Latched modifiers from the key bar; each applies to the next key only.
  var mods={ctrl:false,alt:false};
  // Reconnect bookkeeping, and a new session we asked for and will open once it appears.
  var retryTimer=null, probeTimer=null, awaitNew=null, startTimer=null, starting=false;

  // Ask for OS-notification permission on the first user gesture (browsers
  // require one). Notifications only fire on a secure context (https / Tailscale
  // with TLS); on a plain-http LAN link the title badge + beep still work.
  function ensureNotify(){ if(notifyAsked) return; notifyAsked=true; try{ if('Notification' in window && Notification.permission==='default') Notification.requestPermission(); }catch(e){} }
  document.addEventListener('click', ensureNotify, true);

  function beep(){ try{ var AC=window.AudioContext||window.webkitAudioContext; if(!AC) return; var a=new AC(); var o=a.createOscillator(), g=a.createGain(); o.connect(g); g.connect(a.destination); o.type='sine'; o.frequency.value=660; g.gain.value=0.06; o.start(); setTimeout(function(){ try{o.stop();a.close();}catch(e){} },180); }catch(e){} }

  function updateBadge(){ var n=sessions.filter(function(s){return s.status==='attention';}).length; document.title=(n?('('+n+') '):'')+'DevDeck Remote'; }

  // Alert when an agent needs you and you're not already looking at it.
  function notifyAttention(s){
    if(!document.hidden && attachedId===s.termId) return;
    beep();
    try{ if('Notification' in window && Notification.permission==='granted'){ var n=new Notification(s.tabName+' needs you', {body:(s.projectName||'')+' · '+(s.badge||'agent'), tag:s.termId}); n.onclick=function(){ window.focus(); openTerm(s.termId); n.close(); }; } }catch(e){}
  }

  function showView(v){
    listEl.style.display = v==='list'?'block':'none';
    termView.style.display = v==='term'?'flex':'none';
    httpView.style.display = v==='http'?'flex':'none';
    filesView.style.display = v==='files'?'flex':'none';
    aiView.style.display = v==='ai'?'flex':'none';
    document.getElementById('nav').style.display = v==='term'?'none':'flex';
    backBtn.style.display = v==='term'?'block':'none';
    document.getElementById('tools').style.display = v==='term'?'flex':'none';
    [].forEach.call(document.querySelectorAll('#nav button'),function(b){ b.classList.toggle('active', b.getAttribute('data-v')===v); });
    if(v!=='term'){ attachedId=null; dnote=''; renderDecision(); }
    if(v==='list') titleEl.textContent='DevDeck';
    if(v==='http') titleEl.textContent='HTTP';
    if(v==='files'){ titleEl.textContent='Files'; sendMsg({t:'projects'}); }
    if(v==='ai'){ titleEl.textContent='AI'; fillSessSelect(); }
  }
  [].forEach.call(document.querySelectorAll('#nav button'),function(b){ b.onclick=function(){ showView(b.getAttribute('data-v')); }; });

  function connect(){
    var proto = location.protocol === 'https:' ? 'wss' : 'ws';
    // No token on the URL - the device cookie rides along automatically on
    // this same-origin upgrade request.
    if(retryTimer){ clearTimeout(retryTimer); retryTimer=null; }
    var sock = ws = new WebSocket(proto + '://' + location.host + '/ws');
    ws.onopen = function(){
      statusEl.textContent = 'connected';
      sendMsg({t:'projects'});
      // A new socket is attached to nothing. Without this, the terminal on
      // screen silently stopped updating after every phone sleep or network
      // switch. The server replays the buffer, so start from a clean screen.
      if(attachedId && term){ term.reset(); sendMsg({t:'attach',id:attachedId}); if(fitMode) setTimeout(fitToPhone,60); }
    };
    ws.onclose = function(){
      // A socket we already replaced (see the visibility check) is not news.
      if(ws!==sock) return;
      statusEl.textContent = 'disconnected - retrying';
      // A tap in flight when the socket died has an unknown fate: it may have
      // been written to the pty before the close, or never have arrived.
      if(submitting){ clearSubmit(); setNote('Connection dropped - the answer may not have arrived. Check the terminal.', true); }
      retryTimer=setTimeout(connect, 1500);
    };
    ws.onmessage = function(e){
      var m = JSON.parse(e.data);
      if(m.t === 'sessions'){
        if(probeTimer){ clearTimeout(probeTimer); probeTimer=null; }
        openAwaited(m.sessions);
        m.sessions.forEach(function(s){ if(s.status==='attention' && prevStatus[s.termId]!=='attention') notifyAttention(s); });
        prevStatus={}; m.sessions.forEach(function(s){ prevStatus[s.termId]=s.status; });
        sessions = m.sessions; updateBadge(); if(!attachedId) renderList(); renderDecision();
      }
      else if(m.t === 'choice:res'){
        // Three-valued on purpose. A binary success/failure invites a retry, and
        // a retry is how the wrong digit reaches a live agent - so anything that
        // is not an accepted answer says what happened, in the server's words.
        clearSubmit();
        if(m.outcome === 'accepted') setNote('Answered ✓', false);
        else setNote(m.reason || 'Response unconfirmed - check the terminal before answering again.', true);
      }
      else if(m.t === 'starting' && m.id === attachedId){
        // The tab had no process yet; the desktop is putting it on screen.
        // 'starting' lasts until the first size, however late; the timer only
        // changes what the status says while we wait.
        starting=true; statusEl.textContent='starting on PC…'; clearTimeout(startTimer);
        startTimer=setTimeout(function(){ startTimer=null; if(starting) statusEl.textContent='slow start - is DevDeck open?'; },8000);
      }
      else if(m.t === 'size' && m.id === attachedId && term){ hostSize={cols:m.cols,rows:m.rows}; term.resize(m.cols,m.rows); applyZoom();
        // First size after a late start: the fit sent at open was refused (no
        // pty then), so fit again now that there is one.
        if(starting){ starting=false; clearTimeout(startTimer); startTimer=null; statusEl.textContent='connected'; if(fitMode) setTimeout(fitToPhone,0); } }
      else if(m.t === 'data' && m.id === attachedId && term){ term.write(m.data); }
      else if(m.t === 'exit' && m.id === attachedId && term){ term.write('\\r\\n\\x1b[90m'+(m.notice||'[process exited]')+'\\x1b[0m\\r\\n'); }
      else if(m.t === 'upload:done'){ statusEl.textContent = m.error ? ('upload failed: '+m.error) : ('attached → path inserted'); setTimeout(function(){statusEl.textContent='connected';},2500); }
      else if(m.t === 'http:res'){ renderResult(document.getElementById('h-res'), m.res); }
      else if(m.t === 'projects'){ projs=m.projects||[]; var ps=document.getElementById('f-proj'); var cur=ps.value; ps.innerHTML='<option value="">Select project…</option>'+projs.map(function(p){return '<option value="'+esc(p.path)+'">'+esc(p.name)+'</option>';}).join(''); ps.value=cur; if(!attachedId && listEl.style.display!=='none') renderList(); }
      else if(m.t === 'fs:tree'){ if(m.error){ document.getElementById('f-tree').innerHTML='<div class="empty">'+esc(m.error)+'</div>'; } else { renderTree(m.path, m.entries||[]); } }
      else if(m.t === 'fs:read'){ if(m.error){ fstatus(m.error,true); } else { openEditor(m.path, m.content); } }
      else if(m.t === 'fs:write'){ if(m.error){ fstatus('Save failed: '+m.error,true); } else { fstatus('Saved ✓',false); } }
      else if(m.t === 'fs:files'){ aFiles=m.files||[]; renderMentions(); }
    };
  }
  function sendMsg(o){ if(ws && ws.readyState===1) ws.send(JSON.stringify(o)); }

  // Coming back to the page after the phone slept: a socket that died while
  // the page was frozen can still read as open. Ask for the session list and,
  // if nothing answers, drop it and reconnect now rather than leaving a
  // terminal that looks live and is not.
  document.addEventListener('visibilitychange', function(){
    if(document.hidden) return;
    if(!ws || ws.readyState>1){ connect(); return; }
    if(ws.readyState!==1) return;
    sendMsg({t:'list'});
    if(probeTimer) clearTimeout(probeTimer);
    probeTimer=setTimeout(function(){ probeTimer=null; var old=ws; connect(); try{ old.close(); }catch(e){} }, 4000);
  });

  // Open a session we asked the desktop to start, as soon as it shows up.
  function openAwaited(list){
    if(!awaitNew) return;
    if(Date.now()-awaitNew.at>15000){ awaitNew=null; statusEl.textContent='connected'; return; }
    var hit=list.filter(function(s){ return s.projectId===awaitNew.pid && !awaitNew.known[s.termId]; })[0];
    if(hit){ awaitNew=null; statusEl.textContent='connected'; setTimeout(function(){ openTerm(hit.termId); },0); }
  }

  function renderResult(el, res){
    el.style.display='block';
    if(!res){ el.textContent='(no response)'; return; }
    if(res.ok===false){ el.textContent='Error: '+(res.error||'failed'); return; }
    if(res.columns){
      var cols=res.columns, rows=res.rows||[];
      el.innerHTML='<div style="margin-bottom:6px;color:#8c9a68">'+(res.rowCount!=null?res.rowCount:rows.length)+' rows · '+res.timeMs+' ms</div><div style="overflow:auto"><table class="gridtbl"><thead><tr>'+cols.map(function(c){return '<th>'+esc(c)+'</th>';}).join('')+'</tr></thead><tbody>'+rows.map(function(row){return '<tr>'+cols.map(function(c){var v=row[c];return '<td>'+esc(v==null?'NULL':(typeof v==='object'?JSON.stringify(v):String(v)))+'</td>';}).join('')+'</tr>';}).join('')+'</tbody></table></div>';
    } else {
      el.textContent=(res.status?res.status+' '+(res.statusText||''):'')+' · '+res.timeMs+' ms\\n\\n'+(res.body||'');
    }
  }

  document.getElementById('h-send').onclick=function(){
    var headers={}; document.getElementById('h-headers').value.split('\\n').forEach(function(l){ var i=l.indexOf(':'); if(i>0) headers[l.slice(0,i).trim()]=l.slice(i+1).trim(); });
    var req={ method:document.getElementById('h-method').value, url:document.getElementById('h-url').value.trim(), headers:headers, body:document.getElementById('h-body').value||undefined };
    if(!req.url) return; var r=document.getElementById('h-res'); r.style.display='block'; r.textContent='Sending…'; sendMsg({t:'http',req:req});
  };

  function renderList(){
    var byProj={}; sessions.forEach(function(s){ (byProj[s.projectId]=byProj[s.projectId]||{name:s.projectName,items:[]}).items.push(s); });
    // Every project, not only those with something running - a session can be
    // started from here too.
    projs.forEach(function(p){ if(!byProj[p.id]) byProj[p.id]={name:p.name,items:[]}; });
    var html='';
    var keys=Object.keys(byProj);
    if(!keys.length){ listEl.innerHTML='<div class="empty">No projects yet.<br>Open a project folder in DevDeck on your desktop.</div>'; return; }
    keys.forEach(function(pid){
      var p=byProj[pid];
      html+='<div class="proj">'+esc(p.name).toUpperCase()+'</div>';
      p.items.forEach(function(s){
        var kindClass = s.isAgent ? 'agent' : 'shell';
        var label = s.isAgent ? (s.badge||'AGENT') : 'shell';
        html+='<div class="sess" data-id="'+esc(s.termId)+'"><span class="dot '+kindClass+' '+esc(s.status)+'"></span>'+
          '<div class="meta"><div>'+esc(s.tabName)+'</div><div class="st">'+esc(label)+' · '+esc(s.status)+'</div></div>'+
          (s.pending?'<span class="badge needs">NEEDS YOU</span>':'')+
          (s.isAgent?'<span class="badge">'+esc(s.badge||'')+'</span>':'')+'</div>';
      });
      html+='<div class="newrow"><div class="sess new" data-new="'+esc(pid)+'"><span class="dot agent"></span><div class="meta">+ Agent</div></div>'+
        '<div class="sess new" data-new="'+esc(pid)+'" data-shell="1"><span class="dot shell"></span><div class="meta">+ Shell</div></div></div>';
    });
    listEl.innerHTML=html;
    [].forEach.call(listEl.querySelectorAll('.sess[data-id]'),function(el){ el.onclick=function(){ openTerm(el.getAttribute('data-id')); }; });
    [].forEach.call(listEl.querySelectorAll('.sess[data-new]'),function(el){ el.onclick=function(){
      // One start at a time: a double tap otherwise spawns two sessions.
      if(awaitNew && Date.now()-awaitNew.at<15000) return;
      // Offline: nothing would be sent, so don't arm the guard either.
      if(!ws || ws.readyState!==1){ statusEl.textContent='offline - try again when connected'; return; }
      var pid=el.getAttribute('data-new'), known={};
      sessions.forEach(function(s){ known[s.termId]=1; });
      awaitNew={pid:pid,known:known,at:Date.now()};
      sendMsg({t:'new',projectId:pid,shell:el.getAttribute('data-shell')==='1'});
      statusEl.textContent='starting…';
    }; });
  }

  // What the server said about the last tap. Kept outside the card because the
  // card is gone by the time an accepted answer is worth confirming.
  function setNote(msg, bad, sticky){
    dnote=msg; dnoteBad=!!bad;
    if(dnoteTimer) clearTimeout(dnoteTimer);
    dnoteTimer=null;
    // 'Sending…' is sticky: it has to stay up until the server answers, and
    // the answer can be slower than six seconds on a phone link.
    if(!sticky) dnoteTimer=setTimeout(function(){ dnote=''; renderDecision(); }, 6000);
    renderDecision();
  }

  // A tap that is never answered must not leave the only two answer buttons
  // dead. Before this, a silent server or a socket that dropped mid-tap left
  // 'submitting' true forever: the card stayed on screen, the link came back,
  // and both buttons were greyed out with nothing said - the prompt was
  // unanswerable from the phone until you navigated away and back.
  //
  // Re-enabling is safe, and it is main's once-only rule that makes it safe:
  // consumeDecision refuses a second spend of the same decision id
  // ('Already answered.') and refuses one whose screen has moved ('moved-on'),
  // so a second tap can never put a second keystroke into the agent. What the
  // note has to be honest about is that the first tap's fate is unknown.
  function clearSubmit(){
    if(submitTimer){ clearTimeout(submitTimer); submitTimer=null; }
    submitting=false;
  }
  function armSubmitTimeout(){
    if(submitTimer) clearTimeout(submitTimer);
    submitTimer=setTimeout(function(){
      submitTimer=null;
      if(!submitting) return;
      submitting=false;
      setNote('Response unconfirmed - check the terminal before answering again.', true);
    }, 10000);
  }

  // Keep the raw excerpt showing its NEWEST end. Called on render and again on
  // resize: a rotation re-lays-out the box without re-rendering the card, and a
  // scrollTop set against the old height then sits mid-excerpt.
  function pinTail(){
    var t=document.querySelector('#decision .tail');
    if(t) t.scrollTop=t.scrollHeight;
  }

  // The card for the attached session's pending decision, if it has one.
  //
  // Driven entirely by the session list: the desktop answering a prompt, or the
  // agent moving on, arrives as a broadcast and the card leaves on its own. The
  // page never decides a decision is spent - that is main's to say, and a client
  // that guessed would offer a second tap on a prompt that already fired.
  function renderDecision(){
    var el=document.getElementById('decision');
    if(!el) return;
    var s=attachedId?sessions.filter(function(x){return x.termId===attachedId;})[0]:null;
    var p=(s&&s.pending)?s.pending:null;
    // A new question re-enables the buttons; the old one's in-flight tap is not
    // this question's business.
    if(p && p.id!==pendingId){ pendingId=p.id; submitting=false; }
    if(!p) pendingId=null;
    var html='';
    if(p){
      html+='<div class="card"><div class="q">'+esc(p.question)+'</div>'+
        '<pre class="tail">'+esc(p.tail)+'</pre><div class="acts">';
      p.options.forEach(function(o,i){
        html+='<button class="'+(i===0?'approve':'deny')+'" data-i="'+i+'"'+(submitting?' disabled':'')+'>'+
          (i===0?'✓ ':'✕ ')+esc(o.label)+'</button>';
      });
      html+='</div></div>';
    }
    if(dnote) html+='<div class="dnote'+(dnoteBad?' bad':'')+'">'+esc(dnote)+'</div>';
    el.innerHTML=html;
    // The excerpt is 16 lines in a box that fits about 12, and it opened at the
    // TOP - so the oldest line was on screen and the option lines, including the
    // '(esc)' one that Deny actually sends, were below the fold of an inner
    // scroll box that looks like static text. Show the newest end, which is the
    // part the answer is about.
    pinTail();
    if(!p) return;
    [].forEach.call(el.querySelectorAll('.acts button'),function(b){
      b.onclick=function(){
        if(submitting) return;
        // Read the option BEFORE the re-render below detaches this button.
        var opt=p.options[Number(b.getAttribute('data-i'))];
        // sendMsg is a silent no-op on a closed socket, which on a phone link is
        // the common case rather than the rare one. Saying so beats greying the
        // buttons out over a message that was never sent.
        if(!ws || ws.readyState!==1){ setNote('Not connected - nothing was sent. Check the terminal.', true); return; }
        submitting=true;
        armSubmitTimeout();
        // Sticky, and it renders: a tap with no feedback at all is what makes
        // someone tap again.
        setNote('Sending…', false, true);
        // 'send' is one of main's own recorded tokens, echoed back - never a
        // string this page composed.
        sendMsg({t:'choice',id:attachedId,decisionId:p.id,send:opt.send});
      };
    });
  }

  // Width of one monospace cell at font size fs, measured rather than assumed.
  function cellW(fs){
    var probe=document.createElement('span'); probe.style.cssText='visibility:hidden;position:absolute;font-family:monospace;white-space:pre;font-size:'+fs+'px';
    probe.textContent='WWWWWWWWWW'; document.body.appendChild(probe);
    var w=probe.getBoundingClientRect().width/10; document.body.removeChild(probe); return w;
  }
  // Row height: xterm's own measured cell when it has rendered at this size,
  // else ~1.17x the font (xterm's default lineHeight is 1.0 of font metrics).
  function cellH(fs){
    try{ var d=term&&term._core&&term._core._renderService.dimensions.css.cell; if(d&&d.height&&term.options.fontSize===fs) return d.height; }catch(e){}
    return Math.ceil(fs*1.17);
  }
  function termBox(){ return document.getElementById('term').getBoundingClientRect(); }
  // The font size to draw at: the explicit zoom, or else the largest size
  // (6-14px) at which the host's columns fit across this screen.
  function fontFor(){
    if(zoom) return zoom;
    if(fitMode || !hostSize) return 13;
    var per=cellW(20)/20;
    return Math.max(6,Math.min(14,Math.floor((termBox().width-12)/(hostSize.cols*per))));
  }
  function applyZoom(){ if(!term) return; var fs=fontFor(); if(term.options.fontSize!==fs) term.options.fontSize=fs; }
  // 'Fit' only: ask the host to resize the pty to this screen. The answer comes
  // back as a 'size' message like any other resize, and the server restores
  // the desktop's size when this phone leaves the session.
  function fitToPhone(){
    if(!term || !attachedId) return;
    var fs=zoom||13; term.options.fontSize=fs;
    var box=termBox();
    var cols=Math.max(20,Math.floor((box.width-12)/cellW(fs))), rows=Math.max(8,Math.floor((box.height-12)/cellH(fs)));
    sendMsg({t:'resize',id:attachedId,cols:cols,rows:rows});
  }
  function setFit(on){
    fitMode=on; setPref('dd.fit',on?1:0);
    document.getElementById('fitbtn').classList.toggle('on',on);
    if(!attachedId) return;
    if(on) fitToPhone(); else { sendMsg({t:'unfit',id:attachedId}); applyZoom(); }
  }
  function setZoom(fs){ zoom=Math.max(5,Math.min(24,fs)); setPref('dd.zoom',zoom); if(fitMode) fitToPhone(); else applyZoom(); }
  document.getElementById('fitbtn').classList.toggle('on',fitMode);
  document.getElementById('fitbtn').onclick=function(){ setFit(!fitMode); };
  document.getElementById('zoom-in').onclick=function(){ setZoom(fontFor()+1); };
  document.getElementById('zoom-out').onclick=function(){ setZoom(fontFor()-1); };

  // Apply the latched ctrl/alt to one key, then release them.
  function setMods(c,a){
    mods.ctrl=c; mods.alt=a;
    [].forEach.call(document.querySelectorAll('.keys button[data-mod]'),function(b){ b.classList.toggle('on', !!mods[b.getAttribute('data-mod')]); });
  }
  function applyMods(d){
    if(!mods.ctrl && !mods.alt) return d;
    if(d.length===1){
      if(mods.ctrl){ var c=d.toUpperCase().charCodeAt(0); if(c>=64 && c<=95) d=String.fromCharCode(c-64); else if(d===' ') d='\\u0000'; }
      if(mods.alt) d='\\u001b'+d;
    }
    setMods(false,false);
    return d;
  }

  function openTerm(id){
    var s=sessions.filter(function(x){return x.termId===id;})[0];
    showView('term');
    titleEl.textContent = s ? s.tabName : 'terminal';
    document.getElementById('term').innerHTML='';
    hostSize=null; setMods(false,false);
    term = new Terminal({fontFamily:'monospace',fontSize:zoom||13,cursorBlink:true,scrollback:5000,
      theme:{background:'#141312',foreground:'#e4ddcf',cursor:'#b8895c'}});
    term.open(document.getElementById('term'));
    // Keys typed before the process exists would be dropped by the PC.
    term.onData(function(d){ if(starting){ statusEl.textContent='still starting…'; return; } sendMsg({t:'input',id:id,data:applyMods(d)}); });
    attachedId=id; sendMsg({t:'attach',id:id});
    clearSubmit(); dnote=''; renderDecision();
    if(fitMode) setTimeout(fitToPhone,60);
  }

  backBtn.onclick=function(){ if(attachedId) sendMsg({t:'detach',id:attachedId}); clearTimeout(startTimer); startTimer=null; starting=false; showView('list'); };
  document.getElementById('send').onclick=function(){ var i=document.getElementById('inp'); if(!attachedId) return;
    // Offline: keep the text rather than clearing what was never sent.
    if(!ws || ws.readyState!==1){ statusEl.textContent='not sent - reconnecting…'; return; }
    if(starting){ statusEl.textContent='still starting…'; return; }
    sendMsg({t:'input',id:attachedId,data:i.value+'\\r'}); i.value=''; };
  document.getElementById('attach').onclick=function(){ if(attachedId) document.getElementById('file').click(); };
  document.getElementById('file').onchange=function(e){
    var f=e.target.files[0]; if(!f||!attachedId) return;
    var r=new FileReader();
    r.onload=function(){ var b64=String(r.result).split(',')[1]||''; sendMsg({t:'upload',id:attachedId,name:f.name,data:b64}); statusEl.textContent='uploading '+f.name+'…'; };
    r.readAsDataURL(f); e.target.value='';
  };
  document.getElementById('inp').addEventListener('keydown',function(e){ if(e.key==='Enter'){ document.getElementById('send').click(); }});
  // Named keys -> the bytes a terminal expects. Kept in script, not in the
  // data-k attribute: an escape written into HTML arrives as literal text.
  var KEYS={esc:'\\u001b',tab:'\\t',ctrlc:'\\u0003',up:'\\u001b[A',down:'\\u001b[B',left:'\\u001b[D',right:'\\u001b[C',
    enter:'\\r',home:'\\u001b[H',end:'\\u001b[F',pgup:'\\u001b[5~',pgdn:'\\u001b[6~'};
  [].forEach.call(document.querySelectorAll('.keys button[data-k]'),function(b){ b.onclick=function(){ var k=b.getAttribute('data-k'); if(starting){ statusEl.textContent='still starting…'; return; } if(attachedId) sendMsg({t:'input',id:attachedId,data:applyMods(KEYS.hasOwnProperty(k)?KEYS[k]:k)}); }; });
  [].forEach.call(document.querySelectorAll('.keys button[data-mod]'),function(b){ b.onclick=function(){
    var k=b.getAttribute('data-mod'); setMods(k==='ctrl'?!mods.ctrl:mods.ctrl, k==='alt'?!mods.alt:mods.alt);
    if(term) term.focus();
  }; });
  // Paste through xterm, so bracketed-paste mode is honoured. The clipboard
  // API needs a secure context (https); on plain http, fall back to a prompt
  // the phone's own long-press paste works in.
  document.getElementById('paste').onclick=function(){
    if(!term) return;
    function put(t){ if(t) term.paste(t); }
    if(navigator.clipboard && navigator.clipboard.readText) navigator.clipboard.readText().then(put,function(){ put(prompt('Paste here')); });
    else put(prompt('Paste here'));
  };
  window.addEventListener('resize',function(){ if(attachedId){ if(fitMode) fitToPhone(); else applyZoom(); pinTail(); } });

  // ----- Files (browse + edit + save) -----
  function loadTree(path){ fcur=path; sendMsg({t:'fs:tree',path:path}); }
  function renderTree(path, entries){
    fcur=path;
    var rel=path.slice(froot.length).replace(/^[\\\\/]+/,'');
    document.getElementById('f-crumb').textContent='/'+rel;
    var html = path!==froot ? '<div class="tbl-item" data-up="1">⬑ ..</div>' : '';
    entries.forEach(function(e){ html+='<div class="tbl-item" data-p="'+esc(e.path)+'" data-d="'+(e.isDir?1:0)+'">'+(e.isDir?'📁 ':'📄 ')+esc(e.name)+'</div>'; });
    var tree=document.getElementById('f-tree'); tree.innerHTML=html||'<div class="empty">Empty folder.</div>';
    [].forEach.call(tree.querySelectorAll('.tbl-item'),function(el){ el.onclick=function(){
      if(el.getAttribute('data-up')){ var up=fcur.replace(/[\\\\/][^\\\\/]+[\\\\/]?$/,''); if(up.length<froot.length) up=froot; loadTree(up); return; }
      var p=el.getAttribute('data-p'); if(el.getAttribute('data-d')==='1') loadTree(p); else sendMsg({t:'fs:read',path:p});
    }; });
  }
  function openEditor(path, content){
    fpath=path;
    document.getElementById('f-projrow').style.display='none';
    document.getElementById('f-crumb').style.display='none';
    document.getElementById('f-tree').style.display='none';
    document.getElementById('f-editor').style.display='flex';
    document.getElementById('f-name').textContent=path.split(/[\\\\/]/).pop();
    document.getElementById('f-content').value=content;
    document.getElementById('f-status').style.display='none';
  }
  function closeEditor(){
    fpath='';
    document.getElementById('f-editor').style.display='none';
    document.getElementById('f-projrow').style.display='flex';
    document.getElementById('f-crumb').style.display='block';
    document.getElementById('f-tree').style.display='block';
  }
  function fstatus(msg, err){ var el=document.getElementById('f-status'); el.style.display='block'; el.textContent=msg; el.style.color=err?'var(--clay)':'var(--moss)'; }
  document.getElementById('f-proj').onchange=function(){ froot=this.value; closeEditor(); if(froot) loadTree(froot); else document.getElementById('f-tree').innerHTML=''; };
  document.getElementById('f-save').onclick=function(){ if(!fpath) return; fstatus('Saving…',false); sendMsg({t:'fs:write',path:fpath,content:document.getElementById('f-content').value}); };
  document.getElementById('f-close').onclick=closeEditor;

  // ----- AI (compose a prompt → fire at an agent session) -----
  function fillSessSelect(){
    var sel=document.getElementById('a-sess'), cur=sel.value;
    var ags=sessions.filter(function(s){return s.isAgent;});
    sel.innerHTML='<option value="">Select an agent session…</option>'+ags.map(function(s){return '<option value="'+esc(s.termId)+'">'+esc(s.tabName)+' — '+esc(s.projectName)+'</option>';}).join('');
    if(ags.some(function(s){return s.termId===cur;})) sel.value=cur;
  }
  function renderMentions(){
    var q=(document.getElementById('a-filter').value||'').toLowerCase();
    var list=aFiles.filter(function(f){return !q||f.toLowerCase().indexOf(q)>=0;}).slice(0,100);
    var box=document.getElementById('a-filelist');
    box.innerHTML=list.map(function(f){return '<div class="tbl-item" data-f="'+esc(f)+'">'+esc(f)+'</div>';}).join('')||'<div class="empty">No files.</div>';
    [].forEach.call(box.querySelectorAll('.tbl-item'),function(el){ el.onclick=function(){ var ta=document.getElementById('a-prompt'); ta.value=(ta.value?ta.value.replace(/\\s*$/,'')+' ':'')+'@'+el.getAttribute('data-f')+' '; document.getElementById('a-files').style.display='none'; ta.focus(); }; });
  }
  function aistatus(msg, err){ var el=document.getElementById('a-status'); el.style.display='block'; el.textContent=msg; el.style.color=err?'var(--clay)':'var(--moss)'; }
  document.getElementById('a-send').onclick=function(){ var id=document.getElementById('a-sess').value, p=document.getElementById('a-prompt').value; if(!id){ aistatus('Pick a session first.',true); return; } if(!p.trim()) return; sendMsg({t:'input',id:id,data:p+'\\r'}); aistatus('Sent to session ✓',false); document.getElementById('a-prompt').value=''; };
  document.getElementById('a-mention').onclick=function(){ var id=document.getElementById('a-sess').value; var s=sessions.filter(function(x){return x.termId===id;})[0]; var box=document.getElementById('a-files'); if(!s){ aistatus('Pick a session first.',true); return; } if(box.style.display==='block'){ box.style.display='none'; return; } sendMsg({t:'fs:files',root:s.projectPath}); box.style.display='block'; };
  document.getElementById('a-filter').addEventListener('input', renderMentions);

  function esc(s){ return String(s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }
  connect();
</script>
</body>
</html>`

/** Home-screen install: opens full-screen, like an app, from the phone's launcher. */
export const MANIFEST = JSON.stringify({
    name: "DevDeck Remote",
    short_name: "DevDeck",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#1b1a18",
    theme_color: "#211f1c",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }]
})

/** The launcher icon: a prompt glyph on the page's own colours. */
export const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="96" fill="#211f1c"/><path d="M128 176l96 80-96 80" fill="none" stroke="#b8895c" stroke-width="40" stroke-linecap="round" stroke-linejoin="round"/><path d="M256 352h128" stroke="#e4ddcf" stroke-width="40" stroke-linecap="round"/></svg>`
