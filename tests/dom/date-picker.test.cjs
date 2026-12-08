const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
function setup(t, options = {}) {
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const W = dom.window;
  for (const name of ['search-core.js', 'date-picker.js'])
    W.eval(readFileSync(join(__dirname, '../../extension', name), 'utf8'));
  const changes = [],
    picker = new W.RCSDatePicker({
      ...options,
      onChange: (dates, label) => changes.push({ dates: JSON.parse(JSON.stringify(dates)), label })
    });
  picker.today = () => options.today || '2026-10-29';
  W.document.body.append(picker.element);
  picker.show();
  const month = (y, m) => {
    picker.element.querySelector('.calendar-year').click();
    picker.element.querySelector(`[data-year="${y}"]`).click();
    picker.element.querySelector('.calendar-month').click();
    picker.element.querySelector(`[data-month="${m}"]`).click();
  };
  return { W, picker, changes, month };
}
test('calendar glyphs render their paths without writing SVG innerHTML', (t) => {
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const W = dom.window;
  W.eval(readFileSync(join(__dirname, '../../extension', 'search-core.js'), 'utf8'));
  const descriptor = Object.getOwnPropertyDescriptor(W.Element.prototype, 'innerHTML');
  Object.defineProperty(W.Element.prototype, 'innerHTML', {
    ...descriptor,
    set(value) {
      if (this.namespaceURI === 'http://www.w3.org/2000/svg')
        throw new Error('SVG innerHTML writes are blocked');
      return descriptor.set.call(this, value);
    }
  });
  W.eval(readFileSync(join(__dirname, '../../extension', 'date-picker.js'), 'utf8'));
  const picker = new W.RCSDatePicker();
  W.document.body.append(picker.element);
  picker.show();
  const paths = [...picker.element.querySelectorAll('.calendar-nav-button svg path')];
  assert.equal(paths.length, 2);
  assert.deepEqual(
    paths.map((path) => path.getAttribute('d')),
    ['m15 6-6 6 6 6', 'm9 6 6 6-6 6']
  );
  const caret = picker.element.querySelector('.calendar-month svg path');
  assert.equal(caret.getAttribute('d'), 'm6 9 6 6 6-6');
  const svg = caret.parentElement;
  assert.equal(svg.getAttribute('viewBox'), '0 0 24 24');
  assert.equal(svg.getAttribute('stroke'), 'currentColor');
  assert.equal(svg.getAttribute('stroke-width'), '2');
  assert.equal(svg.getAttribute('aria-hidden'), 'true');
});
test('a range uses one calendar with accent endpoints and interior days, and commits only on Apply', (t) => {
  const { picker, changes, month } = setup(t);
  month(2026, 9);
  picker.element.querySelector('[data-date="2026-10-08"]').click();
  assert.equal(picker.element.querySelector('.calendar-apply').disabled, true);
  picker.element.querySelector('[data-date="2026-10-05"]').click();
  assert.equal(picker.element.querySelectorAll('.selected').length, 2);
  assert.equal(picker.element.querySelectorAll('.range').length, 2);
  assert.equal(changes.length, 0);
  picker.element.querySelector('.calendar-apply').click();
  assert.deepEqual(changes[0].dates, { from: '2026-10-05', to: '2026-10-08' });
  assert.equal(picker.open, false);
});
test('On, Before and After have distinct whole-day semantics', (t) => {
  const { picker, changes, month } = setup(t);
  for (const [mode, expected] of [
    ['On', { from: '2026-10-08', to: '2026-10-08' }],
    ['Before', { from: '', to: '2026-10-07' }],
    ['After', { from: '2026-10-09', to: '' }]
  ]) {
    picker.show();
    picker.element.querySelector(`[data-mode="${mode}"]`).click();
    month(2026, 9);
    picker.element.querySelector('[data-date="2026-10-08"]').click();
    picker.element.querySelector('.calendar-apply').click();
    assert.deepEqual(changes.at(-1).dates, expected);
  }
});
test('range selection works across months, and Escape discards uncommitted changes', (t) => {
  const { W, picker, changes, month } = setup(t);
  month(2026, 0);
  picker.element.querySelector('[data-date="2026-01-31"]').click();
  picker.element.querySelector('[aria-label="Next month"]').click();
  picker.element.querySelector('[data-date="2026-02-02"]').click();
  picker.element.querySelector('.calendar-apply').click();
  assert.deepEqual(changes[0].dates, { from: '2026-01-31', to: '2026-02-02' });
  picker.show();
  picker.element.querySelector('[data-date="2026-01-15"]').click();
  picker.element.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(changes.length, 1);
  assert.equal(picker.applied.start, '2026-01-31');
  assert.equal(picker.open, false);
});
test('keyboard navigation crosses month boundaries without applying or fetching anything', (t) => {
  const { W, picker, changes, month } = setup(t);
  month(2026, 0);
  const day = picker.element.querySelector('[data-date="2026-01-31"]');
  day.focus();
  day.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  assert.equal(W.document.activeElement.dataset.date, '2026-02-01');
  assert.equal(changes.length, 0);
});
test('themed month/year choices support keyboard navigation and Escape without losing the draft range', (t) => {
  const { W, picker, changes, month } = setup(t);
  month(2026, 9);
  picker.element.querySelector('[data-date="2026-10-05"]').click();
  picker.element.querySelector('.calendar-month').click();
  assert.equal(picker.element.querySelectorAll('select').length, 0);
  const october = picker.element.querySelector('[data-month="9"]');
  october.focus();
  october.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  assert.equal(W.document.activeElement.dataset.month, '8');
  W.document.activeElement.click();
  assert.equal(picker.view.getMonth(), 8);
  assert.equal(picker.draft.start, '2026-10-05');
  picker.element.querySelector('.calendar-year').click();
  picker.element.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(picker.open, true);
  assert.equal(picker.chooser, '');
  assert.equal(W.document.activeElement.className, 'calendar-year');
  assert.equal(changes.length, 0);
});

