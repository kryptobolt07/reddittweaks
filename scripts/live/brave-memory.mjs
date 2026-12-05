#!/usr/bin/env node
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

const defaultPortFile = path.join(os.homedir(), '.config/BraveSoftware/Brave-Browser/DevToolsActivePort');
const logDirectory = fileURLToPath(new URL('../../artifacts/research/verify/brave-memory/', import.meta.url));
const help = `Usage:
  node scripts/live/brave-memory.mjs watch --url <exact open URL> [--seconds 1800] [--interval 2000] [--port-file <file>]
  node scripts/live/brave-memory.mjs send <socket> <status|pid|tree|detached|alloc-start|alloc-report|alloc-stop|stop>

Interval is in milliseconds. The first command holds one Brave connection until the run ends.`;

async function connect(portFile) {
  const [port, endpoint] = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/);
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535 || !/^\/devtools\/browser\/[\w-]+$/.test(endpoint)) {
    throw new Error('Invalid Brave DevToolsActivePort file.');
  }
  const ws = new WebSocket(`ws://127.0.0.1:${port}${endpoint}`);
  const pending = new Map();
  const listeners = new Set();
  let nextId = 0;
  ws.addEventListener('message', ({data}) => {
    const message = JSON.parse(data);
    const request = pending.get(message.id);
    if (request) {
      if (message.error) request.reject(new Error(`${request.method}: ${message.error.message}`));
      else request.resolve(message.result);
    } else if (message.method) {
      for (const listener of listeners) listener(message);
    }
  });
  ws.addEventListener('close', () => {
    for (const request of pending.values()) request.reject(new Error('Brave connection closed'));
    for (const listener of listeners) listener({method: 'connectionClosed'});
  });
  let timer;
  try {
    await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Brave did not approve the connection within five minutes.')), 300_000);
      const failed = () => reject(new Error('Brave refused the DevTools connection.'));
      ws.addEventListener('open', resolve, {once: true});
      ws.addEventListener('error', failed, {once: true});
      ws.addEventListener('close', failed, {once: true});
    });
  } catch (error) {
    ws.close();
    throw error;
  } finally {
    clearTimeout(timer);
  }
  return {
    listeners,
    close: () => ws.close(),
    call(method, params = {}, sessionId, timeoutMs = 6000) {
      if (ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('Brave connection closed'));
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        const settle = callback => result => {
          clearTimeout(timer);
          pending.delete(id);
          callback(result);
        };
        const timer = setTimeout(() => settle(reject)(new Error(`${method} timed out`)), timeoutMs);
        pending.set(id, {method, resolve: settle(resolve), reject: settle(reject)});
        try {
          ws.send(JSON.stringify({id, method, params, ...(sessionId && {sessionId})}));
        } catch (error) {
          pending.get(id)?.reject(error);
        }
      });
    },
  };
}

function residentMemory(pid) {
  if (!pid) return null;
  try {
    const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const keys = {VmRSS: 'rssKiB', RssAnon: 'anonymousRssKiB', RssFile: 'fileRssKiB', RssShmem: 'sharedRssKiB', VmSwap: 'swapKiB'};
    return Object.fromEntries([...status.matchAll(/^(VmRSS|RssAnon|RssFile|RssShmem|VmSwap):\s+(\d+) kB/gm)].map(([, key, n]) => [keys[key], Number(n)]));
  } catch {
    return null;
  }
}

