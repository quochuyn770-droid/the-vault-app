/**
 * The Vault — Main Application Controller (YC1–YC11 + Auto-Expand, Custom Countdown & Study Reminders)
 */

import { ThemeEngine } from './theme.js';
import { storage, hashIdOrder, APP_FONTS, getFontOptionById } from './storage.js';
import { calculateProgressReport, formatPercent } from './progress.js';
import { VirtualList } from './virtual-list.js';
import { CountdownViewController } from './countdown.js';
import { ReminderManager } from './reminders.js';

// ---------- Pure Utility Helpers ----------

function escapeHtml(raw) {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Safely escape HTML and format inline *italic* and **bold** markers from dataset strings.
 */
export function formatInlineText(raw) {
  if (raw === null || raw === undefined) return '';
  const safe = escapeHtml(raw);
  return safe
    .replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+?)\*/g, '<em>$1</em>');
}

function foldSearchText(raw) {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}

function highlightMatchHtml(raw, queryLower) {
  const str = String(raw || '');
  if (!queryLower) return escapeHtml(str);
  const idx = str.toLowerCase().indexOf(queryLower);
  if (idx < 0) return escapeHtml(str);
  const before = escapeHtml(str.slice(0, idx));
  const hit = escapeHtml(str.slice(idx, idx + queryLower.length));
  const after = escapeHtml(str.slice(idx + queryLower.length));
  return `${before}<mark class="search-mark">${hit}</mark>${after}`;
}

/**
 * Pure geometry helper for detail scroll-past threshold (Auto-Expand on Scroll).
 * - direction > 0 (scrolling down): advances once >= 55% of detail height has scrolled past viewport top.
 * - direction < 0 (scrolling up):   steps back strictly once >= 50% of detail height is obscured below viewport bottom.
 */
export function hasPassedTwoThirdsDetail(detailRect, viewRect, direction) {
  const h = detailRect.bottom - detailRect.top;
  if (h <= 12) return false;
  if (direction > 0) {
    const passedTop = Math.max(0, Math.min(h, viewRect.top - detailRect.top));
    return passedTop >= 0.55 * h;
  }
  if (direction < 0) {
    const visibleBottom = Math.min(viewRect.bottom, typeof window !== 'undefined' ? window.innerHeight : viewRect.bottom);
    const obscuredBottom = detailRect.bottom - visibleBottom;
    return obscuredBottom >= 0.5 * h;
  }
  return false;
}

/**
 * Unbiased cryptographic random integer in [0, maxExclusive) using crypto.getRandomValues.
 */
function cryptoRandomInt(maxExclusive) {
  if (maxExclusive <= 1) return 0;
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
  let value;
  do {
    crypto.getRandomValues(buf);
    value = buf[0];
  } while (value >= limit);
  return value % maxExclusive;
}

/**
 * Strong non-repeating Fisher–Yates shuffle (YC7, B5).
 * Guarantees a permutation with a different hash from prevHash whenever length > 1.
 */