test('restoring the calendar retains strict date validation and exclusive boundary guards', (t) => {
  const { picker, changes } = setup(t);
  picker.draft = { mode: 'On', start: '2025-02-29', end: '' };
  assert.equal(picker.bounds(), null);
  picker.choose('2025-02-30');
  assert.equal(picker.draft.start, '2025-02-29');
  picker.draft = { mode: 'Before', start: '0001-01-01', end: '' };
  assert.equal(picker.bounds(), null);
  picker.draft = { mode: 'After', start: '9999-12-31', end: '' };
  assert.equal(picker.bounds(), null);
  assert.equal(changes.length, 0);
});
test('the restored grid keeps one tab stop and existing week/month keyboard navigation', (t) => {
  const { W, picker, changes, month } = setup(t);
  month(2026, 0);
  picker.focusDay('2026-01-31');
  const key = (name) =>
    W.document.activeElement.dispatchEvent(
      new W.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })
    );
  key('PageDown');
  assert.equal(W.document.activeElement.dataset.date, '2026-02-28');
  assert.equal(picker.element.querySelectorAll('[data-date][tabindex="0"]').length, 1);
  key('Home');
  assert.equal(W.document.activeElement.dataset.date, '2026-02-22');
  key('End');
  assert.equal(W.document.activeElement.dataset.date, '2026-02-28');
  key('PageUp');
  assert.equal(W.document.activeElement.dataset.date, '2026-01-28');
  assert.equal(changes.length, 0);
});
test('placement stays below the chat ribbon and closing releases its listeners', (t) => {
  const { W, picker } = setup(t),
    root = picker.element;
  picker.getBounds = () => ({ left: 20, right: 320, top: 120, bottom: 400 });
  root.getBoundingClientRect = () => ({
    left: 30,
    right: 302,
    top: 80,
    bottom: 380,
    width: 272,
    height: 300
  });
  Object.defineProperties(root, {
    offsetWidth: { value: 272 },
    offsetHeight: { value: 300 },
    offsetTop: { value: 80 }
  });
  root.style.top = '80px';
  picker.place();
  assert.ok(parseFloat(root.style.top) >= 124);
  assert.ok(parseFloat(root.style.maxHeight) <= 270);
  assert.doesNotThrow(() => picker.positionListener({ target: W }));
  picker.close();
  assert.equal(picker.positionListener, null);
});

