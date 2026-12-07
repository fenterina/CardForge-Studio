const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const HISTORY_SCRIPT = fs.readFileSync(
  path.join(__dirname, '..', 'src', 'main', 'editorHistoryInject.js'),
  'utf8'
);

function createEditorHarness({ onLoadCard, onArtEdited, onRedraw } = {}) {
  let now = 10000;
  let nextTimerId = 1;
  const timers = new Map();
  const docListeners = new Map();
  const winListeners = new Map();
  const storage = new Map();
  const messages = [];
  const elements = {
    '#art-x': { value: '0' },
    '#art-y': { value: '0' },
    '#art-zoom': { value: '100' },
    '#art-rotate': { value: '0' },
  };

  function addListener(map, type, fn) {
    if (!map.has(type)) map.set(type, []);
    map.get(type).push(fn);
  }

  function dispatch(map, type, event = {}) {
    for (const fn of map.get(type) || []) fn(event);
  }

  function scheduleTimer(fn, delay, repeating) {
    const id = nextTimerId++;
    timers.set(id, { id, fn, delay: Math.max(0, Number(delay) || 0), runAt: now + Math.max(0, Number(delay) || 0), repeating });
    return id;
  }

  function advanceTime(ms) {
    const target = now + ms;
    while (true) {
      let next = null;
      for (const t of timers.values()) {
        if (t.runAt <= target && (!next || t.runAt < next.runAt)) {
          next = t;
        }
      }
      if (!next) break;
      now = next.runAt;
      if (next.repeating) {
        next.runAt = now + next.delay;
      } else {
        timers.delete(next.id);
      }
      next.fn();
    }
    now = target;
  }

  const sandbox = {
    console,
    Math,
    JSON,
    Object,
    Array,
    Map,
    Set,
    String,
    Number,
    Boolean,
    Promise,
    Date: Object.assign(function FakeDate(...args) { return new Date(...args); }, { now: () => now }),
    setTimeout: (fn, ms) => scheduleTimer(fn, ms, false),
    clearTimeout: (id) => timers.delete(id),
    setInterval: (fn, ms) => scheduleTimer(fn, ms, true),
    clearInterval: (id) => timers.delete(id),
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    document: {
      hidden: false,
      body: { tagName: 'BODY' },
      activeElement: { tagName: 'BODY' },
      querySelector: (sel) => elements[sel] || null,
      addEventListener: (type, fn) => addListener(docListeners, type, fn),
    },
    window: null,
  };

  sandbox.window = {
    scrollX: 0,
    scrollY: 0,
    scrollTo: () => {},
    cardCanvas: {},
    cardContext: { setTransform: () => {} },
    card: {
      text: { title: { text: 'Initial Title' }, rules: { text: 'Initial Rules' } },
      artX: 0,
      artY: 0,
      artZoom: 1,
      artRotate: 0,
      frames: [{ name: 'Frame', src: '/img/frame.png' }],
    },
    loadCard: async (key) => {
      const loaded = JSON.parse(storage.get(key));
      sandbox.window.card = loaded;
      if (onLoadCard) onLoadCard(sandbox.window, loaded);
    },
    artEdited: () => {
      sandbox.window.card.artX = Number(elements['#art-x'].value);
      sandbox.window.card.artY = Number(elements['#art-y'].value);
      sandbox.window.card.artZoom = Number(elements['#art-zoom'].value) / 100;
      sandbox.window.card.artRotate = Number(elements['#art-rotate'].value);
      if (onArtEdited) onArtEdited(sandbox.window);
    },
    drawFrames: () => {
      if (onRedraw) onRedraw(sandbox.window);
    },
    drawTextBuffer: () => {},
    bottomInfoEdited: () => {},
    drawCard: () => {},
    postMessage: (msg) => messages.push(msg),
    addEventListener: (type, fn) => addListener(winListeners, type, fn),
  };

  vm.createContext(sandbox);
  vm.runInContext(HISTORY_SCRIPT, sandbox);
  // Let initial seedInterval capture baseline
  advanceTime(300);

  return {
    window: sandbox.window,
    elements,
    messages,
    advanceTime,
    dispatchDoc: (type, ev) => dispatch(docListeners, type, ev),
    dispatchWin: (type, ev) => dispatch(winListeners, type, ev),
    getState: () => ({ ...sandbox.window.__cfHistory.getState() }),
    latestHostState: () => messages.filter((m) => m.source === 'cf-history' && m.type === 'state').at(-1),
  };
}

