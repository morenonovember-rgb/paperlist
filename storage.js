// PaperList — localStorage-backed state store, schema versioning, templates, history, backup & ICS export

export const STORAGE_KEY = 'paperlist_state_v1';
export const COLOR_SCHEME_KEY = 'color-scheme';
export const THEME_PRESET_KEY = 'paperlist-theme';
export const SCHEMA_VERSION = 2;

export const LIGHT_THEMES = ['papyrus', 'linen', 'legal'];
export const ALL_THEMES = ['papyrus', 'charred', 'linen', 'legal'];
export const INK_COLORS = ['charcoal', 'crimson', 'forest', 'navy'];
export const FONT_STYLES = ['handwriting', 'marker', 'sans'];
export const TEXT_SIZES = ['s', 'm', 'l'];
const MAX_HISTORY = 150;

// In-memory fallback when localStorage is unavailable or throws (e.g. quota / blocked storage)
const memoryStore = new Map();

function safeGetItem(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return memoryStore.has(key) ? memoryStore.get(key) : null;
  }
}

function safeSetItem(key, value) {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    memoryStore.set(key, value);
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

function normalizeColor(color) {
  return INK_COLORS.includes(color) ? color : 'charcoal';
}

function normalizeItems(items) {
  if (!Array.isArray(items)) return [];
  const valid = items
    .filter((item) => item && typeof item.text === 'string' && item.text.trim().length > 0)
    .map((item, idx) => ({
      id: typeof item.id === 'string' && item.id ? item.id : makeId('item'),
      text: item.text.trim().slice(0, 140),
      quantity: typeof item.quantity === 'string' ? item.quantity.trim().slice(0, 24) : '',
      color: normalizeColor(item.color),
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

function normalizeTheme(rawTheme) {
  if (ALL_THEMES.includes(rawTheme)) return rawTheme;
  // Migrate v1 values cleanly
  if (rawTheme === 'dark') return 'charred';
  return 'papyrus';
}

function normalizeFontStyle(rawFont) {
  if (FONT_STYLES.includes(rawFont)) return rawFont;
  if (rawFont === 'print') return 'sans';
  return 'handwriting';
}

function normalizeTextSize(rawSize) {
  if (TEXT_SIZES.includes(rawSize)) return rawSize;
  if (rawSize === 'large') return 'l';
  return 'm';
}

function normalizeSettings(settings) {
  const s = settings && typeof settings === 'object' ? settings : {};
  const theme = normalizeTheme(s.theme);
  const lastLightTheme = LIGHT_THEMES.includes(s.lastLightTheme)
    ? s.lastLightTheme
    : LIGHT_THEMES.includes(theme)
      ? theme
      : 'papyrus';
  const fontStyle = normalizeFontStyle(s.fontStyle);
  const textSize = normalizeTextSize(s.textSize);
  const strikeStyle = ['hand', 'line'].includes(s.strikeStyle) ? s.strikeStyle : 'hand';
  const soundEnabled = Boolean(s.soundEnabled);
  return { theme, lastLightTheme, fontStyle, textSize, strikeStyle, soundEnabled };
}

function normalizeTemplates(templates) {
  if (!Array.isArray(templates)) return [];
  return templates
    .filter((t) => t && typeof t === 'object' && typeof t.name === 'string' && t.name.trim())
    .map((t) => ({
      id: typeof t.id === 'string' && t.id ? t.id : makeId('tpl'),
      name: t.name.trim().slice(0, 60),
      createdAt: typeof t.createdAt === 'string' ? t.createdAt : new Date().toISOString(),
      items: Array.isArray(t.items)
        ? t.items
            .filter((it) => it && typeof it.text === 'string' && it.text.trim())
            .map((it) => ({
              text: it.text.trim().slice(0, 140),
              quantity: typeof it.quantity === 'string' ? it.quantity.trim().slice(0, 24) : '',
              color: normalizeColor(it.color),
            }))
        : [],
    }));
}

function normalizeHistory(history, lists = []) {
  const seen = new Set();
  const out = [];
  const pushUnique = (raw) => {
    if (typeof raw !== 'string') return;
    const clean = raw.trim().slice(0, 140);
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };

  if (Array.isArray(history)) {
    for (const entry of history) {
      pushUnique(entry);
      if (out.length >= MAX_HISTORY) return out;
    }
  }

  // Ensure items currently in lists are also searchable in autocomplete
  for (const list of lists) {
    if (!list || !Array.isArray(list.items)) continue;
    for (const item of list.items) {
      pushUnique(item.text);
      if (out.length >= MAX_HISTORY) return out;
    }
  }
  return out;
}

export function recordHistory(history, text) {
  const clean = (text || '').trim().slice(0, 140);
  if (!clean) return Array.isArray(history) ? history : [];
  const key = clean.toLowerCase();
  const base = Array.isArray(history) ? history : [];
  return [clean, ...base.filter((entry) => entry.toLowerCase() !== key)].slice(0, MAX_HISTORY);
}

export function getAutocompleteSuggestions(history, query, limit = 5) {
  const raw = (query || '').trim();
  if (!raw) return [];
  // Match against the item text portion even when user starts with "2x "
  const parsed = parseQuickAdd(raw);
  const needle = (parsed.text || raw).toLowerCase();
  if (!needle) return [];

  const list = Array.isArray(history) ? history : [];
  const startsWith = [];
  const contains = [];

  for (const entry of list) {
    const lower = entry.toLowerCase();
    if (lower === needle) continue;
    if (lower.startsWith(needle)) {
      startsWith.push(entry);
    } else if (lower.includes(needle)) {
      contains.push(entry);
    }
  }
  return [...startsWith, ...contains].slice(0, limit);
}

function makeSeedList() {
  const now = Date.now();
  const listId = makeId('list');
  const seedItems = [
    { text: 'Sourdough bread', quantity: '1 loaf', color: 'charcoal', checked: false },
    { text: 'Whole milk', quantity: '2x', color: 'charcoal', checked: true },
    { text: 'Honeycrisp apples', quantity: '6', color: 'forest', checked: false },
    { text: 'Pasture-raised eggs', quantity: '1 doz', color: 'charcoal', checked: true },
    { text: 'Extra virgin olive oil', quantity: '', color: 'crimson', checked: false },
    { text: 'Fresh basil bunch', quantity: '1', color: 'charcoal', checked: false },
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
      color: item.color,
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
    templates: [],
    history: seed.items.map((i) => i.text),
    settings: {
      theme: 'papyrus',
      lastLightTheme: 'papyrus',
      fontStyle: 'handwriting',
      textSize: 'm',
      strikeStyle: 'hand',
      soundEnabled: false,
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
    templates: normalizeTemplates(raw.templates),
    history: normalizeHistory(raw.history, lists),
    settings: normalizeSettings(raw.settings),
  };
}

export function syncColorSchemeMeta(theme) {
  const normalized = normalizeTheme(theme);
  const scheme = normalized === 'charred' ? 'dark' : 'light';
  safeSetItem(THEME_PRESET_KEY, normalized);
  safeSetItem(COLOR_SCHEME_KEY, scheme);

  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.setAttribute('content', scheme);

  if (document.documentElement) {
    document.documentElement.dataset.theme = normalized;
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

  return state;
}

export function saveState(state) {
  const normalized = {
    schemaVersion: SCHEMA_VERSION,
    activeListId: state.activeListId,
    lists: state.lists,
    templates: normalizeTemplates(state.templates),
    history: normalizeHistory(state.history, []),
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
  return saveState({ ...state, activeListId: listId });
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
  return saveState({
    ...state,
    activeListId: newList.id,
    lists: [...state.lists, newList],
  });
}

export function renameList(state, listId, newName) {
  const trimmed = (newName || '').trim().slice(0, 60);
  if (!trimmed) return state;
  return saveState({
    ...state,
    lists: state.lists.map((l) => (l.id === listId ? { ...l, name: trimmed } : l)),
  });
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
      color: normalizeColor(item.color),
      createdAt: now,
      order: idx,
    })),
  };
  const sourceIdx = state.lists.findIndex((l) => l.id === listId);
  const lists = [...state.lists];
  lists.splice(sourceIdx + 1, 0, copy);
  return saveState({
    ...state,
    activeListId: copy.id,
    lists,
  });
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

// Templates for recurring weekly lists
export function saveListAsTemplate(state, listId, templateName) {
  const list = state.lists.find((l) => l.id === listId);
  if (!list) return state;
  const name = (templateName || list.name).trim().slice(0, 60) || 'Template';
  const tpl = {
    id: makeId('tpl'),
    name,
    createdAt: new Date().toISOString(),
    items: list.items.map((it) => ({
      text: it.text,
      quantity: it.quantity || '',
      color: normalizeColor(it.color),
    })),
  };
  return saveState({
    ...state,
    templates: [tpl, ...(state.templates || [])],
  });
}

export function createListFromTemplate(state, templateId) {
  const tpl = (state.templates || []).find((t) => t.id === templateId);
  if (!tpl) return state;
  const now = new Date().toISOString();
  const newList = {
    id: makeId('list'),
    name: tpl.name,
    createdAt: now,
    reminder: null,
    items: tpl.items.map((it, idx) => ({
      id: makeId('item'),
      text: it.text,
      quantity: it.quantity || '',
      color: normalizeColor(it.color),
      checked: false,
      createdAt: now,
      order: idx,
    })),
  };
  return saveState({
    ...state,
    activeListId: newList.id,
    lists: [...state.lists, newList],
  });
}

export function deleteTemplate(state, templateId) {
  return saveState({
    ...state,
    templates: (state.templates || []).filter((t) => t.id !== templateId),
  });
}

// Smart quick-add parser:
// Handles "2x milk", "2× milk", "x2 milk", "milk (2)", "milk (2x)", "milk (3 lb)",
// "2 lb tomatoes", "1/2 doz bagels", "2 apples", while leaving "7up" intact.
export function parseQuickAdd(raw) {
  const trimmed = (raw || '').trim();
  if (!trimmed) return { quantity: '', text: '' };

  // Pattern 1: trailing parenthetical quantity e.g. "milk (2)", "apples (6)", "tomatoes (2 lb)", "milk (2x)"
  const parenMatch = trimmed.match(/^(.+?)\s*\(\s*(\d+(?:[./]\d+)?(?:\s*(?:x|×|lbs?|oz|g|kg|ml|l|doz|dozen|packs?|pk|bags?|box(?:es)?|cans?|jars?|bottles?|loaves?|loaf|bunch(?:es)?|cups?|tbsp|tsp|qt|gal|pt|pcs?))?)\s*\)\s*$/i);
  if (parenMatch) {
    return {
      quantity: parenMatch[2].replace('×', 'x').replace(/\s+/g, ' ').trim(),
      text: parenMatch[1].trim(),
    };
  }

  // Pattern 2: "2x milk", "2× milk", "1.5x cream"
  const multMatch = trimmed.match(/^(\d+(?:[./]\d+)?)\s*[x×]\s+(.+)$/i);
  if (multMatch) {
    return {
      quantity: `${multMatch[1]}x`,
      text: multMatch[2].trim(),
    };
  }

  // Pattern 3: "x2 milk", "×3 eggs"
  const prefixMultMatch = trimmed.match(/^[x×]\s*(\d+(?:[./]\d+)?)\s+(.+)$/i);
  if (prefixMultMatch) {
    return {
      quantity: `${prefixMultMatch[1]}x`,
      text: prefixMultMatch[2].trim(),
    };
  }

  // Pattern 4: "2 lb tomatoes", "1 doz eggs", "500 g pasta"
  const unitMatch = trimmed.match(
    /^(\d+(?:[./]\d+)?)\s+(lbs?|oz|g|kg|ml|l|doz|dozen|packs?|pk|bags?|box(?:es)?|cans?|jars?|bottles?|loaves?|loaf|bunch(?:es)?|cups?|tbsp|tsp|qt|gal|pt|pcs?)\s+(.+)$/i
  );
  if (unitMatch) {
    return {
      quantity: `${unitMatch[1]} ${unitMatch[2].toLowerCase()}`,
      text: unitMatch[3].trim(),
    };
  }

  // Pattern 5: "2 apples", "6 oranges" (space required so "7up" stays intact)
  const numMatch = trimmed.match(/^(\d+(?:[./]\d+)?)\s+(.+)$/);
  if (numMatch) {
    return {
      quantity: numMatch[1],
      text: numMatch[2].trim(),
    };
  }

  return { quantity: '', text: trimmed };
}

export function addItem(state, listId, { text, quantity = '', color = 'charcoal' }) {
  const cleanText = (text || '').trim().slice(0, 140);
  if (!cleanText) return state;
  const cleanQty = (quantity || '').trim().slice(0, 24);
  const cleanColor = normalizeColor(color);

  const next = {
    ...state,
    history: recordHistory(state.history, cleanText),
    lists: state.lists.map((list) => {
      if (list.id !== listId) return list;
      const items = [
        ...list.items,
        {
          id: makeId('item'),
          text: cleanText,
          quantity: cleanQty,
          color: cleanColor,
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

export function editItem(state, listId, itemId, { text, quantity, color }) {
  const cleanText = (text || '').trim().slice(0, 140);
  if (!cleanText) return state;
  const cleanQty = (quantity || '').trim().slice(0, 24);

  const next = {
    ...state,
    history: recordHistory(state.history, cleanText),
    lists: state.lists.map((list) => {
      if (list.id !== listId) return list;
      return {
        ...list,
        items: list.items.map((item) =>
          item.id === itemId
            ? {
                ...item,
                text: cleanText,
                quantity: cleanQty,
                color: color ? normalizeColor(color) : normalizeColor(item.color),
              }
            : item
        ),
      };
    }),
  };
  return saveState(next);
}

export function setItemColor(state, listId, itemId, color) {
  const cleanColor = normalizeColor(color);
  return saveState({
    ...state,
    lists: state.lists.map((list) => {
      if (list.id !== listId) return list;
      return {
        ...list,
        items: list.items.map((item) =>
          item.id === itemId ? { ...item, color: cleanColor } : item
        ),
      };
    }),
  });
}

function stepQuantityString(current, delta) {
  const q = (current || '').trim();
  if (!q) {
    return delta > 0 ? '1' : '';
  }

  // Matches "2", "2x", "2 lb", "1.5 oz"
  const m = q.match(/^(\d+(?:\.\d+)?)(\s*.*)$/);
  if (!m) {
    return delta > 0 ? '2' : '';
  }
  const num = parseFloat(m[1]);
  const suffix = m[2];
  const nextNum = Math.round((num + delta) * 10) / 10;
  if (nextNum <= 0) {
    return '';
  }
  const numStr = Number.isInteger(nextNum) ? String(nextNum) : String(nextNum);
  return `${numStr}${suffix}`;
}

export function adjustItemQuantity(state, listId, itemId, delta) {
  return saveState({
    ...state,
    lists: state.lists.map((list) => {
      if (list.id !== listId) return list;
      return {
        ...list,
        items: list.items.map((item) =>
          item.id === itemId
            ? { ...item, quantity: stepQuantityString(item.quantity, delta) }
            : item
        ),
      };
    }),
  });
}

export function toggleItem(state, listId, itemId) {
  return saveState({
    ...state,
    lists: state.lists.map((list) => {
      if (list.id !== listId) return list;
      return {
        ...list,
        items: list.items.map((item) =>
          item.id === itemId ? { ...item, checked: !item.checked } : item
        ),
      };
    }),
  });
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

  return saveState({
    ...state,
    lists: state.lists.map((l) => (l.id === listId ? { ...l, items: normalized } : l)),
  });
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
  return saveState({
    ...state,
    lists: state.lists.map((l) =>
      l.id === listId ? { ...l, items: normalizeItems(clone(previousItems)) } : l
    ),
  });
}

export function restoreDeletedItem(state, listId, item, index) {
  if (!item) return state;
  return saveState({
    ...state,
    lists: state.lists.map((l) => {
      if (l.id !== listId) return l;
      if (l.items.some((existing) => existing.id === item.id)) return l;
      const items = [...l.items];
      const targetIdx = Math.max(0, Math.min(items.length, index));
      items.splice(targetIdx, 0, clone(item));
      return { ...l, items: items.map((it, idx) => ({ ...it, order: idx })) };
    }),
  });
}

export function setListReminder(state, listId, reminder) {
  const normalized = reminder ? normalizeReminder(reminder) : null;
  return saveState({
    ...state,
    lists: state.lists.map((l) => (l.id === listId ? { ...l, reminder: normalized } : l)),
  });
}

export function updateSettings(state, patch) {
  const nextRaw = { ...state.settings, ...patch };
  if (patch && Object.hasOwn(patch, 'theme') && LIGHT_THEMES.includes(patch.theme)) {
    nextRaw.lastLightTheme = patch.theme;
  }
  const merged = normalizeSettings(nextRaw);
  if (patch && Object.hasOwn(patch, 'theme')) {
    syncColorSchemeMeta(merged.theme);
  }
  return saveState({
    ...state,
    settings: merged,
  });
}

export function formatUncheckedPlainText(list) {
  if (!list) return '';
  const unchecked = list.items.filter((item) => !item.checked);
  if (unchecked.length === 0) return '';
  const lines = unchecked.map((item) =>
    item.quantity ? `- ${item.quantity} ${item.text}` : `- ${item.text}`
  );
  return `${list.name}\n${lines.join('\n')}`;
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
