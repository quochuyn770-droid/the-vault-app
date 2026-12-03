/**
 * Important Exam Milestones & Custom Events Countdown (YC10, B8 + Custom Add/Delete)
 * - Built-in editable milestone array covering all 8 tentative 2027 dates verbatim from YC10.
 * - Supports adding custom single-day or date-range countdown events.
 * - Supports deleting ANY countdown event (both built-in and custom) with restore option.
 * - Strictly uses device local system clock (start 00:00:00, end 23:59:59).
 * - ZERO background execution: setInterval is started ONLY when the Countdown screen
 *   is mounted and visible, and cleared immediately on unmount, visibility hidden, or pagehide.
 */

import { storage } from './storage.js';

export const EXAM_SCHEDULE_GROUPS = [
  {
    id: 'dgnl-2027',
    title: 'LỊCH THI ĐÁNH GIÁ NĂNG LỰC ĐHQG TP.HCM 2027 (DỰ KIẾN)',
    milestones: [
      {
        id: 'dgnl_reg_1',
        title: '1. Thí sinh đăng ký dự thi — Đợt 1',
        dateLabel: '22/1/2027 - 12/2/2027',
        start: [2027, 1, 22],
        end: [2027, 2, 12],
      },
      {
        id: 'dgnl_reg_2',
        title: '1. Thí sinh đăng ký dự thi — Đợt 2',
        dateLabel: '12/4/2027 - 22/4/2027',
        start: [2027, 4, 12],
        end: [2027, 4, 22],
      },
      {
        id: 'dgnl_exam_1',
        title: '2. Ngày tổ chức thi — Đợt 1',
        dateLabel: '28/3/2027',
        start: [2027, 3, 28],
        end: null,
      },
      {
        id: 'dgnl_exam_2',
        title: '2. Ngày tổ chức thi — Đợt 2',
        dateLabel: '23/5/2027',
        start: [2027, 5, 23],
        end: null,
      },
      {
        id: 'dgnl_res_1',
        title: '3. Thông báo kết quả — Đợt 1',
        dateLabel: '10/4/2027',
        start: [2027, 4, 10],
        end: null,
      },
      {
        id: 'dgnl_res_2',
        title: '3. Thông báo kết quả — Đợt 2',
        dateLabel: '5/6/2027',
        start: [2027, 6, 5],
        end: null,
      },
    ],
  },
  {
    id: 'thpt-2027',
    title: 'LỊCH THI TỐT NGHIỆP THPT 2027 (DỰ KIẾN)',
    milestones: [
      {
        id: 'thpt_proc',
        title: '1. Ngày làm thủ tục dự thi',
        dateLabel: '10/6/2027',
        start: [2027, 6, 10],
        end: null,
      },
      {
        id: 'thpt_exam',
        title: '2. Ngày thi chính thức',
        dateLabel: '11/6/2027 - 12/6/2027',
        start: [2027, 6, 11],
        end: [2027, 6, 12],
      },
    ],
  },
];

function splitDuration(ms) {
  const safe = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(safe / 86400);
  const hours = Math.floor((safe % 86400) / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return { days, hours, minutes, seconds };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatYmdVi([y, m, d]) {
  return `${d}/${m}/${y}`;
}

function parseDateInput(value) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y, m, d] = value.split('-').map(Number);
  return [y, m, d];
}

function ymdToLocalStartMs([y, m, d]) {
  return new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
}

/**
 * Evaluate a milestone strictly in device local time (B8).
 */
export function evaluateMilestone(milestone, now = new Date()) {
  const [sy, sm, sd] = milestone.start;
  const isRange = Array.isArray(milestone.end);
  const [ey, em, ed] = isRange ? milestone.end : milestone.start;

  const startMs = new Date(sy, sm - 1, sd, 0, 0, 0, 0).getTime();
  const endMs = new Date(ey, em - 1, ed, 23, 59, 59, 999).getTime();
  const nowMs = now.getTime();

  if (nowMs < startMs) {
    return {
      status: 'upcoming',
      isRange,
      diffMs: startMs - nowMs,
      parts: splitDuration(startMs - nowMs),
    };
  }

  if (nowMs <= endMs) {
    if (isRange) {
      return {
        status: 'ongoing',
        isRange: true,
        diffMs: endMs - nowMs,
        parts: splitDuration(endMs - nowMs),
      };
    }
    return {
      status: 'today',
      isRange: false,
      diffMs: endMs - nowMs,
      parts: splitDuration(endMs - nowMs),
    };
  }

  return {
    status: 'passed',
    isRange,
    diffMs: 0,
    parts: null,
  };
}

