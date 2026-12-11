(() => {
  const layout = document.getElementById('view-library');
  const toggle = document.getElementById('btn-toggle-sidebar');
  const divider = document.getElementById('sidebar-divider');
  const railWidth = 48;
  const minWidth = 184;
  const maxWidth = 420;
  const clampWidth = (width) => Math.max(minWidth, Math.min(maxWidth, Math.round(width)));

  const savedWidth = Number(localStorage.getItem('cf_sidebar_width'));
  let expandedWidth = Number.isFinite(savedWidth) && savedWidth > 0
    ? clampWidth(savedWidth)
    : parseInt(getComputedStyle(layout).getPropertyValue('--sidebar-w'), 10);
  let collapsed = localStorage.getItem('cf_sidebar_collapsed') === 'true';
  let drag = null;

  function render() {
    const width = collapsed ? railWidth : expandedWidth;
    layout.style.setProperty('--sidebar-w', width + 'px');
    layout.classList.toggle('sidebar-collapsed', collapsed);
    toggle.title = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    divider.setAttribute('aria-valuenow', String(width));
    divider.setAttribute('aria-valuetext', collapsed ? 'Collapsed' : width + ' pixels');
  }

  function save() {
    localStorage.setItem('cf_sidebar_width', String(expandedWidth));
    localStorage.setItem('cf_sidebar_collapsed', String(collapsed));
  }

  divider.setAttribute('aria-valuemin', String(railWidth));
  divider.setAttribute('aria-valuemax', String(maxWidth));
  render();

  toggle.addEventListener('click', () => {
    collapsed = !collapsed;
    render();
    save();
  });

  divider.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0 || drag) return;
    event.preventDefault();
    divider.focus({ preventScroll: true });
    drag = { id: event.pointerId, x: event.clientX, expandedWidth, collapsed };
    divider.setPointerCapture(event.pointerId);
    layout.classList.add('is-resizing');
  });

  divider.addEventListener('pointermove', (event) => {
    if (drag?.id !== event.pointerId) return;
    const startWidth = drag.collapsed ? railWidth : drag.expandedWidth;
    const width = startWidth + event.clientX - drag.x;
    collapsed = width < (railWidth + minWidth) / 2;
    expandedWidth = collapsed ? drag.expandedWidth : clampWidth(width);
    render();
  });

  divider.addEventListener('pointerup', (event) => {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    layout.classList.remove('is-resizing');
    save();
  });

  divider.addEventListener('lostpointercapture', (event) => {
    if (drag?.id !== event.pointerId) return;
    expandedWidth = drag.expandedWidth;
    collapsed = drag.collapsed;
    drag = null;
    layout.classList.remove('is-resizing');
    render();
  });

  divider.addEventListener('keydown', (event) => {
    switch (event.key) {
      case 'Home':
        collapsed = true;
        break;
      case 'End':
        collapsed = false;
        expandedWidth = maxWidth;
        break;
      case 'ArrowLeft':
        if (expandedWidth === minWidth) collapsed = true;
        if (!collapsed) expandedWidth = clampWidth(expandedWidth - 16);
        break;
      case 'ArrowRight':
        if (!collapsed) expandedWidth = clampWidth(expandedWidth + 16);
        collapsed = false;
        break;
      default:
        return;
    }
    event.preventDefault();
    render();
    save();
  });
})();
