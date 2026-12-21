'use strict';

/*
 * The screen-side script of every TimeTinker widget, as a string inlined into the rendered page.
 * ES5 ONLY (old Tizen and webOS engines): no const/let, arrow functions, template literals, classes,
 * Promise or fetch. Everything from the server is drawn with textContent.
 *
 * Model
 *   sources   one per display code (memories may show several campaigns). Each keeps its own state:
 *             'init' (never answered) | 'ok' | 'revoked' (authoritative denial) and, separately,
 *             whether its last request failed transiently. A source holds ONE bounded page of
 *             entries (the server pages by cursor), never the whole campaign.
 *   requests  every response is classified:
 *               ok         200 with a v:1 body
 *               denied     401, 403, 404, 410: the server said no (code rotated or revoked, campaign
 *                          or workspace deleted, plugin disabled, screen outside the fence). The
 *                          source's content is DROPPED at once, including a card on screen.
 *               transient  anything else (no network, timeout, 5xx, 429, unreadable body): keep what
 *                          we have, mark offline, try again.
 *             A per-source sequence number drops a response older than one already applied, so a
 *             slow stale answer can never undo a newer decision.
 *   view      a state key derived from the sources and the server-computed campaign phase; the page
 *             is redrawn when the key changes. Card swaps run behind a generation counter, so a
 *             delayed fade callback cannot put back content that has since been withdrawn.
 *   rotation  through the current page; at its end, the next page (cursor) is fetched; after the
 *             last page, back to the first (and, for memories, on to the next campaign). Every
 *             eligible entry is shown once per cycle, whatever the total.
 *   clock     server_now from each answer gives the offset between this screen's clock and the
 *             server's; countdowns use the server's time.
 */
