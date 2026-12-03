/**
 * Local Persistence Layer (B1, B3, B4, B5 + Settings, Custom Countdown, Reminder Preferences)
 * Stores all user state separately in localStorage keyed by item ID
 * (never mutating original JSON data files).
 */

const STORAGE_KEY = 'the_vault_state_v1';
const SCHEMA_VERSION = 2;

export const DEFAULT_FONT_ID = 'hlcomic1';

export const APP_FONTS = [
  {
    id: 'system',
    name: 'Mặc định hệ thống',
    stack: "system-ui, -apple-system, 'Roboto', sans-serif",
    description: '100% offline · Nhẹ, chuẩn hiển thị theo thiết bị',
    sample: 'Tiếng Việt dễ đọc – The Vault',
    offline: true,
  },
  {
    id: 'hlcomic1',
    name: 'HL Comic 1',
    stack: "'HLComic1', system-ui, sans-serif",
    description: '100% offline · Phông truyện tranh tích hợp sẵn',
    sample: 'Tiếng Việt dễ đọc – The Vault',
    offline: true,
  },
  {
    id: 'be-vietnam-pro',
    name: 'Be Vietnam Pro',
    stack: "'Be Vietnam Pro', system-ui, sans-serif",
    description: 'Thiết kế riêng cho tiếng Việt · Sắc nét, cân đối',
    sample: 'Tiếng Việt dễ đọc – The Vault',
    offline: false,
  },
  {
    id: 'lexend',
    name: 'Lexend',
    stack: "'Lexend', system-ui, sans-serif",
    description: 'Thoáng chữ · Giảm mỏi mắt khi học từ vựng lâu',
    sample: 'Tiếng Việt dễ đọc – The Vault',
    offline: false,
  },
  {
    id: 'nunito',
    name: 'Nunito',
    stack: "'Nunito', system-ui, sans-serif",
    description: 'Nét tròn thân thiện · Rất dễ đọc trên điện thoại',
    sample: 'Tiếng Việt dễ đọc – The Vault',
    offline: false,
  },
  {
    id: 'lora',
    name: 'Lora',
    stack: "'Lora', Georgia, serif",
    description: 'Phông có chân kiểu sách giấy · Đọc nghĩa dài dịu mắt',
    sample: 'Tiếng Việt dễ đọc – The Vault',
    offline: false,
  },
];

const VALID_FONT_IDS = new Set(APP_FONTS.map((f) => f.id));

export function getFontOptionById(fontId) {
  return APP_FONTS.find((f) => f.id === fontId) || APP_FONTS.find((f) => f.id === DEFAULT_FONT_ID) || APP_FONTS[0];
}

export const DEFAULT_REMINDER_CONFIG = {
  enabled: false,
  title: 'The Vault nhớ bạn rồi!',
  body: 'Đã quá 24 giờ bạn chưa vào học từ mới. Dành vài phút ôn nhanh vài cụm hôm nay nhé!',
  inactivityHours: 24,
  timingMode: 'at_custom_time', // 'at_custom_time' | 'exact_after'
  sendTime: '20:00', // HH:MM local time
  cycleType: 'daily', // 'once' | 'daily' | 'every_n_days' | 'every_n_hours' | 'weekly_days'
  cycleIntervalDays: 2,
  cycleIntervalHours: 12,
  weekdays: [1, 2, 3, 4, 5, 6, 0], // 0 = Sun, 1 = Mon ... 6 = Sat
  lastStudyAt: 0,
  lastNotifiedAt: 0,
};

function createEmptyState() {
  return {
    version: SCHEMA_VERSION,
    learned: {},
    bookmarks: {},
    modes: {},
    shuffleState: {},
    settings: {
      autoExpandOnScroll: false,
      fontId: DEFAULT_FONT_ID,
    },
    countdown: {
      customEvents: [],
      deletedIds: [],
    },
    reminder: { ...DEFAULT_REMINDER_CONFIG, weekdays: [...DEFAULT_REMINDER_CONFIG.weekdays] },
    inactivityAlerts: {
      lastActiveAt: 0,
      lastAlertCycleKey: '',
      lastAlertAt: 0,
      history: [],
    },
  };
}

/**
 * Fast deterministic 64-bit hash (paired FNV-1a) for comparing shuffle permutations.
 */
