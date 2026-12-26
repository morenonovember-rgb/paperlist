// PaperList — localStorage-backed state store, schema versioning, backup & ICS export

export const STORAGE_KEY = 'paperlist_state_v1';
export const COLOR_SCHEME_KEY = 'color-scheme';
export const SCHEMA_VERSION = 1;

// In-memory fallback when localStorage is unavailable or throws (e.g. quota / blocked storage)
let memoryFallback = null;
let colorSchemeMemoryFallback = null;

function safeGetItem(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return key === COLOR_SCHEME_KEY ? colorSchemeMemoryFallback : memoryFallback;
  }
}

function safeSetItem(key, value) {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    if (key === COLOR_SCHEME_KEY) {
      colorSchemeMemoryFallback = value;
    } else {
      memoryFallback = value;
    }
    return false;
  }
}

function safeRemoveItem(key) {
  try {
    window.localStorage.removeItem(key);
    return true;
  } catch {
    if (key === COLOR_SCHEME_KEY) {
      colorSchemeMemoryFallback = null;
    } else {
      memoryFallback = null;
    }
    return false;
  }
}

export function makeId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function clone(value) {
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value));
}

function normalizeItems(items) {
  if (!Array.isArray(items)) return [];
  const valid = items
    .filter((item) => item && typeof item.text === 'string' && item.text.trim().length > 0)
    .map((item, idx) => ({
      id: typeof item.id === 'string' && item.id ? item.id : makeId('item'),
      text: item.text.trim().slice(0, 140),
      quantity: typeof item.quantity === 'string' ? item.quantity.trim().slice(0, 24) : '',
      checked: Boolean(item.checked),
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
      order: Number.isFinite(item.order) ? item.order : idx,
    }));
  valid.sort((a, b) => a.order - b.order);
  return valid.map((item, idx) => ({ ...item, order: idx }));
}

function normalizeReminder(reminder) {
  if (!reminder || typeof reminder !== 'object') return null;
  const date = typeof reminder.date === 'string' ? reminder.date.trim() : '';
  const time = typeof reminder.time === 'string' ? reminder.time.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
    return null;
  }
  return {
    date,
    time,
    note: typeof reminder.note === 'string' ? reminder.note.trim().slice(0, 160) : '',
  };
}

function normalizeSettings(settings) {
  const s = settings && typeof settings === 'object' ? settings : {};
  const theme = ['system', 'light', 'dark'].includes(s.theme) ? s.theme : 'system';
  const fontStyle = ['handwriting', 'print'].includes(s.fontStyle) ? s.fontStyle : 'handwriting';
  const textSize = ['normal', 'large'].includes(s.textSize) ? s.textSize : 'normal';
  const strikeStyle = ['hand', 'line'].includes(s.strikeStyle) ? s.strikeStyle : 'hand';
  return { theme, fontStyle, textSize, strikeStyle };
}

function makeSeedList() {
  const now = Date.now();
  const listId = makeId('list');
  const seedItems = [
    { text: 'Sourdough bread', quantity: '1 loaf', checked: false },
    { text: 'Whole milk', quantity: '2x', checked: true },
    { text: 'Honeycrisp apples', quantity: '6', checked: false },
    { text: 'Pasture-raised eggs', quantity: '1 doz', checked: true },
    { text: 'Extra virgin olive oil', quantity: '', checked: false },
    { text: 'Fresh basil bunch', quantity: '1', checked: false },
  ];

  return {
    id: listId,
    name: 'Weekend Groceries',
    createdAt: new Date(now).toISOString(),
    reminder: null,
    items: seedItems.map((item, idx) => ({
      id: makeId('item'),
      text: item.text,
      quantity: item.quantity,
      checked: item.checked,
      createdAt: new Date(now - (seedItems.length - idx) * 60000).toISOString(),
      order: idx,
    })),
  };
}

export function createDefaultState() {
  const seed = makeSeedList();
  return {
    schemaVersion: SCHEMA_VERSION,
    activeListId: seed.id,
    lists: [seed],
    settings: {
      theme: 'system',
      fontStyle: 'handwriting',
      textSize: 'normal',
      strikeStyle: 'hand',
    },
  };
}

