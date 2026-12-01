'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');

function setup(html){
  const dom=new JSDOM('<!doctype html><body><main>'+html+'</main></body>',{url:'https://www.reddit.com/',runScripts:'outside-only',pretendToBeVisual:true}),W=dom.window,D=W.document;
  W.__rtTextSelectTest=true;W.eval(fs.readFileSync('extension/text-select.js','utf8'));
  const p=D.querySelector('.md p');if(p){const a=D.createElement('a');a.className='inner';a.href='/r/y/comments/b/z/';a.textContent='linked thread';p.append(a);}
  // Layout: the text node the test points at is under the pointer, at (10..210, 10..30).
  let node=null;const box={left:10,right:210,top:10,bottom:30,width:200,height:20};
  W.Range.prototype.getClientRects=function(){return this.startContainer===node || node && this.startContainer.contains(node) && this.endContainer.contains(node)?[box]:[];};
  W.Element.prototype.getBoundingClientRect=()=>({left:0,right:600,top:0,bottom:300,width:600,height:300});
  D.caretPositionFromPoint=x=>({offsetNode:node,offset:Math.max(0,Math.min(node.data.length,Math.round((x-10)/10)))});
  const controller=new W.RTTextSelect.Controller({win:W,doc:D});controller.configure({});
  const fire=(type,target,x,init={})=>{const e=new W.MouseEvent(type,{bubbles:true,cancelable:true,composed:true,clientX:x,clientY:20,detail:1,buttons:type==='mouseup'?0:1,...init});target.dispatchEvent(e);return e;};
  const drag=(target,text,init)=>{node=text;fire('mousedown',target,10,init);const start=fire('dragstart',target,13,init);for(const x of [13,40,60])fire('mousemove',target,x,init);const during=D.documentElement.hasAttribute('data-rt-text-selecting');fire('mouseup',target,60,init);const click=fire('click',target,60,init);return {start,during,click,text:String(W.getSelection())};};
  return {W,D,controller,fire,drag,point:text=>{node=text;},tick:()=>new Promise(r=>W.setTimeout(r,5))};
}
const CARD='<shreddit-feed><shreddit-post id="t3_a"><a slot="full-post-link" class="absolute inset-0" href="/r/x/comments/a/t/"></a><a class="author" href="/user/bob/">u/bob</a><a slot="title" href="/r/x/comments/a/t/">Hello selectable world</a><a slot="text-body" href="/r/x/comments/a/t/"><div class="md" id="t3_a-post-rtjson-content"><p>Body text here </p></div></a><button>Share</button></shreddit-post></shreddit-feed>';