export function hashIdOrder(ids) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < ids.length; i++) {
    const s = String(ids[i]);
    for (let j = 0; j < s.length; j++) {
      const ch = s.charCodeAt(j);
      h1 ^= ch;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= ch ^ ((i + 1) & 0xff);
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    h1 ^= 0x1f;
    h1 = Math.imul(h1, 0x01000193);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

function isValidYmd(arr) {
  return (
    Array.isArray(arr) &&
    arr.length === 3 &&
    Number.isInteger(arr[0]) &&
    Number.isInteger(arr[1]) &&
    Number.isInteger(arr[2]) &&
    arr[1] >= 1 &&
    arr[1] <= 12 &&
    arr[2] >= 1 &&
    arr[2] <= 31
  );
}

function sanitizeReminder(raw) {
  const def = DEFAULT_REMINDER_CONFIG;
  if (!raw || typeof raw !== 'object') {
    return { ...def, weekdays: [...def.weekdays] };
  }
  const validTiming = raw.timingMode === 'exact_after' ? 'exact_after' : 'at_custom_time';
  const validCycles = new Set(['once', 'daily', 'every_n_days', 'every_n_hours', 'weekly_days']);
  const cycleType = validCycles.has(raw.cycleType) ? raw.cycleType : def.cycleType;
  const sendTime =
    typeof raw.sendTime === 'string' && /^\d{2}:\d{2}$/.test(raw.sendTime)
      ? raw.sendTime
      : def.sendTime;
  const weekdays = Array.isArray(raw.weekdays)
    ? [...new Set(raw.weekdays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))]
    : [...def.weekdays];

  return {
    enabled: Boolean(raw.enabled),
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : def.title,
    body: typeof raw.body === 'string' && raw.body.trim() ? raw.body.trim() : def.body,
    inactivityHours: Math.max(1, Math.min(720, Number(raw.inactivityHours) || def.inactivityHours)),
    timingMode: validTiming,
    sendTime,
    cycleType,
    cycleIntervalDays: Math.max(1, Math.min(60, Math.round(Number(raw.cycleIntervalDays) || def.cycleIntervalDays))),
    cycleIntervalHours: Math.max(1, Math.min(168, Math.round(Number(raw.cycleIntervalHours) || def.cycleIntervalHours))),
    weekdays: weekdays.length > 0 ? weekdays : [...def.weekdays],
    lastStudyAt: typeof raw.lastStudyAt === 'number' && Number.isFinite(raw.lastStudyAt) ? raw.lastStudyAt : 0,
    lastNotifiedAt: typeof raw.lastNotifiedAt === 'number' && Number.isFinite(raw.lastNotifiedAt) ? raw.lastNotifiedAt : 0,
  };
}

function sanitizeState(raw) {
  const base = createEmptyState();
  if (!raw || typeof raw !== 'object') return base;

  if (raw.learned && typeof raw.learned === 'object') {
    for (const [id, entry] of Object.entries(raw.learned)) {
      if (Array.isArray(entry) && typeof entry[0] === 'number') {
        base.learned[id] = [entry[0], typeof entry[1] === 'string' ? entry[1] : ''];
      } else if (entry && typeof entry === 'object' && typeof entry.ts === 'number') {
        base.learned[id] = [entry.ts, typeof entry.cat === 'string' ? entry.cat : ''];
      }
    }
  }

  if (raw.modes && typeof raw.modes === 'object') {
    for (const [catId, mode] of Object.entries(raw.modes)) {
      if (mode === 'alphabet' || mode === 'shuffle') {
        base.modes[catId] = mode;
      }
    }
  }

  if (raw.shuffleState && typeof raw.shuffleState === 'object') {
    for (const [catId, st] of Object.entries(raw.shuffleState)) {
      if (st && typeof st === 'object' && Array.isArray(st.order)) {
        const order = st.order.filter((x) => typeof x === 'string');
        const hash = typeof st.hash === 'string' ? st.hash : hashIdOrder(order);
        base.shuffleState[catId] = { order, hash };
      }
    }
  }

  if (raw.bookmarks && typeof raw.bookmarks === 'object') {
    for (const [catId, bm] of Object.entries(raw.bookmarks)) {
      if (bm && typeof bm === 'object' && typeof bm.itemId === 'string' && bm.itemId) {
        const mode = bm.mode === 'shuffle' ? 'shuffle' : 'alphabet';
        const shuffleOrder =
          mode === 'shuffle' && Array.isArray(bm.shuffleOrder)
            ? bm.shuffleOrder.filter((x) => typeof x === 'string')
            : null;
        base.bookmarks[catId] = {
          itemId: bm.itemId,
          mode,
          shuffleOrder,
          updatedAt: typeof bm.updatedAt === 'number' ? bm.updatedAt : Date.now(),
        };
      }
    }
  }

  if (raw.settings && typeof raw.settings === 'object') {
    base.settings.autoExpandOnScroll = Boolean(raw.settings.autoExpandOnScroll);
    const rawFont = typeof raw.settings.fontId === 'string' ? raw.settings.fontId : raw.settings.font;
    if (typeof rawFont === 'string' && VALID_FONT_IDS.has(rawFont)) {
      base.settings.fontId = rawFont;
    }
  }

  if (raw.countdown && typeof raw.countdown === 'object') {
    if (Array.isArray(raw.countdown.customEvents)) {
      base.countdown.customEvents = raw.countdown.customEvents
        .filter((ev) => ev && typeof ev.id === 'string' && typeof ev.title === 'string' && isValidYmd(ev.start))
        .map((ev) => ({
          id: ev.id,
          title: ev.title.trim(),
          dateLabel: typeof ev.dateLabel === 'string' ? ev.dateLabel : '',
          start: [ev.start[0], ev.start[1], ev.start[2]],
          end: isValidYmd(ev.end) ? [ev.end[0], ev.end[1], ev.end[2]] : null,
          isCustom: true,
        }));
    }
    if (Array.isArray(raw.countdown.deletedIds)) {
      base.countdown.deletedIds = [
        ...new Set(raw.countdown.deletedIds.filter((x) => typeof x === 'string' && x.length > 0)),
      ];
    }
  }

  if (raw.reminder && typeof raw.reminder === 'object') {
    base.reminder = sanitizeReminder(raw.reminder);
  }

  const rawAlerts = raw.inactivityAlerts && typeof raw.inactivityAlerts === 'object' ? raw.inactivityAlerts : null;
  const seenAlertKeys = new Set();
  const sanitizedHistory = [];
  if (rawAlerts && Array.isArray(rawAlerts.history)) {
    for (let i = 0; i < rawAlerts.history.length; i++) {
      const h = rawAlerts.history[i];
      if (!h || typeof h !== 'object') continue;
      const triggeredAt = typeof h.triggeredAt === 'number' && Number.isFinite(h.triggeredAt) ? h.triggeredAt : 0;
      if (!triggeredAt) continue;
      const cycleKey = typeof h.cycleKey === 'string' ? h.cycleKey : '';
      if (cycleKey && seenAlertKeys.has(cycleKey)) continue;
      if (cycleKey) seenAlertKeys.add(cycleKey);
      sanitizedHistory.push({
        id: typeof h.id === 'string' && h.id ? h.id : `alert_${triggeredAt}_${i}`,
        triggeredAt,
        dueAt: typeof h.dueAt === 'number' && Number.isFinite(h.dueAt) ? h.dueAt : triggeredAt,
        lastActiveAt: typeof h.lastActiveAt === 'number' && Number.isFinite(h.lastActiveAt) ? h.lastActiveAt : 0,
        elapsedHours: typeof h.elapsedHours === 'number' && Number.isFinite(h.elapsedHours) ? Math.max(0, h.elapsedHours) : 24,
        thresholdHours: typeof h.thresholdHours === 'number' && Number.isFinite(h.thresholdHours) ? Math.max(1, h.thresholdHours) : 24,
        cycleKey,
      });
    }
  }
  const rawLastActive =
    (rawAlerts && typeof rawAlerts.lastActiveAt === 'number' && Number.isFinite(rawAlerts.lastActiveAt) && rawAlerts.lastActiveAt > 0
      ? rawAlerts.lastActiveAt
      : 0) ||
    (typeof raw.lastActiveAt === 'number' && Number.isFinite(raw.lastActiveAt) && raw.lastActiveAt > 0
      ? raw.lastActiveAt
      : 0) ||
    base.reminder.lastStudyAt ||
    0;

  base.inactivityAlerts = {
    lastActiveAt: rawLastActive,
    lastAlertCycleKey: rawAlerts && typeof rawAlerts.lastAlertCycleKey === 'string' ? rawAlerts.lastAlertCycleKey : '',
    lastAlertAt:
      rawAlerts && typeof rawAlerts.lastAlertAt === 'number' && Number.isFinite(rawAlerts.lastAlertAt)
        ? rawAlerts.lastAlertAt
        : sanitizedHistory.length > 0
          ? sanitizedHistory[sanitizedHistory.length - 1].triggeredAt
          : 0,
    history: sanitizedHistory.slice(-500),
  };

  return base;
}

class VaultStorage {
  constructor() {
    this.state = this._load();
  }

  _load() {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return createEmptyState();
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return createEmptyState();
      return sanitizeState(JSON.parse(raw));
    } catch {
      return createEmptyState();
    }
  }

  _save() {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
      return true;
    } catch (err) {
      // Fallback if localStorage quota is tight: drop redundant bookmark shuffle copies first
      try {
        for (const bm of Object.values(this.state.bookmarks)) {
          if (bm && bm.shuffleOrder && bm.shuffleOrder.length > 5000) {
            bm.shuffleOrder = null;
          }
        }
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
        return true;
      } catch {
        console.warn('Unable to persist state to localStorage:', err);
        return false;
      }
    }
  }

  // ---------- Learned Items (YC5, B2) ----------

  isLearned(itemId) {
    return Object.prototype.hasOwnProperty.call(this.state.learned, itemId);
  }

  setLearned(itemId, categoryId, learned) {
    if (learned) {
      this.state.learned[itemId] = [Date.now(), categoryId];
    } else {
      delete this.state.learned[itemId];
    }
    this._save();
  }

  toggleLearned(itemId, categoryId) {
    const next = !this.isLearned(itemId);
    this.setLearned(itemId, categoryId, next);
    return next;
  }

  getLearnedMap() {
    return this.state.learned;
  }

  reconcileCategoryLearned(categoryId, items) {
    let changed = false;
    for (let i = 0; i < items.length; i++) {
      const id = items[i].id;
      const entry = this.state.learned[id];
      if (entry && entry[1] !== categoryId) {
        entry[1] = categoryId;
        changed = true;
      }
    }
    if (changed) this._save();
  }

  // ---------- Sort Mode & Shuffle State (YC7, B5) ----------

  getCategoryMode(categoryId) {
    return this.state.modes[categoryId] === 'shuffle' ? 'shuffle' : 'alphabet';
  }

  setCategoryMode(categoryId, mode) {
    this.state.modes[categoryId] = mode === 'shuffle' ? 'shuffle' : 'alphabet';
    this._save();
  }

  getShuffleState(categoryId) {
    return this.state.shuffleState[categoryId] || null;
  }

  setShuffleState(categoryId, order, hash) {
    this.state.shuffleState[categoryId] = {
      order,
      hash: hash || hashIdOrder(order),
    };
    this._save();
  }

  // ---------- Bookmarks (YC6, B4) ----------

  getBookmark(categoryId) {
    return this.state.bookmarks[categoryId] || null;
  }

  saveBookmark(categoryId, { itemId, mode, shuffleOrder }) {
    if (!itemId) return;
    this.state.bookmarks[categoryId] = {
      itemId,
      mode: mode === 'shuffle' ? 'shuffle' : 'alphabet',
      shuffleOrder: mode === 'shuffle' && Array.isArray(shuffleOrder) ? shuffleOrder : null,
      updatedAt: Date.now(),
    };
    this._save();
  }

  // ---------- Global Settings (Auto-Expand on Scroll & Typography) ----------

  getAutoExpandOnScroll() {
    return Boolean(this.state.settings.autoExpandOnScroll);
  }

  setAutoExpandOnScroll(enabled) {
    this.state.settings.autoExpandOnScroll = Boolean(enabled);
    this._save();
  }

  getFontId() {
    const id = this.state.settings && this.state.settings.fontId;
    return typeof id === 'string' && VALID_FONT_IDS.has(id) ? id : DEFAULT_FONT_ID;
  }

  setFontId(fontId) {
    const next = typeof fontId === 'string' && VALID_FONT_IDS.has(fontId) ? fontId : DEFAULT_FONT_ID;
    this.state.settings.fontId = next;
    this._save();
    return next;
  }

  // ---------- Custom Countdown Events & Deletions ----------

  getCustomCountdownEvents() {
    return this.state.countdown.customEvents.slice();
  }

  addCustomCountdownEvent(ev) {
    this.state.countdown.customEvents.push(ev);
    this._save();
  }

  getDeletedCountdownIds() {
    return new Set(this.state.countdown.deletedIds);
  }

  deleteCountdownEvent(id) {
    const beforeLen = this.state.countdown.customEvents.length;
    this.state.countdown.customEvents = this.state.countdown.customEvents.filter((e) => e.id !== id);
    if (this.state.countdown.customEvents.length === beforeLen) {
      // Built-in event: track in deletedIds
      if (!this.state.countdown.deletedIds.includes(id)) {
        this.state.countdown.deletedIds.push(id);
      }
    }
    this._save();
  }

  restoreDefaultCountdownEvents() {
    this.state.countdown.deletedIds = [];
    this._save();
  }

  // ---------- Custom Study Reminder Settings ----------

  getReminderConfig() {
    return {
      ...this.state.reminder,
      weekdays: [...this.state.reminder.weekdays],
    };
  }

  saveReminderConfig(partial) {
    this.state.reminder = sanitizeReminder({ ...this.state.reminder, ...partial });
    this._save();
    return this.getReminderConfig();
  }

  recordStudyActivity(ts = Date.now()) {
    this.state.reminder.lastStudyAt = ts;
    this.state.inactivityAlerts.lastActiveAt = ts;
    this._save();
  }

  // ---------- 24h Inactivity Warning History ----------

  getInactivityAlertState() {
    const a = this.state.inactivityAlerts;
    return {
      lastActiveAt: a.lastActiveAt || this.state.reminder.lastStudyAt || 0,
      lastAlertCycleKey: a.lastAlertCycleKey || '',
      lastAlertAt: a.lastAlertAt || 0,
      history: Array.isArray(a.history) ? a.history.map((item) => ({ ...item })) : [],
    };
  }

  setLastActiveAt(ts = Date.now()) {
    if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return;
    this.state.inactivityAlerts.lastActiveAt = ts;
    if (!this.state.reminder.lastStudyAt) {
      this.state.reminder.lastStudyAt = ts;
    }
    this._save();
  }

  recordInactivityAlert({
    triggeredAt = Date.now(),
    dueAt = Date.now(),
    lastActiveAt = 0,
    elapsedHours = 24,
    thresholdHours = 24,
    cycleKey = '',
  }) {
    const alerts = this.state.inactivityAlerts;
    if (cycleKey) {
      if (alerts.lastAlertCycleKey === cycleKey) return false;
      if (alerts.history.some((h) => h.cycleKey === cycleKey)) return false;
    }

    const entry = {
      id: `alert_${triggeredAt}_${Math.random().toString(36).slice(2, 7)}`,
      triggeredAt,
      dueAt,
      lastActiveAt,
      elapsedHours: Math.round(elapsedHours * 10) / 10,
      thresholdHours,
      cycleKey,
    };

    alerts.history.push(entry);
    if (alerts.history.length > 500) {
      alerts.history = alerts.history.slice(-500);
    }
    if (cycleKey) {
      alerts.lastAlertCycleKey = cycleKey;
    }
    alerts.lastAlertAt = triggeredAt;
    this._save();
    return true;
  }

  // ---------- Backup Export / Import (Compact .txt JSON, No shuffleOrder) ----------

  exportBackupJson() {
    const compactBookmarks = {};
    for (const [catId, bm] of Object.entries(this.state.bookmarks)) {
      if (bm && typeof bm === 'object' && typeof bm.itemId === 'string' && bm.itemId) {
        compactBookmarks[catId] = {
          itemId: bm.itemId,
          mode: bm.mode === 'shuffle' ? 'shuffle' : 'alphabet',
          updatedAt: typeof bm.updatedAt === 'number' ? bm.updatedAt : Date.now(),
        };
      }
    }

    const compactData = {
      version: SCHEMA_VERSION,
      learned: this.state.learned,
      bookmarks: compactBookmarks,
      modes: this.state.modes,
      settings: this.state.settings,
      countdown: this.state.countdown,
      reminder: this.state.reminder,
      inactivityAlerts: this.state.inactivityAlerts,
    };

    const payload = {
      app: 'The Vault',
      version: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      data: compactData,
    };
    return JSON.stringify(payload);
  }

  importBackupJson(jsonText) {
    const cleaned = String(jsonText || '').replace(/^\uFEFF/, '').trim();
    if (!cleaned) {
      return { ok: false, error: 'Tệp sao lưu trống.' };
    }

    let parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch {
      return { ok: false, error: 'Tệp không phải định dạng JSON hợp lệ.' };
    }

    const candidate =
      parsed && typeof parsed === 'object' && parsed.data && typeof parsed.data === 'object'
        ? parsed.data
        : parsed;

    if (!candidate || typeof candidate !== 'object' || !candidate.learned) {
      return { ok: false, error: 'Tệp sao lưu không đúng cấu trúc của The Vault.' };
    }

    const prevFontId = this.getFontId();
    const hasBackupFont = Boolean(
      candidate.settings &&
        typeof candidate.settings === 'object' &&
        typeof (candidate.settings.fontId || candidate.settings.font) === 'string'
    );

    this.state = sanitizeState(candidate);
    if (!hasBackupFont) {
      this.state.settings.fontId = prevFontId;
    }
    this._save();
    return {
      ok: true,
      learnedCount: Object.keys(this.state.learned).length,
      bookmarkCount: Object.keys(this.state.bookmarks).length,
      alertCount: this.state.inactivityAlerts.history.length,
    };
  }
}

export const storage = new VaultStorage();
