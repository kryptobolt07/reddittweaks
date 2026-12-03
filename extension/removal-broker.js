/* Own-removal worker broker (docs/own-removal-detection-spec.md §35). Account identity is rechecked in the sending
   Reddit tab; the store keeps metadata only. It grants one run at a time per account (the lease), keeps the request
   budget and backoff, records results and changes, and shows the toolbar count and the optional notifications. */
(() => {
 'use strict';
 if(globalThis.RTRemovalBroker)return;
 const R=globalThis.RTRemovalModel,store=globalThis.RTRemovalStore.create({storage:chrome.storage.local}),bindings=new Map();// tabId -> {owner,username}; dropped with the tab
 let cachedSettings=null;
 const settings=async()=>cachedSettings ||= ((await chrome.storage.local.get('rt-settings-v1'))?.['rt-settings-v1'] || {});
 const reddit=sender=>{try{const u=new URL(sender.url);return sender.id===chrome.runtime.id && (sender.frameId==null || sender.frameId===0) && Number.isInteger(sender.tab?.id) && u.protocol==='https:' && !u.port && ['reddit.com','www.reddit.com','new.reddit.com','sh.reddit.com'].includes(u.hostname);}catch{return false;}};
 const badge=async(tabId,text)=>{await chrome.action?.setBadgeText?.({tabId,text});};
 async function context(tabId){
  const me=await chrome.tabs.sendMessage(tabId,{scope:'rt-removal',action:'context'},{frameId:0}).catch(()=>null);
  if(!/^t2_[a-z0-9]{1,13}$/i.test(me?.owner || '') || !/^[\w-]{1,20}$/.test(me?.username || '')){bindings.delete(tabId);await badge(tabId,'');throw Error('Open a signed-in Reddit tab to view your removal checks.');}
  if(bindings.get(tabId)?.owner!==me.owner)await badge(tabId,'');bindings.set(tabId,{owner:me.owner,username:me.username});return me;
 }
 async function verify(sender,username){
  if(!reddit(sender))return null;
  const me=await context(sender.tab.id);return me.username.toLowerCase()===username?.toLowerCase()?me:null;
 }
 async function update(owner,value){
  const cfg=await settings();for(const [tabId,known] of [...bindings])if(known.owner===owner){try{const current=await context(tabId);if(current.owner!==owner)continue;await badge(tabId,cfg.ownRemoval===true && cfg.removalNotifications===true && value.unread?String(Math.min(99,value.unread)):'');}catch{}}
 }
 /* One notification per run, summarising what changed: "Your comment in r/X was removed by moderators (likely)" or
    "3 removals". Clicking it opens Removed on your profile. Never for the seeding run or for checks made while you look
    at Removed. */
 const phrase={'removed-admin':'removed by Reddit','removed-filter':'removed by Reddit’s filters','removed-auto':'removed automatically','removed-mod':'removed by moderators','removed-unknown':'removed (moderators or automatic)'};
 function notificationText(changes){
  if(changes.length===1){
   const c=changes[0],what=(c.kind==='post'?'post':'comment')+(c.sub?' in r/'+c.sub:'');
   if(c.type==='removed')return 'Your '+what+' was '+(phrase[c.state] || 'removed')+(c.confidence==='likely' && c.state!=='removed-unknown'?' (likely)':'');
   return 'Your '+what+' was '+(c.type==='approved'?'approved: others can see it again':c.type);
  }
  const counts={};for(const c of changes)counts[c.type]=(counts[c.type] || 0)+1;
  const name={removed:['removal','removals'],approved:['approval','approvals'],locked:['lock','locks'],unlocked:['unlock','unlocks']};
  return Object.entries(counts).map(([type,n])=>n+' '+name[type][n===1?0:1]).join(', ');
 }
 async function notify(me,fresh,cfg){
  if(!fresh?.length || cfg.ownRemoval!==true || cfg.removalNotify!==true || typeof chrome.notifications?.create!=='function')return false;
  const id='rt-removal:'+me.username+':'+Date.now().toString(36);
  try{await chrome.notifications.create(id,{type:'basic',iconUrl:chrome.runtime.getURL('icons/128.png'),title:'Reddit Tweaks',message:notificationText(fresh),priority:0});return true;}catch{return false;}
 }
 chrome.notifications?.onClicked?.addListener?.(id=>{
  const name=/^rt-removal:([\w-]{1,20}):[a-z0-9]+$/.exec(id)?.[1];if(!name)return;
  chrome.notifications.clear(id);chrome.tabs.create({url:'https://www.reddit.com/user/'+encodeURIComponent(name)+'/hidden/?rt_view=removed'});
 });
 async function recordAndTell(me,records,{view=false}={}){
  const cfg=await settings(),value=await store.record({...me,records,notify:!view && cfg.removalNotifications===true});
  await update(me.owner.toLowerCase(),value);if(!view && !value.bootstrap)await notify(me,value.fresh,cfg);return value;
 }
 async function handle(message,sender){
  if(sender.id!==chrome.runtime.id)throw Error('Invalid extension sender.');
  // The popup is a panel on desktop and a tab on phones; its extension URL identifies it either way.
  const popup=(()=>{try{const u=new URL(sender.url),own=new URL(chrome.runtime.getURL('popup.html'));return u.origin===own.origin && u.pathname===own.pathname;}catch{return false;}})();
  // The Data tab lists every account with checks; clearing one there needs no open tab of that account.
  if(['stats','clear-account'].includes(message.action)){
   if(!popup)throw Error('Open Reddit Tweaks to manage removal history.');
   if(message.action==='stats')return {ok:true,accounts:await store.accounts()};
   if(!/^t2_[a-z0-9]{1,13}$/i.test(message.owner || ''))throw Error('Invalid account.');
   const owner=message.owner.toLowerCase();await store.clear(owner);
   for(const tab of await chrome.tabs.query({url:['https://reddit.com/*','https://*.reddit.com/*']}).catch(()=>[]))if(Number.isInteger(tab.id))await chrome.tabs.sendMessage(tab.id,{scope:'rt-removal',action:'cleared',owner},{frameId:0}).catch(()=>{});
   await update(owner,{unread:0});return {ok:true,cleared:true};
  }
  if(['identity','summary','seen','clear'].includes(message.action)){
   if(!popup || !Number.isInteger(message.tabId))throw Error('Open Reddit Tweaks to manage removal history.');
   const me=await context(message.tabId);
   if(message.action==='identity')return {ok:true,value:{owner:me.owner,username:me.username}};
   if(message.action!=='summary' && message.owner!==me.owner)throw Error('The signed-in account changed. Reopen Reddit Tweaks.');let value;
   if(message.action==='clear'){await store.clear(me.owner);value=await store.read(me.owner,me.username);for(const [id,bound] of bindings)if(bound.owner===me.owner)await chrome.tabs.sendMessage(id,{scope:'rt-removal',action:'cleared',owner:me.owner},{frameId:0}).catch(()=>{});}
   else value=message.action==='seen'?await store.seen(me.owner,me.username):await store.read(me.owner,me.username);
   await update(me.owner,value);if((await context(message.tabId)).owner!==me.owner)throw Error('The signed-in account changed. Reopen Reddit Tweaks.');return {ok:true,value};
  }
  if(!reddit(sender))throw Error('Monitoring requires a top-level Reddit page.');
  const tabId=sender.tab.id;
  if(message.action==='reset'){const bound=bindings.get(tabId);if(bound)await store.release({...bound,tabId}).catch(()=>{});bindings.delete(tabId);await badge(tabId,'');return {ok:true};}
  const me=await verify(sender,message.username);
  if(!me || me.owner!==message.owner)throw Error('The signed-in account changed.');
  const cfg=await settings();
  // The Removed view works whether or not automatic checks are on: it is opened on purpose.
  if(message.action==='proofs-load')return {ok:true,proofs:await store.readProofs(me.owner,me.username)};
  if(message.action==='list-load')return {ok:true,...await store.readList(me.owner,me.username)};
  if(message.action==='list-save'){await store.saveList({...me,items:message.items,historyAt:message.historyAt});return {ok:true};}
  // Opening Removed on your profile is where you review removals, so it acknowledges new changes and clears the toolbar count.
  if(message.action==='list-seen'){await update(me.owner,await store.seen(me.owner,me.username));return {ok:true};}
  if(message.action==='lookup'){const value=await store.lookup(me.owner,me.username,{fullnames:Array.isArray(message.fullnames)?message.fullnames:null,removed:message.removed===true});return {ok:true,...value};}
  if(message.action==='release'){await store.release({...me,tabId});return {ok:true};}
  if(message.action==='walk-record'){const value=await recordAndTell(me,message.records,{view:true});return {ok:true,unread:value.unread};}
  const view=message.view===true;
  if(cfg.ownRemoval!==true && !view)throw Error('Removal monitoring is off.');
  if(message.action==='lease'){
   const purpose=['recent','open','item'].includes(message.purpose)?message.purpose:'recent';if(purpose==='recent' && cfg.ownRemoval!==true)throw Error('Removal monitoring is off.');
   return {ok:true,...await store.lease({...me,tabId,purpose})};
  }
  if(message.action==='report'){
   let value=null;if(Array.isArray(message.records) && message.records.length)value=await recordAndTell(me,message.records,{view});
   const budget=await store.report({...me,tabId,leaseId:message.leaseId,requests:message.requests,refused:message.refused===true,shownSubs:message.shownSubs,done:message.done,end:typeof message.end==='boolean'?message.end:null});
   return {ok:true,backoffUntil:budget.backoffUntil,changes:value?.fresh?.length || 0};
  }
  if(message.action==='enqueue'){return {ok:true,...await store.enqueue({...me,items:message.items})};}
  if(message.action==='record'){const value=await recordAndTell(me,message.records);return {ok:true,value:{unread:value.unread,changes:value.fresh?.length || 0}};}
  throw Error('Unknown monitoring action.');
 }
 chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(message?.scope!=='rt-removal' || ['context','cleared'].includes(message.action))return;
  handle(message,sender).then(respond,error=>respond({ok:false,error:error.message || 'Removal history is unavailable.'}));return true;
 });
 chrome.storage.onChanged?.addListener(async(changes,area)=>{
  if(area!=='local' || !changes['rt-settings-v1'])return;
  const cfg=cachedSettings=changes['rt-settings-v1'].newValue || {};if(cfg.ownRemoval===true && cfg.removalNotifications===true)return;
  for(const tab of await chrome.tabs.query({url:['https://reddit.com/*','https://www.reddit.com/*','https://new.reddit.com/*','https://sh.reddit.com/*']}))if(Number.isInteger(tab.id))await badge(tab.id,'');
 });
 // A closed tab frees the account's lease at once instead of after its 2 minutes.
 chrome.tabs?.onRemoved?.addListener(id=>{const bound=bindings.get(id);bindings.delete(id);if(bound)store.release({...bound,tabId:id}).catch(()=>{});});
 globalThis.RTRemovalBroker=Object.freeze({verify,notificationText});
})();
