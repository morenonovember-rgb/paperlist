// PaperList — Curated stationery UI, inline item tray, templates, autocomplete, haptics & pencil audio

import {
  INK_COLORS,
  STORAGE_KEY,
  THEME_PRESET_KEY,
  addItem,
  adjustItemQuantity,
  clearChecked,
  createList,
  createListFromTemplate,
  deleteItem,
  deleteList,
  deleteTemplate,
  duplicateList,
  editItem,
  exportStateJSON,
  formatUncheckedPlainText,
  generateICS,
  getActiveList,
  getAutocompleteSuggestions,
  getRemainingCount,
  importStateJSON,
  loadState,
  moveItemToIndex,
  parseQuickAdd,
  renameList,
  reorderItem,
  restoreDeletedItem,
  restoreListItems,
  saveListAsTemplate,
  setActiveList,
  setItemColor,
  setListReminder,
  syncColorSchemeMeta,
  toggleItem,
  uncheckAll,
  updateSettings,
} from './storage.js';

const THEME_META_COLORS = {
  papyrus: '#F2E6CE',
  charred: '#1E1915',
  linen: '#FAF8F3',
  legal: '#FBF3C4',
};

const INK_LABELS = {
  charcoal: 'Default ink',
  crimson: 'Crimson urgent ink',
  forest: 'Forest green ink',
  navy: 'Navy ink',
};

// Subtle organic hand-drawn SVG strikethrough paths
const HAND_STRIKE_PATHS = [
  'M 1 7.5 Q 24 5.2, 50 7.1 T 99 6.6',
  'M 1 6.4 Q 29 8.8, 55 6.8 T 99 7.8',
  'M 1 7.2 Q 18 4.8, 44 7.6 T 99 6.1',
  'M 1 6.8 Q 33 5.5, 62 8.2 T 99 7.0',
];

function pickStrikePath(itemId) {
  let hash = 0;
  for (let i = 0; i < itemId.length; i += 1) {
    hash = (hash * 31 + itemId.charCodeAt(i)) | 0;
  }
  return HAND_STRIKE_PATHS[Math.abs(hash) % HAND_STRIKE_PATHS.length];
}

// Offline Web Audio soft pencil/scribble feedback (muted by default)
let audioCtx = null;
function playPencilFeedback(checkingOff) {
  // Subtle mobile haptic on check-off
  if (checkingOff && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(10);
    } catch {
      // ignore unsupported/blocked vibration
    }
  }
  if (!state.settings.soundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!audioCtx) audioCtx = new AudioCtx();
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    const duration = checkingOff ? 0.13 : 0.06;
    const sampleRate = audioCtx.sampleRate;
    const buffer = audioCtx.createBuffer(1, Math.floor(sampleRate * duration), sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) {
      const env = Math.sin((Math.PI * i) / data.length);
      data[i] = (Math.random() * 2 - 1) * env * 0.25;
    }

    const src = audioCtx.createBufferSource();
    src.buffer = buffer;

    const filter = audioCtx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = checkingOff ? 2200 : 1500;
    filter.Q.value = 1.6;

    const gain = audioCtx.createGain();
    gain.gain.value = checkingOff ? 0.16 : 0.09;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(audioCtx.destination);
    src.start();
  } catch {
    // Non-fatal audio failure
  }
}

// App State
let state = loadState();
let selectedItemId = null;
let reorderMode = false;
let listDialogMode = 'create'; // 'create' | 'rename' | 'template'
let editingItemId = null;
let wakeLockSentinel = null;
let toastTimer = null;
let undoHandler = null;
let toastFocusReturn = null;

// DOM References
const els = {
  body: document.body,
  themeColorMeta: document.querySelector('meta[name="theme-color"]'),
  listTitle: document.getElementById('list-title'),
  itemCounter: document.getElementById('item-counter'),
  reminderPill: document.getElementById('reminder-pill'),
  reminderPillText: document.getElementById('reminder-pill-text'),
  copyUncheckedBtn: document.getElementById('copy-unchecked-btn'),
  themeToggleBtn: document.getElementById('theme-toggle-btn'),
  wakeLockBtn: document.getElementById('wake-lock-btn'),
  actionsMenu: document.getElementById('actions-menu'),
  reorderMenuLabel: document.getElementById('reorder-menu-label'),
  reorderBanner: document.getElementById('reorder-banner'),
  doneReorderBtn: document.getElementById('done-reorder-btn'),
  listSwitcher: document.getElementById('list-switcher'),
  itemList: document.getElementById('item-list'),
  emptyState: document.getElementById('empty-state'),
  autocompleteBar: document.getElementById('autocomplete-bar'),
  quickAddForm: document.getElementById('quick-add-form'),
  quickAddInput: document.getElementById('quick-add-input'),

  // Dialogs
  settingsDialog: document.getElementById('settings-dialog'),
  exportJsonBtn: document.getElementById('export-json-btn'),
  importJsonBtn: document.getElementById('import-json-btn'),
  importJsonInput: document.getElementById('import-json-input'),

  templatesDialog: document.getElementById('templates-dialog'),
  templateList: document.getElementById('template-list'),
  templateEmpty: document.getElementById('template-empty'),
  saveCurrentTemplateBtn: document.getElementById('save-current-template-btn'),

  reminderDialog: document.getElementById('reminder-dialog'),
  reminderForm: document.getElementById('reminder-form'),
  reminderListName: document.getElementById('reminder-list-name'),
  reminderDate: document.getElementById('reminder-date'),
  reminderTime: document.getElementById('reminder-time'),
  reminderNote: document.getElementById('reminder-note'),
  exportIcsBtn: document.getElementById('export-ics-btn'),
  removeReminderBtn: document.getElementById('remove-reminder-btn'),

  listDialog: document.getElementById('list-dialog'),
  listDialogTitle: document.getElementById('list-dialog-title'),
  listDialogSubmit: document.getElementById('list-dialog-submit'),
  listForm: document.getElementById('list-form'),
  listNameInput: document.getElementById('list-name-input'),

  editItemDialog: document.getElementById('edit-item-dialog'),
  editItemForm: document.getElementById('edit-item-form'),
  editItemText: document.getElementById('edit-item-text'),
  editItemQty: document.getElementById('edit-item-qty'),

  confirmDeleteDialog: document.getElementById('confirm-delete-dialog'),
  confirmDeleteDesc: document.getElementById('confirm-delete-desc'),

  // Toast & SR fallback
  undoToast: document.getElementById('undo-toast'),
  toastMessage: document.getElementById('toast-message'),
  toastUndoBtn: document.getElementById('toast-undo-btn'),
  srLive: document.getElementById('sr-live'),
};

