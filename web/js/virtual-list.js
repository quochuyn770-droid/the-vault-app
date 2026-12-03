/**
 * High-Performance Variable-Height Responsive Virtual List (YC4, YC6, YC9, YC11, B1, B4, B9)
 * - Renders only visible rows + small overscan (handles 17,000+ items at 60 fps).
 * - Adapts seamlessly between 1 column (phone) and 2–3 columns (tablet/landscape).
 * - Preserves top visible item across orientation changes and resizes.
 * - Dynamically measures variable row heights via ResizeObserver as cards expand/collapse,
 *   anchoring scrollTop smoothly whenever rows above the viewport top expand/collapse.
 * - Supports instantaneous jump to any bookmarked item ID without scroll animation.
 * - Exposes onScrollFrame hook for smooth 60 fps scroll-driven Auto-Expand tracking.
 */

const ESTIMATED_ROW_HEIGHT = 76; // 64px card + 12px row padding/gap
const OVERSCAN_ROWS = 5;
const BOOKMARK_DEBOUNCE_MS = 380;
const MOUNT_PAD_TOP = 14;

export class VirtualList {
  constructor({ scrollerEl, mountEl, renderItem, onTopItemChange, onScrollFrame }) {
    this.scrollerEl = scrollerEl;
    this.mountEl = mountEl;
    this.renderItem = renderItem;
    this.onTopItemChange = onTopItemChange;
    this.onScrollFrame = onScrollFrame;

    this.items = [];
    this.idToIndex = new Map();
    this.cols = 1;
    this.forceSingleColumn = false;
    this.rowCount = 0;
    this.rowHeights = new Float64Array(0);
    this.rowOffsets = new Float64Array(1);
    this.measuredRows = new Uint8Array(0);

    this.mountedRows = new Map(); // rowIndex -> HTMLElement
    this.rafId = null;
    this.bookmarkTimerId = null;
    this.lastWidth = 0;
    this.lastScrollTop = 0;
    this.suppressBookmarkUntil = 0;
    this.suppressScrollHookUntil = 0;
    this.ignoredAnchorRow = -1;
    this.ignoredAnchorUntil = 0;

    this.spacerEl = document.createElement('div');
    this.spacerEl.className = 'vl-spacer';
    this.mountEl.innerHTML = '';
    this.mountEl.appendChild(this.spacerEl);

    this._onScroll = this._handleScroll.bind(this);
    this.scrollerEl.addEventListener('scroll', this._onScroll, { passive: true });

    // Observe row height changes when cards expand/collapse or wrap text
    this.rowResizeObserver = new ResizeObserver((entries) => {
      this._handleRowResizes(entries);
    });

    // Observe viewport resize / device orientation change
    this.viewportResizeObserver = new ResizeObserver(() => {
      this._handleViewportResize();
    });
    this.viewportResizeObserver.observe(this.scrollerEl);
  }

  _computeColumns(width) {
    if (this.forceSingleColumn) return 1;
    if (width >= 1080) return 3;
    if (width >= 680) return 2;
    return 1;
  }

  setForceSingleColumn(enabled, { anchorItemId = null } = {}) {
    const nextFlag = Boolean(enabled);
    if (this.forceSingleColumn === nextFlag) return;
    this.forceSingleColumn = nextFlag;

    const width = this.scrollerEl.clientWidth || window.innerWidth;
    const newCols = this._computeColumns(width);
    const preserveId = anchorItemId || this.getTopVisibleItemId();

    if (newCols !== this.cols) {
      this.cols = newCols;
      this.mountEl.style.setProperty('--vl-cols', String(this.cols));
      this._resetRowMetrics();
      this._clearMountedRows();
      if (preserveId && this.idToIndex.has(preserveId)) {
        this.scrollToItemId(preserveId);
      } else {
        this._renderVisible();
      }
    }
  }

  ignoreAnchorForItem(itemId, durationMs = 450) {
    const idx = this.idToIndex.get(itemId);
    if (idx === undefined) {
      this.ignoredAnchorRow = -1;
      this.ignoredAnchorUntil = 0;
      return;
    }
    this.ignoredAnchorRow = Math.floor(idx / this.cols);
    this.ignoredAnchorUntil = performance.now() + durationMs;
  }