export function strongShuffleIds(ids, prevHash = null) {
  const n = ids.length;
  if (n <= 1) {
    const copy = ids.slice();
    return { order: copy, hash: hashIdOrder(copy) };
  }

  for (let attempt = 0; attempt < 12; attempt++) {
    const arr = ids.slice();
    for (let i = n - 1; i > 0; i--) {
      const j = cryptoRandomInt(i + 1);
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    const h = hashIdOrder(arr);
    if (!prevHash || h !== prevHash) {
      return { order: arr, hash: h };
    }
  }

  const fallback = ids.slice();
  const tmp = fallback[0];
  fallback[0] = fallback[1];
  fallback[1] = tmp;
  const fh = hashIdOrder(fallback);
  if (fh !== prevHash) {
    return { order: fallback, hash: fh };
  }
  const rotated = ids.slice(1).concat(ids[0]);
  return { order: rotated, hash: hashIdOrder(rotated) };
}

/**
 * Open external dictionary URL using Chrome Custom Tabs (@capacitor/browser) inside APK,
 * or a new browser tab on Web/PWA.
 */
async function openExternalUrl(url) {
  const capBrowser = window.Capacitor?.Plugins?.Browser;
  if (capBrowser && typeof capBrowser.open === 'function') {
    try {
      await capBrowser.open({ url, presentationStyle: 'popover' });
      return;
    } catch (err) {
      console.warn('Capacitor Browser plugin failed, falling back to window.open:', err);
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

// ---------- Web Speech API (en-US Pronunciation) ----------

let activeSpeakBtn = null;

function pickUsEnglishVoice() {
  if (!('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  return (
    voices.find((v) => v.lang === 'en-US' && /natural|google|samantha|aria|guy/i.test(v.name)) ||
    voices.find((v) => v.lang === 'en-US') ||
    voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('en-us')) ||
    voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('en')) ||
    null
  );
}

function speakTermUs(term, btnEl, showToast) {
  if (!('speechSynthesis' in window)) {
    showToast('Thiết bị không hỗ trợ phát âm Web Speech.');
    return;
  }

  try {
    window.speechSynthesis.cancel();
    if (activeSpeakBtn) {
      activeSpeakBtn.classList.remove('is-speaking');
      activeSpeakBtn = null;
    }

    const utter = new SpeechSynthesisUtterance(term);
    utter.lang = 'en-US';
    utter.rate = 0.96;
    const voice = pickUsEnglishVoice();
    if (voice) utter.voice = voice;

    activeSpeakBtn = btnEl;
    btnEl.classList.add('is-speaking');

    const cleanup = () => {
      btnEl.classList.remove('is-speaking');
      if (activeSpeakBtn === btnEl) activeSpeakBtn = null;
    };
    utter.onend = cleanup;
    utter.onerror = cleanup;

    window.speechSynthesis.speak(utter);
  } catch {
    showToast('Không thể phát âm lúc này.');
  }
}

// ---------- Main Application ----------

class TheVaultApp {
  constructor() {
    this.theme = new ThemeEngine(45000);

    // Dynamic metadata & cached category arrays
    this.categories = [];
    this.categoryById = new Map();
    this.itemsCache = new Map();
    this.loadedCounts = {};

    // Active navigation & category state
    this.activeView = 'home'; // 'home' | 'category' | 'countdown' | 'reminders'
    this.activeCategoryId = null;
    this.activeMode = 'alphabet';
    this.activeItems = [];
    this.activeShuffleOrder = null;
    this.expandedIds = new Set();

    // Global Auto-Expand on Scroll & Typography state
    this.autoExpandEnabled = storage.getAutoExpandOnScroll();
    this.activeFontId = storage.getFontId();
    this.autoExpandedId = null;
    this.autoActiveIndex = -1;
    this.autoExpandedAt = 0;
    this.autoTransitionLockUntil = 0;
    this.autoAlignTimer = null;

    // Collapsible Toolbar Options & In-Category Search state
    this.toolbarOptionsOpen = false;
    this.searchOpen = false;
    this.searchDebounceTimer = null;
    this.searchIndexCache = new Map();
    this.highlightedItemId = null;
    this.highlightTimer = null;

    // Minimized 15s Bookmark Quick-Jump Pill state
    this.minimizedBookmarkData = null;
    this.minimizedBookmarkTimer = null;
    this.minimizedBookmarkInterval = null;
    this.minimizedBookmarkDeadline = 0;

    // Hardware Back button double-tap exit guard
    this.lastBackPressAt = 0;
    this._webBackGuardReady = false;

    // Study activity throttle for reminder reset
    this.lastStudySyncAt = 0;

    // Timers
    this.progressAutoTimer = null;
    this.progressHideAnimTimer = null;
    this.fontHideAnimTimer = null;
    this.toastTimer = null;

    // DOM references
    this.el = {
      btnMenu: document.getElementById('btn-menu'),
      btnBack: document.getElementById('btn-back'),
      topbarTitle: document.getElementById('topbar-title'),
      topbarSubtitle: document.getElementById('topbar-subtitle'),
      topbarActions: document.getElementById('topbar-actions'),

      viewHome: document.getElementById('view-home'),
      homeCategories: document.getElementById('home-categories'),

      viewCategory: document.getElementById('view-category'),
      categoryStats: document.getElementById('category-stats'),
      btnToolbarOptionsToggle: document.getElementById('btn-toolbar-options-toggle'),
      toolbarOptionsDot: document.getElementById('toolbar-options-dot'),
      categoryOptionsWrap: document.getElementById('category-options-wrap'),
      btnCategorySearchToggle: document.getElementById('btn-category-search-toggle'),
      categorySearchWrap: document.getElementById('category-search-wrap'),
      inputCategorySearch: document.getElementById('input-category-search'),
      btnCategorySearchClear: document.getElementById('btn-category-search-clear'),
      categorySearchMeta: document.getElementById('category-search-meta'),
      categorySearchResults: document.getElementById('category-search-results'),
      btnAutoExpand: document.getElementById('btn-auto-expand'),
      btnSortAlpha: document.getElementById('btn-sort-alpha'),
      btnSortShuffle: document.getElementById('btn-sort-shuffle'),
      btnReshuffle: document.getElementById('btn-reshuffle'),
      categoryScroller: document.getElementById('category-scroller'),
      virtualListMount: document.getElementById('virtual-list-mount'),

      viewCountdown: document.getElementById('view-countdown'),
      countdownMount: document.getElementById('countdown-mount'),

      viewReminders: document.getElementById('view-reminders'),
      remindersMount: document.getElementById('reminders-mount'),

      progressOverlay: document.getElementById('progress-overlay'),
      progressScrim: document.getElementById('progress-scrim'),
      progressCard: document.getElementById('progress-card'),
      progressBody: document.getElementById('progress-body'),
      progressAutoWrap: document.getElementById('progress-auto-bar-wrap'),
      progressAutoBar: document.getElementById('progress-auto-bar'),
      btnCloseProgress: document.getElementById('btn-close-progress'),

      fontOverlay: document.getElementById('font-overlay'),
      fontScrim: document.getElementById('font-scrim'),
      btnCloseFont: document.getElementById('btn-close-font'),
      fontOptionsList: document.getElementById('font-options-list'),

      drawerLayer: document.getElementById('drawer-layer'),
      drawerScrim: document.getElementById('drawer-scrim'),
      btnCloseDrawer: document.getElementById('btn-close-drawer'),
      drawerCategories: document.getElementById('drawer-categories'),
      btnDrawerFont: document.getElementById('btn-drawer-font'),
      drawerFontBadge: document.getElementById('drawer-font-badge'),
      btnDrawerAutoExpand: document.getElementById('btn-drawer-auto-expand'),
      drawerAutoExpandBadge: document.getElementById('drawer-auto-expand-badge'),
      btnExportBackup: document.getElementById('btn-export-backup'),
      btnImportBackup: document.getElementById('btn-import-backup'),
      inputImportFile: document.getElementById('input-import-file'),

      bookmarkDialog: document.getElementById('bookmark-dialog'),
      bookmarkPreview: document.getElementById('bookmark-dialog-preview'),
      btnBookmarkNo: document.getElementById('btn-bookmark-no'),
      btnBookmarkYes: document.getElementById('btn-bookmark-yes'),
      btnBookmarkMini: document.getElementById('btn-bookmark-mini'),
      bookmarkMiniTimer: document.getElementById('bookmark-mini-timer'),
      bookmarkMiniBar: document.getElementById('bookmark-mini-bar'),

      toast: document.getElementById('toast'),
    };

    this.virtualList = new VirtualList({
      scrollerEl: this.el.categoryScroller,
      mountEl: this.el.virtualListMount,
      renderItem: (item) => this._createItemCard(item),
      onTopItemChange: (topId) => this._persistActiveBookmark(topId),
      onScrollFrame: (info) => this._handleAutoExpandScroll(info),
    });

    this.countdownController = new CountdownViewController(this.el.countdownMount, {
      onNotify: (msg) => this.showToast(msg),
    });

    this.reminderManager = new ReminderManager({
      onNotify: (msg) => this.showToast(msg),
    });

    this._pendingBookmarkResolve = null;
  }

  async init() {
    this.theme.start();
    this._applyFont(this.activeFontId, { persist: false });
    this._renderFontOptions();
    this._bindEvents();
    this._setupHardwareBackAndLifecycle();
    this._syncAutoExpandUi();

    if ('speechSynthesis' in window) {
      window.speechSynthesis.getVoices();
    }

    await this._loadMeta();
    this._renderHomeCategories();
    this._renderDrawerCategories();
    this._updateNavHighlight();

    // Check overdue 24h inactivity alert / reminder & refresh native schedule
    this.reminderManager.initOnAppBoot();

    // YC2: Show progress overlay for exactly 3 seconds on initial entry
    this.showProgressOverlay({ autoHideMs: 3000 });
  }

  async _loadMeta() {
    try {
      const resp = await fetch('./data/meta.json');
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const meta = await resp.json();
      this.categories = Array.isArray(meta.categories) ? meta.categories : [];
      this.categoryById.clear();
      for (const cat of this.categories) {
        this.categoryById.set(cat.id, cat);
      }
    } catch (err) {
      console.error('Failed to load meta.json:', err);
      this.el.homeCategories.innerHTML =
        '<div class="status-box">Không thể tải danh sách mục từ <code>web/data/meta.json</code>.</div>';
    }
  }

  _bindEvents() {
    this.el.btnMenu.addEventListener('click', () => this.openDrawer());
    this.el.btnBack.addEventListener('click', () => this.navigateHome());

    // Drawer
    this.el.drawerScrim.addEventListener('click', () => this.closeDrawer());
    this.el.btnCloseDrawer.addEventListener('click', () => this.closeDrawer());

    document.querySelectorAll('.drawer-item[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.nav;
        this.closeDrawer();
        if (target === 'home') {
          this.navigateHome();
        } else if (target === 'progress') {
          this.showProgressOverlay({ autoHideMs: 0 });
        } else if (target === 'countdown') {
          this.navigateCountdown();
        } else if (target === 'reminders') {
          this.navigateReminders();
        }
      });
    });

    // Collapsible Category Toolbar Options & In-Category Search
    this.el.btnToolbarOptionsToggle.addEventListener('click', () => this._toggleToolbarOptions());
    this.el.btnCategorySearchToggle.addEventListener('click', () => this._toggleCategorySearch());
    this.el.inputCategorySearch.addEventListener('input', () => this._onCategorySearchInput());
    this.el.inputCategorySearch.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const firstResult = this.el.categorySearchResults.querySelector('.search-result-item');
        if (firstResult) {
          e.preventDefault();
          firstResult.click();
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this._closeCategorySearch();
      }
    });
    this.el.btnCategorySearchClear.addEventListener('click', () => {
      this.el.inputCategorySearch.value = '';
      this._clearCategorySearchResults();
      this.el.inputCategorySearch.focus();
    });

    // Global Auto-Expand toggle (available both in Category toolbar & Drawer)
    this.el.btnAutoExpand.addEventListener('click', () => this._toggleAutoExpand());
    this.el.btnDrawerAutoExpand.addEventListener('click', () => this._toggleAutoExpand());

    // Font picker trigger & overlay dismiss
    this.el.btnDrawerFont.addEventListener('click', () => {
      this.closeDrawer();
      this.showFontOverlay();
    });
    this.el.btnCloseFont.addEventListener('click', () => this.hideFontOverlay());
    this.el.fontScrim.addEventListener('click', () => this.hideFontOverlay());

    // Progress overlay dismiss
    this.el.btnCloseProgress.addEventListener('click', (e) => {
      e.stopPropagation();
      this.hideProgressOverlay();
    });
    this.el.progressScrim.addEventListener('click', () => this.hideProgressOverlay());
    this.el.progressCard.addEventListener('click', () => {
      if (this.progressAutoTimer !== null) {
        this.hideProgressOverlay();
      }
    });

    // Sort controls (YC7, B5)
    this.el.btnSortAlpha.addEventListener('click', () => this._switchSortMode('alphabet'));
    this.el.btnSortShuffle.addEventListener('click', () => {
      if (this.activeMode === 'shuffle') {
        this._reshuffleCurrentCategory();
      } else {
        this._switchSortMode('shuffle');
      }
    });
    this.el.btnReshuffle.addEventListener('click', () => this._reshuffleCurrentCategory());

    // Bookmark restore dialog & 15s minimized quick-jump pill
    this.el.btnBookmarkYes.addEventListener('click', () => this._resolveBookmarkDialog(true));
    this.el.btnBookmarkNo.addEventListener('click', () => this._resolveBookmarkDialog(false));
    this.el.btnBookmarkMini.addEventListener('click', () => this._handleMinimizedBookmarkClick());

    // Backup Export / Import
    this.el.btnExportBackup.addEventListener('click', () => this._exportBackup());
    this.el.btnImportBackup.addEventListener('click', () => this.el.inputImportFile.click());
    this.el.inputImportFile.addEventListener('change', (e) => this._importBackup(e));

    // Lifecycle persistence: save bookmark on hide & check 24h alerts on resume
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this._flushCurrentBookmark();
        if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      } else {
        this.reminderManager.onForegroundResume();
      }
    });
    window.addEventListener('pagehide', () => {
      this._flushCurrentBookmark();
    });

    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!this.el.bookmarkDialog.classList.contains('is-hidden')) {
        this._resolveBookmarkDialog(false);
      } else if (!this.el.fontOverlay.classList.contains('is-hidden')) {
        this.hideFontOverlay();
      } else if (!this.el.drawerLayer.classList.contains('is-hidden')) {
        this.closeDrawer();
      } else if (!this.el.progressOverlay.classList.contains('is-hidden')) {
        this.hideProgressOverlay();
      } else if (this.activeView === 'category' && this.searchOpen) {
        this._closeCategorySearch();
      } else if (this.activeView === 'category' && this.toolbarOptionsOpen) {
        this._setToolbarOptionsOpen(false);
      }
    });
  }

  // ---------- Hardware / Gesture Back Button & Native App Lifecycle ----------

  _setupHardwareBackAndLifecycle() {
    const capApp = window.Capacitor?.Plugins?.App;
    const isNative = Boolean(window.Capacitor?.isNativePlatform?.());

    if (capApp && typeof capApp.addListener === 'function') {
      try {
        capApp.addListener('backButton', () => {
          this._handleHardwareBack({ isNative: true });
        });
        capApp.addListener('appStateChange', ({ isActive }) => {
          if (isActive) {
            this.reminderManager.onForegroundResume();
          } else {
            this._flushCurrentBookmark();
            if ('speechSynthesis' in window) window.speechSynthesis.cancel();
          }
        });
      } catch (err) {
        console.warn('Could not bind Capacitor App listeners:', err);
      }
    }

    // Web browser / PWA popstate fallback (only when not running inside Capacitor native APK)
    if (!isNative && typeof window !== 'undefined' && window.history) {
      try {
        window.history.replaceState({ vaultRoot: true }, '');
        window.history.pushState({ vaultGuard: true }, '');
        this._webBackGuardReady = true;
      } catch {
        this._webBackGuardReady = false;
      }

      window.addEventListener('popstate', () => {
        if (!this._webBackGuardReady) return;
        const handled = this._handleHardwareBack({ isNative: false });
        if (handled) {
          try {
            window.history.pushState({ vaultGuard: true }, '');
          } catch {
            // Ignore history restrictions
          }
        } else {
          this._webBackGuardReady = false;
          window.history.back();
        }
      });
    }
  }

  /**
   * Priority order for Back navigation:
   * 1) Close topmost modal / overlay / drawer / search bar / expanded options
   * 2) Navigate back to Home if inside a category, Countdown, or Reminders view
   * 3) On Home: double-back within 2 seconds to exit app
   */
  _handleHardwareBack({ isNative = false } = {}) {
    if (!this.el.bookmarkDialog.classList.contains('is-hidden')) {
      this._resolveBookmarkDialog(false);
      return true;
    }

    if (!this.el.fontOverlay.classList.contains('is-hidden')) {
      this.hideFontOverlay();
      return true;
    }

    if (!this.el.drawerLayer.classList.contains('is-hidden')) {
      this.closeDrawer();
      return true;
    }

    if (!this.el.progressOverlay.classList.contains('is-hidden')) {
      this.hideProgressOverlay();
      return true;
    }

    if (this.activeView === 'category' && this.searchOpen) {
      this._closeCategorySearch();
      return true;
    }

    if (this.activeView === 'category' && this.toolbarOptionsOpen) {
      this._setToolbarOptionsOpen(false);
      return true;
    }

    if (this.activeView !== 'home') {
      this.navigateHome();
      return true;
    }

    const now = Date.now();
    if (now - this.lastBackPressAt <= 2000) {
      this.lastBackPressAt = 0;
      if (isNative) {
        const capApp = window.Capacitor?.Plugins?.App;
        if (capApp && typeof capApp.exitApp === 'function') {
          capApp.exitApp();
        }
      }
      return false;
    }

    this.lastBackPressAt = now;
    this.showToast('Nhấn quay lại lần nữa để thoát', 2000);
    return true;
  }

  // ---------- Collapsible Category Toolbar Options ----------

  _setToolbarOptionsOpen(open) {
    this.toolbarOptionsOpen = Boolean(open);
    this.el.categoryOptionsWrap.classList.toggle('is-open', this.toolbarOptionsOpen);
    this.el.categoryOptionsWrap.setAttribute('aria-hidden', String(!this.toolbarOptionsOpen));
    this.el.btnToolbarOptionsToggle.classList.toggle('is-open', this.toolbarOptionsOpen);
    this.el.btnToolbarOptionsToggle.setAttribute('aria-expanded', String(this.toolbarOptionsOpen));
  }

  _toggleToolbarOptions() {
    const next = !this.toolbarOptionsOpen;
    if (next && this.searchOpen) {
      this._closeCategorySearch();
    }
    this._setToolbarOptionsOpen(next);
  }

  _updateToolbarOptionsIndicator() {
    const activeFeature = this.autoExpandEnabled || this.activeMode === 'shuffle';
    if (this.el.toolbarOptionsDot) {
      this.el.toolbarOptionsDot.classList.toggle('is-lit', activeFeature);
    }
  }

  // ---------- In-Category Collapsible Instant Search ----------

  _toggleCategorySearch() {
    if (this.searchOpen) {
      this._closeCategorySearch();
    } else {
      this._openCategorySearch();
    }
  }

  _openCategorySearch() {
    if (this.activeView !== 'category') return;
    if (this.toolbarOptionsOpen) {
      this._setToolbarOptionsOpen(false);
    }
    this.searchOpen = true;
    this.el.categorySearchWrap.classList.add('is-open');
    this.el.categorySearchWrap.setAttribute('aria-hidden', 'false');
    this.el.btnCategorySearchToggle.classList.add('is-active');
    this.el.btnCategorySearchToggle.setAttribute('aria-expanded', 'true');

    // Pre-warm search text index for current category smoothly
    if (this.activeCategoryId) {
      this._getCategorySearchMap(this.activeCategoryId);
    }

    requestAnimationFrame(() => {
      if (this.searchOpen) {
        this.el.inputCategorySearch.focus();
      }
    });
  }

  _closeCategorySearch({ clearQuery = false } = {}) {
    if (this.searchDebounceTimer !== null) {
      clearTimeout(this.searchDebounceTimer);
      this.searchDebounceTimer = null;
    }
    this.searchOpen = false;
    this.el.categorySearchWrap.classList.remove('is-open');
    this.el.categorySearchWrap.setAttribute('aria-hidden', 'true');
    this.el.btnCategorySearchToggle.classList.remove('is-active');
    this.el.btnCategorySearchToggle.setAttribute('aria-expanded', 'false');
    this.el.inputCategorySearch.blur();

    if (clearQuery) {
      this.el.inputCategorySearch.value = '';
      this._clearCategorySearchResults();
    }
  }

  _clearCategorySearchResults() {
    this.el.btnCategorySearchClear.classList.add('is-hidden');
    this.el.categorySearchMeta.textContent = '';
    this.el.categorySearchMeta.classList.add('is-hidden');
    this.el.categorySearchResults.innerHTML = '';
    this.el.categorySearchResults.classList.add('is-hidden');
  }

  _getCategorySearchMap(catId) {
    if (this.searchIndexCache.has(catId)) {
      return this.searchIndexCache.get(catId);
    }
    const rawItems = this.itemsCache.get(catId) || this.activeItems || [];
    const byId = new Map();
    for (let i = 0; i < rawItems.length; i++) {
      const it = rawItems[i];
      const disp = String(it.display_term || it.term || '');
      const rawT = String(it.term || '');
      const vi = String(it.meaning_vi || '');
      const en = String(it.meaning || '');
      byId.set(it.id, {
        termLower: disp.toLowerCase(),
        rawTermLower: rawT.toLowerCase(),
        viLower: vi.toLowerCase(),
        viFold: foldSearchText(vi),
        enLower: en.toLowerCase(),
      });
    }
    if (rawItems.length > 0) {
      this.searchIndexCache.set(catId, byId);
    }
    return byId;
  }

  _onCategorySearchInput() {
    const val = this.el.inputCategorySearch.value;
    this.el.btnCategorySearchClear.classList.toggle('is-hidden', !val);

    if (this.searchDebounceTimer !== null) {
      clearTimeout(this.searchDebounceTimer);
    }

    if (!val.trim()) {
      this._clearCategorySearchResults();
      return;
    }

    this.searchDebounceTimer = window.setTimeout(() => {
      this.searchDebounceTimer = null;
      this._runCategorySearch(val);
    }, 150);
  }

  _runCategorySearch(rawQuery) {
    if (this.activeView !== 'category' || !this.activeCategoryId) return;
    const q = rawQuery.trim().toLowerCase();
    if (!q) {
      this._clearCategorySearchResults();
      return;
    }
    const qFold = foldSearchText(q);
    const searchMap = this._getCategorySearchMap(this.activeCategoryId);
    const items = this.activeItems;

    const MAX_RESULTS = 30;
    const buckets = [[], [], [], [], [], []];
    let totalMatches = 0;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      let idxRec = searchMap.get(item.id);
      if (!idxRec) {
        const disp = String(item.display_term || item.term || '');
        const rawT = String(item.term || '');
        const vi = String(item.meaning_vi || '');
        const en = String(item.meaning || '');
        idxRec = {
          termLower: disp.toLowerCase(),
          rawTermLower: rawT.toLowerCase(),
          viLower: vi.toLowerCase(),
          viFold: foldSearchText(vi),
          enLower: en.toLowerCase(),
        };
      }

      let rank = -1;
      if (idxRec.termLower === q || idxRec.rawTermLower === q) {
        rank = 0;
      } else if (idxRec.termLower.startsWith(q) || idxRec.rawTermLower.startsWith(q)) {
        rank = 1;
      } else if (idxRec.termLower.includes(q) || idxRec.rawTermLower.includes(q)) {
        rank = 2;
      } else if (idxRec.viLower.includes(q)) {
        rank = 3;
      } else if (idxRec.enLower.includes(q)) {
        rank = 4;
      } else if (qFold && idxRec.viFold.includes(qFold)) {
        rank = 5;
      }

      if (rank >= 0) {
        totalMatches++;
        if (buckets[rank].length < MAX_RESULTS) {
          buckets[rank].push({ item, index: i });
        }
      }
    }

    const topMatches = [];
    for (let r = 0; r < buckets.length && topMatches.length < MAX_RESULTS; r++) {
      const list = buckets[r];
      for (let j = 0; j < list.length && topMatches.length < MAX_RESULTS; j++) {
        topMatches.push(list[j]);
      }
    }

    this.el.categorySearchMeta.classList.remove('is-hidden');
    if (totalMatches === 0) {
      this.el.categorySearchMeta.textContent = `Không tìm thấy kết quả cho “${rawQuery.trim()}”.`;
      this.el.categorySearchResults.innerHTML = '';
      this.el.categorySearchResults.classList.add('is-hidden');
      return;
    }

    this.el.categorySearchMeta.textContent =
      totalMatches > MAX_RESULTS
        ? `Tìm thấy ${totalMatches.toLocaleString('vi-VN')} kết quả (hiển thị ${MAX_RESULTS} kết quả đầu)`
        : `Tìm thấy ${totalMatches.toLocaleString('vi-VN')} kết quả`;

    const frag = document.createDocumentFragment();
    for (let i = 0; i < topMatches.length; i++) {
      const { item, index } = topMatches[i];
      const termText = item.display_term || item.term || item.id;
      const previewText = item.meaning_vi || item.meaning || '';
      const isLearned = storage.isLearned(item.id);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'search-result-item';
      btn.setAttribute('role', 'option');
      btn.innerHTML = `
        <span class="search-result-main">
          <span class="search-result-term">${highlightMatchHtml(termText, q)}</span>
          ${previewText ? `<span class="search-result-sub">${highlightMatchHtml(previewText, q)}</span>` : ''}
        </span>
        <span class="search-result-right">
          ${isLearned ? '<span class="search-result-learned" aria-label="Đã học">✓</span>' : ''}
          <span class="search-result-index">#${(index + 1).toLocaleString('vi-VN')}</span>
        </span>
      `;
      btn.addEventListener('click', () => this._jumpToSearchResult(item.id, index));
      frag.appendChild(btn);
    }

    this.el.categorySearchResults.innerHTML = '';
    this.el.categorySearchResults.appendChild(frag);
    this.el.categorySearchResults.classList.remove('is-hidden');
  }

  _highlightCardBriefly(itemId) {
    if (this.highlightTimer !== null) {
      clearTimeout(this.highlightTimer);
      this.highlightTimer = null;
    }
    if (this.highlightedItemId && this.highlightedItemId !== itemId) {
      const prevCard = this.virtualList.getCardElement(this.highlightedItemId);
      if (prevCard) prevCard.classList.remove('is-search-highlight');
    }

    this.highlightedItemId = itemId;
    const card = this.virtualList.getCardElement(itemId);
    if (card) {
      card.classList.remove('is-search-highlight');
      void card.offsetWidth;
      card.classList.add('is-search-highlight');
    }

    this.highlightTimer = window.setTimeout(() => {
      this.highlightTimer = null;
      const target = this.virtualList.getCardElement(itemId);
      if (target) target.classList.remove('is-search-highlight');
      if (this.highlightedItemId === itemId) {
        this.highlightedItemId = null;
      }
    }, 1500);
  }

  _jumpToSearchResult(itemId, idx) {
    if (this.activeView !== 'category') return;
    this._closeCategorySearch({ clearQuery: false });

    // Lock Auto-Expand briefly while jumping directly to the exact item in full context
    this.autoTransitionLockUntil = performance.now() + 950;
    if (this.autoAlignTimer !== null) {
      clearTimeout(this.autoAlignTimer);
      this.autoAlignTimer = null;
    }

    if (this.autoExpandEnabled) {
      const toClose = Array.from(this.expandedIds);
      for (let i = 0; i < toClose.length; i++) {
        if (toClose[i] !== itemId) {
          this._setCardExpanded(toClose[i], false);
        }
      }
      this.autoExpandedId = itemId;
      this.autoActiveIndex = idx;
      this.autoExpandedAt = performance.now();
    }

    // Mark expanded BEFORE jumping so newly mounted virtual row renders expanded immediately
    this.expandedIds.add(itemId);
    this.highlightedItemId = itemId;
    this.virtualList.ignoreAnchorForItem(itemId, 450);
    this.virtualList.scrollToItemId(itemId);

    this._setCardExpanded(itemId, true, { autoFocus: this.autoExpandEnabled, immediate: true });
    this._highlightCardBriefly(itemId);
    this._persistActiveBookmark(itemId);
    this._noteStudyActivity();

    // Ensure full card is cleanly framed after detail layout settles
    this._scheduleAlignExpandedCard(itemId, { delayMs: 260, forceCheck: true });
  }

  _noteStudyActivity() {
    const now = Date.now();
    if (now - this.lastStudySyncAt > 30000) {
      this.lastStudySyncAt = now;
      this.reminderManager.markStudied();
    }
  }

  // ---------- Global Auto-Expand on Scroll (Fixed 1-Col + Sequential Step + Full-Card Alignment) ----------

  _syncAutoExpandUi() {
    const on = this.autoExpandEnabled;
    this.el.btnAutoExpand.classList.toggle('is-active', on);
    this.el.btnAutoExpand.setAttribute('aria-pressed', String(on));
    this.el.btnDrawerAutoExpand.classList.toggle('is-active', on);
    this.el.btnDrawerAutoExpand.setAttribute('aria-pressed', String(on));
    this.el.drawerAutoExpandBadge.textContent = on ? 'Bật' : 'Tắt';
    this.el.viewCategory.classList.toggle('is-auto-expand-mode', on);
    this.virtualList.setForceSingleColumn(on, { anchorItemId: this.autoExpandedId || null });
    this._updateToolbarOptionsIndicator();
  }

  _toggleAutoExpand() {
    this.autoExpandEnabled = !this.autoExpandEnabled;
    storage.setAutoExpandOnScroll(this.autoExpandEnabled);
    this._syncAutoExpandUi();

    if (this.autoAlignTimer !== null) {
      clearTimeout(this.autoAlignTimer);
      this.autoAlignTimer = null;
    }

    if (this.activeView === 'category' && this.activeItems.length > 0) {
      if (this.autoExpandEnabled) {
        this._activateInitialAutoExpand();
      } else {
        this._clearAutoFocusBadge();
        this.autoExpandedId = null;
        this.autoActiveIndex = -1;
      }
    }

    this.showToast(
      this.autoExpandEnabled
        ? 'Đã bật tự mở chi tiết (1 cột dễ đọc, áp dụng mọi mục).'
        : 'Đã tắt tự mở chi tiết khi lướt.'
    );
  }

  _clearAutoFocusBadge() {
    if (!this.autoExpandedId) return;
    const card = this.virtualList.getCardElement(this.autoExpandedId);
    if (card) card.classList.remove('is-auto-focused');
  }

  _setCardExpanded(itemId, expanded, { autoFocus = false, immediate = false } = {}) {
    if (!itemId) return;
    if (expanded) {
      this.expandedIds.add(itemId);
    } else {
      this.expandedIds.delete(itemId);
    }

    const card = this.virtualList.getCardElement(itemId);
    if (!card) return;

    const toggleBtn = card.querySelector('.item-toggle-btn');
    const inner = card.querySelector('.item-detail-inner');

    if (expanded) {
      if (inner && !inner.hasChildNodes()) {
        const idx = this.virtualList.getIndexById(itemId);
        if (idx >= 0 && this.activeItems[idx]) {
          this._populateDetail(inner, this.activeItems[idx]);
        }
      }
      const applyOpen = () => {
        if (!this.expandedIds.has(itemId)) return;
        card.classList.add('is-expanded');
        if (autoFocus) card.classList.add('is-auto-focused');
        if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'true');
      };
      if (immediate) {
        applyOpen();
      } else {
        requestAnimationFrame(applyOpen);
      }
    } else {
      card.classList.remove('is-expanded', 'is-auto-focused');
      if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'false');
    }
  }

  _scheduleAlignExpandedCard(targetId, { delayMs = 275, forceCheck = false } = {}) {
    if (this.autoAlignTimer !== null) {
      clearTimeout(this.autoAlignTimer);
      this.autoAlignTimer = null;
    }

    this.autoAlignTimer = window.setTimeout(() => {
      this.autoAlignTimer = null;
      if (this.activeView !== 'category') return;
      if (!forceCheck && (!this.autoExpandEnabled || this.autoExpandedId !== targetId)) return;

      const card = this.virtualList.getCardElement(targetId);
      if (!card) return;

      const scroller = this.el.categoryScroller;
      const viewRect = scroller.getBoundingClientRect();
      const cardRect = card.getBoundingClientRect();

      const pad = 12;
      const visibleTop = viewRect.top + pad;
      const visibleBottom = Math.min(viewRect.bottom, window.innerHeight) - pad;
      const availHeight = Math.max(80, visibleBottom - visibleTop);
      const cardHeight = cardRect.height;

      let deltaScroll = 0;
      if (cardHeight > availHeight) {
        // Card taller than viewport: align card top cleanly right under sticky header/toolbar
        deltaScroll = cardRect.top - visibleTop;
      } else if (cardRect.top < visibleTop) {
        // Card top is clipped above sticky bar
        deltaScroll = cardRect.top - visibleTop;
      } else if (cardRect.bottom > visibleBottom) {
        // Card bottom is clipped below viewport -> scroll down just enough to reveal entire card
        deltaScroll = cardRect.bottom - visibleBottom;
      }

      if (Math.abs(deltaScroll) >= 4) {
        const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        const nextTop = Math.max(0, Math.min(maxScroll, scroller.scrollTop + deltaScroll));
        if (Math.abs(nextTop - scroller.scrollTop) >= 3) {
          this.autoTransitionLockUntil = performance.now() + 520;
          this.virtualList.suppressScrollHook(480);
          const prefersReduced =
            typeof window.matchMedia === 'function' &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          scroller.scrollTo({
            top: nextTop,
            behavior: prefersReduced ? 'auto' : 'smooth',
          });
          return;
        }
      }

      // Already completely visible in viewport -> unlock promptly for responsive scrolling
      this.autoTransitionLockUntil = performance.now() + 120;
    }, delayMs);
  }

  _switchAutoExpandedToIndex(targetIdx, { align = true, lockMs = 780 } = {}) {
    if (targetIdx < 0 || targetIdx >= this.activeItems.length) return;
    const targetItem = this.activeItems[targetIdx];
    if (!targetItem) return;
    const targetId = targetItem.id;

    if (targetId === this.autoExpandedId && this.expandedIds.has(targetId)) {
      this.autoActiveIndex = targetIdx;
      if (align) this._scheduleAlignExpandedCard(targetId);
      return;
    }

    if (this.autoAlignTimer !== null) {
      clearTimeout(this.autoAlignTimer);
      this.autoAlignTimer = null;
    }

    // Lock scroll transitions while card height animates & aligns to prevent chain jumps
    this.autoTransitionLockUntil = performance.now() + lockMs;
    this.virtualList.ignoreAnchorForItem(targetId, 420);

    // Collapse any currently expanded card(s) cleanly
    const toClose = Array.from(this.expandedIds);
    for (let i = 0; i < toClose.length; i++) {
      if (toClose[i] !== targetId) {
        this._setCardExpanded(toClose[i], false);
      }
    }

    this.autoExpandedId = targetId;
    this.autoActiveIndex = targetIdx;
    this.autoExpandedAt = performance.now();

    if (!this.virtualList.getCardElement(targetId)) {
      this.virtualList.scrollToItemId(targetId);
    }

    this._setCardExpanded(targetId, true, { autoFocus: true });
    this._noteStudyActivity();

    if (align) {
      this._scheduleAlignExpandedCard(targetId);
    }
  }

  _switchAutoExpandedTo(targetId, opts = {}) {
    if (!targetId) return;
    const idx = this.virtualList.getIndexById(targetId);
    if (idx >= 0) {
      this._switchAutoExpandedToIndex(idx, opts);
    }
  }

  _findCardClosestToY(viewRect, targetY) {
    const cards = this.virtualList.getMountedCards();
    let bestId = null;
    let bestDist = Infinity;

    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      const rect = card.getBoundingClientRect();
      if (rect.bottom <= viewRect.top + 8 || rect.top >= viewRect.bottom - 8) continue;
      const center = (rect.top + rect.bottom) * 0.5;
      const dist = Math.abs(center - targetY);
      if (dist < bestDist) {
        bestDist = dist;
        bestId = card.dataset.itemId;
      }
    }
    return bestId;
  }

  _activateInitialAutoExpand(preferredItemId = null) {
    if (!this.autoExpandEnabled || this.activeView !== 'category' || this.activeItems.length === 0) return;

    requestAnimationFrame(() => {
      if (!this.autoExpandEnabled || this.activeView !== 'category') return;
      if (preferredItemId && this.virtualList.getIndexById(preferredItemId) >= 0) {
        this._switchAutoExpandedTo(preferredItemId, { align: true });
        return;
      }
      const viewRect = this.el.categoryScroller.getBoundingClientRect();
      const targetId =
        this._findCardClosestToY(viewRect, viewRect.top + 56) ||
        this.virtualList.getTopVisibleItemId() ||
        this.activeItems[0]?.id;
      if (targetId) {
        this._switchAutoExpandedTo(targetId, { align: true });
      }
    });
  }

  _handleAutoExpandScroll({ deltaY }) {
    if (!this.autoExpandEnabled || this.activeView !== 'category' || this.activeItems.length === 0) {
      return;
    }
    if (this._pendingBookmarkResolve !== null) return;
    if (performance.now() < this.autoTransitionLockUntil) return;
    if (Math.abs(deltaY) < 1) return;

    const direction = deltaY > 0 ? 1 : -1;
    const viewRect = this.el.categoryScroller.getBoundingClientRect();
    const visibleTop = Math.max(0, viewRect.top);
    const visibleBottom = Math.min(viewRect.bottom, window.innerHeight);

    // Sync activeIndex cleanly
    if (this.autoExpandedId) {
      this.autoActiveIndex = this.virtualList.getIndexById(this.autoExpandedId);
    } else {
      this.autoActiveIndex = -1;
    }

    // If nothing is currently expanded, open the card near the top reading area
    if (this.autoActiveIndex < 0) {
      const pick =
        this._findCardClosestToY(viewRect, visibleTop + 56) ||
        this.virtualList.getTopVisibleItemId();
      if (pick) this._switchAutoExpandedTo(pick, { align: true });
      return;
    }

    const currentCard = this.virtualList.getCardElement(this.autoExpandedId);

    // If current card was scrolled far beyond mounted virtual overscan (e.g. scrollbar drag)
    if (!currentCard) {
      const topVisibleIdx = this.virtualList.getTopVisibleIndex();
      if (topVisibleIdx >= 0 && Math.abs(topVisibleIdx - this.autoActiveIndex) > 8) {
        this._switchAutoExpandedToIndex(topVisibleIdx, { align: true });
        return;
      }
      const stepIdx = this.autoActiveIndex + direction;
      if (stepIdx >= 0 && stepIdx < this.activeItems.length) {
        this._switchAutoExpandedToIndex(stepIdx, { align: true });
      }
      return;
    }

    const detailEl =
      currentCard.querySelector('.item-detail-content') ||
      currentCard.querySelector('.item-detail-inner');
    const detailRect = detailEl ? detailEl.getBoundingClientRect() : currentCard.getBoundingClientRect();
    const cardRect = currentCard.getBoundingClientRect();
    const detailHeight = Math.max(0, detailRect.bottom - detailRect.top);

    // Wait while newly expanding card grows from 0px
    if (detailHeight < 20 && performance.now() - this.autoExpandedAt < 280) {
      return;
    }

    if (direction < 0) {
      // Scrolling UP: strictly open activeIndex - 1 ONLY when >= 1/2 of the expanded detail
      // panel is obscured below the bottom edge of the viewport (never skip/jump far items).
      const obscuredBottom = detailRect.bottom - visibleBottom;
      if (obscuredBottom >= detailHeight * 0.5) {
        const prevIdx = this.autoActiveIndex - 1;
        if (prevIdx >= 0) {
          this._switchAutoExpandedToIndex(prevIdx, { align: true });
        }
      }
      return;
    }

    // Scrolling DOWN: strictly advance sequentially to activeIndex + 1
    const obscuredTop = visibleTop - detailRect.top;
    if (obscuredTop >= detailHeight * 0.55 || cardRect.bottom <= visibleTop + 8) {
      const nextIdx = this.autoActiveIndex + 1;
      if (nextIdx < this.activeItems.length) {
        this._switchAutoExpandedToIndex(nextIdx, { align: true });
      }
    }
  }

  // ---------- Toast ----------

  showToast(message, durationMs = 2400) {
    if (this.toastTimer) clearTimeout(this.toastTimer);
    const t = this.el.toast;
    t.textContent = message;
    t.classList.remove('is-hidden', 'is-fading');

    this.toastTimer = window.setTimeout(() => {
      t.classList.add('is-fading');
      this.toastTimer = window.setTimeout(() => {
        t.classList.add('is-hidden');
        t.classList.remove('is-fading');
      }, 180);
    }, durationMs);
  }

  // ---------- Drawer (Menu ☰) ----------

  openDrawer() {
    this._renderDrawerCategories();
    this._syncAutoExpandUi();
    this._syncFontUi();
    this._updateNavHighlight();
    this.el.drawerLayer.classList.remove('is-hidden');
    this.el.drawerLayer.setAttribute('aria-hidden', 'false');
    this.el.btnMenu.setAttribute('aria-expanded', 'true');
    requestAnimationFrame(() => {
      this.el.drawerLayer.classList.add('is-open');
    });
  }

  closeDrawer() {
    this.el.drawerLayer.classList.remove('is-open');
    this.el.drawerLayer.setAttribute('aria-hidden', 'true');
    this.el.btnMenu.setAttribute('aria-expanded', 'false');
    window.setTimeout(() => {
      if (!this.el.drawerLayer.classList.contains('is-open')) {
        this.el.drawerLayer.classList.add('is-hidden');
      }
    }, 240);
  }

  // ---------- Typography / Font Picker ----------

  _applyFont(fontId, { persist = true, notify = false } = {}) {
    const font = getFontOptionById(fontId);
    this.activeFontId = persist ? storage.setFontId(font.id) : font.id;
    document.documentElement.setAttribute('data-font', font.id);
    document.documentElement.style.setProperty('--app-font', font.stack);
    this._syncFontUi();
    if (notify) {
      this.showToast(`Đã đổi phông: ${font.name}`, 1800);
    }
  }

  _syncFontUi() {
    const active = getFontOptionById(this.activeFontId);
    if (this.el.drawerFontBadge) {
      this.el.drawerFontBadge.textContent = active.name;
    }
    if (this.el.fontOptionsList) {
      this.el.fontOptionsList.querySelectorAll('.font-option-btn').forEach((btn) => {
        const isSelected = btn.dataset.fontId === active.id;
        btn.classList.toggle('is-active', isSelected);
        btn.setAttribute('aria-checked', String(isSelected));
      });
    }
  }

  _renderFontOptions() {
    if (!this.el.fontOptionsList) return;
    const frag = document.createDocumentFragment();
    for (const font of APP_FONTS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'font-option-btn';
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', String(font.id === this.activeFontId));
      btn.dataset.fontId = font.id;
      btn.style.setProperty('--option-font', font.stack);
      if (font.id === this.activeFontId) {
        btn.classList.add('is-active');
      }

      const tagClass = font.offline ? 'font-option-tag is-offline' : 'font-option-tag';
      const tagLabel = font.offline ? 'Offline' : 'Web Font';

      btn.innerHTML = `
        <span class="font-option-top">
          <span class="font-option-name">${escapeHtml(font.name)}</span>
          <span class="font-option-meta">
            <span class="${tagClass}">${tagLabel}</span>
            <span class="font-option-check" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="20 6 9 17 4 12"></polyline>
              </svg>
            </span>
          </span>
        </span>
        <span class="font-option-sample">${escapeHtml(font.sample)}</span>
        <span class="font-option-desc">${escapeHtml(font.description)}</span>
      `;

      btn.addEventListener('click', () => {
        this._applyFont(font.id, { persist: true, notify: true });
      });

      frag.appendChild(btn);
    }

    this.el.fontOptionsList.innerHTML = '';
    this.el.fontOptionsList.appendChild(frag);
  }

  showFontOverlay() {
    if (this.fontHideAnimTimer !== null) {
      clearTimeout(this.fontHideAnimTimer);
      this.fontHideAnimTimer = null;
    }
    this._syncFontUi();
    this.el.fontOverlay.classList.remove('is-hidden', 'is-leaving');
  }

  hideFontOverlay() {
    const overlay = this.el.fontOverlay;
    if (!overlay || overlay.classList.contains('is-hidden')) return;

    overlay.classList.add('is-leaving');
    this.fontHideAnimTimer = window.setTimeout(() => {
      overlay.classList.add('is-hidden');
      overlay.classList.remove('is-leaving');
      this.fontHideAnimTimer = null;
    }, 240);
  }

  _updateNavHighlight() {
    document.querySelectorAll('.drawer-item[data-nav]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.nav === this.activeView);
    });
    document.querySelectorAll('.drawer-item[data-cat-id]').forEach((btn) => {
      btn.classList.toggle(
        'is-active',
        this.activeView === 'category' && btn.dataset.catId === this.activeCategoryId
      );
    });
  }

  // ---------- Progress Overlay (YC2, YC3, B2) ----------

  showProgressOverlay({ autoHideMs = 0 } = {}) {
    if (this.progressAutoTimer !== null) {
      clearTimeout(this.progressAutoTimer);
      this.progressAutoTimer = null;
    }
    if (this.progressHideAnimTimer !== null) {
      clearTimeout(this.progressHideAnimTimer);
      this.progressHideAnimTimer = null;
    }

    const report = calculateProgressReport(
      this.categories,
      storage.getLearnedMap(),
      this.loadedCounts,
      new Date()
    );

    const overallHtml = `
      <div class="progress-overall">
        <div class="progress-row-head">
          <span class="progress-name">Toàn bộ The Vault</span>
          <span class="progress-pct">${formatPercent(report.overall.percent)}</span>
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width:${Math.min(100, report.overall.percent).toFixed(2)}%"></div>
        </div>
        <div class="progress-estimate">
          <span>${report.overall.learnedCount.toLocaleString('vi-VN')} / ${report.overall.total.toLocaleString('vi-VN')} cụm</span>
          <span>${escapeHtml(report.overall.estimate.label)}${report.overall.estimate.detail ? ' (' + escapeHtml(report.overall.estimate.detail) + ')' : ''}</span>
        </div>
      </div>
    `;

    const catsHtml = report.perCategory
      .map(
        (c) => `
      <div class="progress-cat-item">
        <div class="progress-row-head">
          <span class="progress-name">${escapeHtml(c.title)}</span>
          <span class="progress-pct">${formatPercent(c.percent)}</span>
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width:${Math.min(100, c.percent).toFixed(2)}%"></div>
        </div>
        <div class="progress-estimate">
          <span>${c.learnedCount.toLocaleString('vi-VN')} / ${c.total.toLocaleString('vi-VN')} cụm</span>
          <span>${escapeHtml(c.estimate.label)}</span>
        </div>
      </div>
    `
      )
      .join('');

    this.el.progressBody.innerHTML = `${overallHtml}<div class="progress-cat-list">${catsHtml}</div>`;

    const overlay = this.el.progressOverlay;
    overlay.classList.remove('is-hidden', 'is-leaving');

    if (autoHideMs > 0) {
      this.el.progressAutoWrap.classList.remove('is-hidden');
      this.el.progressAutoBar.classList.remove('is-running');
      void this.el.progressAutoBar.offsetWidth;
      this.el.progressAutoBar.classList.add('is-running');

      this.progressAutoTimer = window.setTimeout(() => {
        this.progressAutoTimer = null;
        this.hideProgressOverlay();
      }, autoHideMs);
    } else {
      this.el.progressAutoWrap.classList.add('is-hidden');
      this.el.progressAutoBar.classList.remove('is-running');
    }
  }

  hideProgressOverlay() {
    if (this.progressAutoTimer !== null) {
      clearTimeout(this.progressAutoTimer);
      this.progressAutoTimer = null;
    }
    const overlay = this.el.progressOverlay;
    if (overlay.classList.contains('is-hidden')) return;

    overlay.classList.add('is-leaving');
    this.progressHideAnimTimer = window.setTimeout(() => {
      overlay.classList.add('is-hidden');
      overlay.classList.remove('is-leaving');
      this.progressHideAnimTimer = null;
    }, 240);
  }

  // ---------- Home & Drawer Category Rendering ----------

  _renderHomeCategories() {
    const report = calculateProgressReport(
      this.categories,
      storage.getLearnedMap(),
      this.loadedCounts,
      new Date()
    );
    const byId = new Map(report.perCategory.map((c) => [c.id, c]));

    const frag = document.createDocumentFragment();
    for (const cat of this.categories) {
      const stats = byId.get(cat.id);
      const bm = storage.getBookmark(cat.id);

      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'cat-card';
      card.innerHTML = `
        <div class="cat-card-top">
          <h3 class="cat-card-title">${escapeHtml(cat.title)}</h3>
          <span class="cat-card-count">${(stats ? stats.total : cat.count || 0).toLocaleString('vi-VN')} cụm</span>
        </div>
        <p class="cat-card-sub">${escapeHtml(cat.subtitle || '')}</p>
        <div class="cat-card-foot">
          <div class="cat-card-foot-row">
            <span>${stats ? stats.learnedCount.toLocaleString('vi-VN') : 0} đã học · ${stats ? formatPercent(stats.percent) : '0%'}</span>
            ${bm ? '<span class="cat-bookmark-badge">● Đã lưu vị trí</span>' : ''}
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width:${stats ? Math.min(100, stats.percent).toFixed(2) : 0}%"></div>
          </div>
        </div>
      `;
      card.addEventListener('click', () => this.openCategory(cat.id));
      frag.appendChild(card);
    }

    this.el.homeCategories.innerHTML = '';
    this.el.homeCategories.appendChild(frag);
  }

  _renderDrawerCategories() {
    const report = calculateProgressReport(
      this.categories,
      storage.getLearnedMap(),
      this.loadedCounts,
      new Date()
    );
    const byId = new Map(report.perCategory.map((c) => [c.id, c]));

    const frag = document.createDocumentFragment();
    for (const cat of this.categories) {
      const stats = byId.get(cat.id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'drawer-item';
      btn.dataset.catId = cat.id;
      btn.innerHTML = `
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M4 19.5A2.5 2.5 0 016.5 17H20"></path>
          <path d="M6.5 2H20v20H6.5A2.5 2.5 0 014 19.5v-15A2.5 2.5 0 016.5 2z"></path>
        </svg>
        <span>${escapeHtml(cat.title)}</span>
        <span class="drawer-item-badge">${stats ? formatPercent(stats.percent) : '0%'}</span>
      `;
      btn.addEventListener('click', () => {
        this.closeDrawer();
        this.openCategory(cat.id);
      });
      frag.appendChild(btn);
    }

    this.el.drawerCategories.innerHTML = '';
    this.el.drawerCategories.appendChild(frag);
  }

  // ---------- View Transitions ----------

  _leaveCurrentView() {
    if (this._pendingBookmarkResolve) {
      this._resolveBookmarkDialog(null);
    } else if (this.activeView === 'category') {
      this._flushCurrentBookmark();
      this.virtualList.cancelPendingBookmark();
    }
    this._hideMinimizedBookmarkPill({ animate: false });
    this._closeCategorySearch({ clearQuery: true });
    this._setToolbarOptionsOpen(false);
    if (this.autoAlignTimer !== null) {
      clearTimeout(this.autoAlignTimer);
      this.autoAlignTimer = null;
    }
    if (this.highlightTimer !== null) {
      clearTimeout(this.highlightTimer);
      this.highlightTimer = null;
    }
    this.highlightedItemId = null;

    if (this.activeView === 'countdown') {
      this.countdownController.unmount();
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    this.autoExpandedId = null;
    this.autoActiveIndex = -1;
  }

  _showOnlyView(viewName) {
    this.el.viewHome.hidden = viewName !== 'home';
    this.el.viewCategory.hidden = viewName !== 'category';
    this.el.viewCountdown.hidden = viewName !== 'countdown';
    this.el.viewReminders.hidden = viewName !== 'reminders';
  }

  navigateHome() {
    this._leaveCurrentView();
    this.activeView = 'home';
    this.activeCategoryId = null;

    this._showOnlyView('home');
    this.el.btnBack.classList.add('is-hidden');
    this.el.topbarTitle.textContent = 'The Vault';
    this.el.topbarSubtitle.textContent = '';

    this._renderHomeCategories();
    this._updateNavHighlight();
  }

  navigateCountdown() {
    this._leaveCurrentView();
    this.activeView = 'countdown';
    this.activeCategoryId = null;

    this._showOnlyView('countdown');
    this.el.btnBack.classList.remove('is-hidden');
    this.el.topbarTitle.textContent = 'Đếm ngược';
    this.el.topbarSubtitle.textContent = 'Mốc thi & sự kiện tùy chỉnh (giờ thiết bị)';

    this.countdownController.mount();
    this._updateNavHighlight();
  }

  navigateReminders() {
    this._leaveCurrentView();
    this.activeView = 'reminders';
    this.activeCategoryId = null;

    this._showOnlyView('reminders');
    this.el.btnBack.classList.remove('is-hidden');
    this.el.topbarTitle.textContent = 'Thông báo nhắc học';
    this.el.topbarSubtitle.textContent = 'Tùy chỉnh nhắc nhở khi chưa học từ';

    this.reminderManager.mountView(this.el.remindersMount);
    this._updateNavHighlight();
  }

  // ---------- Category View, Sorting & Bookmark Restoration (YC4–YC7) ----------

  async _loadCategoryItems(category) {
    if (this.itemsCache.has(category.id)) {
      return this.itemsCache.get(category.id);
    }
    const resp = await fetch(`./data/${category.file}`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    const list = Array.isArray(data) ? data : [];
    this.itemsCache.set(category.id, list);
    this.loadedCounts[category.id] = list.length;
    storage.reconcileCategoryLearned(category.id, list);
    return list;
  }

  _sortAlphabet(items) {
    return items.slice().sort((a, b) => {
      const termA = (a.term || a.display_term || '').trim();
      const termB = (b.term || b.display_term || '').trim();
      const cmp = termA.localeCompare(termB, 'en', { sensitivity: 'base' });
      if (cmp !== 0) return cmp;
      return String(a.id).localeCompare(String(b.id));
    });
  }

  _applyIdOrder(items, idOrder) {
    const byId = new Map();
    for (let i = 0; i < items.length; i++) {
      byId.set(items[i].id, items[i]);
    }

    const ordered = [];
    const seen = new Set();
    for (let i = 0; i < idOrder.length; i++) {
      const id = idOrder[i];
      const item = byId.get(id);
      if (item && !seen.has(id)) {
        ordered.push(item);
        seen.add(id);
      }
    }

    for (let i = 0; i < items.length; i++) {
      if (!seen.has(items[i].id)) {
        ordered.push(items[i]);
      }
    }
    return ordered;
  }

  _buildOrderedItems(catId, rawItems, mode, preferredShuffleOrder = null) {
    if (mode === 'alphabet') {
      this.activeShuffleOrder = null;
      return this._sortAlphabet(rawItems);
    }

    let idOrder = null;
    if (Array.isArray(preferredShuffleOrder) && preferredShuffleOrder.length > 0) {
      idOrder = preferredShuffleOrder;
    } else {
      const savedShuffle = storage.getShuffleState(catId);
      if (savedShuffle && Array.isArray(savedShuffle.order) && savedShuffle.order.length > 0) {
        idOrder = savedShuffle.order;
      }
    }

    if (!idOrder) {
      const allIds = rawItems.map((x) => x.id);
      const prevHash = storage.getShuffleState(catId)?.hash || null;
      const { order, hash } = strongShuffleIds(allIds, prevHash);
      idOrder = order;
      storage.setShuffleState(catId, order, hash);
    }

    const ordered = this._applyIdOrder(rawItems, idOrder);
    const reconciledOrder = ordered.map((x) => x.id);
    this.activeShuffleOrder = reconciledOrder;
    storage.setShuffleState(catId, reconciledOrder, hashIdOrder(reconciledOrder));
    return ordered;
  }

  async openCategory(catId) {
    const cat = this.categoryById.get(catId);
    if (!cat) return;

    this._leaveCurrentView();
    this.activeView = 'category';
    this.activeCategoryId = catId;
    this.expandedIds.clear();
    this.autoExpandedId = null;

    this._showOnlyView('category');
    this.el.btnBack.classList.remove('is-hidden');
    this.el.topbarTitle.textContent = cat.title;
    this.el.topbarSubtitle.textContent = cat.subtitle || '';
    this._syncAutoExpandUi();
    this._updateNavHighlight();

    this.el.categoryStats.textContent = 'Đang tải dữ liệu...';
    this.virtualList.setItems([], { resetScroll: true });

    let rawItems;
    try {
      rawItems = await this._loadCategoryItems(cat);
    } catch (err) {
      console.error(`Failed to load ${cat.file}:`, err);
      this.el.categoryStats.textContent = 'Lỗi tải dữ liệu';
      this.showToast(`Không thể tải tệp ${cat.file}`);
      return;
    }

    if (this.activeView !== 'category' || this.activeCategoryId !== catId) return;

    const bookmark = storage.getBookmark(catId);
    const savedMode = storage.getCategoryMode(catId);

    let bookmarkPromptCandidate = null;
    if (bookmark && bookmark.itemId) {
      const candidateItems = this._buildOrderedItems(
        catId,
        rawItems,
        bookmark.mode,
        bookmark.shuffleOrder
      );
      const targetIdx = candidateItems.findIndex((it) => it.id === bookmark.itemId);
      if (targetIdx > 0) {
        bookmarkPromptCandidate = {
          bookmark,
          orderedItems: candidateItems,
          targetItem: candidateItems[targetIdx],
          targetIdx,
        };
      }
    }

    this.activeMode = savedMode;
    this.activeItems = this._buildOrderedItems(catId, rawItems, savedMode);
    this._syncSortUi();
    this._updateCategoryStats();
    this.virtualList.setItems(this.activeItems, { resetScroll: true });

    if (bookmarkPromptCandidate) {
      const modeText = bookmarkPromptCandidate.bookmark.mode === 'shuffle' ? 'Shuffle' : 'A–Z';
      const termPreview =
        bookmarkPromptCandidate.targetItem.display_term ||
        bookmarkPromptCandidate.targetItem.term ||
        bookmarkPromptCandidate.bookmark.itemId;

      const decision = await this._askBookmarkDialog(
        `“${termPreview}” · Chế độ ${modeText} (vị trí #${(bookmarkPromptCandidate.targetIdx + 1).toLocaleString('vi-VN')})`
      );

      if (this.activeView !== 'category' || this.activeCategoryId !== catId) return;

      if (decision === true) {
        this._jumpToBookmarkCandidate(catId, bookmarkPromptCandidate);
        return;
      }

      if (decision === false) {
        this._showMinimizedBookmarkPill(catId, bookmarkPromptCandidate);
      }
    }

    if (this.autoExpandEnabled) {
      this._activateInitialAutoExpand();
    }
  }

  _jumpToBookmarkCandidate(catId, candidate) {
    if (!candidate || this.activeView !== 'category' || this.activeCategoryId !== catId) return;
    this._hideMinimizedBookmarkPill({ animate: false });

    this.activeMode = candidate.bookmark.mode;
    storage.setCategoryMode(catId, this.activeMode);
    this.activeItems = candidate.orderedItems;
    this.activeShuffleOrder =
      this.activeMode === 'shuffle' ? this.activeItems.map((x) => x.id) : null;
    if (this.activeMode === 'shuffle' && this.activeShuffleOrder) {
      storage.setShuffleState(catId, this.activeShuffleOrder);
    }

    this.expandedIds.clear();
    this.autoExpandedId = null;
    this.autoActiveIndex = -1;
    this.autoTransitionLockUntil = performance.now() + 800;

    this._syncSortUi();
    this.virtualList.setItems(this.activeItems, { resetScroll: false });
    this.virtualList.scrollToItemId(candidate.bookmark.itemId);
    this._persistActiveBookmark(candidate.bookmark.itemId);

    if (this.autoExpandEnabled) {
      this._activateInitialAutoExpand(candidate.bookmark.itemId);
    }
  }

  _showMinimizedBookmarkPill(catId, candidate) {
    this._hideMinimizedBookmarkPill({ animate: false });
    if (!candidate || this.activeView !== 'category' || this.activeCategoryId !== catId) return;

    const DURATION_MS = 15000;
    this.minimizedBookmarkData = { catId, candidate };
    this.minimizedBookmarkDeadline = Date.now() + DURATION_MS;

    const pill = this.el.btnBookmarkMini;
    const timerEl = this.el.bookmarkMiniTimer;
    const barEl = this.el.bookmarkMiniBar;

    timerEl.textContent = '15s';
    pill.classList.remove('is-hidden', 'is-leaving');

    barEl.classList.remove('is-running');
    void barEl.offsetWidth;
    barEl.classList.add('is-running');

    this.minimizedBookmarkInterval = window.setInterval(() => {
      const remainingSec = Math.max(1, Math.ceil((this.minimizedBookmarkDeadline - Date.now()) / 1000));
      timerEl.textContent = `${remainingSec}s`;
    }, 500);

    this.minimizedBookmarkTimer = window.setTimeout(() => {
      this._hideMinimizedBookmarkPill({ animate: true });
    }, DURATION_MS);
  }

  _hideMinimizedBookmarkPill({ animate = false } = {}) {
    if (this.minimizedBookmarkTimer !== null) {
      clearTimeout(this.minimizedBookmarkTimer);
      this.minimizedBookmarkTimer = null;
    }
    if (this.minimizedBookmarkInterval !== null) {
      clearInterval(this.minimizedBookmarkInterval);
      this.minimizedBookmarkInterval = null;
    }
    this.minimizedBookmarkData = null;

    const pill = this.el.btnBookmarkMini;
    const barEl = this.el.bookmarkMiniBar;
    if (!pill || pill.classList.contains('is-hidden')) return;

    barEl.classList.remove('is-running');
    if (animate) {
      pill.classList.add('is-leaving');
      window.setTimeout(() => {
        if (!this.minimizedBookmarkData) {
          pill.classList.add('is-hidden');
          pill.classList.remove('is-leaving');
        }
      }, 220);
    } else {
      pill.classList.add('is-hidden');
      pill.classList.remove('is-leaving');
    }
  }

  _handleMinimizedBookmarkClick() {
    if (!this.minimizedBookmarkData) return;
    const { catId, candidate } = this.minimizedBookmarkData;
    this._hideMinimizedBookmarkPill({ animate: false });
    if (this.activeView === 'category' && this.activeCategoryId === catId) {
      this._jumpToBookmarkCandidate(catId, candidate);
    }
  }

  _askBookmarkDialog(previewText) {
    return new Promise((resolve) => {
      this._pendingBookmarkResolve = resolve;
      this.el.bookmarkPreview.textContent = previewText || '';
      this.el.bookmarkDialog.classList.remove('is-hidden', 'is-leaving');
      this.el.btnBookmarkYes.focus();
    });
  }

  _resolveBookmarkDialog(accepted) {
    if (!this._pendingBookmarkResolve) return;
    const resolve = this._pendingBookmarkResolve;
    this._pendingBookmarkResolve = null;

    this.el.bookmarkDialog.classList.add('is-leaving');
    window.setTimeout(() => {
      this.el.bookmarkDialog.classList.add('is-hidden');
      this.el.bookmarkDialog.classList.remove('is-leaving');
    }, 180);
    resolve(accepted);
  }

  _syncSortUi() {
    const isShuffle = this.activeMode === 'shuffle';
    this.el.btnSortAlpha.classList.toggle('is-active', !isShuffle);
    this.el.btnSortShuffle.classList.toggle('is-active', isShuffle);
    this.el.btnReshuffle.classList.toggle('is-hidden', !isShuffle);
    this._updateToolbarOptionsIndicator();
  }

  _switchSortMode(nextMode) {
    if (this.activeView !== 'category' || !this.activeCategoryId) return;
    if (this.activeMode === nextMode) return;

    const rawItems = this.itemsCache.get(this.activeCategoryId);
    if (!rawItems) return;

    this.activeMode = nextMode;
    storage.setCategoryMode(this.activeCategoryId, nextMode);
    this.expandedIds.clear();
    this.autoExpandedId = null;
    this.autoActiveIndex = -1;

    this.activeItems = this._buildOrderedItems(this.activeCategoryId, rawItems, nextMode);
    this._syncSortUi();
    this.virtualList.setItems(this.activeItems, { resetScroll: true });
    this._persistActiveBookmark(this.activeItems[0]?.id || null);

    if (this.autoExpandEnabled) {
      this._activateInitialAutoExpand();
    }
  }

  _reshuffleCurrentCategory() {
    if (this.activeView !== 'category' || !this.activeCategoryId) return;
    const rawItems = this.itemsCache.get(this.activeCategoryId);
    if (!rawItems || rawItems.length === 0) return;

    const prevHash = storage.getShuffleState(this.activeCategoryId)?.hash || null;
    const allIds = rawItems.map((x) => x.id);
    const { order, hash } = strongShuffleIds(allIds, prevHash);

    this.activeMode = 'shuffle';
    this.activeShuffleOrder = order;
    storage.setCategoryMode(this.activeCategoryId, 'shuffle');
    storage.setShuffleState(this.activeCategoryId, order, hash);

    this.expandedIds.clear();
    this.autoExpandedId = null;
    this.autoActiveIndex = -1;
    this.activeItems = this._applyIdOrder(rawItems, order);
    this._syncSortUi();
    this.virtualList.setItems(this.activeItems, { resetScroll: true });
    this._persistActiveBookmark(this.activeItems[0]?.id || null);
    this.showToast('Đã xáo trộn thứ tự mới!');

    if (this.autoExpandEnabled) {
      this._activateInitialAutoExpand();
    }
  }

  _persistActiveBookmark(itemId) {
    if (this._pendingBookmarkResolve !== null) return;
    if (this.activeView !== 'category' || !this.activeCategoryId || !itemId) return;
    storage.saveBookmark(this.activeCategoryId, {
      itemId,
      mode: this.activeMode,
      shuffleOrder: this.activeMode === 'shuffle' ? this.activeShuffleOrder : null,
    });
  }

  _flushCurrentBookmark() {
    if (this._pendingBookmarkResolve !== null) return;
    if (this.activeView !== 'category' || !this.activeCategoryId) return;
    this.virtualList.cancelPendingBookmark();
    const topId = this.virtualList.getTopVisibleItemId();
    if (topId) {
      this._persistActiveBookmark(topId);
    }
  }

  _updateCategoryStats() {
    if (!this.activeCategoryId) return;
    const total = this.activeItems.length;
    let learned = 0;
    for (let i = 0; i < total; i++) {
      if (storage.isLearned(this.activeItems[i].id)) learned++;
    }
    const pct = total > 0 ? (learned / total) * 100 : 0;
    this.el.categoryStats.textContent = `${learned.toLocaleString('vi-VN')} / ${total.toLocaleString('vi-VN')} đã học (${formatPercent(pct)})`;
  }

  // ---------- Item Card & Full Detail Rendering (YC4, YC5, B1, B3) ----------

  _createItemCard(item) {
    const isLearned = storage.isLearned(item.id);
    const isExpanded = this.expandedIds.has(item.id);
    const termTitle = item.display_term || item.term || item.id;

    const card = document.createElement('article');
    card.className = 'item-card';
    card.dataset.itemId = item.id;
    if (isLearned) card.classList.add('is-learned');
    if (isExpanded) card.classList.add('is-expanded');
    if (this.autoExpandEnabled && this.autoExpandedId === item.id) {
      card.classList.add('is-auto-focused');
    }
    if (this.highlightedItemId === item.id) {
      card.classList.add('is-search-highlight');
    }

    const header = document.createElement('div');
    header.className = 'item-card-header';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'item-toggle-btn';
    toggleBtn.setAttribute('aria-expanded', String(isExpanded));

    const miniTags = [];
    if (item.pos) miniTags.push(`<span class="item-mini-tag">${escapeHtml(item.pos)}</span>`);
    if (item.cefr) miniTags.push(`<span class="item-mini-tag">${escapeHtml(item.cefr)}</span>`);
    if (item.guideword) miniTags.push(`<span class="item-mini-tag">${escapeHtml(item.guideword)}</span>`);
    if (item.country) miniTags.push(`<span class="item-mini-tag">${escapeHtml(item.country)}</span>`);
    if (item.ipa) miniTags.push(`<span>${escapeHtml(item.ipa)}</span>`);

    toggleBtn.innerHTML = `
      <span class="item-head-text">
        <span class="item-term">${formatInlineText(termTitle)}</span>
        ${miniTags.length ? `<span class="item-subline">${miniTags.join('')}</span>` : ''}
      </span>
      <svg class="item-chevron" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polyline points="6 9 12 15 18 9"></polyline>
      </svg>
    `;

    const tickWrap = document.createElement('div');
    tickWrap.className = 'item-tick-wrap';

    const tickBtn = document.createElement('button');
    tickBtn.type = 'button';
    tickBtn.className = 'item-tick-btn';
    tickBtn.setAttribute('aria-pressed', String(isLearned));
    tickBtn.setAttribute('aria-label', isLearned ? 'Bỏ đánh dấu đã học' : 'Đánh dấu đã học');
    tickBtn.innerHTML = `
      <span class="tick-circle" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="20 6 9 17 4 12"></polyline>
        </svg>
      </span>
    `;

    tickWrap.appendChild(tickBtn);
    header.appendChild(toggleBtn);
    header.appendChild(tickWrap);
    card.appendChild(header);

    const collapse = document.createElement('div');
    collapse.className = 'item-detail-collapse';
    const inner = document.createElement('div');
    inner.className = 'item-detail-inner';
    collapse.appendChild(inner);
    card.appendChild(collapse);

    if (isExpanded) {
      this._populateDetail(inner, item);
    }

    // Manual detail toggle (harmonizes cleanly with Auto-Expand mode)
    toggleBtn.addEventListener('click', () => {
      const nowExpanded = !card.classList.contains('is-expanded');
      if (nowExpanded) {
        if (this.autoExpandEnabled) {
          this._switchAutoExpandedTo(item.id);
        } else {
          this.expandedIds.add(item.id);
          if (!inner.hasChildNodes()) {
            this._populateDetail(inner, item);
          }
          requestAnimationFrame(() => {
            card.classList.add('is-expanded');
            toggleBtn.setAttribute('aria-expanded', 'true');
          });
          this._noteStudyActivity();
        }
      } else {
        this.expandedIds.delete(item.id);
        if (this.autoExpandedId === item.id) {
          this.autoExpandedId = null;
          this.autoActiveIndex = -1;
        }
        card.classList.remove('is-expanded', 'is-auto-focused');
        toggleBtn.setAttribute('aria-expanded', 'false');
      }
    });

    // Isolated learned tick button
    tickBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const nowLearned = storage.toggleLearned(item.id, this.activeCategoryId);
      card.classList.toggle('is-learned', nowLearned);
      tickBtn.setAttribute('aria-pressed', String(nowLearned));
      tickBtn.setAttribute('aria-label', nowLearned ? 'Bỏ đánh dấu đã học' : 'Đánh dấu đã học');
      this._updateCategoryStats();
      if (nowLearned) {
        this._noteStudyActivity();
      }
    });

    return card;
  }

  _populateDetail(container, item) {
    const content = document.createElement('div');
    content.className = 'item-detail-content';

    const sections = [];

    const meaningViText = typeof item.meaning_vi === 'string' ? item.meaning_vi.trim() : '';
    if (meaningViText) {
      sections.push(`
        <div class="detail-block detail-block-vi">
          <span class="detail-label">Nghĩa tiếng Việt</span>
          <p class="detail-meaning-vi">${formatInlineText(meaningViText)}</p>
        </div>
      `);
    }

    const meaningEnText = typeof item.meaning === 'string' ? item.meaning.trim() : '';
    if (meaningEnText) {
      sections.push(`
        <div class="detail-block">
          <span class="detail-label">Định nghĩa (EN)</span>
          <p class="detail-text">${formatInlineText(meaningEnText)}</p>
        </div>
      `);
    }

    if (item.literal_vi) {
      sections.push(`
        <div class="detail-block">
          <span class="detail-label">Nghĩa đen</span>
          <p class="detail-text">${formatInlineText(item.literal_vi)}</p>
        </div>
      `);
    }

    if (item.word_order && typeof item.word_order === 'object') {
      const wo = item.word_order;
      const woExtras = [];
      if (wo.noun_example) woExtras.push(`Danh từ: <em>${escapeHtml(wo.noun_example)}</em>`);
      if (wo.pronoun_example) woExtras.push(`Đại từ: <em>${escapeHtml(wo.pronoun_example)}</em>`);
      if (typeof wo.transitive === 'boolean') {
        woExtras.push(wo.transitive ? 'Ngoại động từ (Transitive)' : 'Nội động từ (Intransitive)');
      }
      if (wo.separable && wo.separable !== true && wo.separable !== false) {
        woExtras.push(`Tách tiểu từ: ${escapeHtml(wo.separable)}`);
      }

      sections.push(`
        <div class="detail-block">
          <span class="detail-label">Trật tự từ</span>
          <div class="detail-word-order">
            ${wo.tag ? `<span class="detail-wo-tag">${escapeHtml(wo.tag)}</span>` : ''}
            ${wo.rule_vi ? `<p class="detail-text">${formatInlineText(wo.rule_vi)}</p>` : ''}
            ${woExtras.length ? `<p class="detail-text" style="font-size:0.82rem;opacity:0.9">${woExtras.join(' · ')}</p>` : ''}
          </div>
        </div>
      `);
    }

    const examples = Array.isArray(item.examples)
      ? item.examples.filter((ex) => ex && String(ex).trim())
      : item.examples
        ? [String(item.examples)]
        : [];
    if (examples.length > 0) {
      sections.push(`
        <div class="detail-block">
          <span class="detail-label">Ví dụ</span>
          <ul class="detail-examples">
            ${examples.map((ex) => `<li>${formatInlineText(ex)}</li>`).join('')}
          </ul>
        </div>
      `);
    }

    const notesText = Array.isArray(item.notes)
      ? item.notes.filter((n) => n && String(n).trim()).join(' · ')
      : typeof item.notes === 'string'
        ? item.notes.trim()
        : '';
    if (notesText) {
      const notesLabel =
        item.type === 'vocab' ? 'Ghi chú cách dùng & Collocations' : 'Ghi chú / Cách dùng';
      sections.push(`
        <div class="detail-block detail-block-notes">
          <span class="detail-label">${notesLabel}</span>
          <p class="detail-text detail-notes-text">${formatInlineText(notesText)}</p>
        </div>
      `);
    }

    const clozeText = typeof item.cloze === 'string' ? item.cloze.trim() : '';
    if (clozeText) {
      sections.push(`
        <div class="detail-block">
          <span class="detail-label">Luyện điền từ (Cloze)</span>
          <p class="detail-text">${formatInlineText(clozeText)}</p>
        </div>
      `);
    }

    if (item.origin) {
      sections.push(`
        <div class="detail-block">
          <span class="detail-label">Nguồn gốc</span>
          <p class="detail-text">${formatInlineText(item.origin)}</p>
        </div>
      `);
    }

    const metaParts = [];
    if (item.category) metaParts.push(`Chủ đề: ${escapeHtml(item.category)}`);
    if (item.level) metaParts.push(`Mức độ: ${escapeHtml(item.level)}`);
    if (Array.isArray(item.particles) && item.particles.length > 0) {
      metaParts.push(`Tiểu từ: ${item.particles.map(escapeHtml).join(', ')}`);
    }
    if (typeof item.frequency_rank === 'number') {
      metaParts.push(`Độ phổ biến: #${item.frequency_rank}`);
    }
    if (metaParts.length > 0) {
      sections.push(`
        <div class="detail-block">
          <span class="detail-label">Phân loại</span>
          <p class="detail-text">${metaParts.join(' · ')}</p>
        </div>
      `);
    }

    if (Array.isArray(item.similar) && item.similar.length > 0) {
      sections.push(`
        <div class="detail-block">
          <span class="detail-label">Tương đồng</span>
          <div class="detail-chips">
            ${item.similar.map((s) => `<span class="detail-chip">${formatInlineText(s)}</span>`).join('')}
          </div>
        </div>
      `);
    }

    if (Array.isArray(item.opposite) && item.opposite.length > 0) {
      sections.push(`
        <div class="detail-block">
          <span class="detail-label">Trái nghĩa</span>
          <div class="detail-chips">
            ${item.opposite.map((o) => `<span class="detail-chip is-opposite">${formatInlineText(o)}</span>`).join('')}
          </div>
        </div>
      `);
    }

    if (Array.isArray(item.sources) && item.sources.length > 0) {
      sections.push(`
        <div class="detail-block">
          <span class="detail-label">Nguồn dữ liệu</span>
          <p class="detail-text">${item.sources.map(escapeHtml).join(', ')}</p>
        </div>
      `);
    }

    const handledKeys = new Set([
      'id', 'type', 'term', 'display_term', 'guideword', 'pos', 'ipa', 'cefr',
      'level', 'frequency_rank', 'phave', 'particles', 'meaning', 'meaning_vi',
      'literal_vi', 'examples', 'category', 'category_en', 'category_vi',
      'country', 'word_order', 'similar', 'opposite', 'origin', 'notes', 'sources', 'cloze',
    ]);
    for (const [k, v] of Object.entries(item)) {
      if (handledKeys.has(k) || v === null || v === undefined || v === '') continue;
      if (Array.isArray(v) && v.length === 0) continue;
      const renderedVal = Array.isArray(v)
        ? v.map((x) => formatInlineText(x)).join(', ')
        : typeof v === 'object'
          ? escapeHtml(JSON.stringify(v))
          : formatInlineText(v);
      sections.push(`
        <div class="detail-block">
          <span class="detail-label">${escapeHtml(k)}</span>
          <p class="detail-text">${renderedVal}</p>
        </div>
      `);
    }

    content.innerHTML = sections.join('');

    const lookupTerm = (item.term || item.display_term || '').trim();
    const tools = document.createElement('div');
    tools.className = 'detail-tools';

    const btnSpeak = document.createElement('button');
    btnSpeak.type = 'button';
    btnSpeak.className = 'tool-btn';
    btnSpeak.innerHTML = `
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
        <path d="M15.54 8.46a5 5 0 010 7.07"></path>
        <path d="M19.07 4.93a10 10 0 010 14.14"></path>
      </svg>
      <span>Phát âm US</span>
    `;
    btnSpeak.addEventListener('click', (e) => {
      e.stopPropagation();
      speakTermUs(lookupTerm, btnSpeak, (msg) => this.showToast(msg));
    });

    const btnOxford = document.createElement('button');
    btnOxford.type = 'button';
    btnOxford.className = 'tool-btn';
    btnOxford.innerHTML = `<span>Oxford ↗</span>`;
    btnOxford.addEventListener('click', (e) => {
      e.stopPropagation();
      const url = `https://www.oxfordlearnersdictionaries.com/search/english/?q=${encodeURIComponent(lookupTerm)}`;
      openExternalUrl(url);
    });

    const btnCambridge = document.createElement('button');
    btnCambridge.type = 'button';
    btnCambridge.className = 'tool-btn';
    btnCambridge.innerHTML = `<span>Cambridge ↗</span>`;
    btnCambridge.addEventListener('click', (e) => {
      e.stopPropagation();
      const url = `https://dictionary.cambridge.org/search/direct/?datasetsearch=english&q=${encodeURIComponent(lookupTerm)}`;
      openExternalUrl(url);
    });

    tools.appendChild(btnSpeak);
    tools.appendChild(btnOxford);
    tools.appendChild(btnCambridge);
    content.appendChild(tools);

    container.innerHTML = '';
    container.appendChild(content);
  }

  // ---------- Backup Export / Import (.txt JSON, Native Filesystem + Share / Web Blob) ----------

  async _exportBackup() {
    this._flushCurrentBookmark();
    const jsonString = storage.exportBackupJson();
    const now = new Date();
    const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const filename = `the-vault-backup-${stamp}.txt`;

    const capPlugins = window.Capacitor?.Plugins;
    const Filesystem = capPlugins?.Filesystem;
    const Share = capPlugins?.Share;

    if (
      window.Capacitor?.isNativePlatform?.() &&
      Filesystem &&
      typeof Filesystem.writeFile === 'function' &&
      Share &&
      typeof Share.share === 'function'
    ) {
      try {
        const res = await Filesystem.writeFile({
          path: filename,
          data: jsonString,
          directory: 'CACHE',
          encoding: 'utf8',
        });
        await Share.share({
          title: filename,
          url: res.uri,
          dialogTitle: 'Lưu tệp sao lưu The Vault (.txt)',
        });
        this.closeDrawer();
        this.showToast(`Đã tạo tệp sao lưu: ${filename}`);
        return;
      } catch (err) {
        const msg = String(err?.message || err || '');
        if (err?.name === 'AbortError' || /cancel/i.test(msg)) {
          return;
        }
        console.warn('Capacitor Filesystem/Share backup failed, falling back to Blob download:', err);
      }
    }

    try {
      const blob = new Blob([jsonString], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.closeDrawer();
      this.showToast(`Đã xuất tệp sao lưu: ${filename}`);
    } catch {
      this.showToast('Không thể xuất tệp sao lưu trên thiết bị này.');
    }
  }

  async _importBackup(event) {
    const file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file) return;

    try {
      const rawText = await file.text();
      const cleanText = rawText.replace(/^\uFEFF/, '');
      const res = storage.importBackupJson(cleanText);
      if (!res.ok) {
        this.showToast(res.error);
        return;
      }

      for (const [catId, items] of this.itemsCache.entries()) {
        storage.reconcileCategoryLearned(catId, items);
      }

      this.autoExpandEnabled = storage.getAutoExpandOnScroll();
      this._syncAutoExpandUi();
      this.activeFontId = storage.getFontId();
      this._applyFont(this.activeFontId, { persist: false });
      await this.reminderManager.syncSchedule();

      this.closeDrawer();
      this._renderHomeCategories();
      this._renderDrawerCategories();

      if (this.activeView === 'category' && this.activeCategoryId) {
        this._updateCategoryStats();
        this.virtualList.setItems(this.activeItems, { resetScroll: false });
      } else if (this.activeView === 'countdown') {
        this.countdownController.mount();
      } else if (this.activeView === 'reminders') {
        this.reminderManager.mountView(this.el.remindersMount);
      }

      const alertSuffix = res.alertCount > 0 ? ` · ${res.alertCount} cảnh báo 24h` : '';
      this.showToast(
        `Đã nhập ${res.learnedCount.toLocaleString('vi-VN')} cụm đã học · ${res.bookmarkCount} bookmark${alertSuffix}.`
      );
    } catch {
      this.showToast('Lỗi đọc tệp sao lưu.');
    }
  }
}

// Boot on DOM ready (only in browser environment)
if (typeof document !== 'undefined') {
  const app = new TheVaultApp();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => app.init());
  } else {
    app.init();
  }
}
