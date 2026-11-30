/* Directory coordination and saved-message storage. Reddit credentials stay in the page. */
importScripts('directory-model.js');
const Model=RCSDirectoryModel;
const cachePrefix='rcs-directory-v2:';
const oldPrefix='rcs-directory-v1:';
const leasePrefix='rcs-directory-lease:';
const backfillLeasePrefix='rcs-backfill-lease:';
const sessionPrefix='rcs-directory-session-v2:';
const trafficPrefix='rcs-traffic-v1:';
const cooldownPrefix='rcs-request-cooldown-v1:';
const recentPrefix='rcs-unified-recent:';
const scopedRecentPrefix='rt-recent-v1:';
// A server hint or a page script can never block directory requests for longer than this.
const maxCooldownMs=3600000;
let queue=Promise.resolve();
let backfillLeaseQueue=Promise.resolve();
function withBackfillLeases(work) {
  const result=backfillLeaseQueue.then(work);
  backfillLeaseQueue=result.catch(()=>{});
  return result;
}
chrome.storage.local.setAccessLevel?.({accessLevel:'TRUSTED_CONTEXTS'});
// The action opens as a tab in some phone browsers. Match the actual popup document in either host.
const isPopup=sender=>(sender.frameId ?? 0)===0 && sender.url?.split(/[?#]/,1)[0]===chrome.runtime.getURL('popup.html');
async function chatSearchEnabled() {
  try{const stored=await chrome.storage?.local?.get?.('rt-settings-v1');return stored?.['rt-settings-v1']?.chatSearch!==false;}
  catch{return true;}
}
const directoryCache=new Map();
function cacheDirectory(owner,entry) {
  directoryCache.delete(owner);
  directoryCache.set(owner,entry);
  while(directoryCache.size>10)directoryCache.delete(directoryCache.keys().next().value);
}
chrome.storage?.onChanged?.addListener?.((changes,area)=>{
  if(area!=='local')return;
  for(const key of Object.keys(changes)) {
    if(key.startsWith(cachePrefix)) {
      const owner=key.slice(cachePrefix.length),next=changes[key]?.newValue;
      if(next?.schema===2)cacheDirectory(owner,next);
      else directoryCache.delete(owner);
    } else if(key.startsWith(oldPrefix)) {
      directoryCache.delete(key.slice(oldPrefix.length));
    }
  }
});
async function entryFor(owner,{cached=false}={}) {
  if(cached && directoryCache.has(owner))return directoryCache.get(owner);
  const key=cachePrefix+owner;
  const stored=await chrome.storage.local.get([key,oldPrefix+owner]);
  if(stored[key]?.schema===2){cacheDirectory(owner,stored[key]);return stored[key];}
  if(stored[oldPrefix+owner]) {
    const entry=Model.normalise(stored[oldPrefix+owner],owner);
    await chrome.storage.local.set({[key]:entry});
    await chrome.storage.local.remove(oldPrefix+owner);
    cacheDirectory(owner,entry);return entry;
  }
  cacheDirectory(owner,undefined);
}
function mergeRecords(previous, additions) {
  const records=new Map((previous || []).map(record=>[record.id,record]));
  for(const record of additions || [])records.set(record.id,record);
  return [...records.values()];
}
async function handle(message,sender) {
  if(sender.id!==chrome.runtime.id || message?.scope!=='rcs-directory')return;
  if(message.action==='clear') {
    if(!isPopup(sender))throw Error('Open the extension popup to clear the cache.');
    const only=message.owner;
    if(only!==undefined && (typeof only!=='string' || !/^@[^:\s]{1,200}:[^\s]{1,200}$/.test(only)))throw Error('Invalid account');
    const keyOf=prefix=>key=>only?key===prefix+only:key.startsWith(prefix);
    const all=await chrome.storage.local.get(null);
    await chrome.storage.local.remove(Object.keys(all).filter(key=>[cachePrefix,oldPrefix,cooldownPrefix].some(prefix=>keyOf(prefix)(key))));
    if(only)directoryCache.delete(only);else directoryCache.clear();
    const session=await withBackfillLeases(async()=>{
      const saved=await chrome.storage.session.get(null);
      await chrome.storage.session.remove(Object.keys(saved).filter(key=>[leasePrefix,backfillLeasePrefix,sessionPrefix].some(prefix=>keyOf(prefix)(key))));
      return saved;
    });
    // Traffic state keeps a session copy of the cooldown; clearing must end a lockout but not live permits.
    const traffic={};for(const key of Object.keys(session))if(keyOf(trafficPrefix)(key))traffic[key]={...session[key],cooldownUntil:0};
    if(Object.keys(traffic).length)await chrome.storage.session.set(traffic);
    return {cleared:true};
  }
  const owner=message.owner;
  if(typeof owner!=='string' || !/^@[^:\s]{1,200}:[^\s]{1,200}$/.test(owner))throw Error('Invalid account');
  const holder=sender.tab?.id+':'+(sender.documentId || sender.frameId || 0);
  const now=Date.now();
  if(message.action==='detach') {
    const leaseKey=leasePrefix+owner,backfillKey=backfillLeasePrefix+owner,trafficKey=trafficPrefix+owner;
    const saved=await withBackfillLeases(async()=>{
      const current=await chrome.storage.session.get([leaseKey,backfillKey,trafficKey]);
      if(current[backfillKey]?.holder===holder)await chrome.storage.session.remove(backfillKey);
      return current;
    });
    if(saved[leaseKey]?.holder===holder)await chrome.storage.session.remove(leaseKey);
    if(saved[trafficKey])await chrome.storage.session.set({[trafficKey]:{...saved[trafficKey],permits:saved[trafficKey].permits.filter(p=>p.holder!==holder)}});
    return {detached:true};
  }
  if(message.action.startsWith('traffic-')) {
    const key=trafficPrefix+owner;
    const traffic=(await chrome.storage.session.get(key))[key] || {permits:[],cooldownUntil:0};
    const cooldownKey=cooldownPrefix+owner;
    const cooldown=(await chrome.storage.local.get(cooldownKey))[cooldownKey];
    // Values saved before the cap (or edited storage) are clamped on read as well.
    const bounded=value=>Number.isFinite(value) && value>now ? Math.min(value,now+maxCooldownMs) : 0;
    traffic.cooldownUntil=Math.max(bounded(traffic.cooldownUntil),bounded(cooldown?.until));
    traffic.permits=traffic.permits.filter(permit=>permit.expires>now);
    if(message.action==='traffic-cooldown') {
      // Past or invalid hints are ignored rather than stored.
      const until=bounded(message.until);
      if(until>traffic.cooldownUntil) {
        traffic.cooldownUntil=until;
        await chrome.storage.local.set({[cooldownKey]:{until}});
      }
    } else if(message.action==='traffic-acquire') {
      if(traffic.cooldownUntil>now)return {busy:true,waitMs:Math.min(1000,traffic.cooldownUntil-now),cooldown:true};
      if(traffic.permits.length>=2 || message.priority!=='interactive' && traffic.permits.some(p=>p.priority!=='interactive'))return {busy:true,waitMs:250};
      const token=crypto.randomUUID();
      traffic.permits.push({token,holder,priority:message.priority==='interactive'?'interactive':'background',expires:now+120000});
      await chrome.storage.session.set({[key]:traffic});return {token};
    } else if(message.action==='traffic-renew') {
      const permit=traffic.permits.find(p=>p.token===message.token&&p.holder===holder);
      if(!permit)throw Error('Request coordination expired');
      permit.expires=now+120000;
    } else if(message.action==='traffic-release')traffic.permits=traffic.permits.filter(p=>p.token!==message.token||p.holder!==holder);
    else throw Error('Unknown request operation');
    await chrome.storage.session.set({[key]:traffic});return {cooldownUntil:traffic.cooldownUntil};
  }
  const key=cachePrefix+owner,leaseKey=leasePrefix+owner,sessionKey=sessionPrefix+owner;
  if(message.action==='renew' || message.action==='release'){
    const lease=(await chrome.storage.session.get(leaseKey))[leaseKey];
    if(!lease || lease.token!==message.token || lease.holder!==holder || !(lease.expires>now))throw Error('Directory update expired. Please retry.');
    if(message.action==='release'){await chrome.storage.session.remove(leaseKey);return {released:true};}
    await chrome.storage.session.set({[leaseKey]:{...lease,expires:now+90000}});return {renewed:true};
  }
  const stored=await chrome.storage.session.get([leaseKey,sessionKey]);
  const lease=stored[leaseKey],session=stored[sessionKey] || {};
  const entry=await entryFor(owner);
  const reply={entry:Model.view(entry),verifiedAt:session.verifiedAt || 0};
  if(message.action==='read')return reply;
  if(message.action==='invalidate') {await chrome.storage.session.remove(sessionKey);return {...reply,verifiedAt:0};}
  if(message.action==='identity-state') {
    if(!await chatSearchEnabled())return {changed:false,disabled:true};
    // A classification of an unavailable account needs no directory lease: it only sets two fields on a person
    // already saved, and this handler runs inside the same serialized queue as every directory write.
    if(!entry || !Array.isArray(message.states))return {changed:false};
    const identityMap={...entry.identities},accountStates={...(entry.accountStates || {})};let changed=false;
    for(const state of message.states.slice(0,50)) {
      const saved=identityMap[state?.id],kind=Model.accountState(state?.accountState);
      if(!saved?.accountUnavailable || !Number.isFinite(state.accountStateCheckedAt))continue;
      const known=accountStates[saved.id];
      if(kind){if(known?.state===kind && known.checkedAt>=state.accountStateCheckedAt)continue;accountStates[saved.id]={state:kind,checkedAt:state.accountStateCheckedAt};}
      // A check without an answer only records when it happened.
      if(saved.accountStateCheckedAt>=state.accountStateCheckedAt && !kind)continue;
      identityMap[saved.id]=Model.identity({...saved,accountState:kind || known?.state || saved.accountState,accountStateCheckedAt:state.accountStateCheckedAt});changed=true;
    }
    if(!changed)return {changed:false};
    const saved=Model.normalise({...entry,identities:identityMap,accountStates},owner);
    await chrome.storage.local.set({[key]:saved});cacheDirectory(owner,saved);return {changed:true,entry:Model.view(saved)};
  }
  const owns=Boolean(lease && lease.token===message.token && lease.holder===holder && lease.expires>now);
  if(message.action==='acquire') {
    if(lease && lease.expires>now)return {...reply,busy:true};
    const token=crypto.randomUUID();
    await chrome.storage.session.set({[leaseKey]:{token,holder,expires:now+90000}});
    return {...reply,token};
  }
  if(!owns)throw Error('Directory update expired. Please retry.');
  if(message.action==='publish' || message.action==='checkpoint') {
    if(!await chatSearchEnabled()) {
      if(message.action==='publish')await chrome.storage.session.remove(leaseKey);
      return {...reply,disabled:true};
    }
    if(!Array.isArray(message.records))throw Error('Invalid directory');
    const previous=Model.view(entry),identityMap={...(entry?.identities || {})};
    for(const person of message.identities || []) {
      const incoming=Model.identity(person);if(incoming)identityMap[incoming.id]=Model.mergeIdentity(identityMap[incoming.id],incoming);
    }
    // Absence from a scan is not evidence of permanent conversation deletion.
    const records=mergeRecords(previous?.records,message.records);
    const complete=message.action==='publish' && message.full===true || message.discoveryComplete===true;
    const directoryComplete=complete || Boolean(entry?.directoryComplete),activityComplete=message.activityComplete===true || Boolean(entry?.activityComplete);
    const saved=Model.normalise({records,identities:identityMap,accountStates:entry?.accountStates,revision:message.revision || entry?.revision || '',
      nativeRevision:message.nativeRevision || entry?.nativeRevision || '',
      directoryComplete,activityComplete,
      directoryCursor:directoryComplete ? null : Object.hasOwn(message,'directoryCursor') ? message.directoryCursor : entry?.directoryCursor,
      activityCursor:activityComplete ? null : Object.hasOwn(message,'activityCursor') ? message.activityCursor : entry?.activityCursor,
      directoryVerifiedAt:complete ? now : entry?.directoryVerifiedAt || 0},owner);
    await chrome.storage.local.set({[key]:saved});cacheDirectory(owner,saved);
    if(complete)await chrome.storage.session.set({[sessionKey]:{verifiedAt:now}});
    if(message.action==='publish')await chrome.storage.session.remove(leaseKey);
    return {entry:Model.view(saved),verifiedAt:complete ? now : reply.verifiedAt};
  }
  throw Error('Unknown cache operation');
}
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(message?.scope!=='rcs-directory')return;
  const result=queue.then(()=>handle(message,sender));queue=result.catch(()=>{});
  result.then(value=>respond({ok:true,...value}),()=>respond({ok:false,error:'Unable to coordinate the username cache. Please retry.'}));
  return true;
});