function applyAppearance() {
  const { theme, fontStyle, textSize, strikeStyle, soundEnabled } = state.settings;
  syncColorSchemeMeta(theme);
  els.body.dataset.font = fontStyle;
  els.body.dataset.size = textSize;
  els.body.dataset.strike = strikeStyle;
  els.body.classList.toggle('is-reordering', reorderMode);
  els.reorderBanner.hidden = !reorderMode;
  els.reorderMenuLabel.textContent = reorderMode ? 'Done Reordering' : 'Reorder Items';

  if (els.themeColorMeta) {
    els.themeColorMeta.setAttribute('content', THEME_META_COLORS[theme] || '#F2E6CE');
  }

  // Sync theme cards & segmented controls in Settings
  for (const btn of els.settingsDialog.querySelectorAll('[data-setting]')) {
    const key = btn.dataset.setting;
    const val = btn.dataset.value;
    const activeVal = key === 'soundEnabled' ? String(Boolean(soundEnabled)) : String(state.settings[key]);
    btn.setAttribute('aria-pressed', activeVal === val ? 'true' : 'false');
  }
}

// Date & Reminder formatting helpers
function getReminderStatus(reminder) {
  if (!reminder) return { kind: 'none', label: 'Add reminder' };
  const [y, m, d] = reminder.date.split('-').map(Number);
  const [hh, mm] = reminder.time.split(':').map(Number);
  const due = new Date(y, m - 1, d, hh, mm, 0);
  const now = new Date();
  const sameDay =
    due.getFullYear() === now.getFullYear() &&
    due.getMonth() === now.getMonth() &&
    due.getDate() === now.getDate();

  const timeLabel = due.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const dateLabel = due.toLocaleDateString([], { month: 'short', day: 'numeric' });
  const suffix = reminder.note ? ` · ${reminder.note.slice(0, 26)}${reminder.note.length > 26 ? '…' : ''}` : '';

  if (due.getTime() < now.getTime()) {
    return {
      kind: 'overdue',
      label: `Overdue · ${sameDay ? timeLabel : `${dateLabel} ${timeLabel}`}${suffix}`,
    };
  }
  if (sameDay) {
    return { kind: 'today', label: `Today ${timeLabel}${suffix}` };
  }
  return { kind: 'upcoming', label: `${dateLabel}, ${timeLabel}${suffix}` };
}

function renderReminderPill(list) {
  const status = getReminderStatus(list.reminder);
  els.reminderPill.className = 'reminder-pill';
  if (status.kind === 'none') {
    els.reminderPill.classList.add('reminder-pill--empty');
    els.reminderPill.setAttribute('aria-label', 'Add a reminder for this list');
  } else if (status.kind === 'today') {
    els.reminderPill.classList.add('reminder-pill--today');
    els.reminderPill.setAttribute('aria-label', `Edit reminder: ${status.label}`);
  } else if (status.kind === 'overdue') {
    els.reminderPill.classList.add('reminder-pill--overdue');
    els.reminderPill.setAttribute('aria-label', `Edit overdue reminder: ${status.label}`);
  } else {
    els.reminderPill.setAttribute('aria-label', `Edit reminder: ${status.label}`);
  }
  els.reminderPillText.textContent = status.label;
}