export function migrateState(raw) {
  if (!raw || typeof raw !== 'object') {
    return createDefaultState();
  }

  const listsInput = Array.isArray(raw.lists) ? raw.lists : [];
  const lists = listsInput
    .filter((l) => l && typeof l === 'object')
    .map((l, idx) => ({
      id: typeof l.id === 'string' && l.id ? l.id : makeId('list'),
      name: typeof l.name === 'string' && l.name.trim() ? l.name.trim().slice(0, 60) : `List ${idx + 1}`,
      createdAt: typeof l.createdAt === 'string' ? l.createdAt : new Date().toISOString(),
      reminder: normalizeReminder(l.reminder),
      items: normalizeItems(l.items),
    }));

  if (lists.length === 0) {
    lists.push({
      id: makeId('list'),
      name: 'Shopping List',
      createdAt: new Date().toISOString(),
      reminder: null,
      items: [],
    });
  }

  const activeListId = lists.some((l) => l.id === raw.activeListId)
    ? raw.activeListId
    : lists[0].id;

  return {
    schemaVersion: SCHEMA_VERSION,
    activeListId,
    lists,
    settings: normalizeSettings(raw.settings),
  };
}

export function syncColorSchemeMeta(theme) {
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (theme === 'light' || theme === 'dark') {
    safeSetItem(COLOR_SCHEME_KEY, theme);
    if (meta) meta.setAttribute('content', theme);
  } else {
    safeRemoveItem(COLOR_SCHEME_KEY);
    if (meta) meta.setAttribute('content', 'light dark');
  }
}

export function loadState() {
  const rawStr = safeGetItem(STORAGE_KEY);
  let state;
  if (!rawStr) {
    state = createDefaultState();
    saveState(state);
    return state;
  }

  try {
    const parsed = JSON.parse(rawStr);
    state = migrateState(parsed);
  } catch {
    state = createDefaultState();
    saveState(state);
    return state;
  }

  // Respect explicit color-scheme override if present
  const storedScheme = safeGetItem(COLOR_SCHEME_KEY);
  if (storedScheme === 'light' || storedScheme === 'dark') {
    state.settings.theme = storedScheme;
  } else {
    state.settings.theme = 'system';
  }
  return state;
}

export function saveState(state) {
  const normalized = {
    schemaVersion: SCHEMA_VERSION,
    activeListId: state.activeListId,
    lists: state.lists,
    settings: normalizeSettings(state.settings),
  };
  safeSetItem(STORAGE_KEY, JSON.stringify(normalized));
  return normalized;
}

export function getActiveList(state) {
  return state.lists.find((l) => l.id === state.activeListId) || state.lists[0];
}

export function setActiveList(state, listId) {
  if (!state.lists.some((l) => l.id === listId)) return state;
  const next = { ...state, activeListId: listId };
  return saveState(next);
}

export function getRemainingCount(list) {
  if (!list || !Array.isArray(list.items)) return 0;
  return list.items.reduce((count, item) => (item.checked ? count : count + 1), 0);
}

export function createList(state, name) {
  const trimmed = (name || '').trim().slice(0, 60) || 'New List';
  const newList = {
    id: makeId('list'),
    name: trimmed,
    createdAt: new Date().toISOString(),
    reminder: null,
    items: [],
  };
  const next = {
    ...state,
    activeListId: newList.id,
    lists: [...state.lists, newList],
  };
  return saveState(next);
}

export function renameList(state, listId, newName) {
  const trimmed = (newName || '').trim().slice(0, 60);
  if (!trimmed) return state;
  const next = {
    ...state,
    lists: state.lists.map((l) => (l.id === listId ? { ...l, name: trimmed } : l)),
  };
  return saveState(next);
}

