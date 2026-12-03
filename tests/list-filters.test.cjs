// Filters on your own lists (docs/feed-controls-ux-plan.md §18): our Removed and viewed-posts History sections.
// Synthetic pages only.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
const read=f=>fs.readFileSync('extension/'+f,'utf8'),flush=async()=>{for(let i=0;i<10;i++)await new Promise(r=>setImmediate(r));};
const tabs=['','submitted/','comments/','saved/','history/','hidden/','upvoted/','downvoted/'];
const strip=selected=>'<faceplate-tabgroup id="profile-feed-tabgroup">'+tabs.map((p,i)=>'<a slot="page-'+(i+1)+'" href="/user/Example/'+p+'" class="button button-plain'+(p===selected?' tab-selected':'')+'">'+(p || 'Overview')+'</a>').join('')+'</faceplate-tabgroup>';
// Reddit's View row on its lists (measured on Saved 2026-12-03).
const viewRow='<div class="my-xs"><shreddit-async-loader bundlename="shreddit_sort_dropdown"><div class="flex h-xl"><shreddit-layout-event-setter><shreddit-sort-dropdown sort-event="layout-view-change" header-text="View"><div slot="dropdown-items"><data value="cardView"><li><a href="?feedViewType=cardView">Card</a></li></data><data value="compactView"><li><a href="?feedViewType=compactView">Compact</a></li></data></div></shreddit-sort-dropdown></shreddit-layout-event-setter></div></shreddit-async-loader></div>';
const day=86400,now=Math.floor(Date.now()/1000),iso=s=>new Date(s*1000).toISOString();
const post=(id,{sub='Alpha',type='text',age=day}={})=>'<article><shreddit-post id="t3_'+id+'" post-type="'+type+'" subreddit-prefixed-name="r/'+sub+'" created-timestamp="'+iso(now-age)+'"></shreddit-post></article><hr class="border-0 border-b-sm border-solid border-b-neutral-border-weak">';
const identity='<shreddit-app user-logged-in="true" logged-in-user-id="t2_self"></shreddit-app><div id="user-drawer-content"><faceplate-partial src="/svc/shreddit/partial/X/user-drawer-menu?params=username%3DExample"></faceplate-partial></div><reddit-page-data data="{&quot;profile&quot;:{&quot;id&quot;:&quot;t2_self&quot;,&quot;name&quot;:&quot;Example&quot;}}"></reddit-page-data>';
const scripts=['search-core.js','post-model.js','native-removal.js','removal-model.js','feed-filters.js','feed-sheet.js','list-filters.js','post-discovery.js'];

const raw=(id,extra={})=>({id,author:'Example',title:'Post '+id,selftext:'',subreddit:'Alpha',created_utc:now-day,is_self:true,...extra});
async function section(t,{path,items,settings={}}){
 const dom=new JSDOM(identity+'<main>'+strip(path.includes('history')?'history/':'hidden/')+viewRow+'<shreddit-feed id="original-feed">'+post('native')+'</shreddit-feed></main>',{url:'https://www.reddit.com'+path,runScripts:'outside-only',pretendToBeVisual:true}),W=dom.window,D=W.document,calls=[];let d;
 t.after(()=>{d?.destroy();W.close();});
 W.customElements.define('faceplate-tabgroup',class extends W.HTMLElement{get pages(){return Number(this.getAttribute('pages')) || undefined;}set pages(v){this.setAttribute('pages',String(v));}get pageIndex(){return Number(this.getAttribute('pageindex')) || 1;}set pageIndex(v){this.setAttribute('pageindex',String(v));}});
 for(const f of scripts)W.eval(read(f));
 const M=W.RTPostModel,posts=items(M);
 d=new W.RTPostDiscovery.Discovery({observe:false,autoDiscover:false,readSettings:async()=>({'rt-settings-v1':{postDiscovery:true,archiveDiscovery:false,...settings}}),
  reddit:async args=>{calls.push(args);if(args.action==='own-list-identity')return {username:'Example'};if(args.action==='own-list')return {posts,scanned:posts.length,hasMore:false,after:null,transport:'native'};if(args.action==='removal-public-profile')return {items:[],after:null};if(args.action==='removal-public')return {proof:{fullname:args.fullname,status:'unknown',verified:false}};throw Error(args.action);},
  nativeRenderer:async(item,node)=>{node.innerHTML=item.kind==='comment'?'<shreddit-profile-comment comment-id="'+item.fullname+'"></shreddit-profile-comment>':'<shreddit-post id="'+item.fullname+'"></shreddit-post>';},
  removalCache:async()=>({ok:true,proofs:{}}),viewedHistory:async()=>({ok:true,items:[]})});
 await d.ready;await flush();await d.refreshActivity();await flush();
 const shown=()=>[...d.nodes.values()].filter(n=>!n.hidden).sort((a,b)=>a.compareDocumentPosition(b)&4?-1:1).map(n=>n.dataset.fullname);
 const pill=()=>D.querySelector('[data-rt-ui="list-filters"] [data-rt-list-filter]'),menu=()=>D.querySelector('[data-rt-ui="list-filter-menu"]');
 return {W,D,d,calls,shown,pill,menu,reads:()=>calls.filter(c=>c.action==='own-list').length};
}

