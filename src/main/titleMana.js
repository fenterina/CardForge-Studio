// Also runs in the embedded editor. A title may intentionally contain symbols,
// so only move a trailing cost when the user chooses the repair.
function titleManaSuffix(text) {
  if (typeof text !== 'string') return null;
  const match = /\s+((?:\{(?:\d+|[WUBRGCSXYZ]|(?:[WUBRGC2]\/)?[WUBRGC]\/P|[WUBRGC2]\/[WUBRGCP])\}\s*)+)$/i.exec(text);
  if (!match || !text.slice(0, match.index).replace(/\{[^{}]*\}/g, '').trim()) return null;
  return { title: text.slice(0, match.index), mana: match[1].replace(/\s/g, '') };
}

function installTitleManaRepair(findSuffix) {
  const field = document.getElementById('text-editor');
  if (!field || field.cfRefreshManaRepair) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'input margin-bottom';
  button.hidden = true;
  field.after(button);
  function refresh() {
    const boxes = window.card?.text;
    const active = Object.keys(boxes || {})[window.selectedTextIndex];
    const found = findSuffix(boxes?.title?.text);
    button.hidden = !found || !boxes?.mana || !['mana', 'title'].includes(active);
    if (!button.hidden) button.textContent = boxes.mana.text?.trim()
      ? 'Keep Mana Cost and remove symbols from title'
      : 'Move title symbols to Mana Cost';
  }
  button.onclick = () => {
    const boxes = window.card?.text;
    const found = findSuffix(boxes?.title?.text);
    if (!found || !boxes.mana) return;
    window.__cfHistory?.captureNow();
    boxes.title.text = found.title;
    if (!boxes.mana.text?.trim()) boxes.mana.text = found.mana;
    field.value = Object.values(boxes)[window.selectedTextIndex].text;
    window.drawText();
    window.__cfHistory?.captureNow();
    refresh();
  };
  field.addEventListener('input', refresh);
  document.getElementById('text-options')?.addEventListener('click', refresh);
  field.cfRefreshManaRepair = refresh;
  refresh();
}

module.exports = { titleManaSuffix, installTitleManaRepair };