function renderListSwitcher(activeList) {
  const frag = document.createDocumentFragment();

  for (const list of state.lists) {
    const remaining = getRemainingCount(list);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'list-pill';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', list.id === activeList.id ? 'true' : 'false');
    btn.dataset.listId = list.id;

    const nameSpan = document.createElement('span');
    nameSpan.textContent = list.name;
    const countSpan = document.createElement('span');
    countSpan.className = 'pill-count';
    countSpan.textContent = String(remaining);

    btn.append(nameSpan, countSpan);
    btn.addEventListener('click', () => {
      if (list.id === state.activeListId) return;
      reorderMode = false;
      selectedItemId = null;
      state = setActiveList(state, list.id);
      render();
    });
    frag.appendChild(btn);
  }

  const newBtn = document.createElement('button');
  newBtn.type = 'button';
  newBtn.className = 'list-pill list-pill--new';
  newBtn.setAttribute('aria-label', 'Create new list');
  newBtn.textContent = '+ New';
  newBtn.addEventListener('click', openCreateListDialog);
  frag.appendChild(newBtn);

  els.listSwitcher.replaceChildren(frag);
}

function createSvgIcon(pathMarkup, viewBox = '0 0 24 24') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = pathMarkup;
  return svg;
}

// Unified touch + mouse + pen drag-and-drop reordering
function attachDragHandle(handle, li, itemId, listId) {
  let pointerId = null;
  let lastY = 0;
  let offsetY = 0;

  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    e.stopPropagation();
    pointerId = e.pointerId;
    lastY = e.clientY;
    offsetY = 0;
    li.classList.add('is-dragging');
    handle.setPointerCapture(pointerId);
  });

  handle.addEventListener('pointermove', (e) => {
    if (pointerId === null || e.pointerId !== pointerId) return;
    const dy = e.clientY - lastY;
    lastY = e.clientY;
    offsetY += dy;
    li.style.transform = `translateY(${offsetY}px) scale(1.015)`;

    const prev = li.previousElementSibling;
    if (prev) {
      const prevRect = prev.getBoundingClientRect();
      const liRect = li.getBoundingClientRect();
      if (liRect.top + liRect.height / 2 < prevRect.top + prevRect.height / 2) {
        els.itemList.insertBefore(li, prev);
        offsetY += prevRect.height;
        li.style.transform = `translateY(${offsetY}px) scale(1.015)`;
      }
    }

    const next = li.nextElementSibling;
    if (next) {
      const nextRect = next.getBoundingClientRect();
      const liRect = li.getBoundingClientRect();
      if (liRect.top + liRect.height / 2 > nextRect.top + nextRect.height / 2) {
        els.itemList.insertBefore(next, li);
        offsetY -= nextRect.height;
        li.style.transform = `translateY(${offsetY}px) scale(1.015)`;
      }
    }
  });

  function finishDrag(e) {
    if (pointerId === null || (e && e.pointerId !== pointerId)) return;
    if (handle.hasPointerCapture && handle.hasPointerCapture(pointerId)) {
      handle.releasePointerCapture(pointerId);
    }
    pointerId = null;
    li.classList.remove('is-dragging');
    li.style.transform = '';

    const orderedRows = [...els.itemList.children];
    const newIndex = orderedRows.indexOf(li);
    if (newIndex !== -1) {
      state = moveItemToIndex(state, listId, itemId, newIndex);
      render();
    }
  }

  handle.addEventListener('pointerup', finishDrag);
  handle.addEventListener('pointercancel', finishDrag);
}