// Runs inside the selected page. Returns numbers and fixed labels, not markup.
function census(origin) {
  if (location.origin !== origin) return {scopeChanged: true};
  const documentCounts = {nodes: 0, documents: 0, openShadowRoots: 0, templateContents: 0, inaccessibleFrames: 0};
  const feeds = [];
  const stack = [[document, null]];
  const maxNodes = 500_000;
  while (stack.length && documentCounts.nodes < maxNodes) {
    let [node, feed] = stack.pop();
    documentCounts.nodes++;
    if (node.nodeType === 9) documentCounts.documents++;
    if (node.nodeType === 1) {
      if (node.localName === 'shreddit-feed') {
        feed = {
          owner: node.dataset.rtUi === 'removed-feed' ? 'Removed' : node.hasAttribute('data-rt-ui') ? 'extension' : 'native',
          hidden: !!node.closest('[hidden],[data-rt-search-hidden]'),
          nodes: 0, cards: 0, skipped: 0, posts: 0, profileComments: 0,
          topStack: node.virtualization?.topStack?.length ?? null,
        };
        feeds.push(feed);
      }
      if (feed) {
        if (node.dataset?.rtUi === 'activity-item') feed.cards++;
        if (node.hasAttribute('data-rt-skip')) feed.skipped++;
        if (node.localName === 'shreddit-post') feed.posts++;
        if (node.localName === 'shreddit-profile-comment') feed.profileComments++;
      }
      if (node.shadowRoot) {
        documentCounts.openShadowRoots++;
        stack.push([node.shadowRoot, feed]);
      }
      if (node.localName === 'template' && node.content) {
        documentCounts.templateContents++;
        stack.push([node.content, feed]);
      }
      if (node.localName === 'iframe' || node.localName === 'frame') {
        if (node.contentDocument) stack.push([node.contentDocument, feed]);
        else documentCounts.inaccessibleFrames++;
      }
    }
    if (feed) feed.nodes++;
    for (let child = node.lastChild; child; child = child.previousSibling) stack.push([child, feed]);
  }
  return {visibility: document.visibilityState, ...documentCounts, truncated: stack.length > 0, feeds};
}

function summarizeDetached(entries = []) {
  const seenNodes = new Set(), seenRoots = new Set(), byRootTag = new Map();
  for (const {treeNode, retainedNodeIds} of entries) {
    if (!treeNode || seenRoots.has(treeNode.backendNodeId)) continue;
    seenRoots.add(treeNode.backendNodeId);
    const tag = treeNode.nodeName.toLowerCase();
    const group = byRootTag.get(tag) ?? {tag, roots: 0, uniqueNodes: 0, referencedNodes: 0};
    byRootTag.set(tag, group);
    group.roots++;
    group.referencedNodes += retainedNodeIds?.length ?? 0;
    const stack = [treeNode];
    while (stack.length) {
      const node = stack.pop();
      if (seenNodes.has(node.backendNodeId)) continue;
      seenNodes.add(node.backendNodeId);
      group.uniqueNodes++;
      for (const children of [node.children, node.shadowRoots, node.pseudoElements]) {
        if (children) for (const child of children) stack.push(child);
      }
      for (const child of [node.templateContent, node.contentDocument]) if (child) stack.push(child);
    }
  }
  return {roots: seenRoots.size, uniqueNodes: seenNodes.size, topRootTags: [...byRootTag.values()].sort((a, b) => b.uniqueNodes - a.uniqueNodes).slice(0, 20)};
}

function summarizeAllocations(profile) {
  const byFrame = new Map(), pending = [profile.head];
  let estimatedBytes = 0;
  while (pending.length) {
    const {callFrame: frame, selfSize, children} = pending.pop();
    if (children) for (const child of children) pending.push(child);
    if (!selfSize) continue;
    const url = URL.parse(frame.url);
    const script = url?.protocol === 'chrome-extension:' ? `extension:${url.hostname}${url.pathname}`
      : url?.hostname ? `${url.hostname}${url.pathname}` : '(internal or anonymous)';
    const location = `${script}:${frame.lineNumber + 1}:${frame.columnNumber + 1}`;
    const name = frame.functionName.slice(0, 100) || '(anonymous)';
    const key = `${location} ${name}`;
    const row = byFrame.get(key) ?? {location, function: name, estimatedBytes: 0};
    row.estimatedBytes += selfSize;
    byFrame.set(key, row);
    estimatedBytes += selfSize;
  }
  return {estimatedBytes, topFrames: [...byFrame.values()].sort((a, b) => b.estimatedBytes - a.estimatedBytes).slice(0, 20)};
}

async function rendererPid(cdp, evaluate) {
  const mark = `brave-memory-${randomUUID()}`;
  let pid = null, complete;
  const finished = new Promise(resolve => { complete = resolve; });
  const observe = event => {
    if (event.method === 'Tracing.tracingComplete') complete();
    if (event.method !== 'Tracing.dataCollected') return;
    for (const entry of event.params.value) {
      if (entry.name === 'TimeStamp' && entry.args?.data?.message === mark) pid = entry.pid;
    }
  };
  cdp.listeners.add(observe);
  let timer;
  try {
    await cdp.call('Tracing.start', {traceConfig: {
      includedCategories: ['devtools.timeline', 'blink.console'], recordMode: 'recordUntilFull', traceBufferSizeInKb: 1024,
    }});
    try {
      await evaluate(`console.timeStamp(${JSON.stringify(mark)})`);
    } finally {
      await cdp.call('Tracing.end');
    }
    await Promise.race([finished, new Promise(resolve => { timer = setTimeout(resolve, 2500); })]);
    return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
  } finally {
    clearTimeout(timer);
    cdp.listeners.delete(observe);
  }
}