test('History (ours): the Filter pill in Reddit’s View row filters the list it read, without reading it again',async t=>{
 const s=await section(t,{path:'/user/Example/history/',settings:{historyLimit:500},items:M=>[M.normalizePost(raw('h1',{subreddit:'Alpha'})),M.normalizePost(raw('h2',{subreddit:'Beta',created_utc:now-60*day})),M.normalizePost(raw('h3',{subreddit:'Beta',is_self:false,url:'https://i.redd.it/x.jpg',post_hint:'image'}))]});
 assert.equal(s.d.context?.list,'history');assert.equal(s.d.context.section,true);
 assert.equal(s.pill().closest('[data-rt-ui="list-filters"]').parentElement,s.D.querySelector('shreddit-async-loader>div.flex.h-xl'),'beside Reddit’s View pill');
 assert.deepEqual(s.shown(),['t3_h1','t3_h2','t3_h3']);const reads=s.reads();
 s.pill().click();[...s.menu().querySelectorAll('[data-rt-filter-group]')].find(n=>n.dataset.rtFilterGroup==='Community').click();
 const rows=[...s.menu().querySelectorAll('[data-rt-sub-row]')];assert.deepEqual(rows.map(r=>r.dataset.rtSubRow),['Beta','Alpha'],'communities of the list, most items first');
 rows[0].click();await flush();assert.deepEqual(s.shown(),['t3_h2','t3_h3']);assert.equal(new URL(s.W.location.href).searchParams.get('rt_sub'),'Beta');
 s.d.setFilters({...s.d.rtFilters,date:{preset:'month'}});await flush();assert.deepEqual(s.shown(),['t3_h3']);
 assert.equal(s.reads(),reads,'a date never reads History again');assert.equal(s.D.querySelectorAll('[data-rt-ui="list-filter-chips"] .rt-filter-chip').length,2);
 // Reload keeps them: a fresh view reads the address.
 assert.equal(JSON.stringify(s.W.RTFeedFilters.serialize(s.d.readFilters())),JSON.stringify({rt_date:'month',rt_sub:'Beta'}));
 s.D.querySelector('[data-rt-ui="list-filter-chips"] [data-rt-filter-clear]').click();await flush();assert.deepEqual(s.shown(),['t3_h1','t3_h2','t3_h3']);
});

test('Removed: Filter sits beside the View pill; its communities are the removed items’, and a date never restarts the walk',async t=>{
 const s=await section(t,{path:'/user/Example/hidden/?rt_view=removed',items:M=>{const list=[M.normalizePost(raw('gone',{subreddit:'Alpha'})),M.normalizePost(raw('gone2',{subreddit:'Gamma',created_utc:now-400*day})),M.normalizePost(raw('kept',{subreddit:'Delta'}))];for(const p of list.slice(0,2))p.moderation={native:true,category:'moderator',authorBody:p.body};return list;}});
 assert.equal(s.d.context?.list,'removed');assert.deepEqual(s.shown(),['t3_gone','t3_gone2']);const reads=s.reads();
 assert.equal(s.pill().closest('[data-rt-ui="list-filters"]').parentElement,s.D.querySelector('shreddit-async-loader>div.flex.h-xl'));
 assert.deepEqual([...s.d.subredditCounts().entries.map(e=>e.key)].sort(),['Alpha','Gamma'],'only communities with removals');
 s.pill().click();[...s.menu().querySelectorAll('[data-rt-filter-group]')].find(n=>n.dataset.rtFilterGroup==='Date').click();s.menu().querySelector('[data-rt-option="year"]').click();await flush();
 assert.deepEqual(s.shown(),['t3_gone']);assert.equal(s.reads(),reads,'no new profile walk');assert.match(s.d.status.textContent,/in this view/);
 for(const a of s.D.querySelectorAll('shreddit-sort-dropdown a[href]')){const url=new URL(a.getAttribute('href'),s.W.location.href);assert.equal(url.searchParams.get('rt_view'),'removed');assert.equal(url.searchParams.get('rt_date'),'year');}
 // Leaving the section takes its pill with it once the view is torn down.
 s.d.applySettings({postDiscovery:false,archiveDiscovery:false});await flush();assert.equal(s.D.querySelector('[data-rt-ui="list-filters"]'),null);
});

test('a section keeps only its own Filter pill on its page',async t=>{
 const s=await section(t,{path:'/user/Example/history/',settings:{historyLimit:500},items:M=>[M.normalizePost(raw('h1'))]});
 const stale=s.D.createElement('span');stale.dataset.rtUi='list-filters';s.D.querySelector('shreddit-async-loader>div.flex.h-xl').prepend(stale);
 s.d.ensureActivityMenu();assert.equal(stale.isConnected,false);assert.equal(s.D.querySelectorAll('[data-rt-ui="list-filters"]').length,1);
});