function renderItemRow(item, index, totalCount, listId) {
  const isSelected = selectedItemId === item.id;
  const li = document.createElement('li');
  li.className = 'item-row';
  if (item.checked) li.classList.add('is-checked');
  if (isSelected) li.classList.add('is-selected');
  li.dataset.itemId = item.id;
  li.dataset.color = item.color || 'charcoal';

  const mainLine = document.createElement('div');
  mainLine.className = 'item-main-line';

  // Tactile 6-dot drag handle
  const dragHandle = document.createElement('button');
  dragHandle.type = 'button';
  dragHandle.className = 'drag-handle';
  dragHandle.setAttribute('aria-label', `Drag to reorder ${item.text}`);
  dragHandle.innerHTML =
    '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
    '<circle cx="5" cy="3.5" r="1.3"/><circle cx="11" cy="3.5" r="1.3"/>' +
    '<circle cx="5" cy="8" r="1.3"/><circle cx="11" cy="8" r="1.3"/>' +
    '<circle cx="5" cy="12.5" r="1.3"/><circle cx="11" cy="12.5" r="1.3"/>' +
    '</svg>';
  attachDragHandle(dragHandle, li, item.id, listId);

  // Dedicated checkbox tap target: instant check/uncheck in place with haptic/audio
  const checkBtn = document.createElement('button');
  checkBtn.type = 'button';
  checkBtn.className = 'item-check-btn';
  checkBtn.setAttribute('aria-pressed', item.checked ? 'true' : 'false');
  const qtyAria = item.quantity ? `${item.quantity} ` : '';
  checkBtn.setAttribute(
    'aria-label',
    `${item.checked ? 'Uncheck' : 'Check'} ${qtyAria}${item.text}`
  );
  const checkBox = document.createElement('span');
  checkBox.className = 'item-check';
  checkBox.setAttribute('aria-hidden', 'true');
  checkBox.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  checkBtn.appendChild(checkBox);

  checkBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    state = toggleItem(state, listId, item.id);
    const updatedList = getActiveList(state);
    const updatedItem = updatedList.items.find((it) => it.id === item.id);
    if (updatedItem) {
      playPencilFeedback(updatedItem.checked);
      li.classList.toggle('is-checked', updatedItem.checked);
      checkBtn.setAttribute('aria-pressed', updatedItem.checked ? 'true' : 'false');
      checkBtn.setAttribute(
        'aria-label',
        `${updatedItem.checked ? 'Uncheck' : 'Check'} ${qtyAria}${updatedItem.text}`
      );
      updateCountsOnly(updatedList);
    } else {
      render();
    }
  });

  // Main item text area: tapping toggles the clean inline tray (ink swatches, qty +/-, edit, delete)
  const selectBtn = document.createElement('button');
  selectBtn.type = 'button';
  selectBtn.className = 'item-select-btn';
  selectBtn.setAttribute('aria-expanded', isSelected ? 'true' : 'false');

  if (item.quantity) {
    const qty = document.createElement('span');
    qty.className = 'item-qty';
    qty.textContent = item.quantity;
    selectBtn.appendChild(qty);
  }

  const textWrap = document.createElement('span');
  textWrap.className = 'item-text-wrap';

  const textNode = document.createElement('span');
  textNode.textContent = item.text;
  textWrap.appendChild(textNode);

  // Hand-drawn SVG strikethrough line
  const strikeSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  strikeSvg.setAttribute('class', 'strike-svg');
  strikeSvg.setAttribute('viewBox', '0 0 100 14');
  strikeSvg.setAttribute('preserveAspectRatio', 'none');
  strikeSvg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('class', 'strike-path');
  path.setAttribute('d', pickStrikePath(item.id));
  strikeSvg.appendChild(path);
  textWrap.appendChild(strikeSvg);

  selectBtn.appendChild(textWrap);

  const toggleSelected = () => {
    selectedItemId = selectedItemId === item.id ? null : item.id;
    render();
  };
  selectBtn.addEventListener('click', toggleSelected);

  // Subtle right-side expand chevron OR reorder arrows
  const rowEnd = document.createElement('div');
  rowEnd.className = 'item-row-end';

  const expandBtn = document.createElement('button');
  expandBtn.type = 'button';
  expandBtn.className = 'row-expand-btn';
  expandBtn.setAttribute('aria-label', `${isSelected ? 'Hide' : 'Show'} options for ${item.text}`);
  expandBtn.appendChild(createSvgIcon('<path d="M6 9l6 6 6-6"/>'));
  expandBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleSelected();
  });

  const reorderControls = document.createElement('div');
  reorderControls.className = 'reorder-controls';

  const upBtn = document.createElement('button');
  upBtn.type = 'button';
  upBtn.className = 'row-action-btn';
  upBtn.disabled = index === 0;
  upBtn.setAttribute('aria-label', `Move ${item.text} up`);
  upBtn.appendChild(createSvgIcon('<path d="M18 15l-6-6-6 6"/>'));
  upBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    state = reorderItem(state, listId, item.id, 'up');
    render();
  });

  const downBtn = document.createElement('button');
  downBtn.type = 'button';
  downBtn.className = 'row-action-btn';
  downBtn.disabled = index === totalCount - 1;
  downBtn.setAttribute('aria-label', `Move ${item.text} down`);
  downBtn.appendChild(createSvgIcon('<path d="M6 9l6 6 6-6"/>'));
  downBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    state = reorderItem(state, listId, item.id, 'down');
    render();
  });

  reorderControls.append(upBtn, downBtn);
  rowEnd.append(expandBtn, reorderControls);

  mainLine.append(dragHandle, checkBtn, selectBtn, rowEnd);

  // Inline Utility Tray (hidden until item is tapped/selected)
  const tray = document.createElement('div');
  tray.className = 'item-tray';

  // 4 fixed ink swatches
  const swatches = document.createElement('div');
  swatches.className = 'ink-swatches';
  swatches.setAttribute('role', 'group');
  swatches.setAttribute('aria-label', 'Highlight ink color');

  for (const colorKey of INK_COLORS) {
    const sw = document.createElement('button');
    sw.type = 'button';
    sw.className = 'swatch-btn';
    sw.dataset.color = colorKey;
    sw.setAttribute('aria-label', INK_LABELS[colorKey]);
    sw.setAttribute('aria-pressed', (item.color || 'charcoal') === colorKey ? 'true' : 'false');
    sw.addEventListener('click', (e) => {
      e.stopPropagation();
      state = setItemColor(state, listId, item.id, colorKey);
      li.dataset.color = colorKey;
      for (const s of swatches.querySelectorAll('.swatch-btn')) {
        s.setAttribute('aria-pressed', s.dataset.color === colorKey ? 'true' : 'false');
      }
    });
    swatches.appendChild(sw);
  }

  // Right side of tray: subtle - / + qty stepper + Edit + Delete
  const trayRight = document.createElement('div');
  trayRight.className = 'tray-right';

  const stepper = document.createElement('div');
  stepper.className = 'qty-stepper';
  stepper.setAttribute('role', 'group');
  stepper.setAttribute('aria-label', 'Quantity controls');

  const minusBtn = document.createElement('button');
  minusBtn.type = 'button';
  minusBtn.className = 'qty-step-btn';
  minusBtn.textContent = '−';
  minusBtn.setAttribute('aria-label', 'Decrease quantity');
  minusBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    state = adjustItemQuantity(state, listId, item.id, -1);
    render();
  });

  const qtyVal = document.createElement('span');
  qtyVal.className = 'qty-step-val';
  qtyVal.textContent = item.quantity || 'qty';

  const plusBtn = document.createElement('button');
  plusBtn.type = 'button';
  plusBtn.className = 'qty-step-btn';
  plusBtn.textContent = '+';
  plusBtn.setAttribute('aria-label', 'Increase quantity');
  plusBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    state = adjustItemQuantity(state, listId, item.id, 1);
    render();
  });

  stepper.append(minusBtn, qtyVal, plusBtn);

  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.className = 'row-action-btn';
  editBtn.setAttribute('aria-label', `Edit ${item.text}`);
  editBtn.appendChild(createSvgIcon('<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>'));
  editBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    openEditItemDialog(item);
  });

  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'row-action-btn row-action-btn--delete';
  delBtn.setAttribute('aria-label', `Delete ${item.text}`);
  delBtn.appendChild(createSvgIcon('<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>'));
  delBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    selectedItemId = null;
    const { state: nextState, snapshot } = deleteItem(state, listId, item.id);
    state = nextState;
    render();
    if (snapshot) {
      showToast(`Removed "${snapshot.item.text}"`, () => {
        state = restoreDeletedItem(state, snapshot.listId, snapshot.item, snapshot.index);
        render();
      });
    }
  });

  trayRight.append(stepper, editBtn, delBtn);
  tray.append(swatches, trayRight);

  li.append(mainLine, tray);
  return li;
}