test('a drag over a card’s title or text selects it, and the click it ends with never opens the card',async()=>{
  const s=setup(CARD),overlay=s.D.querySelector('[slot=full-post-link]');let opened=0;s.D.addEventListener('click',()=>opened++);
  for(const [text,want] of [[s.D.querySelector('[slot=title]').firstChild,'Hello'],[s.D.querySelector('p').firstChild,'Body ']]){
    const r=s.drag(overlay,text);
    assert.equal(r.text,want);assert.equal(r.start.defaultPrevented,true,'the link is not dragged');assert.equal(r.during,true);assert.equal(r.click.defaultPrevented,true);
    assert.equal(s.D.documentElement.hasAttribute('data-rt-text-selecting'),false);
    await s.tick();s.W.getSelection().removeAllRanges();await s.tick();
  }
  assert.equal(opened,0);
});
test('a press that is not a drag is Reddit’s own, with every modifier',async()=>{
  const s=setup(CARD),overlay=s.D.querySelector('[slot=full-post-link]'),text=s.D.querySelector('[slot=title]').firstChild;s.point(text);
  for(const init of [{},{ctrlKey:true},{metaKey:true},{shiftKey:true},{button:1}]){
    const down=s.fire('mousedown',overlay,20,init);s.fire('mousemove',overlay,22,init);s.fire('mouseup',overlay,22,init);const click=s.fire('click',overlay,22,init);
    assert.deepEqual([down.defaultPrevented,click.defaultPrevented,String(s.W.getSelection())],[false,false,'']);await s.tick();
  }
});
test('names, links written in the text, buttons, empty parts of the card and the open post keep their own drag',()=>{
  const s=setup(CARD),title=s.D.querySelector('[slot=title]').firstChild;
  for(const target of [s.D.querySelector('.author'),s.D.querySelector('.inner'),s.D.querySelector('button')]){
    const r=s.drag(target,target.firstChild);assert.deepEqual([r.start.defaultPrevented,r.during,r.text],[false,false,''],target.className || target.localName);
  }
  s.point(null);const overlay=s.D.querySelector('[slot=full-post-link]');s.fire('mousedown',overlay,20);assert.equal(s.fire('dragstart',overlay,24).defaultPrevented,false);s.fire('mouseup',overlay,24);
  s.D.querySelector('shreddit-post').setAttribute('view-context','CommentsPage');
  assert.equal(s.drag(overlay,title).during,false);
});
test('touch, and the setting off, change nothing',()=>{
  const s=setup(CARD),overlay=s.D.querySelector('[slot=full-post-link]'),title=s.D.querySelector('[slot=title]').firstChild;
  const touch=new s.W.Event('pointerdown',{bubbles:true});Object.defineProperty(touch,'pointerType',{value:'touch'});overlay.dispatchEvent(touch);
  assert.equal(s.drag(overlay,title).during,false);
  const mouse=new s.W.Event('pointerdown',{bubbles:true});Object.defineProperty(mouse,'pointerType',{value:'mouse'});overlay.dispatchEvent(mouse);
  s.controller.configure({cardTextSelect:false});assert.equal(s.drag(overlay,title).start.defaultPrevented,false);
  s.controller.configure({cardTextSelect:true});assert.equal(s.drag(overlay,title).text,'Hello');
});
test('over its selection the card’s link steps aside for the right click, a press there clears it, and then it is over',async()=>{
  const s=setup(CARD),overlay=s.D.querySelector('[slot=full-post-link]'),title=s.D.querySelector('[slot=title]'),root=s.D.documentElement;
  s.drag(overlay,title.firstChild);await s.tick();
  assert.equal(root.hasAttribute('data-rt-text-selected'),true);
  s.fire('mousedown',title,20,{button:2});assert.equal(String(s.W.getSelection()),'Hello','a right click keeps it');
  s.fire('mousedown',title,20);s.fire('mouseup',title,20);const click=s.fire('click',title,20);
  assert.deepEqual([click.defaultPrevented,String(s.W.getSelection())],[true,'']);
  s.D.dispatchEvent(new s.W.Event('selectionchange'));assert.equal(root.hasAttribute('data-rt-text-selected'),false);
  s.fire('mousedown',overlay,20);s.fire('mouseup',overlay,20);assert.equal(s.fire('click',overlay,20).defaultPrevented,false,'the next press opens the card');
});
test('text over the card’s own words only: labels for screen readers, menus and cut-off lines are not selectable',()=>{
  const s=setup('<shreddit-post><a slot="full-post-link" class="absolute inset-0" href="/r/x/comments/a/t/"><faceplate-screen-reader-content>Hidden words</faceplate-screen-reader-content></a><div style="overflow:hidden" id="clip"><p>Cut off</p></div></shreddit-post>'),overlay=s.D.querySelector('a');
  assert.equal(s.drag(overlay,s.D.querySelector('faceplate-screen-reader-content').firstChild).during,false);
  s.D.getElementById('clip').getBoundingClientRect=()=>({left:0,right:600,top:100,bottom:200,width:600,height:100});
  assert.equal(s.drag(overlay,s.D.querySelector('p').firstChild).during,false);
});