export function duplicateList(state, listId) {
  const source = state.lists.find((l) => l.id === listId);
  if (!source) return state;
  const now = new Date().toISOString();
  const copy = {
    id: makeId('list'),
    name: `${source.name} (Copy)`.slice(0, 60),
    createdAt: now,
    reminder: source.reminder ? { ...source.reminder } : null,
    items: source.items.map((item, idx) => ({
      ...item,
      id: makeId('item'),
      createdAt: now,
      order: idx,
    })),
  };
  const sourceIdx = state.lists.findIndex((l) => l.id === listId);
  const lists = [...state.lists];
  lists.splice(sourceIdx + 1, 0, copy);
  const next = {
    ...state,
    activeListId: copy.id,
    lists,
  };
  return saveState(next);
}

export function deleteList(state, listId) {
  const idx = state.lists.findIndex((l) => l.id === listId);
  if (idx === -1) return state;
  const remaining = state.lists.filter((l) => l.id !== listId);

  let nextLists = remaining;
  if (nextLists.length === 0) {
    nextLists = [
      {
        id: makeId('list'),
        name: 'Shopping List',
        createdAt: new Date().toISOString(),
        reminder: null,
        items: [],
      },
    ];
  }

  let nextActiveId = state.activeListId;
  if (state.activeListId === listId) {
    const fallbackIdx = Math.min(idx, nextLists.length - 1);
    nextActiveId = nextLists[fallbackIdx].id;
  }

  return saveState({
    ...state,
    activeListId: nextActiveId,
    lists: nextLists,
  });
}

// Parse quick-add input like "2x Milk", "2× Milk", "3 lb Tomatoes", "1/2 doz Bagels"
// Leaves plain items like "Olive oil" or "7up" untouched.
export function parseQuickAdd(raw) {
  const trimmed = (raw || '').trim();
  if (!trimmed) return { quantity: '', text: '' };

  // Pattern 1: "2x Milk", "2× Milk", "12x Eggs", "1.5x Cream"
  const multMatch = trimmed.match(/^(\d+(?:[./]\d+)?)\s*[x×]\s+(.+)$/i);
  if (multMatch) {
    return {
      quantity: `${multMatch[1]}x`,
      text: multMatch[2].trim(),
    };
  }

  // Pattern 2: "2 lb Tomatoes", "1 doz Eggs", "500 g Pasta", "1/2 cup Sugar", "2 cans Beans"
  const unitMatch = trimmed.match(
    /^(\d+(?:[./]\d+)?)\s+(lbs?|oz|g|kg|ml|l|doz|dozen|packs?|pk|bags?|box(?:es)?|cans?|jars?|bottles?|loaves?|loaf|bunch(?:es)?|cups?|tbsp|tsp|qt|gal|pt|pcs?)\s+(.+)$/i
  );
  if (unitMatch) {
    return {
      quantity: `${unitMatch[1]} ${unitMatch[2].toLowerCase()}`,
      text: unitMatch[3].trim(),
    };
  }

  // Pattern 3: "2 Apples", "6 Oranges" (space required, so "7up" stays intact)
  const numMatch = trimmed.match(/^(\d+(?:[./]\d+)?)\s+(.+)$/);
  if (numMatch) {
    return {
      quantity: numMatch[1],
      text: numMatch[2].trim(),
    };
  }

  return { quantity: '', text: trimmed };
}

export function addItem(state, listId, { text, quantity = '' }) {
  const cleanText = (text || '').trim().slice(0, 140);
  if (!cleanText) return state;
  const cleanQty = (quantity || '').trim().slice(0, 24);

  const next = {
    ...state,
    lists: state.lists.map((list) => {
      if (list.id !== listId) return list;
      const items = [
        ...list.items,
        {
          id: makeId('item'),
          text: cleanText,
          quantity: cleanQty,
          checked: false,
          createdAt: new Date().toISOString(),
          order: list.items.length,
        },
      ];
      return { ...list, items };
    }),
  };
  return saveState(next);
}

export function editItem(state, listId, itemId, { text, quantity }) {
  const cleanText = (text || '').trim().slice(0, 140);
  if (!cleanText) return state;
  const cleanQty = (quantity || '').trim().slice(0, 24);

  const next = {
    ...state,
    lists: state.lists.map((list) => {
      if (list.id !== listId) return list;
      return {
        ...list,
        items: list.items.map((item) =>
          item.id === itemId ? { ...item, text: cleanText, quantity: cleanQty } : item
        ),
      };
    }),
  };
  return saveState(next);
}