function updateCountsOnly(activeList) {
  const remaining = getRemainingCount(activeList);
  els.itemCounter.textContent =
    activeList.items.length === 0
      ? 'Empty'
      : remaining === 0
        ? 'All done'
        : `${remaining} left`;

  const activePillCount = els.listSwitcher.querySelector(
    `.list-pill[data-list-id="${activeList.id}"] .pill-count`
  );
  if (activePillCount) {
    activePillCount.textContent = String(remaining);
  }
}

function renderAutocomplete() {
  const query = els.quickAddInput.value;
  const suggestions = getAutocompleteSuggestions(state.history, query, 5);
  if (suggestions.length === 0) {
    els.autocompleteBar.hidden = true;
    els.autocompleteBar.replaceChildren();
    return;
  }

  const parsed = parseQuickAdd(query);
  const frag = document.createDocumentFragment();
  for (const suggestion of suggestions) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'ac-chip';
    chip.textContent = parsed.quantity ? `${parsed.quantity} ${suggestion}` : suggestion;
    chip.addEventListener('click', () => {
      const activeList = getActiveList(state);
      state = addItem(state, activeList.id, {
        text: suggestion,
        quantity: parsed.quantity || '',
      });
      els.quickAddInput.value = '';
      renderAutocomplete();
      render();
      els.quickAddInput.focus();
      const lastRow = els.itemList.lastElementChild;
      if (lastRow) lastRow.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
    frag.appendChild(chip);
  }
  els.autocompleteBar.replaceChildren(frag);
  els.autocompleteBar.hidden = false;
}

function renderTemplatesDialog() {
  const templates = state.templates || [];
  if (templates.length === 0) {
    els.templateList.replaceChildren();
    els.templateEmpty.hidden = false;
    return;
  }
  els.templateEmpty.hidden = true;
  const frag = document.createDocumentFragment();
  for (const tpl of templates) {
    const li = document.createElement('li');
    li.className = 'template-row';

    const info = document.createElement('div');
    info.className = 'template-info';
    const name = document.createElement('div');
    name.className = 'template-name';
    name.textContent = tpl.name;
    const meta = document.createElement('div');
    meta.className = 'template-meta';
    meta.textContent = `${tpl.items.length} item${tpl.items.length === 1 ? '' : 's'}`;
    info.append(name, meta);

    const actions = document.createElement('div');
    actions.className = 'template-actions';

    const useBtn = document.createElement('button');
    useBtn.type = 'button';
    useBtn.className = 'btn btn--primary btn--sm';
    useBtn.textContent = 'Use';
    useBtn.addEventListener('click', () => {
      state = createListFromTemplate(state, tpl.id);
      selectedItemId = null;
      els.templatesDialog.close();
      render();
      showToast(`Created "${tpl.name}" from template`);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'row-action-btn row-action-btn--delete';
    delBtn.setAttribute('aria-label', `Delete template ${tpl.name}`);
    delBtn.appendChild(createSvgIcon('<path d="M18 6L6 18M6 6l12 12"/>'));
    delBtn.addEventListener('click', () => {
      state = deleteTemplate(state, tpl.id);
      renderTemplatesDialog();
    });

    actions.append(useBtn, delBtn);
    li.append(info, actions);
    frag.appendChild(li);
  }
  els.templateList.replaceChildren(frag);
}

function render() {
  applyAppearance();
  const activeList = getActiveList(state);
  if (selectedItemId && !activeList.items.some((i) => i.id === selectedItemId)) {
    selectedItemId = null;
  }
  els.listTitle.textContent = activeList.name;
  document.title = `${activeList.name} — PaperList`;
  renderReminderPill(activeList);
  renderListSwitcher(activeList);
  updateCountsOnly(activeList);

  const items = activeList.items;
  if (items.length === 0) {
    els.itemList.replaceChildren();
    els.emptyState.hidden = false;
  } else {
    els.emptyState.hidden = true;
    const frag = document.createDocumentFragment();
    items.forEach((item, idx) => {
      frag.appendChild(renderItemRow(item, idx, items.length, activeList.id));
    });
    els.itemList.replaceChildren(frag);
  }
}

// Accessible announcement using ariaNotify() with aria-live fallback
function announce(message) {
  if (typeof document.ariaNotify === 'function') {
    document.ariaNotify(message);
  } else if (els.srLive) {
    els.srLive.textContent = '';
    requestAnimationFrame(() => {
      els.srLive.textContent = message;
    });
  }
}

function anyModalOpen() {
  return Boolean(document.querySelector('dialog[open]'));
}

function showToast(message, onUndo = null) {
  if (anyModalOpen()) {
    announce(message);
    return;
  }
  clearTimeout(toastTimer);
  undoHandler = typeof onUndo === 'function' ? onUndo : null;
  els.toastMessage.textContent = message;
  els.toastUndoBtn.hidden = !undoHandler;
  toastFocusReturn = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  try {
    if (typeof els.undoToast.showPopover === 'function') {
      if (!els.undoToast.matches(':popover-open')) els.undoToast.showPopover();
    } else {
      els.undoToast.classList.add(':popover-open');
    }
  } catch {
    els.undoToast.classList.add(':popover-open');
  }

  announce(undoHandler ? `${message}. Actions available.` : message);
  scheduleToastDismiss();
}

function scheduleToastDismiss() {
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (els.undoToast.contains(document.activeElement) || els.undoToast.matches(':hover')) {
      scheduleToastDismiss();
      return;
    }
    hideToast();
  }, 5000);
}

function hideToast() {
  clearTimeout(toastTimer);
  const hadFocus = els.undoToast.contains(document.activeElement);
  try {
    if (typeof els.undoToast.hidePopover === 'function' && els.undoToast.matches(':popover-open')) {
      els.undoToast.hidePopover();
    } else {
      els.undoToast.classList.remove(':popover-open');
    }
  } catch {
    els.undoToast.classList.remove(':popover-open');
  }
  undoHandler = null;
  if (hadFocus && toastFocusReturn && document.contains(toastFocusReturn)) {
    toastFocusReturn.focus();
  }
}

function closeActionsMenu() {
  try {
    if (typeof els.actionsMenu.hidePopover === 'function' && els.actionsMenu.matches(':popover-open')) {
      els.actionsMenu.hidePopover();
    } else {
      els.actionsMenu.classList.remove(':popover-open');
    }
  } catch {
    els.actionsMenu.classList.remove(':popover-open');
  }
}

// Header quick theme toggle: flips between Charred Dark and last selected light stationery preset
function toggleThemeQuick() {
  const nextTheme =
    state.settings.theme === 'charred' ? state.settings.lastLightTheme || 'papyrus' : 'charred';
  state = updateSettings(state, { theme: nextTheme });
  applyAppearance();
}

// Plain-text share/copy of all remaining unchecked items
async function copyUncheckedItems() {
  const activeList = getActiveList(state);
  const text = formatUncheckedPlainText(activeList);
  if (!text) {
    showToast('No unchecked items to copy');
    return;
  }

  let copied = false;
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      copied = false;
    }
  }

  if (!copied) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      copied = document.execCommand('copy');
      ta.remove();
    } catch {
      copied = false;
    }
  }

  const remaining = getRemainingCount(activeList);
  showToast(copied ? `Copied ${remaining} unchecked item${remaining === 1 ? '' : 's'}` : 'Could not access clipboard');
}