/**
 * Build the active countdown groups (custom events + non-deleted built-in groups).
 */
export function getActiveCountdownGroups() {
  const deleted = storage.getDeletedCountdownIds();
  const custom = storage.getCustomCountdownEvents();
  const groups = [];

  if (custom.length > 0) {
    groups.push({
      id: 'custom-events',
      title: 'SỰ KIỆN TÙY CHỈNH',
      milestones: custom,
    });
  }

  for (const g of EXAM_SCHEDULE_GROUPS) {
    const visible = g.milestones.filter((m) => !deleted.has(m.id));
    if (visible.length > 0) {
      groups.push({
        id: g.id,
        title: g.title,
        milestones: visible,
      });
    }
  }

  return groups;
}

/**
 * Find the single nearest upcoming milestone ID across all active groups.
 */
export function findNearestUpcomingId(now = new Date(), groups = null) {
  const activeGroups = groups || getActiveCountdownGroups();
  let nearestId = null;
  let smallestDiff = Infinity;

  for (const group of activeGroups) {
    for (const m of group.milestones) {
      const res = evaluateMilestone(m, now);
      if (res.status === 'upcoming' && res.diffMs < smallestDiff) {
        smallestDiff = res.diffMs;
        nearestId = m.id;
      }
    }
  }
  return nearestId;
}

export class CountdownViewController {
  constructor(mountEl, { onNotify } = {}) {
    this.mountEl = mountEl;
    this.onNotify = typeof onNotify === 'function' ? onNotify : () => {};
    this.timerId = null;
    this.isMounted = false;
    this.isCreatorExpanded = false;
    this.cardRefs = new Map();
    this.activeGroups = [];

    this._onVisibility = this._handleVisibility.bind(this);
    this._onPageHide = this._stopTimer.bind(this);
  }

  mount() {
    this.unmount();
    this.isMounted = true;
    this.isCreatorExpanded = false;
    this._buildDom();
    this.tick();

    document.addEventListener('visibilitychange', this._onVisibility);
    window.addEventListener('pagehide', this._onPageHide);
    this._startTimer();
  }

  unmount() {
    this._stopTimer();
    this.isMounted = false;
    document.removeEventListener('visibilitychange', this._onVisibility);
    window.removeEventListener('pagehide', this._onPageHide);
    this.cardRefs.clear();
    if (this.mountEl) {
      this.mountEl.innerHTML = '';
    }
  }

  _startTimer() {
    this._stopTimer();
    if (!this.isMounted || document.hidden) return;
    this.timerId = window.setInterval(() => {
      if (!this.isMounted || document.hidden) {
        this._stopTimer();
        return;
      }
      this.tick();
    }, 1000);
  }

  _stopTimer() {
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  _handleVisibility() {
    if (!this.isMounted) return;
    if (document.hidden) {
      this._stopTimer();
    } else {
      this.tick();
      this._startTimer();
    }
  }

  _buildCustomCreator() {
    const box = document.createElement('section');
    box.className = `cd-creator-card${this.isCreatorExpanded ? ' is-open' : ''}`;

    const headerRow = document.createElement('div');
    headerRow.className = 'cd-creator-head';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'cd-creator-toggle';
    toggleBtn.setAttribute('aria-expanded', String(this.isCreatorExpanded));
    toggleBtn.innerHTML = `
      <span class="cd-creator-toggle-text">
        <span class="eyebrow-tag">TÙY CHỈNH SỰ KIỆN</span>
        <span class="cd-creator-title">Thêm sự kiện đếm ngược</span>
      </span>
      <svg class="cd-creator-chevron" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polyline points="6 9 12 15 18 9"></polyline>
      </svg>
    `;
    headerRow.appendChild(toggleBtn);

    const deletedCount = storage.getDeletedCountdownIds().size;
    if (deletedCount > 0) {
      const restoreBtn = document.createElement('button');
      restoreBtn.type = 'button';
      restoreBtn.className = 'pill-btn cd-restore-btn';
      restoreBtn.textContent = `Khôi phục ${deletedCount} mốc mặc định`;
      restoreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        storage.restoreDefaultCountdownEvents();
        this._buildDom();
        this.tick();
        this.onNotify('Đã khôi phục toàn bộ mốc thi mặc định.');
      });
      headerRow.appendChild(restoreBtn);
    }