export function toggleItem(state, listId, itemId) {
  const next = {
    ...state,
    lists: state.lists.map((list) => {
      if (list.id !== listId) return list;
      // Toggle strictly in place; preserve order
      return {
        ...list,
        items: list.items.map((item) =>
          item.id === itemId ? { ...item, checked: !item.checked } : item
        ),
      };
    }),
  };
  return saveState(next);
}

export function deleteItem(state, listId, itemId) {
  const list = state.lists.find((l) => l.id === listId);
  if (!list) return { state, snapshot: null };
  const index = list.items.findIndex((item) => item.id === itemId);
  if (index === -1) return { state, snapshot: null };
  const deleted = clone(list.items[index]);

  const next = {
    ...state,
    lists: state.lists.map((l) => {
      if (l.id !== listId) return l;
      const items = l.items
        .filter((item) => item.id !== itemId)
        .map((item, idx) => ({ ...item, order: idx }));
      return { ...l, items };
    }),
  };
  return {
    state: saveState(next),
    snapshot: { listId, item: deleted, index },
  };
}

export function reorderItem(state, listId, itemId, direction) {
  const list = state.lists.find((l) => l.id === listId);
  if (!list) return state;
  const fromIndex = list.items.findIndex((item) => item.id === itemId);
  if (fromIndex === -1) return state;
  const toIndex = direction === 'up' ? fromIndex - 1 : fromIndex + 1;
  return moveItemToIndex(state, listId, itemId, toIndex);
}

export function moveItemToIndex(state, listId, itemId, toIndex) {
  const list = state.lists.find((l) => l.id === listId);
  if (!list) return state;
  const fromIndex = list.items.findIndex((item) => item.id === itemId);
  if (fromIndex === -1) return state;
  const clamped = Math.max(0, Math.min(list.items.length - 1, toIndex));
  if (clamped === fromIndex) return state;

  const reordered = [...list.items];
  const [moved] = reordered.splice(fromIndex, 1);
  reordered.splice(clamped, 0, moved);
  const normalized = reordered.map((item, idx) => ({ ...item, order: idx }));

  const next = {
    ...state,
    lists: state.lists.map((l) => (l.id === listId ? { ...l, items: normalized } : l)),
  };
  return saveState(next);
}

export function uncheckAll(state, listId) {
  const list = state.lists.find((l) => l.id === listId);
  if (!list) return { state, changedCount: 0, snapshot: null };
  const changedCount = list.items.filter((item) => item.checked).length;
  if (changedCount === 0) return { state, changedCount: 0, snapshot: null };

  const previousItems = clone(list.items);
  const next = {
    ...state,
    lists: state.lists.map((l) =>
      l.id === listId
        ? { ...l, items: l.items.map((item) => ({ ...item, checked: false })) }
        : l
    ),
  };
  return {
    state: saveState(next),
    changedCount,
    snapshot: { listId, previousItems },
  };
}

export function clearChecked(state, listId) {
  const list = state.lists.find((l) => l.id === listId);
  if (!list) return { state, removedCount: 0, snapshot: null };
  const removedCount = list.items.filter((item) => item.checked).length;
  if (removedCount === 0) return { state, removedCount: 0, snapshot: null };

  const previousItems = clone(list.items);
  const next = {
    ...state,
    lists: state.lists.map((l) => {
      if (l.id !== listId) return l;
      const items = l.items
        .filter((item) => !item.checked)
        .map((item, idx) => ({ ...item, order: idx }));
      return { ...l, items };
    }),
  };
  return {
    state: saveState(next),
    removedCount,
    snapshot: { listId, previousItems },
  };
}

export function restoreListItems(state, listId, previousItems) {
  if (!Array.isArray(previousItems)) return state;
  const next = {
    ...state,
    lists: state.lists.map((l) =>
      l.id === listId ? { ...l, items: normalizeItems(clone(previousItems)) } : l
    ),
  };
  return saveState(next);
}

