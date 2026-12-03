const { ipcRenderer } = require('electron');

// Capture Ctrl + Scroll Wheel anywhere in the Card Editor to zoom the editor page
// (Regular scroll wheel over the card art remains dedicated to zooming the artwork)
window.addEventListener(
  'wheel',
  (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const direction = e.deltaY < 0 ? 1 : -1;
    ipcRenderer.send('editor:zoomStep', direction);
  },
  { passive: false, capture: true }
);

// Keyboard zoom shortcuts & Ctrl+S save even when focus is inside CardConjurer
window.addEventListener(
  'keydown',
  (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    const key = e.key;
    if (key === '=' || key === '+' || e.code === 'NumpadAdd') {
      e.preventDefault();
      e.stopImmediatePropagation();
      ipcRenderer.send('editor:zoomStep', 1);
    } else if (key === '-' || key === '_' || e.code === 'NumpadSubtract') {
      e.preventDefault();
      e.stopImmediatePropagation();
      ipcRenderer.send('editor:zoomStep', -1);
    } else if (key === '0' || e.code === 'Numpad0') {
      e.preventDefault();
      e.stopImmediatePropagation();
      ipcRenderer.send('editor:zoomReset');
    } else if (key.toLowerCase() === 's') {
      e.preventDefault();
      e.stopImmediatePropagation();
      ipcRenderer.send('editor:requestSave');
    }
  },
  { capture: true }
);