    const collapseWrap = document.createElement('div');
    collapseWrap.className = 'cd-creator-collapse';
    collapseWrap.setAttribute('aria-hidden', String(!this.isCreatorExpanded));

    const collapseInner = document.createElement('div');
    collapseInner.className = 'cd-creator-collapse-inner';

    const form = document.createElement('form');
    form.className = 'cd-form';
    form.innerHTML = `
      <label class="field-group field-span-2">
        <span class="field-label">Tên sự kiện</span>
        <input type="text" id="cd-input-title" class="vault-input" placeholder="Ví dụ: Thi thử IELTS, Nộp hồ sơ..." maxlength="120" required>
      </label>
      <label class="field-group">
        <span class="field-label">Ngày bắt đầu</span>
        <input type="date" id="cd-input-start" class="vault-input" required>
      </label>
      <label class="field-group">
        <span class="field-label">Ngày kết thúc (tùy chọn)</span>
        <input type="date" id="cd-input-end" class="vault-input">
      </label>
      <div class="cd-form-actions field-span-2">
        <button type="submit" class="btn-primary">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" style="margin-right:6px">
            <line x1="12" y1="5" x2="12" y2="19"></line>
            <line x1="5" y1="12" x2="19" y2="12"></line>
          </svg>
          Thêm sự kiện
        </button>
      </div>
    `;

    toggleBtn.addEventListener('click', () => {
      this.isCreatorExpanded = !this.isCreatorExpanded;
      box.classList.toggle('is-open', this.isCreatorExpanded);
      toggleBtn.setAttribute('aria-expanded', String(this.isCreatorExpanded));
      collapseWrap.setAttribute('aria-hidden', String(!this.isCreatorExpanded));
    });

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const titleInput = form.querySelector('#cd-input-title');
      const startInput = form.querySelector('#cd-input-start');
      const endInput = form.querySelector('#cd-input-end');

      const title = titleInput.value.trim();
      const start = parseDateInput(startInput.value);
      const endRaw = parseDateInput(endInput.value);

      if (!title || !start) {
        this.onNotify('Vui lòng nhập tên sự kiện và ngày bắt đầu.');
        return;
      }

      let end = null;
      if (endRaw) {
        const startMs = ymdToLocalStartMs(start);
        const endMs = ymdToLocalStartMs(endRaw);
        if (endMs < startMs) {
          this.onNotify('Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu.');
          return;
        }
        if (endMs > startMs) {
          end = endRaw;
        }
      }

      const dateLabel = end
        ? `${formatYmdVi(start)} - ${formatYmdVi(end)}`
        : formatYmdVi(start);

      const newEvent = {
        id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        title,
        dateLabel,
        start,
        end,
        isCustom: true,
      };