async function watch({url, seconds, interval, portFile}) {
  const targetUrl = new URL(url);
  if (!['https:', 'http:'].includes(targetUrl.protocol)) throw new Error('Use an HTTP(S) page URL.');
  console.error('Waiting for one Brave DevTools connection. Approve the browser prompt if it appears.');
  const cdp = await connect(portFile);
  let server, socketDirectory, sessionId, nextSample, deadline, log;
  let state = 'starting', pid = null, last = null, diagnostic = null;
  let navigation = 0, failures = 0, sampling = false;
  const signals = new Map([['SIGINT', () => finish('interrupted')], ['SIGTERM', () => finish('terminated')]]);
  const write = (type, data) => {
    if (log) fs.appendFileSync(log, JSON.stringify({time: new Date().toISOString(), type, ...data}) + '\n', {mode: 0o600});
  };
  function finish(reason) {
    if (state !== 'starting' && state !== 'watching') return;
    state = reason;
    clearTimeout(nextSample);
    clearTimeout(deadline);
    for (const [signal, listener] of signals) process.off(signal, listener);
    try { write('end', {reason}); } finally {
      if (server?.listening) server.close();
      cdp.close();
    }
  }
  const call = (method, params, timeoutMs) => cdp.call(method, params, sessionId, timeoutMs);
  const evaluate = async expression => {
    const result = await call('Runtime.evaluate', {expression, returnByValue: true, silent: true});
    if (result.exceptionDetails) throw new Error('Page evaluation failed');
    return result.result.value;
  };
  const mapPid = async () => {
    const revision = navigation;
    const resolved = await rendererPid(cdp, evaluate);
    if (revision === navigation && state === 'watching') pid = resolved;
    return {pid};
  };
  async function sample() {
    if (state !== 'watching') return;
    if (!diagnostic) {
      const revision = navigation;
      try {
        const [dom, heap] = await Promise.all([call('Memory.getDOMCounters'), call('Runtime.getHeapUsage')]);
        if (state !== 'watching') return;
        if (revision === navigation) {
          last = {pid, ...residentMemory(pid), ...dom, ...heap};
          write('sample', last);
          failures = 0;
        }
      } catch (error) {
        if (state !== 'watching') return;
        write('sample-error', {message: error.message});
        if (++failures >= 3) { finish('counter requests failed'); return; }
      }
    }
    nextSample = setTimeout(sample, interval);
  }

  try {
    const {targetInfos} = await cdp.call('Target.getTargets');
    const tabs = targetInfos.filter(t => t.type === 'page' && t.url === targetUrl.href);
    if (tabs.length !== 1) throw new Error(`Expected exactly one matching open tab, found ${tabs.length}.`);
    const {targetId} = tabs[0];
    ({sessionId} = await cdp.call('Target.attachToTarget', {targetId, flatten: true}));
    cdp.listeners.add(({method, params, sessionId: eventSession}) => {
      if (state !== 'starting' && state !== 'watching') return;
      if (method === 'connectionClosed') finish('disconnected');
      if (method === 'Target.detachedFromTarget' && params.sessionId === sessionId) finish('tab detached');
      if (eventSession !== sessionId) return;
      if (method === 'Inspector.targetCrashed') finish('renderer crashed');
      if (method === 'Page.frameNavigated' && !params.frame.parentId) {
        navigation++;
        pid = null;
        if (URL.parse(params.frame.url)?.origin !== targetUrl.origin) finish('tab left the selected origin');
        else write('navigation', {});
      }
    });
    await call('Page.enable');
    await call('Inspector.enable');
    const {frameTree: {frame}} = await call('Page.getFrameTree');
    if (URL.parse(frame.url)?.origin !== targetUrl.origin || state !== 'starting') throw new Error('The selected tab left scope while connecting.');
    fs.mkdirSync(logDirectory, {recursive: true, mode: 0o700});
    log = path.join(logDirectory, `watch-${randomUUID()}.jsonl`);
    write('start', {seconds, interval});
    socketDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'brave-memory-'));
    const socketPath = path.join(socketDirectory, 'control.sock');
    const commands = new Map([
      ['pid', mapPid],
      ['tree', async () => evaluate(`(${census.toString()})(${JSON.stringify(targetUrl.origin)})`)],
      ['detached', async () => {
        const {sessionId: captureSession} = await cdp.call('Target.attachToTarget', {targetId, flatten: true});
        try {
          const {detachedNodes} = await cdp.call('DOM.getDetachedDomNodes', {}, captureSession, 30_000);
          return summarizeDetached(detachedNodes);
        } finally {
          await cdp.call('Target.detachFromTarget', {sessionId: captureSession});
        }
      }],
      ['alloc-start', async () => {
        if (!sampling) await call('HeapProfiler.startSampling', {samplingInterval: 262144});
        sampling = true;
        return {sampling};
      }],
      ['alloc-report', async () => {
        if (!sampling) throw new Error('Start allocation sampling first.');
        return summarizeAllocations((await call('HeapProfiler.getSamplingProfile')).profile);
      }],
      ['alloc-stop', async () => {
        if (!sampling) throw new Error('Start allocation sampling first.');
        const {profile} = await call('HeapProfiler.stopSampling');
        sampling = false;
        return summarizeAllocations(profile);
      }],
    ]);
    async function dispatch(command) {
      if (command === 'status') return {state, pid, sampling, diagnostic, last, log};
      if (command === 'stop') return {state: 'stopping'};
      if (!commands.has(command)) throw new Error('Unknown diagnostic command.');
      if (state !== 'watching') throw new Error('The monitor has stopped.');
      if (diagnostic) throw new Error(`Wait for ${diagnostic} to finish.`);
      diagnostic = command;
      try {
        const result = await commands.get(command)();
        write(command, result);
        return result;
      } finally { diagnostic = null; }
    }
    server = net.createServer(client => {
      client.setEncoding('utf8');
      client.setTimeout(1000, () => client.destroy());
      client.on('error', () => client.destroy());
      let input = '';
      const receive = async chunk => {
        input += chunk;
        if (input.length > 128) { client.destroy(); return; }
        if (!input.includes('\n')) return;
        client.removeListener('data', receive);
        client.setTimeout(0);
        const command = input.trim();
        try { client.end(JSON.stringify({result: await dispatch(command)}) + '\n'); }
        catch (error) { client.end(JSON.stringify({error: error.message}) + '\n'); }
        if (command === 'stop') finish('stopped');
      };
      client.on('data', receive);
    });
    const closed = new Promise(resolve => server.once('close', resolve));
    server.listen(socketPath);
    await once(server, 'listening');
    fs.chmodSync(socketPath, 0o600);
    if (state !== 'starting') throw new Error('Brave disconnected before monitoring started.');
    state = 'watching';
    for (const [signal, listener] of signals) process.once(signal, listener);
    deadline = setTimeout(() => finish('time limit reached'), seconds * 1000);
    console.log(JSON.stringify({socket: socketPath, log}));
    void sample();
    // The PID marker is best-effort. A concurrent trace may already own the browser tracer.
    diagnostic = 'pid';
    void mapPid().then(result => write('pid', result), error => write('pid-error', {message: error.message})).finally(() => { diagnostic = null; });
    await closed;
  } finally {
    finish('ended');
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    if (socketDirectory) fs.rmdirSync(socketDirectory);
  }
}

async function send(socket, command) {
  const client = net.createConnection(socket);
  client.setEncoding('utf8');
  await once(client, 'connect');
  client.write(`${command}\n`);
  let output = '';
  for await (const chunk of client) output += chunk;
  const {result, error} = JSON.parse(output);
  if (error) throw new Error(error);
  console.log(JSON.stringify(result, null, 2));
}

function integer(value, name, min, max) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be between ${min} and ${max}.`);
  return n;
}

try {
  const [action, ...args] = process.argv.slice(2);
  if (action === 'send' && args.length === 2) await send(...args);
  else if (action === 'watch') {
    const {values} = parseArgs({args, options: {
      url: {type: 'string'}, seconds: {type: 'string', default: '1800'}, interval: {type: 'string', default: '2000'},
      'port-file': {type: 'string', default: defaultPortFile},
    }});
    if (!values.url) throw new Error('Specify the exact URL with --url.');
    await watch({url: values.url, seconds: integer(values.seconds, '--seconds', 1, 14_400),
      interval: integer(values.interval, '--interval', 1000, 60_000), portFile: values['port-file']});
  } else {
    console.log(help);
    if (action && action !== '--help') process.exitCode = 1;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
