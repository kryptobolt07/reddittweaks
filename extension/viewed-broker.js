/* Viewed-posts History messages (docs/viewed-history-spec.md). Only this extension's top-level Reddit pages may record
   or load, and only for the account signed in to that tab (verified by the removal broker's native check). */
(() => {
 'use strict';
 if(globalThis.RTViewedBroker)return;
 const store=globalThis.RTViewedStore.create({indexedDB:globalThis.indexedDB}),key='rt-settings-v1';
 const reddit=sender=>{try{const u=new URL(sender.url);return (sender.frameId==null || sender.frameId===0) && Number.isInteger(sender.tab?.id) && u.protocol==='https:' && !u.port && ['reddit.com','www.reddit.com','new.reddit.com','sh.reddit.com'].includes(u.hostname);}catch{return false;}};
 const popup=sender=>(sender?.frameId ?? 0)===0 && sender?.url?.split(/[?#]/,1)[0]===chrome.runtime.getURL?.('popup.html');
 const rulesOf=async()=>{const settings=globalThis.RTPostModel.normalizeSettings((await chrome.storage.local.get(key))?.[key]);return settings.postDiscovery?{limit:settings.historyLimit,nsfw:settings.historyNsfw}:{limit:20,nsfw:false};};
 // Reddit's 20 keeps nothing but NSFW posts, and those only while they are asked for; a longer History leaves them out otherwise.
 const kept=(item,{limit,nsfw})=>item?.over18===true?nsfw:limit!==20;
 async function handle(message,sender){
  if(sender?.id!==chrome.runtime.id)throw Error('Invalid extension sender.');
  if(['stats','clear'].includes(message.action)){
   if(!popup(sender))throw Error('Open the popup to manage History.');
   if(message.action==='stats')return {ok:true,accounts:await store.counts()};
   if(message.owner!==undefined && !/^t2_[a-z0-9]{1,13}$/i.test(message.owner))throw Error('Invalid account.');
   await store.clear({owner:message.owner});return {ok:true,cleared:true};
  }
  if(!['record','seed','load'].includes(message.action))throw Error('Unknown History action.');
  // Recording comes from a top-level Reddit page, keyed by the logged-in account ID the page carries (post pages have no
  // username). Reading the list needs the account verified in that tab, as Removed does.
  if(message.action==='record'){
   if(!reddit(sender) || !/^t2_[a-z0-9]{1,13}$/i.test(message.owner || ''))throw Error('History can only be recorded from Reddit.');
   const rules=await rulesOf();if(!kept(message.item,rules))return {ok:true,recorded:false};
   return {ok:true,recorded:await store.record({owner:message.owner,item:message.item,limit:rules.limit})};
  }
  const me=await globalThis.RTRemovalBroker?.verify(sender,message.username);
  if(!me || me.owner!==message.owner)throw Error('The signed-in account changed.');
  const rules=await rulesOf(),{limit}=rules;if(limit===20 && (!rules.nsfw || message.action==='seed'))return message.action==='seed'?{ok:true,recorded:false}:{ok:true,items:[],limit};
  if(message.action==='seed'){if(!Array.isArray(message.items) || message.items.length>100)throw Error('Invalid recent History.');return {ok:true,recorded:Boolean(await store.seed({owner:me.owner,items:message.items.filter(item=>kept(item,rules)),limit}))};}
  return {ok:true,items:(await store.load({owner:me.owner,limit})).filter(item=>kept(item,rules)),limit};
 }
 chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(message?.scope!=='rt-viewed')return;
  handle(message,sender).then(respond,error=>respond({ok:false,error:error.message || 'History is unavailable.'}));return true;
 });
 // Reddit's 20 means nothing is kept (but NSFW posts, if chosen): recorded views are deleted. A lower limit trims the
 // stored views, and turning NSFW posts off deletes those.
 chrome.storage.onChanged?.addListener(async(changes,area)=>{
  if(area!=='local' || !changes[key])return;
  const normalize=globalThis.RTPostModel.normalizeSettings;
  const old=normalize(changes[key].oldValue),next=normalize(changes[key].newValue),before=old.historyLimit,limit=next.historyLimit;
  if(limit===before && old.historyNsfw===next.historyNsfw)return;
  try{
   if(limit===20 && !next.historyNsfw){await store.clear();return;}
   if(old.historyNsfw && !next.historyNsfw)await store.clear({over18:true});
   if(limit===20 && before!==20)await store.clear({over18:false});
   if(limit>0 && (before===0 || limit<before))await store.trimAll(limit);
  }catch{}
 });
 globalThis.RTViewedBroker=Object.freeze({handle});
})();