  suppressScrollHook(durationMs = 450) {
    const until = performance.now() + durationMs;
    if (until > this.suppressScrollHookUntil) {
      this.suppressScrollHookUntil = until;
    }
  }

  getTopVisibleIndex() {
    if (this.items.length === 0) return -1;
    const scrollTop = Math.max(0, this.scrollerEl.scrollTop);
    const adjustedY = Math.max(0, scrollTop - MOUNT_PAD_TOP + 12);
    const row = this._findRowAtY(adjustedY);
    return Math.min(this.items.length - 1, row * this.cols);
  }

  setItems(items, { resetScroll = true } = {}) {
    this.items = items || [];
    this.idToIndex.clear();
    for (let i = 0; i < this.items.length; i++) {
      this.idToIndex.set(this.items[i].id, i);
    }

    const width = this.scrollerEl.clientWidth || window.innerWidth;
    this.lastWidth = width;
    this.cols = this._computeColumns(width);
    this.mountEl.style.setProperty('--vl-cols', String(this.cols));

    this._resetRowMetrics();
    this._clearMountedRows();

    if (resetScroll) {
      this.scrollerEl.scrollTop = 0;
      this.lastScrollTop = 0;
    }

    this._renderVisible();
  }

  _resetRowMetrics() {
    this.rowCount = this.items.length > 0 ? Math.ceil(this.items.length / this.cols) : 0;
    this.rowHeights = new Float64Array(this.rowCount);
    this.rowOffsets = new Float64Array(this.rowCount + 1);
    this.measuredRows = new Uint8Array(this.rowCount);

    let y = 0;
    for (let r = 0; r < this.rowCount; r++) {
      this.rowHeights[r] = ESTIMATED_ROW_HEIGHT;
      this.rowOffsets[r] = y;
      y += ESTIMATED_ROW_HEIGHT;
    }
    this.rowOffsets[this.rowCount] = y;
    this.spacerEl.style.height = `${y}px`;
  }

  _rebuildOffsetsFrom(startRow) {
    let y = this.rowOffsets[startRow];
    for (let r = startRow; r < this.rowCount; r++) {
      this.rowOffsets[r] = y;
      y += this.rowHeights[r];
    }
    this.rowOffsets[this.rowCount] = y;
    this.spacerEl.style.height = `${y}px`;
  }