test('global quick ranges are chips in the same row, select inclusive local periods, clamp to today and wait for Apply', (t) => {
  const { picker, changes } = setup(t);
  picker.today = () => '2026-10-14';
  picker.render();
  assert.equal(picker.element.querySelector('.calendar-quick'), null);
  assert.equal(picker.chooser, '');
  assert.deepEqual(
    [...picker.element.querySelectorAll('.calendar-presets [data-preset]')].map(
      (button) => button.dataset.preset
    ),
    ['Today', 'Yesterday', 'Last 7 days', 'Last 30 days', 'This month', 'Last month', 'This year']
  );
  const expected = {
    Today: ['2026-10-14', 'On'],
    Yesterday: ['2026-10-13', 'On'],
    'Last 7 days': ['2026-10-08', 'Between', '2026-10-14'],
    'Last 30 days': ['2026-09-15', 'Between', '2026-10-14'],
    'This month': ['2026-10-01', 'Between', '2026-10-14'],
    'Last month': ['2026-09-01', 'Between', '2026-09-30'],
    'This year': ['2026-01-01', 'Between', '2026-10-14']
  };
  for (const [label, [start, mode, end]] of Object.entries(expected)) {
    picker.element.querySelector(`[data-preset="${label}"]`).click();
    assert.equal(picker.draft.mode, mode, label);
    assert.equal(picker.draft.start, start, label);
    assert.equal(picker.draft.end, end || '', label);
    assert.equal(picker.chooser, '');
    assert.equal(changes.length, 0);
    assert.equal(
      picker.element.querySelector(`[data-preset="${label}"]`).getAttribute('aria-pressed'),
      'true',
      label
    );
  }
  picker.element.querySelector('.calendar-apply').click();
  assert.deepEqual(changes[0].dates, { from: '2026-01-01', to: '2026-10-14' });
  picker.today = () => '2024-03-02';
  assert.equal(picker.quickRanges().find((range) => range.label === 'Last month').end, '2024-02-29');
  picker.today = () => '2026-01-03';
  assert.equal(picker.quickRanges().find((range) => range.label === 'Last 7 days').start, '2025-12-28');
});
test('Escape after choosing a chip discards the draft and keeps the applied filter', (t) => {
  const { W, picker, changes } = setup(t);
  picker.today = () => '2026-10-14';
  picker.render();
  picker.chooseRange(picker.quickRanges()[2]);
  picker.apply();
  picker.show();
  assert.equal(
    picker.element.querySelector('[data-preset="Last 7 days"]').getAttribute('aria-pressed'),
    'true'
  );
  picker.element.querySelector('[data-preset="This year"]').click();
  picker.element.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(picker.open, false);
  picker.show();
  assert.equal(picker.draft.start, '2026-10-08');
  assert.equal(picker.draft.end, '2026-10-14');
  assert.equal(changes.length, 1);
});
test('weeks are grid rows that omit only unused weeks, while the grid keeps six-row height', (t) => {
  const { picker, month } = setup(t);
  for (const [m, days, rows] of [
    [1, 28, 4],
    [9, 31, 5],
    [4, 31, 6]
  ]) {
    month(2026, m);
    const grid = picker.element.querySelector('.calendar-grid');
    assert.equal(grid.querySelectorAll('.calendar-week[role=row]').length, rows);
    assert.equal(grid.querySelectorAll('[data-date]').length, days);
    assert.equal(grid.querySelectorAll('[role=gridcell]').length, days);
    assert.equal(grid.querySelectorAll('[tabindex="0"]').length, 1);
  }
});

