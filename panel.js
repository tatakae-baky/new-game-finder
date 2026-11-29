const BASE='https://nfapi.noobfeed.com',SITE='https://www.noobfeed.com';
const $=id=>document.getElementById(id);
const DEF={year:'cur',when:'released',sort:'new',cov:'all',scored:false,adult:false,q:'',depth:'2025-01-01',ignore:'hardware'};
const LABEL={uncovered:'Uncovered',claimed:'Pending',thin:'Thin',covered:'Covered'};
let S={...DEF},games=[],posts=[],meta={},cov=new Map(),rows=[],limit=150,busy=false;
const open=new Set();
const save=()=>chrome.storage.local.set({S});
// Release dates are stored at 18:00Z = midnight Bangladesh time, so add 6h.
const bd=iso=>new Date(Date.parse(iso)+6*36e5).toISOString().slice(0,10);
const today=bd(new Date().toISOString()),cy=+today.slice(0,4);
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const norm=s=>' '+String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,' ').trim()+' ';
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
const ic=(name,cls='')=>`<svg class="icon${cls?' '+cls:''}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
const status=(t,bad)=>{
  const e=$('status');
  e.textContent=t;
  e.className='status'+(bad?' bad':'')+(busy&&!bad?' busy':'');
};
const fmt=g=>!g.d?'TBA':g.y?g.d.slice(0,4)+' (year only)':prettyDate(g.d);
const yearOk=d=>{const y=+d.slice(0,4);return S.year==='cur'?y===cy:S.year==='two'?y>=cy-1&&y<=cy:S.year==='all'?true:y===+S.year};

async function getJson(path,tries=3){
  for(let i=0;;i++){
    try{
      const r=await fetch(BASE+path,{credentials:'include',headers:{Accept:'application/json'}});
      if(!r.ok)throw new Error(r.status+' on '+path);
      return await r.json();
    }catch(e){if(i>=tries-1)throw e;await new Promise(r=>setTimeout(r,500*(i+1)))}
  }
}
async function syncGames(){
  status('Fetching games…');
  const raw=await getJson('/get-game'),arr=Array.isArray(raw)?raw:raw.data;
  games=arr.map(g=>({id:g.id,t:g.title,s:g.slug,d:g.release_date?bd(g.release_date):null,y:!!g.is_year,a:!!g.is_adult,sc:g.score}));
  meta.gt=Date.now();await chrome.storage.local.set({games,meta});
}
const cp=p=>({id:p.id,g:p.game_id,t:p.title,s:p.slug,d:p.published_at||(p.created_at||'').slice(0,10),c:p.categories?.slug||'',u:p.subscriber?.username||'',ok:!!(p.status&&p.is_visible)});
async function syncPosts(full){
  // find out whether the API accepts a bigger page size (fewer requests)
  let pk=meta.pk,first;
  if(pk===undefined){
    pk='';first=await getJson('/blog-index?page=1');
    for(const k of ['per_page','limit','perPage','size']){
      try{const j=await getJson(`/blog-index?page=1&${k}=100`,1);
        if((j.data||[]).length>first.data.length){pk=k;first=j;break}}catch(e){}
    }
    meta.pk=pk;
  }else first=await getJson('/blog-index?page=1'+(pk?`&${pk}=100`:''));
  const size=first.data.length,pages=Math.ceil(first.total/size);
  const back=new Date(Date.parse(today)-45*864e5).toISOString().slice(0,10);
  const cutoff=(full||!posts.length)?S.depth:(back>S.depth?back:S.depth);
  const map=new Map(posts.map(p=>[p.id,p]));
  const take=items=>{for(const p of items)map.set(p.id,cp(p));
    return items.length>0&&items.every(p=>(p.published_at||p.created_at||'').slice(0,10)<cutoff)};
  let stop=take(first.data),n=2;
  while(!stop&&n<=pages){
    status(`Fetching posts… page ${n}/${pages}`);
    const batch=[];while(batch.length<5&&n<=pages)batch.push(n++);
    const res=await Promise.all(batch.map(k=>getJson(`/blog-index?page=${k}`+(pk?`&${pk}=100`:''))));
    for(const r of res)stop=take(r.data||[]);
  }
  posts=[...map.values()];meta.pt=Date.now();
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
async function sync({full=false,forceGames=false}={}){
  if(busy)return;
  busy=true;setSyncing(true);status('Syncing…');
  if(!games.length)renderLoading();
  try{
    if(full||forceGames||!games.length||Date.now()-(meta.gt||0)>36e5)await syncGames();
    await syncPosts(full);
    busy=false;rebuild();render();
  }catch(e){
    busy=false;
    const msg='Sync failed: '+e.message+'. Make sure you are logged in at nfapi.noobfeed.com.';
    status(msg,true);
    if(games.length){rebuild();render();status(msg,true)}
    else renderEmptyState('error');
  }finally{
    busy=false;setSyncing(false);
  }
}
function rebuild(){
  const ign=new Set(S.ignore.split(',').map(s=>s.trim().toLowerCase()).filter(Boolean));
  const use=posts.filter(p=>!ign.has(p.c.toLowerCase())),by=new Map();
  for(const p of use){if(!by.has(p.g))by.set(p.g,[]);by.get(p.g).push({p,m:'id'})}
  const np=use.map(p=>norm(p.t));
  cov=new Map();
  for(const g of games){
    const list=(by.get(g.id)||[]).slice();
    if(g.d&&g.d>='2024-01-01'){ // fallback: post title contains the game's name
      const k=norm(g.t);
      if(k.length>=8)use.forEach((p,i)=>{if(p.g!==g.id&&np[i].includes(k))list.push({p,m:'title'})});
    }
    list.sort((a,b)=>b.p.d<a.p.d?-1:1);
    const n=list.filter(x=>x.p.ok).length,pend=list.length-n;
    cov.set(g.id,{posts:list,n,guide:list.some(x=>/guide/i.test(x.p.c)),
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
function renderEmptyState(mode){
  $('list').hidden=true;
  $('list-head').hidden=true;
  $('more').hidden=true;
  $('summary').textContent='';
  $('empty').hidden=false;
  if(mode==='error'){
    showEmpty({icon:'alert',title:'Could not load games',text:'Check that you are logged in at nfapi.noobfeed.com, then try again.',action:'sync',label:'Retry sync'});
  }else if(!games.length){
    showEmpty({icon:'refresh',title:'No games yet',text:'Sync to pull the latest games and coverage from NoobFeed.',action:'sync',label:'Sync now'});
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
function renderPosts(c){
  if(!c.posts.length)return'<div class="posts"><div class="posts-empty">No coverage posts yet.</div></div>';
  return `<div class="posts">
    <div class="posts-head"><span>Coverage posts</span><span>${num(c.posts.length)}</span></div>
    <ul>${c.posts.map(x=>{
      const href=`${SITE}/${x.p.c?esc(x.p.c)+'/':''}${esc(x.p.s)}`;
      const meta=[prettyDate(x.p.d),x.p.u?esc(x.p.u):'',x.p.c?esc(x.p.c):''].filter(Boolean);
      return `<li><a class="post-link" href="${href}" target="_blank" rel="noopener noreferrer">
        <span class="post-main">
          <span class="post-title">${esc(x.p.t)}</span>
          <span class="post-meta">${meta.map((m,i)=>`${i?'<span class="sep">·</span>':''}<span>${m}</span>`).join('')}${x.p.ok?'':'<span class="post-tag pending">Pending</span>'}${x.m==='title'?'<span class="post-tag match">Title match</span>':''}</span>
        </span>
        ${ic('external')}
      </a></li>`;
    }).join('')}</ul>
  </div>`;
}
function render(){
  const q=S.q.trim().toLowerCase();
  rows=games.filter(g=>{
    if(q&&!g.t.toLowerCase().includes(q))return false;
    if(S.adult&&g.a)return false;
    if(S.scored&&g.sc==null)return false;
    if(!q){
      if(S.year!=='all'&&(!g.d||!yearOk(g.d)))return false;
      if(S.when==='released'&&!(g.d&&g.d<=today))return false;
      if(S.when==='upcoming'&&!(g.d&&g.d>today))return false;
    }
    const c=cov.get(g.id);if(!c)return true;
    if(S.cov==='unc'&&c.st!=='uncovered')return false;
    if(S.cov==='need'&&c.st!=='uncovered'&&c.st!=='thin')return false;
    if(S.cov==='noguide'&&c.guide)return false;
    return true;
  });
  const ts=(a,b)=>(b.sc??-1)-(a.sc??-1)||a.t.localeCompare(b.t);
  rows.sort(S.sort==='score'?ts:S.sort==='old'?(a,b)=>(a.d||'9999').localeCompare(b.d||'9999')||ts(a,b):(a,b)=>(b.d||'').localeCompare(a.d||'')||ts(a,b));

  const list=$('list');
  list.innerHTML=rows.slice(0,limit).map(g=>{
    const c=cov.get(g.id)||{st:'uncovered',n:0,posts:[]};
    const isOpen=open.has(g.id),count=c.posts.length;
    const badgeTitle=`${LABEL[c.st]}${count?' · '+count+' coverage post'+(count===1?'':'s'):''}`;
    return `<li class="game-row${isOpen?' is-open':''}" data-id="${g.id}">
      <div class="row-inner">
        <div class="game-title" title="${esc(g.t)}">${esc(g.t)}</div>
        <div class="game-meta"><span class="game-date">${fmt(g)}</span>${g.sc!=null?`<span class="meta-dot" aria-hidden="true">·</span><span class="game-score" title="Score">${esc(g.sc)}</span>`:''}</div>
        <div class="game-badges"><span class="badge ${c.st}" title="${esc(badgeTitle)}">${LABEL[c.st]}${count?`<span class="badge-count">${num(count)}</span>`:''}</span>${c.guide?'<span class="badge guide" title="A guide post exists">Guide</span>':''}</div>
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
  if(!hasRows)renderEmptyState();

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
    $('summary').innerHTML=`<strong>${num(rows.length)}</strong> ${rows.length===1?'game':'games'}<span class="summary-sep">·</span><span class="summary-unc">${num(unc)} uncovered</span>${notice}`;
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
  S={...S,q:DEF.q,year:DEF.year,when:DEF.when,sort:DEF.sort,cov:DEF.cov,scored:DEF.scored,adult:DEF.adult};
  for(const k of ['q','year','when','sort','cov'])$(k).value=S[k];
  $('scored').checked=false;$('adult').checked=false;
  limit=150;save();syncSearchClear();render();$('q').focus();
}
function bind(){
  for(const k of ['q','year','when','sort','cov','scored','adult']){
    const el=$(k),box=el.type==='checkbox';
    el.addEventListener('input',()=>{
      S[k]=box?el.checked:el.value;
      if(k==='when'){S.sort=S.when==='upcoming'?'old':'new';$('sort').value=S.sort}
      if(k==='q')syncSearchClear();
      limit=150;save();render();
    });
  }
  $('depth').onchange=()=>{S.depth=$('depth').value;save();updateSettingsMeta()};
  $('ignore').onchange=()=>{S.ignore=$('ignore').value;save();rebuild();render()};
  $('sync').onclick=()=>sync({forceGames:true});
  $('full').onclick=()=>sync({full:true});
  $('clear').onclick=async()=>{
    await chrome.storage.local.remove(['games','posts','meta']);
    games=[];posts=[];meta={};open.clear();rebuild();render();
    status('Cache cleared. Sync to reload games and posts.');
  };
  $('more').onclick=()=>{limit+=150;render()};
  $('clear-q').onclick=()=>{$('q').value='';S.q='';save();syncSearchClear();render();$('q').focus()};
  $('empty-action').onclick=()=>{
    if($('empty-action').dataset.action==='sync'){sync({forceGames:true});return}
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
  S={...DEF,...d.S};games=d.games||[];posts=d.posts||[];meta=d.meta||{};
  fillYears();
  for(const k of ['q','when','sort','cov','depth','ignore'])$(k).value=S[k];
  $('scored').checked=S.scored;$('adult').checked=S.adult;
  syncSearchClear();updateSettingsMeta();
  bind();rebuild();
  if(games.length)render();else renderLoading();
  if(!games.length||!posts.length||Date.now()-(meta.pt||0)>5*6e4){await sync();fillYears()}
})();