// Screen Wake Lock API with graceful fallback
async function toggleWakeLock() {
  if (!('wakeLock' in navigator)) {
    showToast('Keep Awake is not supported on this browser.');
    return;
  }

  if (wakeLockSentinel) {
    try {
      await wakeLockSentinel.release();
    } catch {
      // ignore
    }
    wakeLockSentinel = null;
    els.wakeLockBtn.setAttribute('aria-pressed', 'false');
    showToast('Screen sleep restored');
    return;
  }

  try {
    wakeLockSentinel = await navigator.wakeLock.request('screen');
    els.wakeLockBtn.setAttribute('aria-pressed', 'true');
    showToast('Screen will stay awake');
    wakeLockSentinel.addEventListener('release', () => {
      wakeLockSentinel = null;
      els.wakeLockBtn.setAttribute('aria-pressed', 'false');
    });
  } catch {
    wakeLockSentinel = null;
    els.wakeLockBtn.setAttribute('aria-pressed', 'false');
    showToast('Could not keep screen awake right now.');
  }
}

document.addEventListener('visibilitychange', async () => {
  if (
    document.visibilityState === 'visible' &&
    els.wakeLockBtn.getAttribute('aria-pressed') === 'true' &&
    !wakeLockSentinel
  ) {
    try {
      wakeLockSentinel = await navigator.wakeLock.request('screen');
    } catch {
      els.wakeLockBtn.setAttribute('aria-pressed', 'false');
    }
  }
});