test('chat calendar has the same quick ranges as everywhere and starts with On', (t) => {
  const { picker, changes } = setup(t, { chatMode: true });
  picker.today = () => '2026-10-14';
  picker.render();
  assert.equal(picker.draft.mode, 'On');
  assert.equal(picker.element.querySelector('.calendar-quick'), null);
  assert.deepEqual(
    [...picker.element.querySelectorAll('[data-preset]')].map((button) => button.dataset.preset),
    ['Today', 'Yesterday', 'Last 7 days', 'Last 30 days', 'This month', 'Last month', 'This year']
  );
  assert.equal(picker.element.querySelector('.calendar-apply').disabled, true);
  picker.element.querySelector('[data-preset="Yesterday"]').click();
  assert.equal(picker.draft.mode, 'On');
  assert.equal(picker.draft.start, '2026-10-13');
  assert.equal(changes.length, 0);
  assert.ok(picker.element.querySelector('.calendar-grid'));
  assert.equal(picker.element.querySelector('.calendar-apply').disabled, false);
  picker.element.querySelector('[data-preset="Last 7 days"]').click();
  assert.equal(picker.draft.mode, 'Between');
  picker.apply();
  assert.deepEqual(changes[0].dates, { from: '2026-10-08', to: '2026-10-14' });
  picker.reset();
  assert.equal(picker.draft.mode, 'On');
});
test('chat calendar excludes future days and keyboard movement beyond today', (t) => {
  const { W, picker, month } = setup(t, { chatMode: true });
  picker.today = () => '2026-10-14';
  month(2026, 9);
  assert.equal(
    picker.element.querySelector('[data-date="2026-10-15"]').getAttribute('aria-disabled'),
    'true'
  );
  picker.choose('2026-10-15');
  assert.equal(picker.draft.start, '');
  assert.match(picker.element.querySelector('.calendar-summary').textContent, /after Oct 14/i);
  picker.focusDay('2026-10-14');
  W.document.activeElement.dispatchEvent(
    new W.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
  );
  assert.equal(W.document.activeElement.dataset.date, '2026-10-14');
  picker.chooseRange({ start: '2026-10-01', end: '2026-10-31' });
  assert.equal(picker.draft.start, '');
  for (const range of picker.quickRanges()) assert.ok(range.end <= '2026-10-14');
  picker.draft = { mode: 'After', start: '2026-10-14', end: '' };
  assert.equal(picker.bounds(), null);
});
test('cached-day dots never restrict incomplete history, verified bounds are optional', (t) => {
  let availability = { days: ['2026-10-08'], min: '2026-10-08', max: '2026-10-09' };
  const { picker, month } = setup(t, { chatMode: true, getAvailability: () => availability });
  picker.today = () => '2026-10-14';
  month(2026, 9);
  assert.equal(picker.element.querySelector('[data-date="2026-10-01"]').hasAttribute('aria-disabled'), false);
  assert.equal(picker.element.querySelector('[data-date="2026-10-14"]').hasAttribute('aria-disabled'), false);
  assert.ok(picker.element.querySelector('[data-date="2026-10-08"].has-messages'));
  availability = { ...availability, verified: true };
  picker.render();
  assert.equal(
    picker.element.querySelector('[data-date="2026-10-01"]').getAttribute('aria-disabled'),
    'true'
  );
  assert.equal(
    picker.element.querySelector('[data-date="2026-10-14"]').getAttribute('aria-disabled'),
    'true'
  );
  assert.equal(picker.element.querySelector('[data-preset="Last 7 days"]').disabled, true);
});
test('the footer status describes the next step and why Apply is disabled', (t) => {
  const { picker } = setup(t, { chatMode: true });
  picker.today = () => '2026-10-14';
  picker.element.querySelector('[data-mode="Between"]').click();
  const status = () => picker.element.querySelector('.calendar-instruction');
  assert.equal(status().textContent, 'Choose a start date');
  assert.ok(status().classList.contains('calendar-summary'), 'one status element serves both hooks');
  assert.equal(picker.element.querySelectorAll('[aria-live]').length, 1);
  assert.equal(picker.element.querySelector('.calendar-apply').disabled, true);
  picker.choose('2026-10-05');
  assert.match(status().textContent, /5.*→ select end/);
  assert.equal(picker.element.querySelector('.calendar-apply').disabled, true);
  picker.choose('2026-10-08');
  assert.match(status().textContent, /5.*→.*8/);
  assert.equal(picker.element.querySelector('.calendar-apply').disabled, false);
  const footer = picker.element.querySelector('.calendar-footer'),
    children = [...picker.element.children];
  assert.ok(footer.contains(status()));
  assert.ok(footer.contains(picker.element.querySelector('.calendar-apply')));
  assert.ok(children.indexOf(footer) > children.indexOf(picker.element.querySelector('.calendar-body')));
  picker.element.querySelector('[data-mode="After"]').click();
  picker.choose('2026-10-14');
  assert.match(status().textContent, /No dates after Oct 14/);
  assert.equal(picker.element.querySelector('.calendar-apply').disabled, true);
});
test('chat calendar can anchor directly below the triggering date chip', (t) => {
  const { picker } = setup(t, { chatMode: true, getAnchor: () => ({ left: 55, bottom: 150 }) }),
    root = picker.element;
  picker.getBounds = () => ({ left: 20, right: 400, top: 120, bottom: 500 });
  root.getBoundingClientRect = () => ({
    left: 30,
    right: 294,
    top: 80,
    bottom: 380,
    width: 264,
    height: 300
  });
  Object.defineProperties(root, {
    offsetWidth: { value: 264 },
    offsetHeight: { value: 300 },
    offsetTop: { value: 80 },
    offsetLeft: { value: 30 }
  });
  root.style.top = '80px';
  picker.place();
  assert.equal(root.style.top, '154px');
  assert.equal(root.style.left, '55px');
});

test('room calendar opens directly with quick ranges and retains Apply and draft cancellation', (t) => {
  const { picker, changes, W } = setup(t, { chatMode: true });
  assert.ok(picker.element.querySelector('.calendar-grid'));
  assert.equal(picker.element.querySelector('.date-range-options'), null);
  assert.equal(picker.element.querySelectorAll('.calendar-visible-presets [data-preset]').length, 7);
  picker.element.querySelector('[data-preset="Last 7 days"]').click();
  assert.equal(changes.length, 0);
  const expected = picker.visibleRanges().find((range) => range.label === 'Last 7 days');
  picker.element.querySelector('.calendar-apply').click();
  assert.deepEqual(changes.at(-1).dates, { from: expected.start, to: expected.end });
  assert.equal(picker.open, false);
  picker.show();
  assert.equal(
    picker.element.querySelector('[data-preset="Last 7 days"]').getAttribute('aria-pressed'),
    'true'
  );
  picker.element.querySelector('[data-preset=Today]').click();
  picker.element.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  picker.show();
  assert.equal(
    picker.element.querySelector('[data-preset="Last 7 days"]').getAttribute('aria-pressed'),
    'true'
  );
  picker.element.querySelector('.calendar-clear').click();
  assert.deepEqual(changes.at(-1).dates, { from: '', to: '' });
  const global = new W.RCSDatePicker();
  W.document.body.append(global.element);
  global.show();
  assert.ok(global.element.querySelector('.calendar-grid'));
  assert.equal(global.element.querySelector('.date-range-options'), null);
  global.close();
});

