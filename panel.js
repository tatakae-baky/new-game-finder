const BASE='https://nfapi.noobfeed.com',SITE='https://www.noobfeed.com';
const $=id=>document.getElementById(id);
const DEF={year:'cur',when:'released',sort:'new',cov:'all',score:'any',adult:false,q:'',depth:'2025-01-01',ignore:'hardware'};
const LABEL={uncovered:'Uncovered',claimed:'Pending',thin:'Thin',covered:'Covered'};
let S={...DEF},games=[],posts=[],meta={},cov=new Map(),rows=[],limit=150,busy=false;
const open=new Set();
const save=()=>chrome.storage.local.set({S});
// Release dates are stored at 18:00Z = midnight Bangladesh time, so add 6h.
const bd=iso=>new Date(Date.parse(iso)+6*36e5).toISOString().slice(0,10);
const today=bd(new Date().toISOString()),cy=+today.slice(0,4);
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const plain=s=>String(s).toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'').replace(/[^a-z0-9]+/g,' ').trim();
const norm=s=>' '+plain(s)+' ';
const keys=new Map(); // search key per game id, so typing stays fast
const keyOf=g=>{let k=keys.get(g.id);if(k===undefined)keys.set(g.id,k=plain(g.t));return k};
const num=n=>Number(n||0).toLocaleString('en-US');
const prettyDate=d=>d?new Date(d+'T00:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}):'';
const ago=t=>{
  if(!t)return'never';
  const m=Math.round((Date.now()-t)/6e4);
  if(m<1)return'just now';
  if(m<60)return`${m}m ago`;
  const h=Math.round(m/60);
  if(h<24)return`${h}h ago`;
  return`${Math.round(h/24)}d ago`;
};
// Compact age of a stored Dhaka day: today, 5d, 3mo, 1y. Empty for a missing date.
const rel=d=>{
  if(!d)return'';
  const n=Math.round((Date.parse(today)-Date.parse(d))/864e5);
  return n<=0?'today':n===1?'1d':n<30?`${n}d`:n<365?`${Math.round(n/30)}mo`:`${Math.round(n/365)}y`;
};
const ic=(name,cls='')=>`<svg class="icon${cls?' '+cls:''}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
const status=(t,bad)=>{
  const e=$('status');
  e.textContent=t;
  e.className='status'+(bad?' bad':'')+(busy&&!bad?' busy':'');
};
const fmt=g=>!g.d?'TBA':g.y?g.d.slice(0,4)+' (year only)':prettyDate(g.d);
const isReleased=g=>!!g.d&&(g.y?+g.d.slice(0,4)<cy:g.d<=today);
const isUpcoming=g=>!!g.d&&!isReleased(g);
const yearOk=d=>{const y=+d.slice(0,4);return S.year==='cur'?y===cy:S.year==='two'?y>=cy-1&&y<=cy:S.year==='all'?true:y===+S.year};
const hasScore=g=>g.sc!=null&&g.sc!==''&&Number.isFinite(+g.sc);
const scoreOk=g=>S.score==='any'||(hasScore(g)&&(S.score==='rated'||+g.sc>=+S.score));

class ApiError extends Error{constructor(m,status){super(m);this.status=status}}
async function getJson(path,{tries=3,ms=30000}={}){
  for(let i=0;;i++){
    const ac=new AbortController(),t=setTimeout(()=>ac.abort(),ms);
    try{
      const r=await fetch(BASE+path,{credentials:'include',headers:{Accept:'application/json'},signal:ac.signal});
      if(!r.ok)throw new ApiError(`HTTP ${r.status} on ${path}`,r.status);
      const txt=await r.text();
      try{return JSON.parse(txt)}
      catch{throw new ApiError('The server sent a web page instead of data (your session may have expired)',401)}
    }catch(e){
      if(e.name==='AbortError')e=new ApiError(`Timed out after ${ms/1000}s on ${path}`,0);
      if(i>=tries-1||[401,403,404,422].includes(e.status))throw e;
      await new Promise(r=>setTimeout(r,500*(i+1)));
    }finally{clearTimeout(t)}
  }
}
const day=s=>!s?null:s.length===10?s:bd(s);
// cd = the day the game record was added in the NoobFeed backend. The API sends created_at on most
// rows; when it is absent the auto-increment id still holds insertion order (see byListed below).
const mapGame=g=>({id:g.id,t:g.title,s:g.slug,d:day(g.release_date),y:!!g.is_year,a:!!g.is_adult,sc:g.score??null,cd:day(g.created_at||g.inserted_at||g.listed_at||g.added_at)});
function setGames(list){games=list;keys.clear()}
async function syncGames(){
  status('Fetching games…');
  const raw=await getJson('/get-game',{tries:2,ms:120000}),arr=Array.isArray(raw)?raw:raw.data;
  setGames(arr.map(mapGame));
  meta.gt=Date.now();await chrome.storage.local.set({games,meta});
}
async function syncNewGames(){ // newest pages of /game-index until we reach games we already have
  status('Checking for new games…');
  const known=new Set(games.map(g=>g.id)),fresh=[];
  for(let n=1;n<=30;n++){
    const items=(await getJson(`/game-index?page=${n}`)).data||[];
    fresh.push(...items.filter(g=>!known.has(g.id)).map(mapGame));
    if(!items.length||items.some(g=>known.has(g.id)))break;
  }
  if(fresh.length){setGames([...fresh,...games]);await chrome.storage.local.set({games,meta})}
}
const cp=p=>({id:p.id,g:p.game_id,t:p.title,s:p.slug,d:p.published_at||(p.created_at||'').slice(0,10),c:p.categories?.slug||'',u:p.subscriber?.username||'',ok:!!(p.status&&p.is_visible)});
const PS=50; // posts per request when the API allows it (100 made single requests too slow)
const coveredFrom=()=>meta.hd||posts.reduce((m,p)=>p.d&&p.d<m?p.d:m,'9999'); // older caches have no marker: use their oldest post
const isoDay=ms=>new Date(ms).toISOString().slice(0,10);
async function syncPosts(needFull){
  const was=coveredFrom(); // how far back the cache was complete before this crawl
  // find out whether the API accepts a bigger page size (fewer requests)
  let pk=meta.pk,first;
  if(pk===undefined){
    pk='';first=await getJson('/blog-index?page=1');
    let failed=false;
    for(const k of ['per_page','limit','perPage','size']){
      try{const j=await getJson(`/blog-index?page=1&${k}=${PS}`,{tries:1,ms:20000});
        if((j.data||[]).length>first.data.length){pk=k;first=j;break}}
      catch(e){if(!(e.status>=400&&e.status<500))failed=true} // 4xx = unsupported; other errors = retry next sync
    }
    if(!failed)meta.pk=pk;
  }else first=await getJson('/blog-index?page=1'+(pk?`&${pk}=${PS}`:''));
  const pages=Math.ceil(first.total/first.data.length);
  // quick syncs reach back 45 days, or to a week before the last sync if that is older
  const since=isoDay(Math.min(Date.parse(today)-45*864e5,(meta.pt||Date.now())-7*864e5));
  const cutoff=needFull?S.depth:(since>S.depth?since:S.depth);
  const map=new Map(posts.map(p=>[p.id,p])),seen=new Set();
  const take=items=>{for(const p of items){seen.add(p.id);map.set(p.id,cp(p))}
    return items.length>0&&items.every(p=>(p.published_at||p.created_at||'').slice(0,10)<cutoff)};
  const size=first.data.length;
  const rs=meta.rs&&meta.rs.pk===pk&&meta.rs.size===size&&meta.rs.cutoff===cutoff?meta.rs:null; // unfinished crawl to continue
  let stop=take(first.data),n=rs?Math.max(2,rs.next):2,done=n-1;
  try{
    while(!stop&&n<=pages){
      status(`Fetching posts… page ${n}/${pages}`+(rs?' (resuming)':''));
      const batch=[];while(batch.length<3&&n<=pages)batch.push(n++);
      const res=await Promise.all(batch.map(k=>getJson(`/blog-index?page=${k}`+(pk?`&${pk}=${PS}`:''),{tries:2,ms:90000})));
      for(const r of res){stop=take(r.data||[]);done++}
    }
  }catch(e){
    // keep everything fetched so far; the next Sync continues from here instead of starting over
    posts=[...map.values()];meta.rs={pk,size,cutoff,next:done+1};
    await chrome.storage.local.set({posts,meta});
    e.saved=true;throw e;
  }
  if(!rs){ // posts deleted on the site: only safe to prune after a complete crawl from the top
    const safe=isoDay(Date.parse(cutoff)+7*864e5);
    for(const [id,p] of map)if(p.d>=safe&&!seen.has(id))map.delete(id);
  }
  delete meta.rs;
  posts=[...map.values()];meta.pt=Date.now();
  if(needFull)meta.hd=was<cutoff?was:cutoff; // deepest date we have fully synced
  await chrome.storage.local.set({posts,meta});
}
function setSyncing(on){
  const b=$('sync');
  b.classList.toggle('is-syncing',on);
  b.disabled=on;
  const l=b.querySelector('.sync-label');
  if(l)l.textContent=on?'Syncing':'Sync';
  const full=$('full');
  if(full)full.disabled=on;
  const clear=$('clear');
  if(clear)clear.disabled=on;
}
async function sync({full=false}={}){
  if(busy)return;
  busy=true;setSyncing(true);status('Syncing…');
  if(!games.length)renderLoading();
  try{
    // Coming from a build without listing dates: pull the game list once so cd fills in, then stop.
    const needCd=!meta.cd&&!games.some(g=>g.cd);
    if(full||!games.length||needCd||Date.now()-(meta.gt||0)>864e5)await syncGames();
    else await syncNewGames();
    if(needCd){meta.cd=1;await chrome.storage.local.set({meta})}
    fillYears();
    const needFull=full||!posts.length||S.depth<coveredFrom();
    await syncPosts(needFull);
    busy=false;rebuild();render();
  }catch(e){
    busy=false;
    const auth=e.status===401||e.status===403;
    const msg=auth?'Log in at nfapi.noobfeed.com, then press Sync again.':`Sync stopped: ${e.message}. ${e.saved?'Progress is saved, so ':''}press Sync to ${e.saved?'continue':'try again'}.`;
    status(msg,true);
    if(games.length){rebuild();render();status(msg,true)}
    else renderEmptyState('error');
  }finally{
    busy=false;setSyncing(false);fillYears();
  }
}
function rebuild(){
  const ign=new Set(S.ignore.split(',').map(s=>s.trim().toLowerCase()).filter(Boolean));
  const use=posts.filter(p=>!ign.has(p.c.toLowerCase())),by=new Map(),maybe=new Map();
  for(const p of use){if(!by.has(p.g))by.set(p.g,[]);by.get(p.g).push({p,m:'id'})}
  // Possible matches: a post title that contains a recent game's name. They are shown but never counted.
  const cand=[];
  for(const g of games){
    if(!g.d||g.d<'2024-01-01')continue;
    const k=norm(g.t),core=k.trim();
    if(core.length<(core.includes(' ')?6:8))continue; // too generic to match safely
    cand.push([g,k]);
  }
  for(const p of use){
    const t=norm(p.t);let best=0,hits=[];
    for(const [g,k] of cand){ // the longest matching name wins, so "Resident Evil" loses to "Resident Evil Requiem"
      if(!t.includes(k))continue;
      if(k.length>best){best=k.length;hits=[g]}else if(k.length===best)hits.push(g);
    }
    for(const g of hits){if(g.id===p.g)continue;if(!maybe.has(g.id))maybe.set(g.id,[]);maybe.get(g.id).push({p,m:'title'})}
  }
  const byDate=(a,b)=>b.p.d<a.p.d?-1:b.p.d>a.p.d?1:0;
  cov=new Map();
  for(const g of games){
    const list=(by.get(g.id)||[]).slice().sort(byDate),possible=(maybe.get(g.id)||[]).sort(byDate);
    const n=list.filter(x=>x.p.ok).length,pend=list.length-n;
    const guides=list.filter(x=>/guide/i.test(x.p.c)),pubGuide=guides.find(x=>x.p.ok);
    cov.set(g.id,{posts:list,possible,n,guide:guides.length>0,gd:pubGuide?pubGuide.p.d:null,
      st:n>=2?'covered':n===1?'thin':pend?'claimed':'uncovered'});
  }
  const cats={};posts.forEach(p=>cats[p.c||'(none)']=(cats[p.c||'(none)']||0)+1);
  const entries=Object.entries(cats).sort((a,b)=>b[1]-a[1]),top=entries.slice(0,24);
  $('cats').innerHTML=top.length
    ?top.map(([k,v])=>`<span class="cat" title="${esc(k)}">${esc(k||'none')}<b>${v}</b></span>`).join('')+(entries.length>24?`<span class="cat">+${entries.length-24} more</span>`:'')
    :'<span class="hint">No categories yet</span>';
}
function showEmpty({icon,title,text,action,label}){
  const e=$('empty');
  e.classList.toggle('is-error',icon==='alert');
  e.querySelector('.empty-icon use').setAttribute('href','#i-'+icon);
  e.querySelector('.empty-title').textContent=title;
  e.querySelector('.empty-text').textContent=text;
  const b=$('empty-action');
  b.hidden=!action;
  if(action){b.textContent=label;b.dataset.action=action}
}
function renderEmptyState(mode,hiddenByScore=0){
  $('list').hidden=true;
  $('list-head').hidden=true;
  $('more').hidden=true;
  $('summary').textContent='';
  $('empty').hidden=false;
  if(mode==='error'){
    showEmpty({icon:'alert',title:'Could not load games',text:'Check that you are logged in at nfapi.noobfeed.com, then try again.',action:'sync',label:'Retry sync'});
  }else if(!games.length){
    showEmpty({icon:'refresh',title:'No games yet',text:'Sync to pull the latest games and coverage from NoobFeed.',action:'sync',label:'Sync now'});
  }else if(S.score!=='any'&&hiddenByScore>0){
    showEmpty({icon:'search',title:'No games match',text:`${num(hiddenByScore)} ${hiddenByScore===1?'game is':'games are'} hidden by the score filter. Loosen it or reset filters.`,action:'reset',label:'Reset filters'});
  }else{
    showEmpty({icon:'search',title:'No games match',text:'Try a different search or loosen the filters.',action:'reset',label:'Reset filters'});
  }
}
function renderLoading(){
  $('list').hidden=false;
  $('list-head').hidden=true;
  $('empty').hidden=true;
  $('more').hidden=true;
  $('summary').textContent='';
  $('list').innerHTML=Array.from({length:6},()=>`<li class="game-row skeleton-row" aria-hidden="true"><div class="row-inner"><span class="skeleton skeleton-title"></span><span class="skeleton skeleton-meta"></span><span class="skeleton skeleton-badge"></span><span class="skeleton skeleton-action"></span></div></li>`).join('');
}
function postItem(x){
  const href=`${SITE}/${x.p.c?encodeURIComponent(x.p.c)+'/':''}${encodeURIComponent(x.p.s)}`;
  const meta=[prettyDate(x.p.d),x.p.u?esc(x.p.u):'',x.p.c?esc(x.p.c):''].filter(Boolean);
  return `<li><a class="post-link" href="${href}" target="_blank" rel="noopener noreferrer">
    <span class="post-main">
      <span class="post-title">${esc(x.p.t)}</span>
      <span class="post-meta">${meta.map((m,i)=>`${i?'<span class="sep">·</span>':''}<span>${m}</span>`).join('')}${x.p.ok?'':'<span class="post-tag pending">Pending</span>'}${x.m==='title'?'<span class="post-tag match">Title match</span>':''}</span>
    </span>
    ${ic('external')}
  </a></li>`;
}
function renderPosts(c){
  const sec=(title,list)=>`<div class="posts-head"><span>${title}</span><span>${num(list.length)}</span></div><ul>${list.map(postItem).join('')}</ul>`;
  return `<div class="posts">${c.posts.length?sec('Coverage posts',c.posts):'<div class="posts-empty">No coverage posts yet.</div>'}${c.possible.length?sec('Possible matches (title only, not counted)',c.possible):''}</div>`;
}
function render(){
  const q=plain(S.q);
  let hiddenByScore=0;
  rows=games.filter(g=>{
    if(q&&!keyOf(g).includes(q))return false;
    if(S.adult&&g.a)return false;
    if(!q){
      if(S.year!=='all'&&(!g.d||!yearOk(g.d)))return false;
      if(S.when==='released'&&!isReleased(g))return false;
      if(S.when==='upcoming'&&!isUpcoming(g))return false;
    }
    const c=cov.get(g.id);
    if(c){
      if(S.cov==='unc'&&c.st!=='uncovered')return false;
      if(S.cov==='need'&&c.st!=='uncovered'&&c.st!=='thin')return false;
      if(S.cov==='noguide'&&c.guide)return false;
    }
    if(!scoreOk(g)){hiddenByScore++;return false}
    return true;
  });
  // Highest score puts unrated games last and breaks ties by newest release, then title.
  const byScore=(a,b)=>{
    const ar=hasScore(a),br=hasScore(b);
    if(ar!==br)return ar?-1:1;
    return (ar?+b.sc-+a.sc:0)||(b.d||'').localeCompare(a.d||'')||a.t.localeCompare(b.t);
  };
  const byNew=(a,b)=>(b.d||'').localeCompare(a.d||'')||byScore(a,b);
  // Backend listing order: created_at when both rows have it, else the auto-increment id.
  const byListed=(a,b)=>a.cd&&b.cd?b.cd.localeCompare(a.cd)||(+b.id||0)-(+a.id||0):(+b.id||0)-(+a.id||0);
  // Recently guided first; games with no published guide get -1 and land at the bottom.
  const guideTs=g=>{const d=cov.get(g.id)?.gd;return d?Date.parse(d):-1};
  const byGuide=(a,b)=>guideTs(b)-guideTs(a)||byNew(a,b);
  const cmp=S.sort==='score'?byScore
    :S.sort==='old'?(a,b)=>(a.d||'9999').localeCompare(b.d||'9999')||byScore(a,b)
    :S.sort==='listed'?byListed
    :S.sort==='guides'?byGuide
    :byNew;
  rows.sort(cmp);
  const scoreWrap=$('score').closest('.select-inline');
  if(scoreWrap)scoreWrap.classList.toggle('is-active',S.score!=='any');

  const list=$('list');
  list.innerHTML=rows.slice(0,limit).map(g=>{
    const c=cov.get(g.id)||{st:'uncovered',n:0,posts:[],possible:[]};
    const isOpen=open.has(g.id),count=c.posts.length;
    const badgeTitle=`${LABEL[c.st]}${count?' · '+count+' coverage post'+(count===1?'':'s'):''}`;
    // While sorting by listing/guide recency, show the date that produced the position.
    const gAge=S.sort==='guides'&&c.gd?rel(c.gd):'';
    const lAge=S.sort==='listed'&&g.cd?rel(g.cd):'';
    return `<li class="game-row${isOpen?' is-open':''}" data-id="${g.id}">
      <div class="row-inner">
        <div class="game-title" title="${esc(g.t)}">${esc(g.t)}</div>
        <div class="game-meta"><span class="game-date">${fmt(g)}</span>${g.sc!=null?`<span class="meta-dot" aria-hidden="true">·</span><span class="game-score" title="Score">${esc(g.sc)}</span>`:''}</div>
        <div class="game-badges"><span class="badge ${c.st}" title="${esc(badgeTitle)}">${LABEL[c.st]}${count?`<span class="badge-count">${num(count)}</span>`:''}</span>${c.guide?`<span class="badge guide" title="${c.gd?`Newest guide ${esc(prettyDate(c.gd))}`:'A guide post exists'}">Guide${gAge?`<span class="badge-count">${gAge}</span>`:''}</span>`:''}${c.possible.length?`<span class="badge possible" title="${c.possible.length} post${c.possible.length===1?'':'s'} mention this title but are not linked to this game. Not counted as coverage.">Possible<span class="badge-count">${num(c.possible.length)}</span></span>`:''}${lAge?`<span class="badge listed" title="Listed on NoobFeed ${esc(prettyDate(g.cd))}">Listed<span class="badge-count">${lAge}</span></span>`:''}</div>
        <div class="game-actions">
          <button class="btn btn-xs copy" type="button" data-t="${esc(g.t)}" aria-label="Copy game title">
            <span class="copy-label">Copy</span>
          </button>
          <button class="row-toggle" type="button" aria-label="${isOpen?'Hide':'Show'} coverage posts for ${esc(g.t)}" aria-expanded="${isOpen}">
            ${ic('chevron-right')}
          </button>
        </div>
      </div>
      ${isOpen?renderPosts(c):''}
    </li>`;
  }).join('');

  const hasRows=rows.length>0;
  list.hidden=!hasRows;
  $('list-head').hidden=!hasRows;
  $('empty').hidden=hasRows;
  if(!hasRows)renderEmptyState(undefined,hiddenByScore);

  const more=$('more');
  more.hidden=rows.length<=limit;
  if(!more.hidden)$('more-count').textContent=`${num(rows.length-limit)} remaining`;

  const unc=rows.filter(g=>cov.get(g.id)?.st==='uncovered').length;
  const oldest=posts.reduce((m,p)=>p.d&&p.d<m?p.d:m,'9999');
  if(hasRows){
    const early=!q&&S.year!=='cur'&&rows.some(g=>g.d&&(oldest==='9999'||g.d<oldest));
    let notice='';
    if(early){
      notice=oldest==='9999'
        ?`<span class="notice">${ic('alert')}<span>No post history is synced yet, so coverage may be inaccurate. Raise the history depth in Settings and re-sync.</span></span>`
        :`<span class="notice">${ic('alert')}<span>Some games predate the synced post history (${prettyDate(oldest)}), so they may wrongly show as uncovered. Raise the history depth in Settings.</span></span>`;
    }
    const scorePart=S.score!=='any'?`<span class="summary-sep">·</span><span class="summary-hidden">${num(hiddenByScore)} hidden by score</span>`:'';
    $('summary').innerHTML=`<strong>${num(rows.length)}</strong> ${rows.length===1?'game':'games'}<span class="summary-sep">·</span><span class="summary-unc">${num(unc)} uncovered</span>${scorePart}${notice}`;
  }
  const oldestLabel=oldest==='9999'?'—':prettyDate(oldest);
  const postPart=posts.length?`${num(posts.length)} posts since ${oldestLabel}`:'no posts synced';
  status(`${num(games.length)} games · ${postPart} · synced\u00a0${ago(meta.pt)}`);
}
function fillYears(){
  const ys=[...new Set(games.filter(g=>g.d).map(g=>+g.d.slice(0,4)))].filter(y=>y>=2015&&y!==cy).sort((a,b)=>b-a);
  $('year').innerHTML=`<option value="cur">${cy}</option><option value="two">${cy-1}–${cy}</option><option value="all">All years</option>`+ys.map(y=>`<option>${y}</option>`).join('');
  $('year').value=S.year;
  if(!$('year').value){S.year='cur';$('year').value='cur'}
}
function updateSettingsMeta(){
  const o=$('depth').selectedOptions[0];
  $('settings-meta').textContent=o?o.textContent.replace(' (slow)',''):'';
}
function syncSearchClear(){$('clear-q').hidden=!$('q').value}
function copyTitle(btn){
  const label=btn.querySelector('.copy-label');
  navigator.clipboard.writeText(btn.dataset.t).then(()=>{
    btn.classList.add('copied');
    if(label)label.textContent='Copied';
    btn.setAttribute('aria-label','Copied game title');
    clearTimeout(btn._copyTimer);
    btn._copyTimer=setTimeout(()=>{
      btn.classList.remove('copied');
      if(label)label.textContent='Copy';
      btn.setAttribute('aria-label','Copy game title');
    },1200);
  }).catch(()=>status('Could not copy to clipboard',true));
}
function toggleRow(id,restoreFocus=false){
  open.has(id)?open.delete(id):open.add(id);
  render();
  if(!restoreFocus)return;
  const row=document.querySelector(`.game-row[data-id="${id}"]`);
  const btn=row&&row.querySelector('.row-toggle');
  if(btn)btn.focus({preventScroll:true});
}
function resetFilters(){
  S={...S,q:DEF.q,year:DEF.year,when:DEF.when,sort:DEF.sort,cov:DEF.cov,score:DEF.score,adult:DEF.adult};
  for(const k of ['q','year','when','sort','cov','score'])$(k).value=S[k];
  $('adult').checked=false;
  limit=150;save();syncSearchClear();render();$('q').focus();
}
function bind(){
  for(const k of ['q','year','when','sort','cov','score','adult']){
    const el=$(k),box=el.type==='checkbox';
    el.addEventListener('input',()=>{
      S[k]=box?el.checked:el.value;
      if(k==='when'&&(S.sort==='new'||S.sort==='old')){S.sort=S.when==='upcoming'?'old':'new';$('sort').value=S.sort}
      if(k==='q')syncSearchClear();
      limit=150;save();render();
    });
  }
  $('depth').onchange=()=>{S.depth=$('depth').value;save();updateSettingsMeta();if(S.depth<coveredFrom())sync()}; // going further back re-syncs automatically
  $('ignore').onchange=()=>{S.ignore=$('ignore').value;save();rebuild();render()};
  $('sync').onclick=()=>sync();
  $('full').onclick=()=>sync({full:true});
  $('clear').onclick=async()=>{
    await chrome.storage.local.remove(['games','posts','meta']);
    setGames([]);posts=[];meta={};open.clear();rebuild();render();
    status('Cache cleared. Sync to reload games and posts.');
  };
  $('more').onclick=()=>{limit+=150;render()};
  $('clear-q').onclick=()=>{$('q').value='';S.q='';save();syncSearchClear();render();$('q').focus()};
  $('empty-action').onclick=()=>{
    if($('empty-action').dataset.action==='sync'){sync();return}
    resetFilters();
  };
  $('list').onclick=e=>{
    const copy=e.target.closest('.copy');
    if(copy){copyTitle(copy);return}
    if(e.target.closest('a')||e.target.closest('.posts'))return;
    const row=e.target.closest('.game-row');
    if(!row||!row.dataset.id)return;
    toggleRow(+row.dataset.id,e.detail===0);
  };
}
(async()=>{
  const d=await chrome.storage.local.get(['S','games','posts','meta']);
  S={...DEF,...d.S};
  if(S.scored&&!d.S?.score)S.score='rated';
  delete S.scored;
  games=d.games||[];posts=d.posts||[];meta=d.meta||{};
  fillYears();
  for(const k of ['q','when','sort','cov','score','depth','ignore'])$(k).value=S[k];
  // A stored value from an older build may not exist in this select any more: fall back to the default.
  for(const k of ['when','sort','cov','score'])if(!$(k).value)$(k).value=S[k]=DEF[k];
  $('adult').checked=S.adult;
  syncSearchClear();updateSettingsMeta();
  bind();rebuild();
  if(games.length)render();else renderLoading();
  if(!games.length||!posts.length||Date.now()-(meta.pt||0)>5*6e4){await sync();fillYears()}
})();