// Dialog helpers
function openCreateListDialog() {
  listDialogMode = 'create';
  els.listDialogTitle.textContent = 'New List';
  els.listDialogSubmit.textContent = 'Create List';
  els.listNameInput.value = '';
  els.listDialog.showModal();
  els.listNameInput.focus();
}

function openRenameListDialog() {
  const activeList = getActiveList(state);
  listDialogMode = 'rename';
  els.listDialogTitle.textContent = 'Rename List';
  els.listDialogSubmit.textContent = 'Save Name';
  els.listNameInput.value = activeList.name;
  els.listDialog.showModal();
  els.listNameInput.select();
}

function openSaveTemplateDialog() {
  const activeList = getActiveList(state);
  listDialogMode = 'template';
  els.listDialogTitle.textContent = 'Save as Template';
  els.listDialogSubmit.textContent = 'Save Template';
  els.listNameInput.value = activeList.name;
  els.listDialog.showModal();
  els.listNameInput.select();
}

function openEditItemDialog(item) {
  editingItemId = item.id;
  els.editItemText.value = item.text;
  els.editItemQty.value = item.quantity || '';
  els.editItemDialog.showModal();
  els.editItemText.focus();
}

function openReminderDialog() {
  const activeList = getActiveList(state);
  els.reminderListName.textContent = activeList.name;

  if (activeList.reminder) {
    els.reminderDate.value = activeList.reminder.date;
    els.reminderTime.value = activeList.reminder.time;
    els.reminderNote.value = activeList.reminder.note || '';
    els.removeReminderBtn.hidden = false;
  } else {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const pad = (n) => String(n).padStart(2, '0');
    els.reminderDate.value = `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}`;
    els.reminderTime.value = '09:00';
    els.reminderNote.value = '';
    els.removeReminderBtn.hidden = true;
  }
  els.reminderDialog.showModal();
}

function triggerDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sanitizeFilename(name) {
  return (name || 'shopping-list')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'shopping-list';
}

// Event Listeners
els.copyUncheckedBtn.addEventListener('click', copyUncheckedItems);
els.themeToggleBtn.addEventListener('click', toggleThemeQuick);
els.wakeLockBtn.addEventListener('click', toggleWakeLock);
els.reminderPill.addEventListener('click', openReminderDialog);
els.doneReorderBtn.addEventListener('click', () => {
  reorderMode = false;
  applyAppearance();
});

for (const btn of document.querySelectorAll('[data-close-dialog]')) {
  btn.addEventListener('click', () => {
    const target = document.getElementById(btn.dataset.closeDialog);
    if (target && target.open) target.close();
  });
}

els.toastUndoBtn.addEventListener('click', () => {
  if (typeof undoHandler === 'function') {
    const fn = undoHandler;
    hideToast();
    fn();
  }
});

els.undoToast.addEventListener('focusout', (e) => {
  if (!els.undoToast.contains(e.relatedTarget) && els.undoToast.matches(':popover-open')) {
    scheduleToastDismiss();
  }
});

// Quick-add input & autocomplete
els.quickAddInput.addEventListener('input', renderAutocomplete);

els.quickAddForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const parsed = parseQuickAdd(els.quickAddInput.value);
  if (!parsed.text) return;
  const activeList = getActiveList(state);
  state = addItem(state, activeList.id, parsed);
  els.quickAddInput.value = '';
  renderAutocomplete();
  render();
  els.quickAddInput.focus();
  const lastRow = els.itemList.lastElementChild;
  if (lastRow) {
    lastRow.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
});

// Actions Menu routing
els.actionsMenu.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;
  const activeList = getActiveList(state);
  closeActionsMenu();

  if (action === 'copy-unchecked') {
    copyUncheckedItems();
  } else if (action === 'reminder') {
    openReminderDialog();
  } else if (action === 'reorder') {
    reorderMode = !reorderMode;
    if (reorderMode) selectedItemId = null;
    applyAppearance();
    render();
  } else if (action === 'uncheck-all') {
    const { state: nextState, changedCount, snapshot } = uncheckAll(state, activeList.id);
    state = nextState;
    render();
    if (changedCount > 0 && snapshot) {
      showToast(`Unchecked ${changedCount} item${changedCount === 1 ? '' : 's'}`, () => {
        state = restoreListItems(state, snapshot.listId, snapshot.previousItems);
        render();
      });
    } else {
      showToast('No completed items to uncheck');
    }
  } else if (action === 'clear-checked') {
    const { state: nextState, removedCount, snapshot } = clearChecked(state, activeList.id);
    state = nextState;
    render();
    if (removedCount > 0 && snapshot) {
      showToast(`Cleared ${removedCount} completed item${removedCount === 1 ? '' : 's'}`, () => {
        state = restoreListItems(state, snapshot.listId, snapshot.previousItems);
        render();
      });
    } else {
      showToast('No completed items to clear');
    }
  } else if (action === 'save-template') {
    openSaveTemplateDialog();
  } else if (action === 'open-templates') {
    renderTemplatesDialog();
    els.templatesDialog.showModal();
  } else if (action === 'duplicate-list') {
    state = duplicateList(state, activeList.id);
    render();
    showToast(`Duplicated "${activeList.name}"`);
  } else if (action === 'rename-list') {
    openRenameListDialog();
  } else if (action === 'delete-list') {
    els.confirmDeleteDesc.textContent =
      state.lists.length === 1
        ? `Delete "${activeList.name}" and start with a blank list?`
        : `Delete "${activeList.name}" and its ${activeList.items.length} item${activeList.items.length === 1 ? '' : 's'}?`;
    els.confirmDeleteDialog.showModal();
  } else if (action === 'settings') {
    applyAppearance();
    els.settingsDialog.showModal();
  }
});