const CLIENT = `(function(){
var D=document;
var fallbackUrl=D.getElementById('submitFallback');
var main=D.getElementById('main'),foot=D.getElementById('foot'),ttl=D.getElementById('ttl'),qrBox=D.getElementById('qr'),pq=D.getElementById('pq'),pst=D.getElementById('pst'),pcl=D.getElementById('pcl');
var ROT=TT.kind==='reveal'||TT.kind==='then_now'||TT.kind==='memories';
var codes=[TT.code].concat(TT.more||[]);
var srcs=[];var i;
for(i=0;i<codes.length;i++)srcs.push({code:codes[i],seq:0,applied:0,items:[],after:null,next:null,total:0,state:'init',offline:false,feed:null,lastOk:0});
var offset=0,gen=0,viewKey='',card=null,rot={src:0,idx:0,busy:false},qi=0,everOk=false;
if(TT.still){D.body.className+=' still';}
function now(){return new Date().getTime()+offset;}
function el(tag,cls,text){var e=D.createElement(tag);if(cls)e.className=cls;if(text!==undefined&&text!==null)e.appendChild(D.createTextNode(String(text)));return e;}
function clear(n){while(n&&n.firstChild)n.removeChild(n.firstChild);}
function fmtDate(ms){try{return new Date(ms).toLocaleDateString(undefined,{year:'numeric',month:'long',day:'numeric',timeZone:TT.tz});}catch(e){return new Date(ms).toDateString();}}
function origin(){if(TT.origin)return TT.origin;try{var o=location.origin;if(o&&/^https?:/.test(o))return o;}catch(e){}return '';}
function camp(){return (srcs[0].feed&&srcs[0].feed.campaign)||TT.campaign;}
function phase(){var c=camp();var p=c.phase||'sealed';
 if(p==='collecting'&&c.closes_at&&now()>=c.closes_at)p='sealed';
 if((p==='collecting'||p==='sealed'||p==='scheduled'||p==='before'||p==='draft')&&c.reveal_at&&now()>=c.reveal_at)p='opening';
 return p;}
function allRevoked(){for(var j=0;j<srcs.length;j++)if(srcs[j].state!=='revoked')return false;return true;}
function anyOffline(){for(var j=0;j<srcs.length;j++)if(srcs[j].offline&&srcs[j].state!=='revoked')return true;return false;}
function totalItems(){var n=0;for(var j=0;j<srcs.length;j++)if(srcs[j].state==='ok')n+=Math.max(srcs[j].total,srcs[j].items.length);return n;}
function itemsOf(f){if(TT.kind==='then_now')return f.then_now||[];if(TT.kind==='leaderboard')return f.leaderboard||[];return f.revealed?(f.entries||[]):[];}
function classify(x){if(x.status===200){try{var b=JSON.parse(x.responseText);if(b&&b.v===1)return ['ok',b];}catch(e){}return ['transient',null];}
 if(x.status===401||x.status===403||x.status===404||x.status===410)return ['denied',null];return ['transient',null];}
function request(s,after,cb){var o=origin();var my=++s.seq;
 function finish(kind,body){if(my<=s.applied)return;s.applied=my;cb(kind,body);}
 if(!o){finish('transient',null);return;}
 var x;try{x=new XMLHttpRequest();x.open('GET',o+'/api/plugin-kiosk/timetinker/display?kind='+encodeURIComponent(TT.kind)+'&limit='+TT.pageSize+(after?'&after='+encodeURIComponent(after):'')+'&k='+encodeURIComponent(s.code)+'&_='+my);x.timeout=TT.timeoutMs;}catch(e){finish('transient',null);return;}
 x.onreadystatechange=function(){if(x.readyState!==4)return;var r=classify(x);finish(r[0],r[1]);};
 try{x.send();}catch(e){finish('transient',null);}}
function drop(s,idx){s.state='revoked';s.items=[];s.feed=idx===0?null:s.feed;s.total=0;s.after=null;s.next=null;s.offline=false;
 if(idx===0)srcs[0].feed=null;
 if(card&&card.src===idx){gen++;card=null;clear(main);}}
function apply(s,idx,kind,body){
 if(kind==='denied'){drop(s,idx);return;}
 if(kind==='transient'){s.offline=true;return;}
 s.state='ok';s.offline=false;s.feed=body;s.lastOk=new Date().getTime();everOk=true;
 if(idx===0){var off=body.server_now-new Date().getTime();offset=Math.abs(off)>1500?off:0;}
 s.items=itemsOf(body);s.next=body.page?body.page.next:null;s.total=body.page?body.page.total:s.items.length;
 if(!s.items.length&&s.after){s.after=null;setTimeout(function(){poll(s,idx);},0);}
 if(card&&card.src===idx){var still=false;for(var j=0;j<s.items.length;j++)if(s.items[j].id===card.id){still=true;break;}
  if(!still){gen++;card=null;clear(main);}}}
function poll(s,idx,done){request(s,s.after,function(kind,body){apply(s,idx,kind,body);if(done)done();update();});}
function pollAll(){for(var j=0;j<srcs.length;j++)poll(srcs[j],j);
 var c=camp(),ms=TT.pollMs;if(allRevoked())ms=TT.pollMs*2;else if(c&&c.reveal_at&&c.phase!=='revealed'&&c.phase!=='archived'&&c.reveal_at-now()<120000)ms=Math.min(TT.pollMs,5000);
 setTimeout(pollAll,ms);}
function setFoot(){if(!foot)return;clear(foot);if(anyOffline()&&everOk)foot.appendChild(el('span','',TT.s.offline));}
function fit(n){if(!n||!n.style)return;var size=0,k=0;try{size=parseFloat(window.getComputedStyle(n).fontSize)||0;}catch(e){return;}
 while(size>8&&n.scrollHeight>n.clientHeight+2&&k<16){size=Math.max(8,size*0.9);n.style.fontSize=size+'px';k++;}}
function fitAll(root){if(!root||!root.getElementsByClassName)return;var t=root.getElementsByClassName('txt');for(var j=0;j<t.length;j++)fit(t[j]);}
function msg(big,small){var c=el('div','card state');c.appendChild(el('div','big',big));if(small)c.appendChild(el('div','muted small',small));return c;}
function countdownNode(){var c=camp();var box=el('div','card state');
 if(!c||!c.reveal_at){box.appendChild(el('div','big',TT.s.noDate));return box;}
 var ms=c.reveal_at-now();if(ms<0)ms=0;var s=Math.floor(ms/1000);
 var row=el('div','cd');var units=[[Math.floor(s/86400),TT.s.days],[pad(Math.floor(s%86400/3600)),TT.s.hours],[pad(Math.floor(s%3600/60)),TT.s.minutes]];if(TT.showSeconds)units.push([pad(s%60),TT.s.seconds]);
 for(var j=0;j<units.length;j++){var b=el('div');b.appendChild(el('b','',units[j][0]));b.appendChild(el('span','',units[j][1]));row.appendChild(b);}
 box.appendChild(row);box.appendChild(el('div','muted small cdate',TT.s.revealOn+' '+fmtDate(c.reveal_at)));return box;}
function pad(n){return n<10?'0'+n:''+n;}
function stateKey(){if(allRevoked())return 'revoked';var p=phase();
 if(TT.kind==='countdown'){if(p==='revealed'||p==='archived')return 'cd:revealed';if(p==='opening')return 'cd:opening';return 'cd:counting';}
 if(TT.kind==='participate'){return 'pt:'+(p==='collecting'?'open':p==='before'||p==='draft'?'before':'closed');}
 if(TT.kind==='leaderboard'){if(p!=='revealed'&&p!=='archived')return 'lb:sealed:'+p;return srcs[0].items.length?'lb:rows':'lb:empty';}
 if(p==='revealed'||p==='archived'||TT.kind==='memories'){
  if(!everOk)return srcs[0].offline?'rot:offline':'rot:waiting';
  return totalItems()>0?'rot:entries':'rot:empty';}
 if(p==='opening')return 'rot:opening';
 return 'rot:sealed';}
function drawState(key){gen++;card=null;clear(main);
 if(key==='revoked'){if(fallbackUrl)fallbackUrl.hidden=true;main.appendChild(msg(TT.s.unavailable));if(qrBox)qrBox.style.display='none';if(D.getElementById('scanPrompt'))D.getElementById('scanPrompt').hidden=true;if(pq)pq.textContent=TT.s.unavailable;if(pst)pst.textContent='';if(pcl)pcl.textContent='';return;}
 if(qrBox)qrBox.style.display='';
 if(key==='cd:revealed'){main.appendChild(msg(TT.s.opened,camp().reveal_at?fmtDate(camp().reveal_at):''));return;}
 if(key==='cd:opening'||key==='rot:opening'){main.appendChild(msg(TT.s.opening));return;}
 if(key==='cd:counting'||key==='rot:sealed'){if(key==='rot:sealed')main.appendChild(el('div','q',TT.s.sealedUntil));main.appendChild(countdownNode());return;}
 if(key==='rot:empty'){main.appendChild(msg(TT.kind==='then_now'?TT.s.noOutcomes:TT.kind==='memories'?TT.s.noMemories:TT.s.noEntries,TT.kind==='reveal'?TT.s.noEntriesHelp:''));return;}
 if(key==='rot:waiting'){main.appendChild(msg(TT.s.loading));return;}
 if(key==='rot:offline'){main.appendChild(msg(TT.s.offlineEmpty));return;}
 if(key.indexOf('lb:sealed')===0){main.appendChild(msg(TT.s.sealedUntil));return;}
 if(key==='lb:empty'){main.appendChild(msg(TT.s.noVotes));return;}
 if(key==='lb:rows'){drawLeaderboard();return;}
 if(key==='rot:entries'){nextCard();return;}}
function drawLeaderboard(){clear(main);var rows=srcs[0].items;var max=0,j;for(j=0;j<rows.length;j++)if(rows[j].score>max)max=rows[j].score;
 var ul=el('ul','lb');for(j=0;j<rows.length&&j<TT.rows;j++){var r=rows[j];var li=el('li');li.appendChild(el('span','r','#'+r.rank));
 li.appendChild(el('span','t',r.prediction+(r.by?' \\u2014 '+r.by:'')));var bar=el('span','bar');bar.style.width=Math.max(1,Math.round(24*r.score/(max||1)))+'vmin';li.appendChild(bar);
 li.appendChild(el('span','small',r.votes.correct+' '+TT.s.correct));ul.appendChild(li);}
 main.appendChild(ul);main.appendChild(el('div','muted small',TT.s.showOfHands));}
function cardFor(e){var c=el('div','card');
 if(TT.kind==='then_now'){c.appendChild(el('div','q',e.question));var cols=el('div','cols');var a=el('div');a.appendChild(el('div','lbl',TT.s.then+' \\u00b7 '+fmtDate(e.predicted_at)));a.appendChild(el('div','txt',e.prediction));if(e.by)a.appendChild(el('div','by','\\u2014 '+e.by));
  var b=el('div');b.appendChild(el('div','lbl',TT.s.now));b.appendChild(el('div','txt',e.outcome));if(e.verdict)b.appendChild(el('div','by',TT.s.verdict+': '+(TT.s['v_'+e.verdict]||e.verdict)));
  cols.appendChild(a);cols.appendChild(b);c.appendChild(cols);return c;}
 c.appendChild(el('div','q',e.question||''));c.appendChild(el('div','txt',e.text));
 var by=[];if(e.by)by.push('\\u2014 '+e.by);if(e.from)by.push(e.from);if(e.at)by.push(fmtDate(e.at));if(by.length)c.appendChild(el('div','by',by.join(' \\u00b7 ')));return c;}
function show(item,srcIdx){var node=cardFor(item);var my=++gen;var prev=main.firstChild;
 function put(){if(my!==gen)return;clear(main);main.appendChild(node);card={src:srcIdx,id:item.id};fitAll(node);}
 if(prev&&!TT.still&&prev.className.indexOf('state')<0){prev.className+=' out';setTimeout(put,600);}else put();}
function nextCard(){if(stateKey()!=='rot:entries')return;var guard=srcs.length*2+2;
 while(guard-->0){var s=srcs[rot.src];
  if(s.state==='ok'&&rot.idx<s.items.length){var it=s.items[rot.idx];if(TT.kind==='memories'&&s.feed)it={id:it.id,question:it.question,text:it.text,by:it.by,at:it.at,from:s.feed.campaign.name};show(it,rot.src);rot.idx++;return;}
  if(s.state==='ok'&&s.items.length&&!rot.busy){var wrap=!s.next;s.after=s.next;rot.idx=0;var at=rot.src;if(wrap&&srcs.length>1)rot.src=(rot.src+1)%srcs.length;
   if(!(wrap&&s.total<=s.items.length&&srcs.length===1)){rot.busy=true;poll(s,at,function(){rot.busy=false;});return;}
   continue;}
  rot.src=(rot.src+1)%srcs.length;rot.idx=0;}}
function update(){var key=stateKey();if(key!==viewKey){viewKey=key;drawState(key);}
 else if(key==='lb:rows')drawLeaderboard();
 else if(key==='rot:entries'&&!card)nextCard();
 if(TT.kind==='participate')drawParticipate();
 if(ttl&&!TT.titleFixed){var c=camp();if(c&&c.name)ttl.textContent=c.name;}
 setFoot();}
function drawParticipate(){if(viewKey==='revoked')return;var f=srcs[0].feed;var qs=(f&&f.questions)||TT.questions||[];
 if(pq)pq.textContent=qs.length?qs[qi%qs.length].text:'';
 if(pst){var n=f&&f.stats?f.stats.entries:null;pst.textContent=TT.showStats&&n!==null?(n+' '+(n===1&&TT.s.taken1?TT.s.taken1:TT.s.taken)):'';}
 if(pcl){var p=phase();pcl.textContent=p==='collecting'?'':(p==='before'||p==='draft'?TT.s.notOpen:TT.s.closed);}
 var open=phase()==='collecting'||phase()==='before';
 if(fallbackUrl)fallbackUrl.hidden=!open;
 var label=D.getElementById('scanPrompt');if(label)label.hidden=!open||!qrBox;
 if(qrBox)qrBox.style.display=open?'':'none';}
setInterval(function(){if(viewKey==='cd:counting'||viewKey==='rot:sealed'){var k=stateKey();if(k!==viewKey){update();return;}var m=main.firstChild;var cd=countdownNode();if(m&&viewKey==='rot:sealed'){clear(main);main.appendChild(el('div','q',TT.s.sealedUntil));main.appendChild(cd);}else{clear(main);main.appendChild(cd);}}
 else if(viewKey==='cd:opening'||viewKey==='rot:opening'){update();}},1000);
if(TT.kind==='participate'){
 setInterval(function(){qi++;drawParticipate();},TT.intervalMs);
 setInterval(function(){if(viewKey!==stateKey())update();},1000);
}
if(ROT)setInterval(function(){if(viewKey==='rot:entries')nextCard();},TT.intervalMs);
window.__tt={srcs:srcs,state:function(){return viewKey;},card:function(){return card;}};
update();pollAll();
})();`;

module.exports = { CLIENT };