  _findRowAtY(y) {
    if (this.rowCount === 0) return 0;
    if (y <= 0) return 0;
    if (y >= this.rowOffsets[this.rowCount]) return this.rowCount - 1;

    let lo = 0;
    let hi = this.rowCount - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const top = this.rowOffsets[mid];
      const bottom = this.rowOffsets[mid + 1];
      if (y < top) {
        hi = mid - 1;
      } else if (y >= bottom) {
        lo = mid + 1;
      } else {
        return mid;
      }
    }
    return Math.max(0, Math.min(this.rowCount - 1, lo));
  }

  getIndexById(itemId) {
    const idx = this.idToIndex.get(itemId);
    return idx === undefined ? -1 : idx;
  }

  /**
   * Returns the ID of the item currently at the top of the visible viewport.
   */
  getTopVisibleItemId() {
    if (this.items.length === 0) return null;
    const scrollTop = Math.max(0, this.scrollerEl.scrollTop);
    const adjustedY = Math.max(0, scrollTop - MOUNT_PAD_TOP + 12);
    const row = this._findRowAtY(adjustedY);
    const idx = Math.min(this.items.length - 1, row * this.cols);
    return this.items[idx] ? this.items[idx].id : null;
  }

  /**
   * Instantaneous jump (no scroll animation) to a specific item ID (YC6, B4).
   */
  scrollToItemId(itemId) {
    const idx = this.idToIndex.get(itemId);
    if (idx === undefined) return false;

    const targetRow = Math.floor(idx / this.cols);
    const targetY = targetRow === 0 ? 0 : this.rowOffsets[targetRow] + MOUNT_PAD_TOP;

    const now = performance.now();
    this.suppressBookmarkUntil = now + 260;
    this.suppressScrollHookUntil = now + 260;
    this.scrollerEl.scrollTop = targetY;
    this.lastScrollTop = targetY;
    this._renderVisible();
    return true;
  }

  /**
   * Fetch a mounted card DOM node by item ID in O(1) time.
   */
  getCardElement(itemId) {
    const idx = this.idToIndex.get(itemId);
    if (idx === undefined) return null;
    const row = Math.floor(idx / this.cols);
    const rowEl = this.mountedRows.get(row);
    if (!rowEl) return null;
    return rowEl.querySelector(`[data-item-id="${CSS.escape(itemId)}"]`);
  }

  /**
   * Returns all currently mounted card DOM elements sorted by item index.
   */
  getMountedCards() {
    const rows = Array.from(this.mountedRows.keys()).sort((a, b) => a - b);
    const cards = [];
    for (let i = 0; i < rows.length; i++) {
      const rowEl = this.mountedRows.get(rows[i]);
      if (!rowEl) continue;
      for (let j = 0; j < rowEl.children.length; j++) {
        cards.push(rowEl.children[j]);
      }
    }
    return cards;
  }

  _clearMountedRows() {
    for (const el of this.mountedRows.values()) {
      this.rowResizeObserver.unobserve(el);
      el.remove();
    }
    this.mountedRows.clear();
  }

  _handleScroll() {
    if (this.rafId === null) {
      this.rafId = window.requestAnimationFrame(() => {
        this.rafId = null;
        const currentScrollTop = this.scrollerEl.scrollTop;
        const deltaY = currentScrollTop - this.lastScrollTop;
        this.lastScrollTop = currentScrollTop;

        this._renderVisible();

        if (
          typeof this.onScrollFrame === 'function' &&
          deltaY !== 0 &&
          performance.now() >= this.suppressScrollHookUntil
        ) {
          this.onScrollFrame({
            scrollTop: currentScrollTop,
            deltaY,
            clientHeight: this.scrollerEl.clientHeight,
            scrollHeight: this.scrollerEl.scrollHeight,
          });
        }
      });
    }

    if (typeof this.onTopItemChange === 'function' && performance.now() >= this.suppressBookmarkUntil) {
      if (this.bookmarkTimerId !== null) {
        clearTimeout(this.bookmarkTimerId);
      }
      this.bookmarkTimerId = window.setTimeout(() => {
        this.bookmarkTimerId = null;
        const topId = this.getTopVisibleItemId();
        if (topId) this.onTopItemChange(topId);
      }, BOOKMARK_DEBOUNCE_MS);
    }
  }

  _handleViewportResize() {
    const width = this.scrollerEl.clientWidth;
    if (!width || Math.abs(width - this.lastWidth) < 2) return;
    this.lastWidth = width;

    const newCols = this._computeColumns(width);
    const anchorItemId = this.getTopVisibleItemId();

    if (newCols !== this.cols) {
      this.cols = newCols;
      this.mountEl.style.setProperty('--vl-cols', String(this.cols));
      this._resetRowMetrics();
      this._clearMountedRows();
      if (anchorItemId) {
        this.scrollToItemId(anchorItemId);
      } else {
        this._renderVisible();
      }
    } else {
      this._renderVisible();
    }
  }

  _handleRowResizes(entries) {
    if (this.rowCount === 0) return;

    const scrollTop = this.scrollerEl.scrollTop;
    let minChangedRow = this.rowCount;
    let aboveViewportDelta = 0;

    for (let i = 0; i < entries.length; i++) {
      const el = entries[i].target;
      const row = Number(el.dataset.vlRow);
      if (!Number.isInteger(row) || row < 0 || row >= this.rowCount) continue;

      const measured = Math.ceil(el.offsetHeight);
      if (measured <= 0) continue;

      const prev = this.rowHeights[row];
      if (Math.abs(measured - prev) >= 1) {
        const delta = measured - prev;
        const rowTopInScroller = this.rowOffsets[row] + MOUNT_PAD_TOP;
        this.rowHeights[row] = measured;
        this.measuredRows[row] = 1;
        if (row < minChangedRow) minChangedRow = row;

        // Anchor viewport smoothly whenever a row whose top is already above viewport
        // changes height (prevents jumping when an outgoing auto-expanded card collapses),
        // except when that row is the actively expanding auto-focus card itself.
        const isIgnoredAnchor =
          row === this.ignoredAnchorRow && performance.now() < this.ignoredAnchorUntil;
        if (rowTopInScroller < scrollTop - 4 && !isIgnoredAnchor) {
          aboveViewportDelta += delta;
        }
      }
    }

    if (minChangedRow < this.rowCount) {
      this._rebuildOffsetsFrom(minChangedRow);

      if (aboveViewportDelta !== 0 && scrollTop > 0) {
        const nextTop = Math.max(0, scrollTop + aboveViewportDelta);
        const now = performance.now();
        this.suppressBookmarkUntil = now + 120;
        this.suppressScrollHookUntil = now + 40;
        this.scrollerEl.scrollTop = nextTop;
        this.lastScrollTop = nextTop;
      }

      for (const [r, el] of this.mountedRows.entries()) {
        if (r >= minChangedRow) {
          el.style.transform = `translate3d(0, ${this.rowOffsets[r]}px, 0)`;
        }
      }
    }
  }

  _renderVisible() {
    if (this.rowCount === 0) {
      this._clearMountedRows();
      this.spacerEl.style.height = '0px';
      return;
    }

    const scrollTop = this.scrollerEl.scrollTop;
    const viewHeight = this.scrollerEl.clientHeight || window.innerHeight;
    const firstVisible = this._findRowAtY(Math.max(0, scrollTop - MOUNT_PAD_TOP));
    const lastVisible = this._findRowAtY(scrollTop + viewHeight);

    const startRow = Math.max(0, firstVisible - OVERSCAN_ROWS);
    const endRow = Math.min(this.rowCount - 1, lastVisible + OVERSCAN_ROWS);

    for (const [r, el] of this.mountedRows.entries()) {
      if (r < startRow || r > endRow) {
        this.rowResizeObserver.unobserve(el);
        el.remove();
        this.mountedRows.delete(r);
      }
    }

    const fragment = document.createDocumentFragment();
    const newlyMounted = [];

    for (let r = startRow; r <= endRow; r++) {
      const existing = this.mountedRows.get(r);
      if (existing) {
        existing.style.transform = `translate3d(0, ${this.rowOffsets[r]}px, 0)`;
        continue;
      }

      const rowEl = document.createElement('div');
      rowEl.className = 'vl-row';
      rowEl.dataset.vlRow = String(r);
      rowEl.style.transform = `translate3d(0, ${this.rowOffsets[r]}px, 0)`;

      const startIdx = r * this.cols;
      const endIdx = Math.min(this.items.length, startIdx + this.cols);
      for (let i = startIdx; i < endIdx; i++) {
        rowEl.appendChild(this.renderItem(this.items[i], i));
      }

      this.mountedRows.set(r, rowEl);
      fragment.appendChild(rowEl);
      newlyMounted.push({ r, rowEl });
    }

    if (newlyMounted.length > 0) {
      this.spacerEl.appendChild(fragment);
      for (let i = 0; i < newlyMounted.length; i++) {
        this.rowResizeObserver.observe(newlyMounted[i].rowEl);
      }
    }
  }

  cancelPendingBookmark() {
    if (this.bookmarkTimerId !== null) {
      clearTimeout(this.bookmarkTimerId);
      this.bookmarkTimerId = null;
    }
  }

  destroy() {
    this.cancelPendingBookmark();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.scrollerEl.removeEventListener('scroll', this._onScroll);
    this.rowResizeObserver.disconnect();
    this.viewportResizeObserver.disconnect();
    this._clearMountedRows();
  }
}
