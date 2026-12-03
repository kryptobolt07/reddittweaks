/* Your own posts and comments: incremental removal checks (docs/own-removal-detection-spec.md §35).
   Checker: runs in a visible, signed-in Reddit tab when the worker grants the account's lease. A run reads your newest
   page signed in and signed out, checks differences one signed-out item at a time, follows up new items, and reads one
   older window (the sweep). Every request goes through the worker's budget (5 a run, 40 an hour, one in flight).
   Monitor: badges your own cards on any Reddit page from the stored results and rechecks the ones on screen whose result
   is older than 10 minutes, one a second, through the same budget. No legacy JSON endpoints. */
(() => {
 'use strict';
 if(globalThis.RTOwnRemoval)return;
 const N=globalThis.RTNativeRemoval,R=globalThis.RTRemovalModel,SCAN_GAP=300,IDENTITY_TTL=2000,MINUTE=60000;
 const runtime=message=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Removal checks timed out. Refresh this tab.')),10000);try{Promise.resolve(chrome.runtime.sendMessage(message)).then(resolve,reject).finally(()=>clearTimeout(timer));}catch(e){clearTimeout(timer);reject(e);}});
 const bridge=(params,signal)=>{const read=globalThis.RTPostDiscovery?.redditRead;if(!read)return Promise.reject(Error('Refresh this Reddit tab to connect removal checks.'));return read(params,signal);};
 const REFUSED=/HTTP (?:403|429)|rate.?limit|blocked|challenge|humanity/i;
 const restrictedSub=p=>['private','employees_only','gold_restricted'].includes(String(p?.moderation?.subredditType || '').toLowerCase()) || p?.moderation?.quarantined===true;
 function revisionHash(value){let h=0x811c9dc5;for(let i=0;i<value.length;i++){h^=value.charCodeAt(i);h=Math.imul(h,0x01000193);}return value.length.toString(36)+':'+(h>>>0).toString(36);}
 const sigOf=p=>p?.moderation?revisionHash(JSON.stringify([p.moderation.category || '',p.moderation.nativeRemoved===true,p.moderation.locked===true,p.body || ''])):'';
 const author=p=>{const m=p.moderation || {};return {kind:p.kind,name:p.fullname,...(p.kind==='post'?{title:p.title,selftext:p.body}:{body:p.body}),created_utc:p.created,removed_by_category:m.category,locked:m.locked,subreddit_type:m.subredditType,quarantine:m.quarantined,visibilityKnown:p.kind==='post',nativeRemoved:m.nativeRemoved};};
 const pathOf=raw=>{try{const path=new URL(raw,'https://www.reddit.com').pathname;return /^\/(?:r|user)\/[\w-]+\/comments\/[a-z0-9]+\//i.test(path) && path.length<=300?path:'';}catch{return '';}};
 const minimal=(fullname,created=0)=>({fullname,kind:fullname.startsWith('t1_')?'comment':'post',created,moderation:{}});
 // What the signed-in author view settles without a request: posts carry Reddit's removal category (no category means
 // others see it); a deleted item or a private or quarantined community is settled for both kinds. Comments otherwise
 // need a signed-out read.
 function authorVerdict(p){
  if(!p?.moderation || !R)return null;
  const v=R.classify({author:author(p),archiveStatus:'off'});
  if(v.state==='deleted')return v;
  if(restrictedSub(p))return {...v,state:'unknown',confidence:'unknown',why:'Can’t check signed out: private or quarantined community.',flags:[...new Set([...(v.flags || []),p.moderation.quarantined?'quarantined-community':'private-community'])]};
  return p.kind==='post' && v.state!=='unknown'?v:null;
 }
 function record(p,verdict,proof,checkedAt){
  return {fullname:p.fullname,kind:p.kind==='comment'?'comment':'post',...(p.subreddit?{sub:p.subreddit}:{}),...(p.created?{created:p.created}:{}),...(pathOf(p.permalink)?{permalink:pathOf(p.permalink)}:{}),
   state:verdict.state,confidence:verdict.confidence,why:verdict.why || '',flags:verdict.flags || [],checkedAt,...(sigOf(p)?{sig:sigOf(p)}:{}),proof};
 }
 function fragmentVerdict(p,proof,archive=null,archiveStatus='off'){
  const evidence=p?.moderation?author(p):{kind:p.kind,name:p.fullname,created_utc:p.created,visibilityKnown:false};
  return R.classify({author:{...evidence,visibilityKnown:false},publicView:{verified:true,visibility:proof.status,moderation:proof.moderation},archive,archiveStatus});
 }
 class Stop extends Error {}
 class Checker {
  constructor({doc=globalThis.document,send=message=>runtime({scope:'rt-removal',...message}),reddit=bridge,archive=message=>runtime({scope:'rt-posts',...message,pageUrl:location.href}),now=()=>Date.now(),identity=()=>N.identity(doc),settings=()=>({}),idle,quietMs=3000,gapMs=1000}={}){
   Object.assign(this,{doc,send,reddit,archive,now,identity,settings,quietMs,gapMs});this.generation=0;this.timer=0;this.lastNav=-Infinity;this.auto=false;this.dead=false;
   this.idle=idle || (run=>{const w=doc.defaultView;if(typeof w?.requestIdleCallback==='function')w.requestIdleCallback(run,{timeout:5000});else setTimeout(run,0);});
   this.onNav=()=>{this.lastNav=performance.now();};
   this.onVisibility=()=>{if(doc.visibilityState==='hidden'){this.clearTimer();this.controller?.abort();}else if(this.auto)this.schedule(2000);};
   this.onHide=()=>{this.release();};
  }
  current(me,generation){const now=this.identity();return !this.dead && generation===this.generation && now?.owner===me.owner && now.username.toLowerCase()===me.username.toLowerCase();}
  quiet(){return this.doc.readyState==='complete' && performance.now()-this.lastNav>=this.quietMs;}
  visible(){return this.doc.visibilityState!=='hidden';}
  clearTimer(){if(this.timer){clearTimeout(this.timer);this.timer=0;}}
  // Automatic runs (setting on): one timer, set to the next time the worker allows a run, and only while visible.
  enable(on){
   if(this.auto===on)return;this.auto=on;const w=this.doc.defaultView;
   for(const [event,fn] of [['rt-route-change',this.onNav],['popstate',this.onNav],['pageshow',this.onNav],['visibilitychange',this.onVisibility],['pagehide',this.onHide]])(event==='visibilitychange'?this.doc:w)[on?'addEventListener':'removeEventListener'](event,fn);
   if(on)this.schedule(5000);else{this.clearTimer();this.release();}
  }
  schedule(delay){this.clearTimer();if(!this.auto || this.dead || !this.visible())return;this.timer=setTimeout(()=>{this.timer=0;this.idle(()=>{if(this.auto && !this.dead)this.runNow('recent').catch(()=>{});});},Math.max(1000,delay));}
  reset(){this.generation++;this.controller?.abort();this.release();}
  release(){const me=this.leaseHolder;this.leaseHolder=null;if(me)Promise.resolve(this.send({action:'release',...me})).catch(()=>{});}
  /* One run. purpose 'recent' (automatic, every 15 min at most) or 'open' (Removed opened). Returns the records sent,
     or null when no run was granted. */
  async runNow(purpose='recent',{view=false}={}){
   if(this.running)return this.running;
   const job=this.runOnce(purpose,view);this.running=job;try{return await job;}finally{if(this.running===job)this.running=null;}
  }
  async runOnce(purpose,view){
   const me=this.identity(),generation=this.generation;
   if(!me || !this.visible())return null;
   if(!this.quiet()){if(purpose==='recent')this.schedule(this.quietMs);else await new Promise(r=>setTimeout(r,this.quietMs));if(!this.quiet() || !this.current(me,generation))return null;}
   let lease;try{lease=await this.send({action:'lease',purpose,view,...me});}catch{return null;}
   if(!lease?.ok){if(purpose==='recent')this.auto && this.schedule(15*MINUTE);return null;}
   if(!lease.granted){if(purpose==='recent')this.schedule((lease.retryAt || this.now()+15*MINUTE)-this.now()+Math.floor(Math.random()*20000));return {granted:false,reason:lease.reason,retryAt:lease.retryAt,records:[]};}
   this.leaseHolder=me;const controller=this.controller=new AbortController();
   let out;try{out=await this.run(me,generation,lease,controller.signal);}
   catch(error){out={records:[],used:this.used || 0,refused:false,error};}
   if(this.leaseHolder===me)this.leaseHolder=null;
   if(!this.current(me,generation)){Promise.resolve(this.send({action:'release',...me})).catch(()=>{});return null;}
   await Promise.resolve(this.send({action:'report',view,...me,leaseId:lease.leaseId,requests:out.used,refused:out.refused,records:out.records,shownSubs:out.shownSubs || [],done:out.done || [],...(typeof out.end==='boolean'?{end:out.end}:{})})).catch(()=>{});
   if(purpose==='recent')this.schedule(15*MINUTE+Math.floor(Math.random()*30000));
   return {granted:true,records:out.records,used:out.used,refused:out.refused,unchecked:out.unchecked || 0};
  }
  async run(me,generation,lease,signal){
   const plan=lease.plan || {},budget=Math.max(0,Math.min(5,lease.allow || 0)),records=[],done=[],shownSubs=new Set(plan.shownSubs || []),newSubs=new Set(),checked=new Set();let used=0,refused=false,unchecked=0,end;
   this.used=0;const t=()=>this.now();
   const request=async params=>{
    if(refused || used>=budget)throw new Stop('budget');if(!this.current(me,generation) || signal.aborted)throw new Stop('cancelled');
    used++;this.used=used;
    for(let attempt=0;attempt<40;attempt++){
     let result;try{result=await this.reddit(params,signal);}catch(error){if(REFUSED.test(error.message || ''))refused=true;throw error;}
     if(!result?.deferred)return result;await new Promise(r=>setTimeout(r,Math.min(2000,result.retryAfterMs || 250)));if(signal.aborted)throw new Stop('cancelled');
    }
    throw Error('Reddit stayed busy.');
   };
   const known=fullname=>plan.recent?.[fullname] || null;
   const push=(p,verdict,proof)=>{if(checked.has(p.fullname) && proof!=='fragment')return;checked.add(p.fullname);records.push(record(p,verdict,proof,t()));};
   const newlyRemoved=[];
   // One signed-out item read; a removal needs this positive proof. A refusal stops the run (and backs off).
   const fragment=async(p,{stored=false}={})=>{
    let result;try{result=await request({action:'removal-public',owner:me.owner,username:me.username,fullname:p.fullname,...(stored?{stored:true}:{})});}catch(error){if(error instanceof Stop)throw error;result={proof:{status:'unknown',verified:false,why:error.message}};}const proof=result?.proof;
    if(proof?.verified===true && proof.fullname===p.fullname && ['visible','removed','deleted'].includes(proof.status)){const v=fragmentVerdict(p,proof);push(p,v,'fragment');if(v.removed && !String(known(p.fullname)?.state || '').startsWith('removed-'))newlyRemoved.push(p);return v;}
    if(REFUSED.test(proof?.why || ''))refused=true;records.push(record(p,{state:'unknown',confidence:'unknown',why:proof?.why || 'Couldn’t check: the check failed.',flags:[]},'fragment',t()));return null;
   };
   const reserve=()=>plan.sweep?2:0;
   try{
    // 1. Your newest page, signed in and as a signed-out visitor.
    const own=await request({action:'removal-own-page',username:me.username});
    let visitor=null;try{visitor=await request({action:'removal-public-profile',owner:me.owner,username:me.username});}catch(error){if(error instanceof Stop)throw error;}
    const seen=new Set((visitor?.items || []).map(item=>item.fullname));for(const item of visitor?.items || [])if(item.subreddit){shownSubs.add(item.subreddit);newSubs.add(item.subreddit);}
    const fresh=[];
    for(const p of own?.posts || []){
     const settled=authorVerdict(p);if(settled){push(p,settled,'author');continue;}
     if(p.kind!=='comment')continue;const before=known(p.fullname);
     if(seen.has(p.fullname) && !String(before?.state || '').startsWith('removed-')){push(p,{state:'visible',confidence:'verified',why:'',flags:[]},'visitor');continue;}
     // The visitor's page 1 is a cached copy that lags minutes: a comment younger than 10 minutes waits for the next run.
     if(t()-p.created*1000<10*MINUTE){unchecked++;continue;}
     // Communities the visitor profile never shows are hidden by profile curation, not removed: only when due.
     const curated=visitor && shownSubs.size && p.subreddit && !shownSubs.has(String(p.subreddit).toLowerCase());
     if(curated && before && !R.isDue({...before,fullname:p.fullname},t()))continue;
     fresh.push(p);
    }
    // 2. Follow-ups of new items (~2 and ~60 min after posting), then the newest differences: at most 3 single reads.
    const follow=(plan.followUps || []).filter(f=>!f.known?.restricted && f.known?.state!=='deleted' && !checked.has(f.fullname)).map(f=>({...((own?.posts || []).find(p=>p.fullname===f.fullname) || minimal(f.fullname,f.created)),stored:!(own?.posts || []).some(p=>p.fullname===f.fullname)}));
    const queue=[...follow,...fresh.filter(p=>!follow.some(f=>f.fullname===p.fullname)).sort((a,b)=>b.created-a.created)];let singles=0;
    for(const p of queue){if(singles>=3 || used>=budget-reserve())break;singles++;await fragment(p,{stored:p.stored===true});if(follow.includes(p))done.push(p.fullname);}
    unchecked+=Math.max(0,queue.length-singles);
    // 3. The sweep: one older window, signed in and signed out, with a cursor built from a stored item.
    const sweep=plan.sweep;
    if(sweep?.anchor && used+2<=budget && !refused){
     const window=await request({action:'removal-own-page',username:me.username,anchor:sweep.anchor,stored:true});
     if(sweep.extend && (!window?.posts?.length || !window.hasMore))end=true;
     let out=null;try{out=await request({action:'removal-public-profile',owner:me.owner,username:me.username,anchor:sweep.anchor,stored:true});}catch(error){if(error instanceof Stop)throw error;}
     const listed=new Set((out?.items || []).map(i=>i.fullname)),times=(out?.items || []).map(i=>i.created).filter(x=>x>0);
     for(const item of out?.items || [])if(item.subreddit){shownSubs.add(item.subreddit);newSubs.add(item.subreddit);}
     // Coverage: the visitor page is trusted only over the time span it actually listed; outside it nothing is known.
     const covered=p=>times.length>0 && p.created>=Math.min(...times) && p.created<=Math.max(...times);const differ=[];
     for(const p of window?.posts || []){
      const settled=authorVerdict(p);if(settled){push(p,settled,'author');continue;}if(p.kind!=='comment')continue;
      if(listed.has(p.fullname)){push(p,{state:'visible',confidence:'verified',why:'',flags:[]},'visitor');continue;}
      if(covered(p))differ.push(p);else unchecked++;
     }
     for(const p of differ.sort((a,b)=>b.created-a.created)){if(used>=budget)break;await fragment(p);}
     unchecked+=differ.filter(p=>!checked.has(p.fullname)).length;
    }
   }catch(error){
    // Out of budget or refused: keep what was settled. Cancelled (account, page or visibility change): report nothing.
    if(error instanceof Stop && error.message==='cancelled' || /cancel/i.test(error.message || '') && !this.current(me,generation))return {records:[],used,refused,done:[]};
   }
   // Who removed a newly removed comment: one batched archive lookup, only with “Use the archive” on.
   if(newlyRemoved.length && this.settings().archiveDiscovery===true && this.current(me,generation))await this.label(me,newlyRemoved,records);
   return {records,used,refused,shownSubs:[...newSubs].slice(0,100),done,end,unchecked};
  }
  async label(me,posts,records){
   for(const kind of ['comment','post']){
    const group=posts.filter(p=>(p.kind==='comment'?'comment':'post')===kind).slice(0,100);if(!group.length)continue;let response=null;
    try{response=await this.archive({action:'archive-removal',monitor:true,...me,kind,ids:group.map(p=>p.fullname.slice(3))});if(!response?.ok)response=null;}catch{}
    for(const p of group){
     const raw=response?.posts?.find(a=>(a.fullname || (kind==='post'?'t3_':'t1_')+a.id)===p.fullname && a.author?.toLowerCase()===me.username.toLowerCase()),i=records.findLastIndex(r=>r.fullname===p.fullname && r.proof==='fragment');if(i<0)continue;
     const body=raw?.archiveStatus==='removed' || raw?.status==='removed'?'[removed]':raw?.body,archive=raw?{kind,...(kind==='post'?{title:raw.title || '',selftext:body}:{body}),created_utc:raw.created || raw.created_utc,retrieved_on:raw.retrieved || raw.retrieved_on}:null;
     const v=fragmentVerdict(p,{status:'removed'},archive,response?archive?'ok':'missing':'failed');if(v.removed)records[i]={...records[i],state:v.state,confidence:v.confidence,why:v.why,flags:v.flags};
    }
   }
  }
  /* One signed-out check outside a run (on-screen cards, Removed's scroll rechecks): no 15-minute wait, but the same
     budget, single lease and backoff. Returns {record} or {denied:{reason,retryAt}}. */
  async checkItem(p,{view=false,stored=false,signal}={}){
   const me=this.identity(),generation=this.generation;if(!me || !this.visible())return {denied:{reason:'hidden'}};
   let grant;try{grant=await this.send({action:'lease',purpose:'item',view,...me});}catch(error){return {denied:{reason:'error',why:error.message}};}
   if(!grant?.ok || !grant.granted)return {denied:{reason:grant?.reason || 'off',retryAt:grant?.retryAt}};
   let proof=null,used=0,refused=false;
   try{if(signal?.aborted || !this.current(me,generation))throw Error('cancelled');used=1;const result=await this.reddit({action:'removal-public',owner:me.owner,username:me.username,fullname:p.fullname,...(stored?{stored:true}:{})},signal);proof=result?.deferred?null:result?.proof;if(result?.deferred)used=0;}
   catch(error){if(REFUSED.test(error.message || ''))refused=true;if(/cancel/i.test(error.message || '') && !proof)used=0;}
   if(REFUSED.test(proof?.why || ''))refused=true;
   const ok=proof?.verified===true && proof.fullname===p.fullname && ['visible','removed','deleted'].includes(proof.status);
   let rec=record(p,ok?fragmentVerdict(p,proof):{state:'unknown',confidence:'unknown',why:proof?.why || 'Couldn’t check: the check failed.',flags:[]},'fragment',this.now());
   if(!this.current(me,generation)){Promise.resolve(this.send({action:'release',...me})).catch(()=>{});return {denied:{reason:'account'}};}
   if(ok && rec.state.startsWith('removed-') && this.settings().archiveDiscovery===true && !String(p.knownState || '').startsWith('removed-')){const records=[rec];await this.label(me,[p],records);rec=records[0];}
   await Promise.resolve(this.send({action:'report',view,...me,leaseId:grant.leaseId,requests:used,refused,records:[rec]})).catch(()=>{});
   return {record:rec,refused};
  }
  // A signed-out read of your profile's newest page, for several stale comments on screen at once (one request).
  async visitorPage(){
   const me=this.identity();if(!me)return null;let grant;try{grant=await this.send({action:'lease',purpose:'item',...me});}catch{return null;}if(!grant?.granted)return null;
   let page=null,refused=false;try{page=await this.reddit({action:'removal-public-profile',owner:me.owner,username:me.username});}catch(error){refused=REFUSED.test(error.message || '');}
   await Promise.resolve(this.send({action:'report',...me,leaseId:grant.leaseId,requests:1,refused,shownSubs:(page?.items || []).map(i=>i.subreddit).filter(Boolean).slice(0,100)})).catch(()=>{});return page;
  }
  // Your own new comment (unread-comments' self-reply credit): follow it up at about 2 and 60 minutes.
  note(item){const me=this.identity();if(!me || !/^t[13]_[a-z0-9]{1,32}$/.test(item?.fullname || '') || !(item.created>0))return;Promise.resolve(this.send({action:'enqueue',...me,items:[{fullname:item.fullname,created:Math.floor(item.created)}]})).catch(()=>{});}
  destroy(){this.dead=true;this.enable(false);this.reset();}
 }
 class Monitor {
  constructor({doc=globalThis.document,readSettings=async()=>{const r=await runtime({scope:'rt-posts',action:'get-settings'});if(!r?.ok)throw Error('Settings unavailable.');return r.settings;},send=message=>runtime({scope:'rt-removal',...message}),reddit=bridge,archive=message=>runtime({scope:'rt-posts',...message,pageUrl:location.href}),now=()=>Date.now(),visible,observe=true,checker,gapMs=1000}={}){
   Object.assign(this,{doc,readSettings,send,now,gapMs});this.known=new Map();// fullname -> stored result; at most 500 (the cards a page shows), oldest dropped
   this.generation=0;this.me=null;this.settings={ownRemoval:false};this.dead=false;this.observe=observe;this.queue=new Map();// fullname -> on-screen card waiting for a check; bounded to 100
   this.checker=checker || new Checker({doc,send,reddit,archive,now,identity:()=>this.identity(),settings:()=>this.settings});
   this.visible=visible || (node=>{if(doc.visibilityState==='hidden')return false;if(!node)return true;const r=node.getBoundingClientRect();return r.height>0 && r.bottom>=0 && r.top<=doc.defaultView.innerHeight+200;});
   this.onScreen=new Set();this.observed=new WeakSet();
   // At most one scan per 300 ms: Reddit mutates the page and the reader scrolls on every frame (measured 2026-11-19).
   this.schedule=()=>{
    if(this.queued || this.dead)return;
    const wait=Math.max(0,(this.lastScan || -Infinity)+SCAN_GAP-performance.now());
    const run=()=>{this.queued=doc.defaultView.requestAnimationFrame(()=>{this.queued=0;this.lastScan=performance.now();this.scan().catch(()=>{});});};
    if(wait>0){this.queued=-1;this.scanTimer=doc.defaultView.setTimeout(()=>{this.scanTimer=0;this.queued=0;run();},wait);}else run();
   };
   this.message=(m,sender,respond)=>{if(m?.scope==='rt-removal' && m.action==='context'){respond(N.identity(doc));return false;}if(m?.scope==='rt-removal' && m.action==='cleared' && m.owner===this.me?.owner){this.known.clear();this.queue.clear();this.clearBadges();this.schedule();}if(m?.scope==='rt-posts' && m.action==='settings-changed')this.configure(m.settings).catch(()=>{});};
   globalThis.chrome?.runtime?.onMessage?.addListener(this.message);
   if(observe)this.observer=new MutationObserver(records=>{if(records.some(r=>!(r.target.nodeType===1?r.target:r.target.parentElement)?.closest?.('[data-rt-own-removal]') && (r.type==='attributes' || r.type==='characterData' || [...r.addedNodes,...r.removedNodes].some(n=>n.nodeType!==1 || !n.matches('[data-rt-own-removal]')))))this.schedule();});
   this.ready=readSettings().then(cfg=>this.configure(cfg)).catch(()=>{this.error='Could not load removal settings. Refresh this tab.';});
  }
  clearBadges(){if(!this.badged)return;for(const n of this.doc.querySelectorAll('[data-rt-own-removal]'))n.remove();this.badged=false;}
  // Who is signed in, as Reddit's page shows it; kept for the route and account and re-read at most every 2 s.
  identity(){
   const app=this.doc.querySelector('shreddit-app'),key=this.route()+'|'+(app?.getAttribute('logged-in-user-id') || '')+'|'+(app?.getAttribute('user-logged-in') || '');
   if(this.idCache?.key===key && performance.now()-this.idCache.at<IDENTITY_TTL)return this.idCache.value;
   const value=N.identity(this.doc);this.idCache={key,value,at:performance.now()};return value;
  }
  // Watching costs nothing while the setting is off: no observers, listeners or timers.
  watch(on){
   if(this.watching===on)return;this.watching=on;const w=this.doc.defaultView;
   if(this.observe){if(on)this.observer.observe(this.doc.documentElement,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['user-logged-in','logged-in-user-id','src','author','author-id','author-name','item-state','removed-by-category','locked','is-locked','hidden','collapsed']});else this.observer.disconnect();}
   if(!on){if(this.queued>0)w.cancelAnimationFrame(this.queued);this.queued=0;if(this.scanTimer){w.clearTimeout(this.scanTimer);this.scanTimer=0;}this.io?.disconnect();this.io=null;this.onScreen.clear();this.observed=new WeakSet();this.queue.clear();}
   else if(typeof w.IntersectionObserver==='function')this.io=new w.IntersectionObserver(entries=>{for(const e of entries){if(e.isIntersecting)this.onScreen.add(e.target);else{this.onScreen.delete(e.target);}}if(this.queue.size)this.pump();},{rootMargin:'0px'});
   for(const event of ['scroll','resize','popstate','pageshow','visibilitychange','rt-route-change'])w[on?'addEventListener':'removeEventListener'](event,this.schedule,{passive:true});
   this.checker.enable(on);
  }
  async configure(cfg){this.settings={...cfg};this.watch(cfg.ownRemoval===true);this.generation++;this.known.clear();this.queue.clear();this.checker.reset();if(!cfg.ownRemoval){this.clearBadges();await this.send({action:'reset'}).catch(()=>{});return;}return this.scan();}
  route(){const url=new URL(this.doc.location.href);for(const key of [...url.searchParams.keys()])if(key.startsWith('rt_') && key!=='rt_list')url.searchParams.delete(key);return url.pathname+url.search;}
  current(me,generation){const current=this.identity();return !this.dead && this.settings.ownRemoval===true && this.generation===generation && current?.owner===me.owner && current?.username.toLowerCase()===me.username.toLowerCase();}
  onCard(card){return this.io?this.onScreen.has(card):this.visible(card);}
  async scan(){
   if(this.dead)return;const me=this.identity(),key=me?me.owner+':'+me.username.toLowerCase():'';
   if(key!==this.key){const previous=this.me;this.key=key;this.me=me;this.generation++;this.known.clear();this.queue.clear();this.clearBadges();this.checker.reset();if(previous || this.visible())await this.send({action:'reset'}).catch(()=>{});}
   if(!me || !this.settings.ownRemoval){this.clearBadges();return;}if(!this.visible())return;
   if(this.busy){this.rescan=true;return this.busy;}
   const generation=this.generation,job=this.run(me,generation);this.busy=job;try{return await job;}finally{if(this.busy===job){this.busy=null;if(this.rescan){this.rescan=false;this.schedule();}}}
  }
  async run(me,generation){
   const hosts=new Map(),observations=new Map(),owned=new Set(),t=this.now(),strength=p=>p.moderation.category?3:p.moderation.nativeRemoved?2:p.moderation.visibilityKnown?1:0;
   // Cards in the Removed views carry that view's own icon and checks.
   for(const card of [...this.doc.querySelectorAll('shreddit-post,shreddit-profile-comment,shreddit-comment')].filter(n=>!n.closest('[data-rt-ui="removed-feed"],[data-rt-ui="search-feed"]') && this.visible(n)).slice(0,100)){
    const p=N.item(card,me);if(!p)continue;owned.add(card);if(!hosts.has(p.fullname))hosts.set(p.fullname,[]);hosts.get(p.fullname).push(card);
    const previous=observations.get(p.fullname);if(!previous || strength(p)>strength(previous))observations.set(p.fullname,p);
    if(this.io && !this.observed.has(card)){this.observed.add(card);this.io.observe(card);}
   }
   const missing=[...observations.keys()].filter(id=>!this.known.has(id));
   if(missing.length){try{const r=await this.send({action:'lookup',...me,fullnames:missing.slice(0,200)});if(!this.current(me,generation))return;for(const id of missing)this.known.set(id,r?.items?.[id] || null);}catch{if(!this.current(me,generation))return;for(const id of missing)this.known.set(id,null);}}
   while(this.known.size>500)this.known.delete(this.known.keys().next().value);
   const settle=[];
   for(const p of observations.values()){
    const stored=this.known.get(p.fullname),settled=authorVerdict(p);let shown=stored;
    // Author-view facts need no request: record them when new, changed or older than 10 minutes.
    if(settled){const rec=record(p,settled,'author',t);shown=rec;if(!stored || stored.state!==rec.state || R.screenStale(stored,t) && settled.state!=='unknown'){settle.push(rec);this.known.set(p.fullname,{...stored,...rec});}}
    for(const host of hosts.get(p.fullname))this.paint(host,shown);
    // Comments on screen whose result is older than 10 minutes (or changed) wait for a signed-out check.
    if(!settled && p.kind==='comment' && !restrictedSub(p) && (!stored || R.screenStale({...stored,fullname:p.fullname},t) || stored.sig && stored.sig!==sigOf(p))){
     if(!this.queue.has(p.fullname)){this.queue.set(p.fullname,{p:{...p,knownState:stored?.state},hosts:hosts.get(p.fullname)});while(this.queue.size>100)this.queue.delete(this.queue.keys().next().value);}
     else this.queue.get(p.fullname).hosts=hosts.get(p.fullname);
    }
   }
   for(const pill of this.doc.querySelectorAll('[data-rt-own-removal]'))if(!owned.has(pill.closest('shreddit-post,shreddit-profile-comment,shreddit-comment')))pill.remove();
   if(settle.length){try{await this.send({action:'record',...me,records:settle});}catch(e){this.error=e.message;}}
   if(this.queue.size)this.pump();
  }
  /* Checks on-screen comments one at a time, about one a second, on-screen first; a card that leaves the screen (or a
     hidden tab) drops out. Several stale comments from the last week share one signed-out read of your newest page. */
  async pump(){
   if(this.pumping || this.dead || Date.now()<(this.pausedUntil || 0))return;this.pumping=true;const generation=this.generation,me=this.me;
   try{
    while(this.queue.size && this.current(me,generation) && this.doc.visibilityState!=='hidden'){
     const ready=[...this.queue.entries()].filter(([,e])=>e.hosts.some(h=>h.isConnected && this.onCard(h)));
     for(const [id,e] of this.queue)if(!e.hosts.some(h=>h.isConnected))this.queue.delete(id);
     if(!ready.length)break;
     const recent=ready.filter(([,e])=>this.now()-e.p.created*1000<7*24*3600000);
     if(recent.length>=2 && this.visitorTried!==this.route()){
      this.visitorTried=this.route();const page=await this.checker.visitorPage();if(!this.current(me,generation))return;
      const listed=new Set((page?.items || []).map(i=>i.fullname)),records=[];
      for(const [id,e] of recent)if(listed.has(id) && !String(e.p.knownState || '').startsWith('removed-')){const rec=record(e.p,{state:'visible',confidence:'verified',why:'',flags:[]},'visitor',this.now());records.push(rec);this.queue.delete(id);this.known.set(id,rec);for(const h of e.hosts){this.paint(h,rec);this.io?.unobserve(h);this.observed.delete(h);}}
      if(records.length)await this.send({action:'record',...me,records}).catch(()=>{});
      continue;
     }
     const [id,e]=ready[0];this.queue.delete(id);
     const result=await this.checker.checkItem(e.p);if(!this.current(me,generation))return;
     if(result.denied){if(['busy'].includes(result.denied.reason)){this.queue.set(id,e);await new Promise(r=>setTimeout(r,2000));continue;}if(result.denied.retryAt)this.pausedUntil=result.denied.retryAt;break;}
     const rec=result.record;if(rec.state!=='unknown'){this.known.set(id,{...this.known.get(id),...rec});for(const h of e.hosts){this.paint(h,rec);this.io?.unobserve(h);this.observed.delete(h);}}
     if(result.refused)break;
     await new Promise(r=>setTimeout(r,this.gapMs));
    }
   }finally{this.pumping=false;}
  }
  paint(card,record){
   const existing=[...card.querySelectorAll('[data-rt-own-removal]')].filter(n=>n.closest('shreddit-post,shreddit-profile-comment,shreddit-comment')===card);
   if(!record || record.state==='visible' || record.state==='unknown'){for(const n of existing)n.remove();return;}
   this.badged=true;
   // One red ban icon after the time, as in the Removed view; the wording and the check's age are in its tooltip.
   let pill=existing.shift();for(const n of existing)n.remove();if(!pill){pill=this.doc.createElement('span');pill.dataset.rtOwnRemoval='';pill.className='rt-removal-pill rt-own-removal rt-post-indicator';pill.tabIndex=0;const ns='http://www.w3.org/2000/svg',svg=this.doc.createElementNS(ns,'svg'),path=this.doc.createElementNS(ns,'path');for(const [k,v] of Object.entries({viewBox:'0 0 24 24','aria-hidden':'true',width:'16',height:'16'}))svg.setAttribute(k,v);path.setAttribute('d','M5 5l14 14M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20');svg.append(path);pill.append(svg);}
   const label=(R.STATES[record.state]?.label || 'Couldn’t check')+(record.confidence==='likely' && record.state!=='removed-unknown'?' (likely)':'');
   pill.dataset.rtLabel=label;pill.dataset.rtRemoval=record.state;pill.title=[label,[record.why,checkedAgo(record.checkedAt,this.now())].filter(Boolean).join(' · ')].join('\n');pill.setAttribute('role','img');pill.setAttribute('aria-label',label+'. '+(record.why || ''));
   if(!pill.isConnected){const time=[...card.querySelectorAll('faceplate-timeago')].find(n=>n.closest('shreddit-post,shreddit-profile-comment,shreddit-comment')===card);const meta=card.querySelector('[slot="commentMeta"],[slot="credit-bar"],[id^="poster-info-"]');if(time)time.after(pill);else if(meta)meta.append(pill);}
  }
  noteOwnItem(item){if(this.settings.ownRemoval===true)this.checker.note(item);}
  destroy(){this.dead=true;this.generation++;this.watch(false);this.checker.destroy();globalThis.chrome?.runtime?.onMessage?.removeListener?.(this.message);this.clearBadges();this.known.clear();this.queue.clear();}
 }
 // "checked 3 h ago": how old a stored result is, for tooltips here and in the Removed view.
 function checkedAgo(at,now=Date.now()){
  if(!(at>0))return '';const m=Math.max(0,Math.round((now-at)/60000));
  return 'Checked '+(m<1?'just now':m<60?m+' min ago':m<48*60?Math.round(m/60)+' h ago':Math.round(m/1440)+' days ago');
 }
 globalThis.RTOwnRemoval=Object.freeze({Monitor,Checker,checkedAgo,authorVerdict});
 if(window.top===window && globalThis.chrome?.runtime?.id && location.hostname!=='old.reddit.com')globalThis.RTOwnRemovalInstance=new Monitor();
})();