export function restoreDeletedItem(state, listId, item, index) {
  if (!item) return state;
  const next = {
    ...state,
    lists: state.lists.map((l) => {
      if (l.id !== listId) return l;
      if (l.items.some((existing) => existing.id === item.id)) return l;
      const items = [...l.items];
      const targetIdx = Math.max(0, Math.min(items.length, index));
      items.splice(targetIdx, 0, clone(item));
      return { ...l, items: items.map((it, idx) => ({ ...it, order: idx })) };
    }),
  };
  return saveState(next);
}

export function setListReminder(state, listId, reminder) {
  const normalized = reminder ? normalizeReminder(reminder) : null;
  const next = {
    ...state,
    lists: state.lists.map((l) => (l.id === listId ? { ...l, reminder: normalized } : l)),
  };
  return saveState(next);
}

export function updateSettings(state, patch) {
  const merged = normalizeSettings({ ...state.settings, ...patch });
  if (patch && Object.hasOwn(patch, 'theme')) {
    syncColorSchemeMeta(merged.theme);
  }
  return saveState({
    ...state,
    settings: merged,
  });
}

export function exportStateJSON(state) {
  const payload = {
    app: 'PaperList',
    exportedAt: new Date().toISOString(),
    ...state,
    schemaVersion: SCHEMA_VERSION,
  };
  return JSON.stringify(payload, null, 2);
}

export function importStateJSON(jsonString) {
  let parsed;
  try {
    parsed = JSON.parse(jsonString);
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.lists)) {
    throw new Error('Backup file is missing a valid lists array.');
  }
  const migrated = migrateState(parsed);
  syncColorSchemeMeta(migrated.settings.theme);
  return saveState(migrated);
}

function escapeICSText(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function formatICSLocalDateTime(dateObj) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${dateObj.getFullYear()}${pad(dateObj.getMonth() + 1)}${pad(dateObj.getDate())}` +
    `T${pad(dateObj.getHours())}${pad(dateObj.getMinutes())}${pad(dateObj.getSeconds())}`
  );
}

function formatICSUTCStamp(dateObj) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${dateObj.getUTCFullYear()}${pad(dateObj.getUTCMonth() + 1)}${pad(dateObj.getUTCDate())}` +
    `T${pad(dateObj.getUTCHours())}${pad(dateObj.getUTCMinutes())}${pad(dateObj.getUTCSeconds())}Z`
  );
}

// Generate an RFC 5545 .ics calendar event string for the list reminder
export function generateICS(list) {
  if (!list || !list.reminder) {
    throw new Error('No reminder is set for this list.');
  }
  const { date, time, note } = list.reminder;
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);

  const start = new Date(year, month - 1, day, hour, minute, 0);
  const end = new Date(start.getTime() + 30 * 60 * 1000);
  const now = new Date();

  const unchecked = list.items.filter((item) => !item.checked);
  const descLines = [];
  if (note) descLines.push(note);
  if (unchecked.length > 0) {
    if (descLines.length > 0) descLines.push('');
    descLines.push(`Items left (${unchecked.length}):`);
    for (const item of unchecked) {
      const label = item.quantity ? `${item.quantity} ${item.text}` : item.text;
      descLines.push(`- ${label}`);
    }
  } else {
    descLines.push('All items checked off.');
  }

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//PaperList//Offline Shopping List//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${list.id}-${formatICSLocalDateTime(start)}@paperlist.local`,
    `DTSTAMP:${formatICSUTCStamp(now)}`,
    `DTSTART:${formatICSLocalDateTime(start)}`,
    `DTEND:${formatICSLocalDateTime(end)}`,
    `SUMMARY:${escapeICSText(`Shop: ${list.name}`)}`,
    `DESCRIPTION:${escapeICSText(descLines.join('\n'))}`,
    'BEGIN:VALARM',
    'TRIGGER:PT0M',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeICSText(`Shopping reminder: ${list.name}`)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return `${lines.join('\r\n')}\r\n`;
}