els.saveCurrentTemplateBtn.addEventListener('click', () => {
  els.templatesDialog.close();
  openSaveTemplateDialog();
});

els.confirmDeleteDialog.addEventListener('close', () => {
  const action = els.confirmDeleteDialog.returnValue;
  els.confirmDeleteDialog.returnValue = '';
  if (action === 'delete') {
    const activeList = getActiveList(state);
    const deletedName = activeList.name;
    state = deleteList(state, activeList.id);
    selectedItemId = null;
    render();
    showToast(`Deleted "${deletedName}"`);
  }
});

els.listForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = els.listNameInput.value.trim();
  if (!name) return;
  if (listDialogMode === 'rename') {
    state = renameList(state, getActiveList(state).id, name);
    els.listDialog.close();
    render();
  } else if (listDialogMode === 'template') {
    state = saveListAsTemplate(state, getActiveList(state).id, name);
    els.listDialog.close();
    showToast(`Saved template "${name}"`);
  } else {
    state = createList(state, name);
    selectedItemId = null;
    els.listDialog.close();
    render();
  }
});

els.editItemForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (!editingItemId) return;
  const text = els.editItemText.value.trim();
  if (!text) return;
  state = editItem(state, getActiveList(state).id, editingItemId, {
    text,
    quantity: els.editItemQty.value.trim(),
  });
  editingItemId = null;
  els.editItemDialog.close();
  render();
});

els.reminderForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const activeList = getActiveList(state);
  state = setListReminder(state, activeList.id, {
    date: els.reminderDate.value,
    time: els.reminderTime.value,
    note: els.reminderNote.value.trim(),
  });
  els.reminderDialog.close();
  render();
  showToast('Reminder saved');
});

els.removeReminderBtn.addEventListener('click', () => {
  state = setListReminder(state, getActiveList(state).id, null);
  els.reminderDialog.close();
  render();
  showToast('Reminder removed');
});

els.exportIcsBtn.addEventListener('click', () => {
  const date = els.reminderDate.value;
  const time = els.reminderTime.value;
  if (!date || !time) {
    els.reminderForm.reportValidity();
    return;
  }
  const activeList = getActiveList(state);
  state = setListReminder(state, activeList.id, {
    date,
    time,
    note: els.reminderNote.value.trim(),
  });
  const updatedList = getActiveList(state);
  const ics = generateICS(updatedList);
  triggerDownload(`${sanitizeFilename(updatedList.name)}-reminder.ics`, ics, 'text/calendar;charset=utf-8');
  render();
  els.reminderDialog.close();
  showToast('Calendar reminder (.ics) downloaded');
});

// Settings controls
els.settingsDialog.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-setting]');
  if (!btn) return;
  const key = btn.dataset.setting;
  const value = key === 'soundEnabled' ? btn.dataset.value === 'true' : btn.dataset.value;
  state = updateSettings(state, { [key]: value });
  applyAppearance();
  if (key === 'soundEnabled' && value) {
    playPencilFeedback(true);
  }
});

els.exportJsonBtn.addEventListener('click', () => {
  const json = exportStateJSON(state);
  const dateStamp = new Date().toISOString().slice(0, 10);
  triggerDownload(`paperlist-backup-${dateStamp}.json`, json, 'application/json');
  els.settingsDialog.close();
  showToast('JSON backup exported');
});

els.importJsonBtn.addEventListener('click', () => {
  els.importJsonInput.value = '';
  els.importJsonInput.click();
});

els.importJsonInput.addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    state = importStateJSON(text);
    selectedItemId = null;
    els.settingsDialog.close();
    render();
    showToast(`Imported ${state.lists.length} list${state.lists.length === 1 ? '' : 's'}`);
  } catch (err) {
    els.settingsDialog.close();
    showToast(err.message || 'Could not import JSON backup.');
  }
});

// Fallback light-dismiss for browsers without <dialog closedby>
if (!('closedBy' in HTMLDialogElement.prototype)) {
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e, dialog)) dialog.close();
    });
  }
}

window.addEventListener('storage', (e) => {
  if (e.key === STORAGE_KEY || e.key === THEME_PRESET_KEY) {
    state = loadState();
    render();
  }
});

// Initial render
render();

// Register offline-first Service Worker
if (
  'serviceWorker' in navigator &&
  (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')
) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
