const { contextBridge, ipcRenderer } = require('electron');

function getArtInput() {
  return document.querySelector('#creator-menu-art input[type="file"][data-dropFunction="uploadArt"]');
}

function importArtFile(input, file) {
  const transfer = new DataTransfer();
  transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function notifyEditor(message) {
  contextBridge.executeInMainWorld({ func: (text) => window.notify(text), args: [message] });
}

// Use the normal art upload so pasted images respect the editor's autofit setting.
window.addEventListener('click', async (event) => {
  if (!event.isTrusted || !event.target.closest?.('#creator-menu-art button[onclick^="pasteArt("]')) return;
  const input = getArtInput();
  if (!input) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  try {
    const image = await ipcRenderer.invoke('editor:readClipboardImage');
    if (!input.isConnected) return;
    if (!image) {
      notifyEditor('No image found in the clipboard.');
      return;
    }
    const file = new File([image.bytes], 'clipboard.' + image.type.slice(6), { type: image.type });
    importArtFile(input, file);
  } catch (error) {
    console.error('CardForge clipboard image paste failed', error);
    notifyEditor('Could not paste the clipboard image.');
  }
}, true);

window.addEventListener('paste', (event) => {
  if (event.target.isContentEditable || event.target.closest?.('input, textarea')) return;
  const input = getArtInput();
  const image = Array.from(event.clipboardData?.files || []).find((file) => file.type.startsWith('image/'));
  if (!input || !image) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  importArtFile(input, image);
}, true);

// Keep CardConjurer's image controls on the same print-type and folder rules as the library.
window.addEventListener('click', (event) => {
  const target = event.target.closest?.('[onclick], a[download]');
  if (!target) return;
  const handler = target.getAttribute('onclick') || '';
  const image = target.matches('a[download]') && /^data:image\/(png|jpeg);base64,/.exec(target.href);
  if (image || handler.includes('bulkDownloadZip(') || target.id === 'downloadAlt') {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (target.id === 'downloadAlt') {
      document.querySelector('[onclick="downloadCard();"]')?.click();
    } else {
      ipcRenderer.send('editor:download', image ? image[1] : 'selection');
    }
  }
}, true);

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

// Relay sanitized undo/redo history state from the injected CardConjurer history controller
window.addEventListener('message', (e) => {
  if (e.source !== window || !e.data || e.data.source !== 'cf-history' || e.data.type !== 'state') {
    return;
  }
  ipcRenderer.send('editor:historyState', {
    canUndo: Boolean(e.data.canUndo),
    canRedo: Boolean(e.data.canRedo),
    undoCount: Math.max(0, Number(e.data.undoCount) || 0),
    redoCount: Math.max(0, Number(e.data.redoCount) || 0),
    action: e.data.action === 'undo' || e.data.action === 'redo' ? e.data.action : null,
    source: e.data.source === 'keyboard' || e.data.source === 'toolbar' ? e.data.source : null,
  });
});