      storage.addCustomCountdownEvent(newEvent);
      this._buildDom();
      this.tick();
      this.onNotify(`Đã thêm sự kiện “${title}”.`);
    });

    collapseInner.appendChild(form);
    collapseWrap.appendChild(collapseInner);
    box.appendChild(headerRow);
    box.appendChild(collapseWrap);
    return box;
  }

  _buildDom() {
    this.mountEl.innerHTML = '';
    this.cardRefs.clear();
    this.activeGroups = getActiveCountdownGroups();

    const fragment = document.createDocumentFragment();
    fragment.appendChild(this._buildCustomCreator());

    if (this.activeGroups.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'status-box';
      empty.textContent = 'Chưa có sự kiện đếm ngược nào. Hãy thêm sự kiện mới ở khung phía trên hoặc khôi phục mốc mặc định.';
      fragment.appendChild(empty);
      this.mountEl.appendChild(fragment);
      return;
    }

    for (const group of this.activeGroups) {
      const section = document.createElement('section');
      section.className = 'cd-group';

      const heading = document.createElement('h2');
      heading.className = 'cd-group-title';
      heading.textContent = group.title;
      section.appendChild(heading);

      const grid = document.createElement('div');
      grid.className = 'cd-grid';

      for (const m of group.milestones) {
        const card = document.createElement('article');
        card.className = 'cd-card';

        const head = document.createElement('div');
        head.className = 'cd-card-head';

        const info = document.createElement('div');
        info.className = 'cd-head-info';

        const title = document.createElement('h3');
        title.className = 'cd-title';
        title.textContent = m.title;

        const dateP = document.createElement('p');
        dateP.className = 'cd-date-text';
        dateP.textContent = m.dateLabel || formatYmdVi(m.start);

        info.appendChild(title);
        info.appendChild(dateP);

        const headRight = document.createElement('div');
        headRight.className = 'cd-head-right';

        const pill = document.createElement('span');
        pill.className = 'cd-pill is-hidden';

        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.className = 'cd-delete-btn';
        deleteBtn.setAttribute('aria-label', `Xoá sự kiện ${m.title}`);
        deleteBtn.title = 'Xoá sự kiện này';
        deleteBtn.innerHTML = `
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="3 6 5 6 21 6"></polyline>
            <path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"></path>
            <path d="M10 11v6"></path>
            <path d="M14 11v6"></path>
            <path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2"></path>
          </svg>
        `;
        deleteBtn.addEventListener('click', () => {
          storage.deleteCountdownEvent(m.id);
          this._buildDom();
          this.tick();
          this.onNotify(`Đã xoá sự kiện “${m.title}”.`);
        });

        headRight.appendChild(pill);
        headRight.appendChild(deleteBtn);

        head.appendChild(info);
        head.appendChild(headRight);
        card.appendChild(head);

        const caption = document.createElement('div');
        caption.className = 'cd-sub-caption is-hidden';
        card.appendChild(caption);

        const digits = document.createElement('div');
        digits.className = 'cd-digits';

        const units = ['Ngày', 'Giờ', 'Phút', 'Giây'];
        const numEls = [];
        for (const label of units) {
          const box = document.createElement('div');
          box.className = 'cd-unit';

          const num = document.createElement('span');
          num.className = 'cd-num';
          num.textContent = '00';

          const lbl = document.createElement('span');
          lbl.className = 'cd-lbl';
          lbl.textContent = label;

          box.appendChild(num);
          box.appendChild(lbl);
          digits.appendChild(box);
          numEls.push(num);
        }
        card.appendChild(digits);

        const banner = document.createElement('div');
        banner.className = 'cd-status-banner is-hidden';
        card.appendChild(banner);

        grid.appendChild(card);

        this.cardRefs.set(m.id, {
          milestone: m,
          card,
          pill,
          caption,
          digits,
          numEls,
          banner,
        });
      }

      section.appendChild(grid);
      fragment.appendChild(section);
    }

    this.mountEl.appendChild(fragment);
  }

  tick() {
    if (!this.isMounted) return;
    const now = new Date();
    const nearestId = findNearestUpcomingId(now, this.activeGroups);

    for (const [id, ref] of this.cardRefs.entries()) {
      const res = evaluateMilestone(ref.milestone, now);
      const isNearest = id === nearestId;

      ref.card.classList.toggle('is-nearest', isNearest);
      ref.card.classList.toggle('is-passed', res.status === 'passed');

      ref.pill.className = 'cd-pill';
      ref.caption.classList.add('is-hidden');
      ref.banner.classList.add('is-hidden');
      ref.digits.classList.remove('is-hidden');

      if (res.status === 'upcoming') {
        if (isNearest) {
          ref.pill.textContent = 'Sắp tới gần nhất';
          ref.pill.classList.add('is-nearest');
        } else {
          ref.pill.classList.add('is-hidden');
        }
        ref.numEls[0].textContent = String(res.parts.days);
        ref.numEls[1].textContent = pad2(res.parts.hours);
        ref.numEls[2].textContent = pad2(res.parts.minutes);
        ref.numEls[3].textContent = pad2(res.parts.seconds);
      } else if (res.status === 'ongoing') {
        ref.pill.textContent = 'Đang diễn ra';
        ref.pill.classList.add('is-ongoing');
        ref.caption.textContent = 'Thời gian còn lại tới khi kết thúc:';
        ref.caption.classList.remove('is-hidden');
        ref.numEls[0].textContent = String(res.parts.days);
        ref.numEls[1].textContent = pad2(res.parts.hours);
        ref.numEls[2].textContent = pad2(res.parts.minutes);
        ref.numEls[3].textContent = pad2(res.parts.seconds);
      } else if (res.status === 'today') {
        ref.pill.textContent = 'Hôm nay';
        ref.pill.classList.add('is-today');
        ref.digits.classList.add('is-hidden');
        ref.banner.textContent = 'Hôm nay';
        ref.banner.classList.remove('is-hidden');
      } else {
        ref.pill.textContent = 'Đã qua';
        ref.pill.classList.add('is-passed');
        ref.digits.classList.add('is-hidden');
        ref.banner.textContent = 'Đã qua';
        ref.banner.classList.remove('is-hidden');
      }
    }
  }
}
