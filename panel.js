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
const status=(t,bad)=>{const e=$('status');e.textContent=t;e.className='status'+(bad?' bad':'')};
const fmt=g=>!g.d?'TBA':g.y?g.d.slice(0,4)+' (year only)':new Date(g.d+'T00:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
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
async function sync({full=false,forceGames=false}={}){
  if(busy)return;busy=true;$('sync').disabled=$('full').disabled=true;
  try{
    if(full||forceGames||!games.length||Date.now()-(meta.gt||0)>36e5)await syncGames();
    await syncPosts(full);rebuild();render();
  }catch(e){status('Sync failed: '+e.message+'. Make sure you are logged in at nfapi.noobfeed.com.',true)}
  busy=false;$('sync').disabled=$('full').disabled=false;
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
  $('cats').textContent='Categories seen: '+Object.entries(cats).sort((a,b)=>b[1]-a[1]).map(([k,v])=>`${k} (${v})`).join(', ');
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
  $('list').innerHTML=rows.slice(0,limit).map(g=>{
    const c=cov.get(g.id)||{st:'uncovered',n:0,posts:[]};
    const pl=open.has(g.id)?`<ul class="posts">${c.posts.length?c.posts.map(x=>`<li><a target="_blank" href="${SITE}/${esc(x.p.c)}/${esc(x.p.s)}">${esc(x.p.t)}</a><span>${esc(x.p.d)} · ${esc(x.p.u)} · ${esc(x.p.c)}${x.p.ok?'':' · pending'}${x.m==='title'?' · matched by title':''}</span></li>`).join(''):'<li class="none">No posts yet</li>'}</ul>`:'';
    return `<li class="${c.st}" data-id="${g.id}"><div class="top"><div class="main"><b>${esc(g.t)}</b><div class="sub">${fmt(g)}${g.sc!=null?` · <span class="sc">${g.sc}</span>`:''}</div></div><div class="side"><span class="badge ${c.st}">${LABEL[c.st]}${c.posts.length?' · '+c.posts.length:''}</span>${c.guide?'<span class="badge guide">Guide</span>':''}<button class="copy" data-t="${esc(g.t)}">Copy</button></div></div>${pl}</li>`;
  }).join('');
  $('more').hidden=rows.length<=limit;
  const unc=rows.filter(g=>cov.get(g.id)?.st==='uncovered').length;
  const oldest=posts.reduce((m,p)=>p.d&&p.d<m?p.d:m,'9999');
  const early=!q&&S.year!=='cur'&&rows.some(g=>g.d&&g.d<oldest);
  $('summary').innerHTML=`${rows.length} games · ${unc} uncovered`+(early?`<span class="warn">Some games predate the synced post history (${oldest}); they may wrongly show as Uncovered. Raise the history depth in Settings.</span>`:'');
  const ago=t=>t?Math.round((Date.now()-t)/6e4)+' min ago':'never';
  status(`${games.length} games (${ago(meta.gt)}) · ${posts.length} posts since ${oldest==='9999'?'—':oldest} (${ago(meta.pt)})`);
}
function fillYears(){
  const ys=[...new Set(games.filter(g=>g.d).map(g=>+g.d.slice(0,4)))].filter(y=>y>=2015&&y!==cy).sort((a,b)=>b-a);
  $('year').innerHTML=`<option value="cur">${cy}</option><option value="two">${cy-1}–${cy}</option><option value="all">All years</option>`+ys.map(y=>`<option>${y}</option>`).join('');
  $('year').value=S.year;
}
function bind(){
  for(const k of ['q','year','when','sort','cov','scored','adult']){
    const el=$(k),box=el.type==='checkbox';
    el.addEventListener('input',()=>{
      S[k]=box?el.checked:el.value;
      if(k==='when'){S.sort=S.when==='upcoming'?'old':'new';$('sort').value=S.sort}
      limit=150;save();render();
    });
  }
  $('depth').onchange=()=>{S.depth=$('depth').value;save()};
  $('ignore').onchange=()=>{S.ignore=$('ignore').value;save();rebuild();render()};
  $('sync').onclick=()=>sync({forceGames:true});
  $('full').onclick=()=>sync({full:true});
  $('clear').onclick=async()=>{await chrome.storage.local.remove(['games','posts','meta']);games=[];posts=[];meta={};rebuild();render()};
  $('more').onclick=()=>{limit+=150;render()};
  $('list').onclick=e=>{
    const b=e.target.closest('.copy');
    if(b){navigator.clipboard.writeText(b.dataset.t);b.textContent='Copied';setTimeout(()=>b.textContent='Copy',1000);return}
    if(e.target.closest('a'))return;
    const li=e.target.closest('#list>li');if(!li)return;
    const id=+li.dataset.id;open.has(id)?open.delete(id):open.add(id);render();
  };
}
(async()=>{
  const d=await chrome.storage.local.get(['S','games','posts','meta']);
  S={...DEF,...d.S};games=d.games||[];posts=d.posts||[];meta=d.meta||{};
  fillYears();
  for(const k of ['q','when','sort','cov','depth','ignore'])$(k).value=S[k];
  $('scored').checked=S.scored;$('adult').checked=S.adult;
  bind();rebuild();render();
  if(!games.length||!posts.length||Date.now()-(meta.pt||0)>5*6e4){await sync();fillYears()}
})();
