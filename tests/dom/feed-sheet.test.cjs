const { withRuntime } = require('../helpers/runtime.cjs');
const { stylePage } = require('../helpers/computed-style-pages.cjs');
// Phone Feed options sheet (docs/feed-options-sheet-spec.md): generic sheet behaviour.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { installClock } = require('../helpers/clock.cjs');
const flush = async (clock) => {
  for (let i = 0; i < 6; i++) {
    await new Promise((r) => setTimeout(r, 0));
    if (clock) await clock.tickAsync(0); // window timers due now run on the page's virtual clock
  }
};
function page(t, virtual = false) {
  const dom = new JSDOM('<!doctype html><body><button id="opener">Feed options</button></body>', {
      url: 'https://www.reddit.com/user/Example/',
      runScripts: 'outside-only',
      pretendToBeVisual: true
    }),
    W = dom.window;
  t.after(() => W.close());
  const clock = virtual ? installClock(t, W) : null; // the sheet's tap guard runs on virtual time
  W.eval(fs.readFileSync('extension/feed-sheet.js', 'utf8'));
  return { W, d: W.document, clock };
}

test('the sheet is a labelled dialog with a title, a round close button, rows, dividers and chips', async (t) => {
  const { W, d } = page(t),
    picked = [];
  let closed = 0;
  const opener = d.getElementById('opener');
  opener.focus();
  W.RTFeedSheet.open({
    title: 'Feed options',
    returnFocus: opener,
    onClose: () => closed++,
    build: (body, ui) => {
      ui.row({ label: 'Hot', href: '/user/Example/?sort=hot' });
      ui.row({ label: 'New', selected: true, href: '/user/Example/?sort=new' });
      ui.divider();
      ui.title('Filter');
      ui.chips('Activity', [
        { label: 'All activity', selected: true, onSelect: () => picked.push('all') },
        { label: 'Hidden', onSelect: () => picked.push('hidden') }
      ]);
    }
  });
  const sheet = d.querySelector('[data-rt-ui="feed-sheet"] [role="dialog"]');
  assert.equal(sheet.getAttribute('aria-modal'), 'true');
  assert.equal(d.getElementById(sheet.getAttribute('aria-labelledby')).textContent, 'Feed options');
  assert.equal(d.activeElement, d.querySelector('.rt-fsheet-close'), 'focus starts on Close');
  assert.equal(d.querySelector('.rt-fsheet-back').hidden, true);
  assert.deepEqual(
    [...d.querySelectorAll('.rt-fsheet-row')].map(
      (r) => r.tagName + ':' + r.textContent + ':' + (r.getAttribute('aria-current') || '')
    ),
    ['A:Hot:', 'A:New:true']
  );
  assert.equal(
    d.querySelector('.rt-fsheet-row[aria-current] [data-rt-sheet-icon="check"]') !== null,
    true,
    'current sort is checked'
  );
  assert.ok(d.querySelector('.rt-fsheet-divider'));
  assert.equal(d.querySelector('.rt-fsheet-section').textContent, 'Filter');
  const chips = [...d.querySelectorAll('.rt-fsheet-chip')];
  assert.deepEqual(
    chips.map((c) => c.getAttribute('aria-pressed')),
    ['true', 'false']
  );
  chips[1].click();
  assert.deepEqual(picked, ['hidden']);
  assert.equal(d.querySelector('[data-rt-ui="feed-sheet"]'), null, 'a single choice closes the sheet');
  assert.equal(closed, 1);
  assert.equal(d.activeElement, opener, 'focus returns to Feed options');
});
test('drill-in pages have Back; Escape goes back first; choices that stay open rebuild in place; the backdrop closes', async (t) => {
  const { W, d, clock } = page(t, true);
  let count = 0;
  W.RTFeedSheet.open({
    title: 'Feed options',
    build: (body, ui) => {
      ui.chips('Post type', [
        { heading: 'Text' },
        { label: 'Text ' + count, selected: count > 0, keepOpen: true, onSelect: () => count++ }
      ]);
      ui.row({
        label: 'Top',
        subtitle: 'Today',
        chevron: true,
        keepOpen: true,
        onSelect: () =>
          ui.push({
            title: 'Top',
            build: (b, page) => {
              page.row({ label: 'Now', href: '/?sort=top&t=hour' });
            }
          })
      });
    }
  });
  assert.equal(d.querySelector('.rt-fsheet-chip-heading').textContent, 'Text');
  d.querySelector('.rt-fsheet-chip').click();
  await flush(clock);
  assert.equal(d.querySelector('.rt-fsheet-chip').textContent, 'Text 1', 'rebuilt after the menu applied it');
  assert.equal(d.querySelector('.rt-fsheet-chip').getAttribute('aria-pressed'), 'true');
  assert.ok(d.querySelector('.rt-fsheet-row [data-rt-sheet-icon="next"]'), 'chevron for a second choice');
  assert.equal(d.querySelector('.rt-fsheet-sub').textContent, 'Today');
  [...d.querySelectorAll('.rt-fsheet-row')].find((r) => r.textContent.startsWith('Top')).click();
  await flush(clock);
  assert.equal(d.querySelector('.rt-fsheet-title').textContent, 'Top');
  assert.equal(d.querySelector('.rt-fsheet-back').hidden, false);
  assert.equal(d.querySelector('.rt-fsheet-row').getAttribute('href'), '/?sort=top&t=hour');
  d.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(d.querySelector('.rt-fsheet-title').textContent, 'Feed options', 'Escape goes back');
  await clock.tickAsync(400);
  d.querySelector('.rt-fsheet-scrim').click();
  assert.equal(W.RTFeedSheet.isOpen(), false);
});
test('the tap that opens the sheet cannot immediately close it through the backdrop', async (t) => {
  const { W, d, clock } = page(t, true);
  W.RTFeedSheet.open({ title: 'Feed options', build: (body, ui) => ui.row({ label: 'Hot' }) });
  d.querySelector('.rt-fsheet-scrim').click();
  assert.equal(W.RTFeedSheet.isOpen(), true, 'the opening tap is ignored');
  await clock.tickAsync(400);
  d.querySelector('.rt-fsheet-scrim').click();
  assert.equal(W.RTFeedSheet.isOpen(), false, 'a later backdrop tap still closes');
});
test('a lent node (the community picker) goes back home when its page closes', async (t) => {
  const { W, d } = page(t);
  const home = d.createElement('div'),
    picker = d.createElement('div');
  picker.id = 'picker';
  home.append(picker);
  d.body.append(home);
  W.RTFeedSheet.open({ title: 'Community', build: (body, ui) => ui.lend(picker, () => home.append(picker)) });
  assert.ok(d.querySelector('.rt-fsheet #picker'));
  W.RTFeedSheet.close();
  assert.equal(picker.parentElement, home);
});
test('the sheet resets page margins so it sits flush on the bottom edge (Reddit gives section a 16px bottom margin)', (t) => {
  const css = fs.readFileSync('extension/post-discovery.css', 'utf8');
  const page = stylePage(
    t,
    css,
    '<dialog class="rt-fsheet-root" open><div class="rt-fsheet"><div class="rt-fsheet-row"></div><div class="rt-fsheet-panel" data-rt-fill></div><div class="rt-fsheet-avatar"><img></div></div></dialog><div class="rt-inline-menu rt-inline-sheet"></div><div class="rt-account-row"><a><span>i</span></a></div>'
  );
  const sheet = page.style('.rt-fsheet');
  assert.equal(sheet.position, 'relative');
  assert.equal(sheet.boxSizing, 'border-box');
  assert.equal(sheet.width, '100%');
  assert.equal(sheet.margin, '0px');
  assert.equal(sheet.maxHeight, 'min(65dvh, 480px)', 'sheet stays comfortably proportioned on phones');
  assert.equal(
    page.style('.rt-inline-menu.rt-inline-sheet').maxHeight,
    'min(65dvh, 480px)',
    'inline mobile sheets use the same cap'
  );
  assert.equal(
    page.style('.rt-fsheet-row').minHeight,
    '44px',
    'rows stay compact while preserving 44px touch targets'
  );
  const panel = page.style('.rt-fsheet-panel');
  assert.equal(panel.flex, '1 1 auto', 'custom panels can fill and scroll cleanly inside the sheet');
  assert.equal(panel.minHeight, '0');
  assert.equal(panel.overflow, 'hidden');
  assert.equal(
    page.style('.rt-fsheet-avatar img').margin,
    '0px',
    'Reddit’s img margin must not lift the avatar out of its circle'
  );
  assert.equal(
    page.style('.rt-account-row>a span').pointerEvents,
    'none',
    'the icon and chevron cannot swallow the row tap'
  );
});
test('custom panels mount inline content with flush/fill layout and run onLeave cleanup on pop and close', async (t) => {
  const { W, d } = page(t);
  let left = 0;
  const opened = W.RTFeedSheet.open({
    title: 'Date',
    className: 'rt-custom-one rt-custom-two',
    build: (body, ui) => {
      ui.row({
        label: 'Custom range',
        chevron: true,
        keepOpen: true,
        onSelect: () => {
          ui.push({
            title: 'Custom range',
            build: (_b, sub) => {
              const panel = sub.panel(
                (wrap) => {
                  const box = d.createElement('div');
                  box.id = 'inline-picker';
                  box.textContent = 'Calendar';
                  wrap.append(box);
                },
                {
                  flush: true,
                  fill: true,
                  onLeave: () => {
                    left++;
                  }
                }
              );
              assert.equal(panel.hasAttribute('data-rt-flush'), true);
              assert.equal(panel.hasAttribute('data-rt-fill'), true);
            }
          });
          return { stay: true };
        }
      });
    }
  });
  assert.equal(opened.root.classList.contains('rt-custom-one'), true);
  assert.equal(opened.root.classList.contains('rt-custom-two'), true);
  d.querySelector('.rt-fsheet-row').click();
  await flush();
  assert.equal(d.querySelector('.rt-fsheet-panel #inline-picker')?.textContent, 'Calendar');
  assert.equal(left, 0);
  d.querySelector('.rt-fsheet-back').click();
  assert.equal(left, 1, 'leaving the pushed page runs panel cleanup');
  d.querySelector('.rt-fsheet-row').click();
  await flush();
  W.RTFeedSheet.close();
  assert.equal(left, 2, 'closing the sheet runs panel cleanup');
});
test('New uses Reddit’s own icon (icon-name="new", a filled clock with an up arrow), not a stroked sparkle', () => {
  const dom = new JSDOM('<body></body>', { runScripts: 'outside-only' }),
    W = dom.window;
  W.eval(withRuntime(fs.readFileSync('extension/feed-filters.js', 'utf8')));
  const svg = W.RTFeedFilters.svgIcon('new', 16);
  assert.equal(svg.getAttribute('fill'), 'currentColor');
  assert.equal(svg.hasAttribute('stroke'), false);
  assert.match(svg.querySelector('path').getAttribute('d'), /^M10 10\.9H4\.678V9\.1H9\.1V4\.678/);
  W.close();
});