test('undo keeps redo enabled even when CardConjurer loadCard/redraw mutates card metadata afterwards', async () => {
  const h = createEditorHarness({
    onLoadCard: (win) => {
      // Simulate CardConjurer normalizing/reordering fields during loadCard
      win.card.normalizedByLoad = true;
    },
    onRedraw: (win) => {
      // Simulate async 250ms redraw adding computed frame layout state
      win.card.cfFrameWhite = false;
    },
  });

  // User edits title
  h.dispatchDoc('input', { target: { tagName: 'INPUT', type: 'text' } });
  h.window.card.text.title.text = 'Edited Title';
  h.advanceTime(900);
  assert.deepEqual(h.getState(), { canUndo: true, canRedo: false, undoCount: 1, redoCount: 0 });

  // User clicks Undo
  const undoRes = await h.window.__cfHistory.undo();
  assert.equal(undoRes.ok, true);
  assert.equal(h.window.card.text.title.text, 'Initial Title');
  assert.equal(undoRes.canRedo, true);
  assert.equal(undoRes.redoCount, 1);

  // Wait past redraw (250ms), cooldown (450ms), and multiple 800ms safety-net polls
  h.advanceTime(2500);

  // Redo MUST still be enabled and clickable!
  assert.deepEqual(h.getState(), { canUndo: false, canRedo: true, undoCount: 0, redoCount: 1 });
  assert.equal(h.latestHostState().canRedo, true);

  // Clicking empty whitespace after undo must NOT wipe redo
  h.dispatchDoc('pointerdown', {});
  h.dispatchWin('pointerup', {});
  h.dispatchDoc('click', {});
  h.advanceTime(1000);
  assert.equal(h.window.__cfHistory.getState().canRedo, true);

  // User clicks Redo -> edited title comes back!
  const redoRes = await h.window.__cfHistory.redo();
  assert.equal(redoRes.ok, true);
  assert.equal(h.window.card.text.title.text, 'Edited Title');
  assert.deepEqual(h.getState(), { canUndo: true, canRedo: false, undoCount: 1, redoCount: 0 });
});

test('undo of art drag/zoom keeps redo clickable despite input rounding and records subsequent new drags', async () => {
  const h = createEditorHarness({
    onArtEdited: (win) => {
      // Simulate CardConjurer rounding artZoom to 3 decimal places when artEdited runs
      win.card.artZoom = Math.round(win.card.artZoom * 1000) / 1000;
    },
  });

  // Start with unrounded artZoom
  h.window.card.artZoom = 1.234567;
  h.elements['#art-zoom'].value = '123.5';
  h.window.__cfHistory.resetBaseline();

  // Drag art to a new position
  h.dispatchDoc('pointerdown', {});
  h.window.card.artX = 140;
  h.window.card.artY = -60;
  h.elements['#art-x'].value = '140';
  h.elements['#art-y'].value = '-60';
  h.dispatchWin('pointerup', {});
  h.advanceTime(200);
  assert.equal(h.window.__cfHistory.getState().canUndo, true);

  // Undo art drag (triggers tryFastRestoreArt -> artZoom becomes 1.235 !== 1.234567)
  await h.window.__cfHistory.undo();
  h.advanceTime(2000);
  assert.equal(h.window.__cfHistory.getState().canRedo, true);
  assert.equal(h.window.card.artX, 0);

  // Redo restores the dragged position
  await h.window.__cfHistory.redo();
  assert.equal(h.window.card.artX, 140);
  assert.equal(h.window.card.artY, -60);

  // Undo again, then perform a brand-new drag -> new drag MUST be recorded and clear old redo branch
  await h.window.__cfHistory.undo();
  h.advanceTime(600);
  h.dispatchDoc('pointerdown', {});
  h.window.card.artX = 320;
  h.elements['#art-x'].value = '320';
  h.dispatchWin('pointerup', {});
  h.advanceTime(200);
  assert.deepEqual(h.getState(), { canUndo: true, canRedo: false, undoCount: 1, redoCount: 0 });
  await h.window.__cfHistory.undo();
  assert.equal(h.window.card.artX, 0);
  await h.window.__cfHistory.redo();
  assert.equal(h.window.card.artX, 320);
});

test('multi-step undo and redo traverse the full stack accurately', async () => {
  const h = createEditorHarness();

  for (const title of ['Step 1', 'Step 2', 'Step 3']) {
    h.dispatchDoc('input', { target: { tagName: 'INPUT', type: 'text' } });
    h.window.card.text.title.text = title;
    h.advanceTime(900);
  }
  assert.deepEqual(h.getState(), { canUndo: true, canRedo: false, undoCount: 3, redoCount: 0 });

  await h.window.__cfHistory.undo();
  assert.equal(h.window.card.text.title.text, 'Step 2');
  h.advanceTime(1000);
  await h.window.__cfHistory.undo();
  assert.equal(h.window.card.text.title.text, 'Step 1');
  h.advanceTime(1000);
  assert.deepEqual(h.getState(), { canUndo: true, canRedo: true, undoCount: 1, redoCount: 2 });

  await h.window.__cfHistory.redo();
  assert.equal(h.window.card.text.title.text, 'Step 2');
  h.advanceTime(1000);
  await h.window.__cfHistory.redo();
  assert.equal(h.window.card.text.title.text, 'Step 3');
  assert.deepEqual(h.getState(), { canUndo: true, canRedo: false, undoCount: 3, redoCount: 0 });
});