/* Independent write queue: directory refreshes cannot block saved-message searches. */
importScripts('search-core.js','message-store.js','message-accounts.js');
const messageStatsKey='rcs-message-stats-v2';
const oldMessageStatsKey='rcs-message-stats-v1';
let messageStatsCache=undefined;
let messageStatsWork=Promise.resolve();
let pendingGlobalStats=null;
const emptyMessageStats=()=>({messages:0,rooms:0,completeRooms:0,approxBytes:0});
const messageStatNames=Object.keys(emptyMessageStats());
// Per account: {owner:{name,avatar,stats}}.
function validMessageStats(entry) {
  return Boolean(entry && entry.accounts && typeof entry.accounts==='object' && Object.entries(entry.accounts).every(([owner,account])=>
    RCSMessageStore.ownerOK(owner) && account?.stats && messageStatNames.every(name=>Number.isFinite(account.stats[name]) && account.stats[name]>=0)));
}
async function readMessageStatsCache() {
  if(messageStatsCache!==undefined)return messageStatsCache;
  try{
    const stored=await chrome.storage?.local?.get?.(messageStatsKey);
    const entry=stored?.[messageStatsKey];
    if(messageStatsCache===undefined)messageStatsCache=validMessageStats(entry)?entry:null;
    // The combined totals earlier versions kept.
    await chrome.storage?.local?.remove?.(oldMessageStatsKey);
  }catch{if(messageStatsCache===undefined)messageStatsCache=null;}
  return messageStatsCache;
}
function updateMessageStatsCache(delta) {
  messageStatsWork=messageStatsWork.then(async()=>{
    if(delta.clearAll){
      messageStatsCache={accounts:{}};
      await chrome.storage?.local?.remove?.([messageStatsKey,oldMessageStatsKey]);
      return;
    }
    const current=await readMessageStatsCache();
    if(!current)return;
    const accounts={...current.accounts};
    if(delta.removed)delete accounts[delta.owner];
    else{
      const before=accounts[delta.owner] || {stats:emptyMessageStats()};
      accounts[delta.owner]={...before,stats:Object.fromEntries(messageStatNames.map(name=>[name,Math.max(0,before.stats[name]+(delta[name] || 0))]))};
    }
    messageStatsCache={accounts};
    await chrome.storage?.local?.set?.({[messageStatsKey]:messageStatsCache});
  }).catch(()=>{});
}
// The saved account's current name first, then what chat itself has recorded for the account.
async function messageAccountList(accounts) {
  let saved=[];
  try{saved=(await chrome.storage?.local?.get?.('rt-accounts-v1'))?.['rt-accounts-v1']?.accounts || [];}catch{}
  const list=await Promise.all(Object.entries(accounts).map(async([owner,account])=>{
    const known=saved.find(item=>'@'+item?.owner===owner.split(':')[0]);
    const person=known?.username?null:(await entryFor(owner,{cached:true}).catch(()=>null))?.identities?.[owner];
    const name=known?.username || (person?.name && person.name!=='You'?person.name:'') || account.name || '';
    return {owner,name:String(name).replace(/^u\//,''),stats:{...account.stats}};
  }));
  return list.sort((a,b)=>b.stats.messages-a.stats.messages || a.name.localeCompare(b.name) || a.owner.localeCompare(b.owner));
}
async function globalMessageStats() {
  const total=async accounts=>{
    const stats=emptyMessageStats();
    for(const account of Object.values(accounts))for(const name of messageStatNames)stats[name]+=account.stats[name];
    return {persistent:messages.persistent,accounts:Object.keys(accounts).length,stats,list:await messageAccountList(accounts)};
  };
  await messageStatsWork;
  const cached=await readMessageStatsCache();
  if(cached)return total(cached.accounts);
  if(!pendingGlobalStats){
    pendingGlobalStats=(async()=>{
      const epoch=messages.writeEpoch;
      const accounts=Object.fromEntries((await messages.accounts()).map(({owner,name,stats})=>[owner,{name,stats}]));
      if(messages.writeEpoch===epoch){
        messageStatsWork=messageStatsWork.then(async()=>{
          if(messages.writeEpoch!==epoch)return;
          messageStatsCache={accounts};
          await chrome.storage?.local?.set?.({[messageStatsKey]:messageStatsCache});
        }).catch(()=>{});
      }
      return total(accounts);
    })().finally(()=>{pendingGlobalStats=null;});
  }
  return pendingGlobalStats;
}
// Moving an account to its own database can outlast the worker's idle limit; an extension call now and then extends it.
let lastKeepAlive=0;
const messages=new RCSMessageAccounts.Accounts({onStatsDelta:updateMessageStatsCache,copyDelay:1500,onWorking(){
  const now=Date.now();
  if(now-lastKeepAlive>15000){lastKeepAlive=now;try{chrome.runtime.getPlatformInfo?.(()=>{});}catch{}}
}});
// An update moves every account's saved messages right away, so nothing waits for chat to be opened.
chrome.runtime.onInstalled?.addListener(()=>{messages.resume({recheck:true}).catch(()=>{});});
chrome.runtime.onStartup?.addListener(()=>{messages.resume().catch(()=>{});});
let messageQueue=Promise.resolve();
async function notifyMessageTabs(owner,cleared=false,roomIds,coverageChanged=false) {
  const tabs=await chrome.tabs.query({});
  await Promise.all(tabs.map(tab=>chrome.tabs.sendMessage(tab.id,{scope:'rcs-messages-changed',owner,cleared,...(roomIds?{roomIds}:{}),...(coverageChanged?{coverageChanged:true}:{})}).catch(()=>{})));
}
async function handleBackfillLease(message,sender) {
  const owner=message.owner;
  if(!RCSMessageStore.ownerOK(owner))throw Error('Invalid account');
  const holder=sender.tab?.id+':'+(sender.documentId || sender.frameId || 0);
  const key=backfillLeasePrefix+owner,now=Date.now();
  const lease=(await chrome.storage.session.get(key))[key];
  const active=Boolean(lease && lease.expires>now);
  if(message.op==='acquire'){
    if(active && lease.holder!==holder)return {busy:true};
    const token=crypto.randomUUID();
    await chrome.storage.session.set({[key]:{token,holder,expires:now+90000}});
    return {token};
  }
  if(message.op==='renew'){
    if(!active || lease.token!==message.token || lease.holder!==holder)return {expired:true};
    await chrome.storage.session.set({[key]:{...lease,expires:now+90000}});
    return {renewed:true};
  }
  if(message.op==='release'){
    if(lease && lease.holder===holder && (!message.token || lease.token===message.token))await chrome.storage.session.remove(key);
    return {released:true};
  }
  throw Error('Unknown backfill lease operation');
}
async function handleMessages(message,sender,sendRoomRecords) {
  if(sender.id!==chrome.runtime.id)throw Error('Invalid sender');
  const popup=isPopup(sender);
  if(!popup && !/^https:\/\/([a-z0-9-]+\.)*reddit\.com\//i.test(sender.url || sender.tab?.url || ''))throw Error('Invalid message origin');
  if(message.action==='clear') {
    if(!popup)throw Error('Open the extension popup to clear saved messages.');
    if(message.owner && !RCSMessageStore.ownerOK(message.owner))throw Error('Invalid account');
    await messages.clear(message.owner);
    // Recent searches are typed message queries: they are cleared with the messages they came from.
    // Profile and subreddit recents (rt-recent-v1:) are cleared the same way, for every scope.
    // Profile and subreddit recents use the bare t2_ id; chat uses @t2_…:reddit.com.
    if(message.owner)await chrome.storage.local.remove([recentPrefix+message.owner,scopedRecentPrefix+message.owner,scopedRecentPrefix+message.owner.slice(1).split(':')[0]]);
    else {const all=await chrome.storage.local.get(null);await chrome.storage.local.remove(Object.keys(all).filter(key=>key.startsWith(recentPrefix) || key.startsWith(scopedRecentPrefix)));}
    await notifyMessageTabs(message.owner || null,true);return {cleared:true};
  }
  if(message.action==='stats' && popup)return message.owner?messages.stats(message.owner,{committed:true}):globalMessageStats();
  if(!RCSMessageStore.ownerOK(message.owner))throw Error('Invalid account');
  if(message.action==='backfill-lease')return withBackfillLeases(()=>handleBackfillLease(message,sender));
  if(message.action==='coverage')return messages.coverage(message.owner,message.roomIds);
  if(message.action==='mark-inaccessible'){if(!await chatSearchEnabled())return {disabled:true};const result=await messages.markInaccessible(message.owner,message.roomId,message.status);await notifyMessageTabs(message.owner,false,[message.roomId],true);return result;}
  if(message.action==='update-heads'){if(!await chatSearchEnabled())return {disabled:true};return messages.updateHeads(message.owner,message.heads);}
  if(message.action==='ingest') {if(!await chatSearchEnabled())return {changed:false,disabled:true};const result=await messages.ingest(message);if(result.changed!==false || result.coverageChanged)await notifyMessageTabs(message.owner,false,result.roomIds,Boolean(result.coverageChanged));return result;}
  // Layout hints do not broadcast message changes or restart active searches.
  if(message.action==='image-dimensions')return await chatSearchEnabled()?messages.rememberDimensions(message):{changed:false,disabled:true};
  if(message.action==='mark-native-import-complete'){if(!await chatSearchEnabled())return {nativeImportComplete:false,disabled:true};await messages.importState(message.owner,true);return {nativeImportComplete:true};}
  if(message.action==='stats')return messages.stats(message.owner,{committed:true});
  if(message.action==='summaries')return messages.summaries(message.owner,{committed:true});
  if(message.action==='search')return messages.search(message.owner,{...message,committed:true},await entryFor(message.owner,{cached:true}));
  if(message.action==='search-count'){
    const needsDir=Boolean(message.from && message.from!=='all' || typeof message.query==='string' && /from:/i.test(message.query));
    return messages.searchCount(message.owner,{...message,committed:true},needsDir?await entryFor(message.owner,{cached:true}):undefined);
  }
  if(message.action==='room') {
    if(typeof message.roomId!=='string' || !message.roomId || message.roomId.length>1000)throw Error('Invalid room');
    return messages.room(message.owner,message.roomId,await entryFor(message.owner,{cached:true}),{committed:true,send:sendRoomRecords});
  }
  throw Error('Unknown message operation');
}
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  // Answer without opening storage or joining any queue. A timeout probe must
  // distinguish a slow database read from a worker that cannot receive work.
  if(message?.scope==='rcs-cache-health'){respond({ok:sender.id===chrome.runtime.id});return;}
  if(message?.scope!=='rcs-messages')return;
  // Reads see committed data without joining the capture/clear mutation queue.
  // Mutations retain their order and native producers still wait for their ack.
  const reading=['search','search-count','room','stats','summaries','coverage','backfill-lease'].includes(message.action);
  const result=reading?handleMessages(message,sender):messageQueue.then(()=>handleMessages(message,sender));if(!reading)messageQueue=result.catch(()=>{});
  result.then(value=>respond({ok:true,...value}),error=>respond({ok:false,error:error?.message || 'Unable to save messages. Please retry.'}));return true;
});

chrome.runtime.onConnect?.addListener(port=>{
  if(port.name!=='rcs-room-snapshot')return;
  let closed=false;
  port.onDisconnect.addListener(()=>{closed=true;});
  const send=value=>{
    if(closed)throw Error('Room snapshot reader disconnected');
    port.postMessage(value);
  };
  const read=({owner,roomId}={})=>{
    port.onMessage.removeListener(read);
    handleMessages({action:'room',owner,roomId},port.sender,records=>send({records})).then(
      result=>send({ok:true,result}),
      error=>{if(!closed)send({ok:false,error:error?.message || 'Unable to read saved messages'});}
    ).catch(()=>{});
  };
  port.onMessage.addListener(read);
});

/* Public post archives have their own bounded transport and never join chat queues. */
importScripts('removal-model.js','removal-store.js','removal-broker.js');
importScripts('archive-memo.js','post-broker.js');
// Viewed-posts History beyond Reddit's 20 (docs/viewed-history-spec.md); needs post-model from post-broker.
importScripts('viewed-store.js','viewed-broker.js');
importScripts('raffler-broker.js');
importScripts('download-model.js','download-broker.js');
// Saved Reddit accounts and session swaps (docs/account-switcher-spec.md); needs post-model from post-broker.
importScripts('account-broker.js');
importScripts('embed-player-hosts.js');
importScripts('embed-poster-broker.js');
importScripts('visual-search-model.js','visual-search-broker.js');

// Chrome drops dynamic scripts on unpacked extension reload. The existing host grant is the opt-in to restore them.
let embedRegistration;
const ensureEmbedScripts=()=>embedRegistration ||= RTEmbedHosts.ensureScripts(chrome).catch(()=>false).finally(()=>{embedRegistration=null;});
chrome.runtime.onInstalled?.addListener(ensureEmbedScripts);
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(message?.scope!=='rt-embed-direct')return;
  let origin='';try{origin=new URL(sender.url).origin;}catch{}
  if(sender.id!==chrome.runtime.id || sender.frameId!==0 || !RTEmbedHosts.redditOrigins.includes(origin)){respond(false);return;}
  // {core, origins}: the page expects a frame to drive itself only where its provider is granted.
  ensureEmbedScripts().then(async core=>{
    if(!core){respond({core:false,origins:[]});return;}
    const {hosts}=await RTEmbedHosts.access(chrome).catch(()=>({hosts:[]}));
    respond({core:true,origins:hosts.map(host=>'https://'+host)});
  },()=>respond({core:false,origins:[]}));
  return true;
});
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(message?.scope!=='rt-embed-player')return;
  let origin='';try{origin=new URL(sender.tab?.url).origin;}catch{}
  const authorized=sender.id===chrome.runtime.id && sender.frameId>0 && Boolean(RTEmbedHosts.playerOrigin(sender.url)) && RTEmbedHosts.redditOrigins.includes(origin);
  if(!authorized){respond({authorized:false,holdFeed:false});return;}
  Promise.resolve(chrome.storage?.local?.get?.('rt-settings-v1')).then(stored=>{
    const settings=globalThis.RTPostModel?.normalizeSettings?.(stored?.['rt-settings-v1']);
    respond({authorized:true,holdFeed:Boolean(settings && (settings.embedStart!=='default' || settings.videoDirectOpen==='paused'))});
  },()=>respond({authorized:true,holdFeed:false}));
  return true;
});