test('room quick ranges work across a month boundary without a separate selection menu', (t) => {
  const { picker, changes } = setup(t, { chatMode: true });
  picker.today = () => '2026-03-01';
  picker.render();
  picker.element.querySelector('[data-preset="Last 7 days"]').click();
  picker.element.querySelector('.calendar-apply').click();
  assert.deepEqual(changes.at(-1).dates, { from: '2026-02-23', to: '2026-03-01' });
});

function phoneSetup(t, options = {}) {
  const dom = new JSDOM('<!doctype html><body></body>', {
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  t.after(() => dom.window.close());
  const W = dom.window;
  W.matchMedia = (query) => ({
    matches: /max-width/.test(query),
    media: query,
    addEventListener() {},
    removeEventListener() {}
  });
  for (const name of ['search-core.js', 'date-picker.js'])
    W.eval(readFileSync(join(__dirname, '../../extension', name), 'utf8'));
  const changes = [],
    closed = [];
  const picker = new W.RCSDatePicker({
    ...options,
    onClose: () => closed.push(1),
    onChange: (dates, label) => changes.push({ dates: JSON.parse(JSON.stringify(dates)), label })
  });
  picker.today = () => options.today || '2026-10-29';
  W.document.body.append(picker.element);
  picker.show();
  return { W, picker, changes, closed, el: picker.element };
}
test('on phones the calendar is a pull-up sheet with every mode, quick ranges and scrolling months', (t) => {
  const { W, el } = phoneSetup(t);
  assert.ok(el.classList.contains('date-sheet'));
  assert.equal(el.getAttribute('aria-modal'), 'true');
  assert.ok(W.document.querySelector('.date-sheet-scrim'), 'a backdrop');
  assert.equal(el.querySelector('.date-sheet-title').textContent, 'Date');
  assert.deepEqual(
    [...el.querySelectorAll('.date-mode')].map((b) => b.textContent),
    ['On', 'Before', 'After', 'Between'],
    'no mode is lost'
  );
  assert.ok(el.querySelectorAll('.calendar-preset').length >= 4, 'quick ranges');
  assert.equal(el.querySelectorAll('.calendar-weekdays').length, 1, 'one weekday row above all months');
  const months = [...el.querySelectorAll('.calendar-month-block')].map((b) => b.dataset.month);
  assert.ok(months.length >= 4);
  assert.equal(months.at(-1), '2026-10', 'ends at the current month');
  assert.ok(months.includes('2026-07'));
  assert.equal(el.querySelector('.calendar-nav'), null, 'scrolling replaces the arrows');
  assert.match(
    W.document.querySelector('style')?.textContent || globalThis.String(W.RCSDatePicker.styles),
    /\.date-popover\.date-sheet\{position:fixed/
  );
  assert.match(
    W.RCSDatePicker.styles,
    /\.date-popover\.date-sheet\{[^}]*--calendar-cell:clamp\(32px,[^}]*,44px\)/,
    'touch targets up to 44 px, smaller before a month is cut'
  );
});
test('a phone range is picked across months and applied from the sticky footer', (t) => {
  const { el, changes, closed } = phoneSetup(t);
  el.querySelector('[data-date="2026-09-28"]').click();
  el.querySelector('[data-date="2026-10-03"]').click();
  assert.ok(
    el.querySelector('[data-date="2026-09-30"]').classList.contains('range'),
    'the range spans the months'
  );
  assert.match(el.querySelector('.calendar-summary').textContent, /→/);
  el.querySelector('.calendar-apply').click();
  assert.deepEqual(changes.at(-1).dates, { from: '2026-09-28', to: '2026-10-03' });
  assert.equal(closed.length, 1);
});
test('a phone month/year heading jumps to any year and month, and the backdrop closes without applying', (t) => {
  const { W, el, changes, closed } = phoneSetup(t);
  assert.ok(
    el.querySelector('.calendar-month-title.calendar-month svg'),
    'month button shows a caret affordance'
  );
  assert.ok(
    el.querySelector('.calendar-month-title.calendar-year svg'),
    'year button shows a caret affordance'
  );
  el.querySelector('.calendar-month-title.calendar-year').click();
  assert.equal(el.querySelector('.date-sheet-title').textContent, 'Choose year');
  el.querySelector('[data-year="2019"]').click();
  assert.equal(el.querySelector('.date-sheet-title').textContent, 'Choose month');
  el.querySelector('[data-month="2"]').click();
  assert.ok(el.querySelector('[data-month="2019-03"]'), 'March 2019 is listed');
  assert.ok(el.querySelector('[data-date="2019-03-15"]'));
  W.document.querySelector('.date-sheet-scrim').click();
  assert.equal(closed.length, 1);
  assert.equal(changes.length, 0, 'nothing applied');
  assert.equal(W.document.querySelector('.date-sheet-scrim'), null);
});
test('phone month and year buttons open their choosers directly, disable future months, and offer a Today jump when away', (t) => {
  const { el } = phoneSetup(t);
  assert.equal(el.querySelector('.date-sheet-jump'), null, 'no duplicate month/year bar above weekdays');
  assert.equal(
    el.querySelector('[data-month="2026-10"] .date-sheet-today'),
    null,
    'Today jump is omitted on the current month'
  );
  assert.ok(el.querySelector('[data-month="2026-09"] .date-sheet-today'), 'older months offer a Today jump');
  el.querySelector('[data-month="2026-10"] .calendar-month-title.calendar-month').click();
  assert.equal(el.querySelector('.date-sheet-title').textContent, 'Choose month');
  assert.equal(
    el.querySelector('[data-month="10"]').disabled,
    true,
    'November 2026 is disabled when today is Oct 29'
  );
  assert.equal(
    el.querySelector('[data-month="11"]').disabled,
    true,
    'December 2026 is disabled when today is Oct 29'
  );
  el.querySelector('[data-month="2"]').click();
  assert.ok(el.querySelector('[data-month="2026-03"]'), 'jumped to March 2026');
  el.querySelector('[data-month="2026-03"] .date-sheet-today').click();
  assert.ok(el.querySelector('[data-month="2026-10"]'), 'Today jump returns to current month');
  // Jumping from December 2025 to 2026 clamps the month to October 2026.
  el.querySelector('[data-month="2026-10"] .calendar-month-title.calendar-year').click();
  el.querySelector('[data-year="2025"]').click();
  el.querySelector('[data-month="11"]').click();
  el.querySelector('[data-month="2025-12"] .calendar-month-title.calendar-year').click();
  el.querySelector('[data-year="2026"]').click();
  assert.equal(el.querySelector('[data-month="9"]').getAttribute('aria-pressed'), 'true');
});

// ---- One calendar everywhere (docs/date-picker-mobile-spec.md, C1–C10). ----
function hostedSetup(t, { phone = false, landscape = false, popover = true, options = {} } = {}) {
  const dom = new JSDOM(
    '<!doctype html><body><button id="open">Date</button><button id="other">x</button><dialog id="box"></dialog></body>',
    { runScripts: 'outside-only', pretendToBeVisual: true }
  );
  t.after(() => dom.window.close());
  const W = dom.window,
    log = [];
  W.matchMedia = (query) => ({
    matches: /max-width/.test(query) ? phone : landscape,
    addEventListener() {},
    removeEventListener() {}
  });
  if (popover) {
    W.HTMLElement.prototype.showPopover = function () {
      if (!this.isConnected) throw Error('not connected');
      log.push('show ' + (this.dataset.rtUi || this.className.split(' ').at(-1)));
    };
    W.HTMLElement.prototype.hidePopover = function () {
      log.push('hide ' + (this.dataset.rtUi || this.className.split(' ').at(-1)));
    };
  }
  W.eval(readFileSync(join(__dirname, '../../extension/date-picker.js'), 'utf8'));
  const D = W.document,
    changes = [],
    closed = [],
    picker = W.RCSDatePicker.hosted({
      anchor: () => D.getElementById('open'),
      label: 'Test dates',
      ...options(W, D),
      onChange: (b) => changes.push({ ...b }),
      onClose: (r) => closed.push(r)
    });
  picker.today = () => '2026-10-29';
  return {
    W,
    D,
    picker,
    log,
    changes,
    closed,
    press: (id) =>
      D.getElementById(id).dispatchEvent(new W.Event('pointerdown', { bubbles: true, composed: true }))
  };
}
const plain = () => ({});
test('C1/C3 the hosted calendar brings every place the same one: chat’s width, no styles of the host’s own', (t) => {
  const { picker, D } = hostedSetup(t, { options: plain });
  picker.show();
  const css = picker.host.shadowRoot.querySelector('style').textContent;
  // structural: the stylesheet lives in a shadow root, which jsdom getComputedStyle does not cascade.
  assert.ok(css.includes('width:248px'));
  assert.equal(picker.element.getAttribute('aria-label'), 'Test dates');
  assert.equal(picker.host.dataset.rtUi, 'date-picker');
  assert.equal(picker.host.parentElement, D.body);
  // structural: negative guards over host bundle text (no host-owned calendar styles remain).
  for (const file of ['redaction-ui', 'post-discovery', 'subreddit-archive', 'unified-search', 'content']) {
    const source = readFileSync(join(__dirname, '../../extension', file + '.js'), 'utf8');
    assert.doesNotMatch(source, /\.date-popover\{[^}]*(?:width|max-height|top)/, file);
    assert.doesNotMatch(
      source,
      /--rcs-bg:var\(--color-neutral-background,#fff\);--rcs-soft[^`]*Picker\.styles/,
      file
    );
  }
  for (const file of ['redaction-ui', 'post-discovery', 'subreddit-archive'])
    assert.match(
      readFileSync(join(__dirname, '../../extension', file + '.js'), 'utf8'),
      /Picker\.hosted\(/,
      file
    );
  assert.doesNotMatch(
    readFileSync(join(__dirname, '../../extension/post-discovery.css'), 'utf8'),
    /rt-redact-calendar|rt-popover-height/
  );
});
test('C10 the hosted calendar comes and goes with its opening, closes on an outside press, and gives focus back unless something else was pressed', (t) => {
  const s = hostedSetup(t, { options: plain });
  s.D.getElementById('open').focus();
  s.picker.show();
  assert.equal(s.picker.open, true);
  assert.equal(s.picker.host.isConnected, true);
  s.press('other');
  assert.equal(s.picker.open, false);
  assert.equal(s.picker.host.isConnected, false);
  assert.deepEqual(s.closed, [false]);
  s.picker.show();
  s.picker.element.dispatchEvent(new s.W.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.deepEqual(s.closed, [false, true]);
  assert.equal(s.D.activeElement.id, 'open');
  s.press('other');
  s.picker.close();
  assert.equal(s.closed.length, 2, 'closed once each, and no listener is left behind');
  s.picker.show();
  s.press('open');
  assert.equal(s.picker.open, false, 'what opened it is outside too');
  const toggling = hostedSetup(t, { options: () => ({ toggles: true }) });
  toggling.picker.show();
  toggling.press('open');
  assert.equal(toggling.picker.open, true, 'unless it opens and closes it itself');
});
test('a hosted calendar can live inside a dialog, and works without the popover API', (t) => {
  for (const popover of [true, false]) {
    const s = hostedSetup(t, { popover, options: (W, D) => ({ parent: () => D.getElementById('box') }) });
    s.picker.show();
    assert.equal(s.picker.host.parentElement.id, 'box');
    assert.equal(s.picker.host.hasAttribute('popover'), popover);
    s.picker.choose('2026-10-05');
    s.picker.choose('2026-10-09');
    s.picker.apply();
    assert.deepEqual(s.changes, [{ from: '2026-10-05', to: '2026-10-09' }]);
    assert.equal(s.picker.host.hasAttribute('popover'), false);
    assert.equal(s.D.querySelector('[data-rt-ui="date-picker"]'), null);
  }
});
test('C7 the phone sheet and its backdrop are raised to the top layer, backdrop first, and lowered again', (t) => {
  const s = hostedSetup(t, { phone: true, options: plain });
  s.picker.show();
  assert.deepEqual(s.log, ['show date-picker', 'show date-sheet-scrim', 'show date-sheet']);
  assert.equal(s.picker.element.getAttribute('popover'), 'manual');
  const scrim = s.picker.host.shadowRoot.querySelector('.date-sheet-scrim'),
    move = (target) => {
      const e = new s.W.Event('touchmove', { bubbles: true, composed: true, cancelable: true });
      target.dispatchEvent(e);
      return e.defaultPrevented;
    };
  assert.equal(move(scrim), true);
  assert.equal(move(s.picker.element.querySelector('.date-sheet-head')), true);
  for (const name of ['.calendar-months', '.calendar-presets', '.calendar-day'])
    assert.equal(move(s.picker.element.querySelector(name)), false, name + ' still scrolls');
  scrim.dispatchEvent(new s.W.MouseEvent('click', { bubbles: true, composed: true }));
  assert.deepEqual(s.log.slice(3).sort(), ['hide date-picker', 'hide date-sheet', 'hide date-sheet-scrim']);
  assert.equal(s.picker.element.hasAttribute('popover'), false);
  assert.equal(s.D.querySelector('.date-sheet-scrim'), null);
  const inPlace = hostedSetup(t, { phone: true, options: plain }),
    own = new inPlace.W.RCSDatePicker();
  inPlace.D.body.append(own.element);
  own.show();
  assert.ok(inPlace.log.includes('show date-sheet'), 'chat’s own calendar too');
  own.close();
  const desktop = hostedSetup(t, { options: plain });
  desktop.picker.show();
  assert.deepEqual(desktop.log, ['show date-picker'], 'no sheet on a computer');
  assert.equal(desktop.picker.element.hasAttribute('popover'), false);
  desktop.picker.show();
  desktop.picker.close();
});
test('C9 a phone on its side gets the sheet as well', (t) => {
  const s = hostedSetup(t, { landscape: true, options: plain });
  s.picker.show();
  assert.ok(s.picker.element.classList.contains('date-sheet'));
  // structural: @media (orientation/height) blocks and !important are not applied by jsdom.
  const css = s.W.RCSDatePicker.styles;
  assert.match(css, /@media \(max-height:500px\) and \(min-width:560px\)\{[^@]*grid-template-columns/);
  assert.match(css, /\.date-popover\.date-sheet\{[^}]*height:min\(680px,92dvh\);max-height:none!important/);
});
test('C8 a whole six-week month fits the sheet from 560 px of height', () => {
  const css = readFileSync(join(__dirname, '../../extension/date-picker.js'), 'utf8'),
    cell = (h) => Math.min(44, Math.max(32, (Math.min(680, 0.92 * h) - 290) / 6 - 3));
  // structural: calc()/min()/dvh values are not resolved by jsdom.
  assert.ok(css.includes('calc((min(680px,92dvh) - 290px)/6 - 3px)'));
  for (const h of [560, 600, 640, 680, 740, 800, 915]) {
    const short = h <= 700,
      gap = short ? 6 : 8,
      sheet = Math.min(680, 0.92 * h),
      chrome = 48 + 36 + 32 + 26 + (short ? 8 + 44 : 10 + 20 + 8 + 44) + 12 + gap * 5,
      header = short ? 34 + 7 : 34 + 14,
      month = header + 6 * cell(h) + 5 * 3;
    assert.ok(
      sheet - chrome >= month - 1,
      h + ' px: ' + Math.round(sheet - chrome) + ' for ' + Math.round(month)
    );
  }
});
test('C4 the calendar opens upwards when that shows more of it, and never above the place it belongs to', (t) => {
  const at = (anchor, bounds, { height = 300, body = [0, 0] } = {}) => {
    const { W, picker } = setup(t),
      root = picker.element;
    picker.getAnchor = () => anchor;
    picker.getBounds = () => bounds;
    root.getBoundingClientRect = () => ({ left: 30, right: 278, top: 0, bottom: height, width: 248, height });
    Object.defineProperties(root, {
      offsetWidth: { value: 248 },
      offsetHeight: { value: height },
      offsetTop: { value: 0 },
      offsetLeft: { value: 30 }
    });
    const b = root.querySelector('.calendar-body');
    Object.defineProperties(b, { scrollHeight: { value: body[0] }, clientHeight: { value: body[1] } });
    picker.place();
    const out = [parseFloat(root.style.top), parseFloat(root.style.maxHeight)];
    picker.close();
    return out;
  };
  const screen = { left: 0, right: 800, top: 0, bottom: 700 };
  assert.deepEqual(
    at({ left: 30, right: 130, top: 100, bottom: 130 }, screen),
    [134, 560],
    'room below: below'
  );
  assert.deepEqual(
    at({ left: 30, right: 130, top: 600, bottom: 640 }, screen),
    [296, 592],
    'no room below: above, next to what opened it'
  );
  assert.deepEqual(
    at({ left: 30, right: 130, top: 200, bottom: 240 }, { ...screen, bottom: 460 })[0],
    244,
    'little room either way: the larger side'
  );
  assert.equal(
    at(
      { left: 30, right: 130, top: 330, bottom: 360 },
      { ...screen, bottom: 680 },
      { height: 300, body: [260, 200] }
    )[0] < 330,
    true,
    'a month cut short counts as not fitting'
  );
  assert.deepEqual(
    at({ left: 30, right: 130, top: 390, bottom: 420 }, { left: 0, right: 800, top: 380, bottom: 700 })[0],
    424,
    'not over what is above its place'
  );
});
test('C5/C6 dates to the filters and back: Clear is no filter, and the condition survives reopening', (t) => {
  const { W } = setup(t),
    P = W.RCSDatePicker,
    today = P.toRange({ from: '2020-01-01', to: '' }).to,
    same = (a, b) => assert.deepEqual(a === null ? null : { ...a }, b);
  same(P.toRange({ from: '', to: '' }), null);
  same(P.toRange(), null);
  same(P.toRange({ from: '', to: '2024-05-01' }), { from: '2005-06-01', to: '2024-05-01' });
  assert.match(today, /^\d{4}-\d{2}-\d{2}$/);
  same(P.toRange({ from: '2024-06-01', to: '2024-05-01' }), { from: '2024-05-01', to: '2024-06-01' });
  same(P.fromRange({ from: '2024-05-01', to: '2024-05-01' }), { mode: 'On', start: '2024-05-01', end: '' });
  same(P.fromRange({ from: '2005-06-01', to: '2024-05-01' }), {
    mode: 'Before',
    start: '2024-05-02',
    end: ''
  });
  same(P.fromRange({ from: '2024-01-01', to: '2024-05-01' }), {
    mode: 'Between',
    start: '2024-01-01',
    end: '2024-05-01'
  });
  same(P.fromRange({ from: '2005-06-01', to: today }), { mode: 'Between', start: '2005-06-01', end: today });
  for (const none of [null, undefined, { preset: '7d' }, { from: 'x', to: 'y' }])
    same(P.fromRange(none), { mode: 'Between', start: '', end: '' });
  for (const mode of ['On', 'Before']) {
    const p = new P();
    p.draft = { mode, start: '2024-05-02', end: '' };
    same(P.fromRange(P.toRange(p.bounds())), { mode, start: '2024-05-02', end: '' });
  }
});
