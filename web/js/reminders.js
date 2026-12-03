/**
 * Custom Study Inactivity Push Reminder Manager
 * - Triggers a customizable reminder notification when the user has not opened
 *   and studied in the app for longer than the configured threshold (default 24h).
 * - Customizable: title, message body, inactivity threshold (hours), trigger timing
 *   mode (exact after threshold vs custom clock time), send time (HH:MM), and repeat
 *   cycle (once, daily, every N days, every N hours, or selected weekdays).
 * - Native Android APK: schedules genuine OS notifications via @capacitor/local-notifications
 *   and resets the upcoming schedule every time the user studies.
 * - Web / Chrome PWA: uses Web Notification API for overdue check on open, foreground
 *   reminder timer while visible, and instant test notifications.
 */

import { storage } from './storage.js';

const REMINDER_BASE_ID = 9100;
const MAX_SCHEDULED_OCCURRENCES = 7;
const REMINDER_CHANNEL_ID = 'the_vault_study_reminders';
const MS_PER_HOUR = 3600000;

const WEEKDAY_LABELS = [
  { day: 1, label: 'T2' },
  { day: 2, label: 'T3' },
  { day: 3, label: 'T4' },
  { day: 4, label: 'T5' },
  { day: 5, label: 'T6' },
  { day: 6, label: 'T7' },
  { day: 0, label: 'CN' },
];

function parseSendTime(hhmm) {
  const [h, m] = (hhmm || '20:00').split(':').map(Number);
  return {
    hour: Number.isFinite(h) ? Math.max(0, Math.min(23, h)) : 20,
    minute: Number.isFinite(m) ? Math.max(0, Math.min(59, m)) : 0,
  };
}

function formatDateTimeVi(date) {
  if (!date || !(date instanceof Date) || Number.isNaN(date.getTime())) return '—';
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${min} · ${dd}/${mm}/${yyyy}`;
}

function formatDateTimeWithSecVi(date) {
  if (!date || !(date instanceof Date) || Number.isNaN(date.getTime())) return '—';
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  const sec = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${min}:${sec} · ${dd}/${mm}/${yyyy}`;
}

function formatElapsedHoursVi(hours) {
  const safe = Math.max(1, Math.floor(Number(hours) || 24));
  if (safe >= 48) {
    const days = Math.floor(safe / 24);
    const remH = safe % 24;
    return remH > 0 ? `${days} ngày ${remH} giờ` : `${days} ngày`;
  }
  return `${safe} giờ`;
}

/**
 * Pure scheduler function: computes the next N fire timestamps (Date[]) in local time
 * based on user config and last study activity timestamp.
 */
export function computeUpcomingReminderDates(config, now = new Date(), count = MAX_SCHEDULED_OCCURRENCES) {
  if (!config || !config.enabled) return [];

  const nowMs = now.getTime();
  const anchorMs = config.lastStudyAt && config.lastStudyAt > 0 ? config.lastStudyAt : nowMs;
  const thresholdMs = anchorMs + config.inactivityHours * MS_PER_HOUR;
  const earliestMs = Math.max(thresholdMs, nowMs + 15000); // never schedule in the past

  const { hour, minute } = parseSendTime(config.sendTime);
  const weekdaySet = new Set(
    Array.isArray(config.weekdays) && config.weekdays.length > 0 ? config.weekdays : [0, 1, 2, 3, 4, 5, 6]
  );

  // Determine first trigger date
  let first = new Date(earliestMs);
  if (config.timingMode === 'at_custom_time' && config.cycleType !== 'every_n_hours') {
    first = new Date(first.getFullYear(), first.getMonth(), first.getDate(), hour, minute, 0, 0);
    if (first.getTime() < earliestMs) {
      first = new Date(first.getFullYear(), first.getMonth(), first.getDate() + 1, hour, minute, 0, 0);
    }
  }

  if (config.cycleType === 'weekly_days') {
    let guard = 0;
    while (!weekdaySet.has(first.getDay()) && guard < 8) {
      first = new Date(first.getFullYear(), first.getMonth(), first.getDate() + 1, hour, minute, 0, 0);
      guard++;
    }
  }

  const dates = [first];
  if (config.cycleType === 'once' || count <= 1) return dates;

  let cursor = first;
  for (let i = 1; i < count; i++) {
    if (config.cycleType === 'daily') {
      cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 1, cursor.getHours(), cursor.getMinutes(), 0, 0);
    } else if (config.cycleType === 'every_n_days') {
      const step = Math.max(1, config.cycleIntervalDays || 2);
      cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + step, cursor.getHours(), cursor.getMinutes(), 0, 0);
    } else if (config.cycleType === 'every_n_hours') {
      const stepMs = Math.max(1, config.cycleIntervalHours || 12) * MS_PER_HOUR;
      cursor = new Date(cursor.getTime() + stepMs);
    } else if (config.cycleType === 'weekly_days') {
      let next = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 1, hour, minute, 0, 0);
      let guard = 0;
      while (!weekdaySet.has(next.getDay()) && guard < 8) {
        next = new Date(next.getFullYear(), next.getMonth(), next.getDate() + 1, hour, minute, 0, 0);
        guard++;
      }
      cursor = next;
    }
    dates.push(cursor);
  }

  return dates;
}

function getNativeLocalNotifications() {
  const plugin = typeof window !== 'undefined' ? window.Capacitor?.Plugins?.LocalNotifications : null;
  return plugin && typeof plugin.schedule === 'function' ? plugin : null;
}

export class ReminderManager {
  constructor({ onNotify } = {}) {
    this.onNotify = typeof onNotify === 'function' ? onNotify : () => {};
    this.foregroundTimeoutId = null;
    this.mountEl = null;
    this._nativeListenersBound = false;
  }

  /**
   * Checks whether the user has exceeded the 24h (or configured reminder) inactivity window
   * since lastActiveAt, and records +1 warning with deduplication per overdue cycle.
   */
  checkInactivityAlert(now = Date.now()) {
    const cfg = storage.getReminderConfig();
    const alertState = storage.getInactivityAlertState();
    const anchorAt =
      alertState.lastActiveAt > 0
        ? alertState.lastActiveAt
        : cfg.lastStudyAt > 0
          ? cfg.lastStudyAt
          : 0;

    if (!anchorAt) {
      storage.setLastActiveAt(now);
      return { triggered: false, totalCount: alertState.history.length };
    }

    const thresholdHours = cfg.enabled ? Math.max(1, Number(cfg.inactivityHours) || 24) : 24;
    const thresholdMs = thresholdHours * MS_PER_HOUR;
    const elapsedMs = now - anchorAt;

    if (elapsedMs < thresholdMs) {
      return { triggered: false, totalCount: alertState.history.length };
    }

    const elapsedHours = elapsedMs / MS_PER_HOUR;
    const cycleIndex = Math.max(1, Math.floor(elapsedMs / thresholdMs));
    const dueAt = anchorAt + cycleIndex * thresholdMs;
    const cycleKey = `${anchorAt}_${thresholdHours}_${cycleIndex}`;

    const added = storage.recordInactivityAlert({
      triggeredAt: now,
      dueAt,
      lastActiveAt: anchorAt,
      elapsedHours,
      thresholdHours,
      cycleKey,
    });

    const totalCount = storage.getInactivityAlertState().history.length;
    if (added) {
      this.refreshAlertsView();
    }

    return {
      triggered: added,
      overdue: true,
      elapsedHours,
      thresholdHours,
      totalCount,
    };
  }

  _bindNativeNotificationListeners() {
    if (this._nativeListenersBound) return;
    const nativePlugin = getNativeLocalNotifications();
    if (!nativePlugin || typeof nativePlugin.addListener !== 'function') return;

    this._nativeListenersBound = true;
    try {
      nativePlugin.addListener('localNotificationReceived', (notification) => {
        const id = Number(notification?.id);
        if (id >= REMINDER_BASE_ID && id < REMINDER_BASE_ID + MAX_SCHEDULED_OCCURRENCES) {
          this.checkInactivityAlert(Date.now());
        }
      });
      nativePlugin.addListener('localNotificationActionPerformed', (action) => {
        const id = Number(action?.notification?.id);
        if (id >= REMINDER_BASE_ID && id < REMINDER_BASE_ID + MAX_SCHEDULED_OCCURRENCES) {
          this.checkInactivityAlert(Date.now());
        }
      });
    } catch (err) {
      console.warn('Could not bind native notification listeners:', err);
    }
  }

  async initOnAppBoot() {
    this._bindNativeNotificationListeners();

    const cfg = storage.getReminderConfig();
    const now = Date.now();

    // Check 24h+ inactivity warning first before mutating anchor timestamps
    const alertRes = this.checkInactivityAlert(now);

    // Check if the user returned AFTER exceeding inactivity threshold while reminders are enabled
    if (cfg.enabled && cfg.lastStudyAt > 0) {
      const elapsedHours = (now - cfg.lastStudyAt) / MS_PER_HOUR;
      const sinceLastNotifyHours = cfg.lastNotifiedAt > 0 ? (now - cfg.lastNotifiedAt) / MS_PER_HOUR : Infinity;
      if (elapsedHours >= cfg.inactivityHours && sinceLastNotifyHours >= Math.min(6, cfg.inactivityHours)) {
        await this._deliverWebNotification(cfg.title, cfg.body);
        storage.saveReminderConfig({ lastNotifiedAt: now });
      }
    } else if (alertRes.triggered) {
      this.onNotify(`Đã đánh dấu cảnh báo quá ${alertRes.thresholdHours}h chưa học từ (lần #${alertRes.totalCount}).`);
    }

    // Initialize anchor timestamp on first boot if never set
    if (!cfg.lastStudyAt) {
      storage.recordStudyActivity(now);
    }

    if (cfg.enabled) {
      await this.syncSchedule();
    }
  }

  async onForegroundResume() {
    const now = Date.now();
    const alertRes = this.checkInactivityAlert(now);
    if (alertRes.triggered) {
      const cfg = storage.getReminderConfig();
      if (cfg.enabled) {
        const sinceLastNotifyHours = cfg.lastNotifiedAt > 0 ? (now - cfg.lastNotifiedAt) / MS_PER_HOUR : Infinity;
        if (sinceLastNotifyHours >= Math.min(6, cfg.inactivityHours)) {
          await this._deliverWebNotification(cfg.title, cfg.body);
          storage.saveReminderConfig({ lastNotifiedAt: now });
        }
      } else {
        this.onNotify(`Đã đánh dấu cảnh báo quá ${alertRes.thresholdHours}h chưa học từ (lần #${alertRes.totalCount}).`);
      }
    }
    this.refreshAlertsView();
  }

  /**
   * Called whenever the user studies (expands/ticks a word) so the 24h+ inactivity clock resets.
   */
  async markStudied() {
    storage.recordStudyActivity(Date.now());
    const cfg = storage.getReminderConfig();
    if (cfg.enabled) {
      await this.syncSchedule();
    }
  }

  async getPermissionStatus() {
    const nativePlugin = getNativeLocalNotifications();
    if (nativePlugin) {
      try {
        const res = await nativePlugin.checkPermissions();
        return res?.display || 'prompt';
      } catch {
        return 'prompt';
      }
    }
    if (typeof window !== 'undefined' && 'Notification' in window) {
      return window.Notification.permission; // 'granted' | 'denied' | 'default'
    }
    return 'unsupported';
  }

  async requestPermission() {
    const nativePlugin = getNativeLocalNotifications();
    if (nativePlugin) {
      try {
        const res = await nativePlugin.requestPermissions();
        return res?.display === 'granted';
      } catch {
        return false;
      }
    }
    if (typeof window !== 'undefined' && 'Notification' in window) {
      if (window.Notification.permission === 'granted') return true;
      if (window.Notification.permission === 'denied') return false;
      try {
        const perm = await window.Notification.requestPermission();
        return perm === 'granted';
      } catch {
        return false;
      }
    }
    return false;
  }

  _clearWebTimer() {
    if (this.foregroundTimeoutId !== null) {
      clearTimeout(this.foregroundTimeoutId);
      this.foregroundTimeoutId = null;
    }
  }

  async cancelAllScheduled() {
    this._clearWebTimer();
    const nativePlugin = getNativeLocalNotifications();
    if (nativePlugin) {
      try {
        const ids = [];
        for (let i = 0; i < MAX_SCHEDULED_OCCURRENCES; i++) {
          ids.push({ id: REMINDER_BASE_ID + i });
        }
        await nativePlugin.cancel({ notifications: ids });
      } catch (err) {
        console.warn('Could not cancel native reminders:', err);
      }
    }
  }

  async syncSchedule() {
    await this.cancelAllScheduled();
    const cfg = storage.getReminderConfig();
    if (!cfg.enabled) return [];

    const dates = computeUpcomingReminderDates(cfg, new Date(), MAX_SCHEDULED_OCCURRENCES);
    if (dates.length === 0) return [];

    const nativePlugin = getNativeLocalNotifications();
    if (nativePlugin) {
      try {
        if (typeof nativePlugin.createChannel === 'function') {
          await nativePlugin.createChannel({
            id: REMINDER_CHANNEL_ID,
            name: 'Nhắc học The Vault',
            description: 'Thông báo nhắc ôn từ vựng khi bạn chưa học trong thời gian dài',
            importance: 4,
            visibility: 1,
          });
        }
        await nativePlugin.schedule({
          notifications: dates.map((d, idx) => ({
            id: REMINDER_BASE_ID + idx,
            title: cfg.title,
            body: cfg.body,
            channelId: REMINDER_CHANNEL_ID,
            schedule: { at: d, allowWhileIdle: true },
          })),
        });
      } catch (err) {
        console.warn('Could not schedule native notifications:', err);
      }
    } else {
      // Web foreground fallback timer (only schedules if next fire is within 24 days setTimeout cap)
      const delay = dates[0].getTime() - Date.now();
      if (delay > 0 && delay < 2000000000) {
        this.foregroundTimeoutId = window.setTimeout(async () => {
          const latest = storage.getReminderConfig();
          if (!latest.enabled) return;
          const nowTs = Date.now();
          const elapsed = (nowTs - (latest.lastStudyAt || 0)) / MS_PER_HOUR;
          if (elapsed >= latest.inactivityHours) {
            this.checkInactivityAlert(nowTs);
            await this._deliverWebNotification(latest.title, latest.body);
            storage.saveReminderConfig({ lastNotifiedAt: nowTs });
          }
          await this.syncSchedule();
        }, delay);
      }
    }

    return dates;
  }

  async _deliverWebNotification(title, body) {
    if (typeof window !== 'undefined' && 'Notification' in window && window.Notification.permission === 'granted') {
      try {
        new window.Notification(title, {
          body,
          icon: './icon.svg',
          tag: 'the-vault-study-reminder',
        });
        return true;
      } catch {
        // Fallback to in-app toast below
      }
    }
    this.onNotify(`${title}: ${body}`);
    return false;
  }

  async sendTestNotification(title, body) {
    const granted = await this.requestPermission();
    const nativePlugin = getNativeLocalNotifications();

    if (nativePlugin && granted) {
      try {
        if (typeof nativePlugin.createChannel === 'function') {
          await nativePlugin.createChannel({
            id: REMINDER_CHANNEL_ID,
            name: 'Nhắc học The Vault',
            description: 'Thông báo nhắc ôn từ vựng The Vault',
            importance: 4,
            visibility: 1,
          });
        }
        await nativePlugin.schedule({
          notifications: [
            {
              id: REMINDER_BASE_ID + 99,
              title,
              body,
              channelId: REMINDER_CHANNEL_ID,
              schedule: { at: new Date(Date.now() + 1500), allowWhileIdle: true },
            },
          ],
        });
        this.onNotify('Đã gửi thông báo thử (hiển thị sau ~1 giây).');
        return;
      } catch {
        // Fall through
      }
    }

    if (granted) {
      const ok = await this._deliverWebNotification(title, body);
      if (ok) {
        this.onNotify('Đã gửi thông báo thử trên trình duyệt.');
        return;
      }
    }

    this.onNotify('Trình duyệt chưa cấp quyền thông báo — hãy bật quyền Thông báo trong cài đặt.');
  }

  // ---------- Settings View UI ----------

  _buildAlertsSectionInnerHtml() {
    const alertState = storage.getInactivityAlertState();
    const history = alertState.history || [];
    const total = history.length;

    const listHtml =
      total > 0
        ? `
          <ul class="alert-history-list" aria-label="Danh sách các lần bị cảnh báo quá 24 giờ">
            ${history
              .slice()
              .reverse()
              .map((entry, idx) => {
                const orderNum = total - idx;
                const timeStr = formatDateTimeWithSecVi(new Date(entry.triggeredAt));
                const elapsedStr = formatElapsedHoursVi(entry.elapsedHours);
                return `
                  <li class="alert-history-item">
                    <div class="alert-history-left">
                      <span class="alert-history-num">#${orderNum}</span>
                      <span class="alert-history-time">${timeStr}</span>
                    </div>
                    <span class="alert-history-meta">Vắng ${elapsedStr}</span>
                  </li>
                `;
              })
              .join('')}
          </ul>
        `
        : '';

    return `
      <div class="rem-status-head">
        <div>
          <p class="eyebrow-tag">THEO DÕI CHUYÊN CẦN</p>
          <h2 class="panel-title">Cảnh báo quá 24h</h2>
        </div>
        <span class="alert-count-badge ${total > 0 ? 'has-alerts' : ''}">${total.toLocaleString('vi-VN')} lần</span>
      </div>
      <p class="alert-summary-text">
        ${
          total === 0
            ? 'Chưa có lần cảnh báo nào. Mỗi khi vượt quá mốc 24 giờ (hoặc ngưỡng nhắc học) mà bạn chưa vào app học từ, hệ thống sẽ tự động ghi nhận tại đây.'
            : `Tổng số lần bị đánh dấu cảnh báo: <strong>${total.toLocaleString('vi-VN')} lần</strong>. Dưới đây là chi tiết thời điểm từng lần bị đánh dấu (mới nhất ở trên):`
        }
      </p>
      ${listHtml}
    `;
  }

  refreshAlertsView() {
    if (!this.mountEl) return;
    const card = this.mountEl.querySelector('#rem-alerts-card');
    if (card) {
      card.innerHTML = this._buildAlertsSectionInnerHtml();
    }
  }

  async mountView(mountEl) {
    this.mountEl = mountEl;
    this.checkInactivityAlert(Date.now());
    const cfg = storage.getReminderConfig();
    const perm = await this.getPermissionStatus();
    const upcoming = computeUpcomingReminderDates(cfg, new Date(), 3);
    const isNative = Boolean(getNativeLocalNotifications());

    const permLabel =
      perm === 'granted'
        ? 'Đã cấp quyền'
        : perm === 'denied'
          ? 'Đang bị chặn (hãy mở lại trong cài đặt trình duyệt / máy)'
          : perm === 'unsupported'
            ? 'Trình duyệt không hỗ trợ Notification API'
            : 'Chưa cấp quyền';

    const lastStudyStr = cfg.lastStudyAt ? formatDateTimeVi(new Date(cfg.lastStudyAt)) : 'Chưa ghi nhận';
    const nextFireStr = upcoming.length > 0 ? formatDateTimeVi(upcoming[0]) : 'Đang tắt';

    mountEl.innerHTML = `
      <section class="rem-card">
        <div class="rem-status-head">
          <div>
            <p class="eyebrow-tag">NHẮC NHỞ HỌC TỪ TỰ ĐỘNG</p>
            <h2 class="panel-title">Thông báo nhắc học</h2>
          </div>
          <label class="switch-control" aria-label="Bật tắt thông báo nhắc học">
            <input type="checkbox" id="rem-enabled" ${cfg.enabled ? 'checked' : ''}>
            <span class="switch-slider"></span>
          </label>
        </div>

        <div class="rem-info-grid">
          <div class="rem-info-box">
            <span class="detail-label">Quyền thông báo</span>
            <span class="rem-info-val" id="rem-perm-val">${permLabel}</span>
          </div>
          <div class="rem-info-box">
            <span class="detail-label">Lần học gần nhất</span>
            <span class="rem-info-val">${lastStudyStr}</span>
          </div>
          <div class="rem-info-box rem-info-span">
            <span class="detail-label">Lần nhắc dự kiến tiếp theo</span>
            <span class="rem-info-val rem-next-highlight" id="rem-next-val">${nextFireStr}</span>
          </div>
        </div>
        ${
          !isNative
            ? '<p class="rem-note">Trên bản Android APK (Capacitor), thông báo hoạt động hoàn toàn offline ngay cả khi đóng app. Trên trình duyệt web Chrome, thông báo sẽ hiện khi có quyền Notification và app được mở hoặc mở lại sau thời gian vắng mặt.</p>'
            : ''
        }
      </section>

      <section class="rem-card rem-alerts-card" id="rem-alerts-card" aria-label="Cảnh báo quá 24 giờ">
        ${this._buildAlertsSectionInnerHtml()}
      </section>

      <form id="rem-form" class="rem-card rem-form">
        <div class="field-group">
          <span class="field-label">Tiêu đề thông báo</span>
          <input type="text" id="rem-title" class="vault-input" maxlength="80" required>
        </div>

        <div class="field-group">
          <span class="field-label">Nội dung thông báo nhắc nhở</span>
          <textarea id="rem-body" class="vault-input vault-textarea" rows="3" maxlength="240" required></textarea>
        </div>

        <div class="field-group">
          <span class="field-label">Nhắc nếu quá bao nhiêu giờ không mở app & học từ</span>
          <div class="rem-hours-row">
            <input type="number" id="rem-hours" class="vault-input rem-num-input" min="1" max="720" step="1" required>
            <span class="rem-unit-txt">giờ</span>
            <div class="rem-quick-chips">
              <button type="button" class="chip-btn" data-hours="12">12h</button>
              <button type="button" class="chip-btn" data-hours="24">24h</button>
              <button type="button" class="chip-btn" data-hours="48">48h</button>
              <button type="button" class="chip-btn" data-hours="72">72h</button>
            </div>
          </div>
        </div>

        <div class="rem-two-col">
          <div class="field-group">
            <span class="field-label">Thời điểm gửi</span>
            <select id="rem-timing-mode" class="vault-input">
              <option value="at_custom_time">Vào khung giờ đã chọn sau khi quá ngưỡng</option>
              <option value="exact_after">Gửi ngay khi vừa quá ngưỡng</option>
            </select>
          </div>

          <div class="field-group" id="rem-time-group">
            <span class="field-label">Thời gian gửi (giờ địa phương)</span>
            <input type="time" id="rem-send-time" class="vault-input" required>
          </div>
        </div>

        <div class="rem-two-col">
          <div class="field-group">
            <span class="field-label">Chu kỳ lặp lại nếu chưa vào học</span>
            <select id="rem-cycle-type" class="vault-input">
              <option value="daily">Hằng ngày (mỗi ngày 1 lần)</option>
              <option value="once">Chỉ gửi 1 lần</option>
              <option value="every_n_days">Mỗi N ngày</option>
              <option value="every_n_hours">Mỗi N giờ</option>
              <option value="weekly_days">Các ngày cố định trong tuần</option>
            </select>
          </div>

          <div class="field-group is-hidden" id="rem-interval-days-group">
            <span class="field-label">Số ngày lặp lại (N)</span>
            <input type="number" id="rem-interval-days" class="vault-input" min="1" max="60" step="1">
          </div>

          <div class="field-group is-hidden" id="rem-interval-hours-group">
            <span class="field-label">Số giờ lặp lại (N)</span>
            <input type="number" id="rem-interval-hours" class="vault-input" min="1" max="168" step="1">
          </div>
        </div>

        <div class="field-group is-hidden" id="rem-weekdays-group">
          <span class="field-label">Chọn các ngày trong tuần</span>
          <div class="weekday-row" id="rem-weekdays-row">
            ${WEEKDAY_LABELS.map(
              (w) => `
              <button type="button" class="weekday-btn ${cfg.weekdays.includes(w.day) ? 'is-active' : ''}" data-day="${w.day}">
                ${w.label}
              </button>
            `
            ).join('')}
          </div>
        </div>

        <div class="rem-actions">
          <button type="submit" class="btn-primary">Lưu & Áp dụng lịch</button>
          <button type="button" id="rem-btn-test" class="btn-secondary">Gửi thử thông báo</button>
        </div>
      </form>
    `;

    // Populate field values safely via DOM properties
    const elEnabled = mountEl.querySelector('#rem-enabled');
    const elTitle = mountEl.querySelector('#rem-title');
    const elBody = mountEl.querySelector('#rem-body');
    const elHours = mountEl.querySelector('#rem-hours');
    const elTiming = mountEl.querySelector('#rem-timing-mode');
    const elTimeGroup = mountEl.querySelector('#rem-time-group');
    const elSendTime = mountEl.querySelector('#rem-send-time');
    const elCycle = mountEl.querySelector('#rem-cycle-type');
    const elDaysGroup = mountEl.querySelector('#rem-interval-days-group');
    const elDaysInput = mountEl.querySelector('#rem-interval-days');
    const elHoursGroup = mountEl.querySelector('#rem-interval-hours-group');
    const elHoursInput = mountEl.querySelector('#rem-interval-hours');
    const elWeekdaysGroup = mountEl.querySelector('#rem-weekdays-group');
    const elNextVal = mountEl.querySelector('#rem-next-val');
    const elPermVal = mountEl.querySelector('#rem-perm-val');

    elTitle.value = cfg.title;
    elBody.value = cfg.body;
    elHours.value = String(cfg.inactivityHours);
    elTiming.value = cfg.timingMode;
    elSendTime.value = cfg.sendTime;
    elCycle.value = cfg.cycleType;
    elDaysInput.value = String(cfg.cycleIntervalDays);
    elHoursInput.value = String(cfg.cycleIntervalHours);

    const readDraftConfig = () => {
      const selectedDays = [];
      mountEl.querySelectorAll('.weekday-btn.is-active').forEach((b) => {
        selectedDays.push(Number(b.dataset.day));
      });
      return {
        ...storage.getReminderConfig(),
        enabled: elEnabled.checked,
        title: elTitle.value.trim() || cfg.title,
        body: elBody.value.trim() || cfg.body,
        inactivityHours: Math.max(1, Math.min(720, Number(elHours.value) || 24)),
        timingMode: elTiming.value,
        sendTime: elSendTime.value || '20:00',
        cycleType: elCycle.value,
        cycleIntervalDays: Math.max(1, Math.min(60, Number(elDaysInput.value) || 2)),
        cycleIntervalHours: Math.max(1, Math.min(168, Number(elHoursInput.value) || 12)),
        weekdays: selectedDays.length > 0 ? selectedDays : [1, 2, 3, 4, 5, 6, 0],
      };
    };

    const syncDynamicFields = () => {
      const cycle = elCycle.value;
      const timing = elTiming.value;
      elTimeGroup.classList.toggle('is-hidden', timing === 'exact_after' || cycle === 'every_n_hours');
      elDaysGroup.classList.toggle('is-hidden', cycle !== 'every_n_days');
      elHoursGroup.classList.toggle('is-hidden', cycle !== 'every_n_hours');
      elWeekdaysGroup.classList.toggle('is-hidden', cycle !== 'weekly_days');

      const draft = readDraftConfig();
      const preview = computeUpcomingReminderDates(draft, new Date(), 1);
      elNextVal.textContent = draft.enabled && preview.length > 0 ? formatDateTimeVi(preview[0]) : 'Đang tắt';
    };

    syncDynamicFields();

    // Quick hour chips
    mountEl.querySelectorAll('.chip-btn[data-hours]').forEach((btn) => {
      btn.addEventListener('click', () => {
        elHours.value = btn.dataset.hours;
        syncDynamicFields();
      });
    });

    // Weekday toggle buttons
    mountEl.querySelectorAll('.weekday-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const activeCount = mountEl.querySelectorAll('.weekday-btn.is-active').length;
        if (btn.classList.contains('is-active') && activeCount <= 1) {
          this.onNotify('Cần giữ ít nhất 1 ngày trong tuần.');
          return;
        }
        btn.classList.toggle('is-active');
        syncDynamicFields();
      });
    });

    [elEnabled, elHours, elTiming, elSendTime, elCycle, elDaysInput, elHoursInput].forEach((input) => {
      input.addEventListener('change', syncDynamicFields);
      input.addEventListener('input', syncDynamicFields);
    });

    // Immediate toggle feedback when turning ON
    elEnabled.addEventListener('change', async () => {
      if (elEnabled.checked) {
        const granted = await this.requestPermission();
        const nextPerm = await this.getPermissionStatus();
        elPermVal.textContent =
          nextPerm === 'granted'
            ? 'Đã cấp quyền'
            : nextPerm === 'denied'
              ? 'Đang bị chặn (hãy mở lại trong cài đặt trình duyệt / máy)'
              : 'Chưa cấp quyền';
        if (!granted) {
          this.onNotify('Chưa được cấp quyền thông báo, lịch vẫn sẽ được lưu.');
        }
      }
      const saved = storage.saveReminderConfig(readDraftConfig());
      await this.syncSchedule();
      syncDynamicFields();
      this.onNotify(saved.enabled ? 'Đã bật thông báo nhắc học.' : 'Đã tắt thông báo nhắc học.');
    });

    // Save button
    mountEl.querySelector('#rem-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const draft = readDraftConfig();
      if (draft.enabled) {
        await this.requestPermission();
      }
      storage.saveReminderConfig(draft);
      const dates = await this.syncSchedule();
      const nextPerm = await this.getPermissionStatus();
      elPermVal.textContent =
        nextPerm === 'granted'
          ? 'Đã cấp quyền'
          : nextPerm === 'denied'
            ? 'Đang bị chặn (hãy mở lại trong cài đặt trình duyệt / máy)'
            : 'Chưa cấp quyền';
      syncDynamicFields();
      if (draft.enabled && dates.length > 0) {
        this.onNotify(`Đã lưu! Nhắc tiếp theo: ${formatDateTimeVi(dates[0])}`);
      } else {
        this.onNotify('Đã lưu cấu hình thông báo.');
      }
    });

    // Test notification button
    mountEl.querySelector('#rem-btn-test').addEventListener('click', async () => {
      const draft = readDraftConfig();
      await this.sendTestNotification(draft.title, draft.body);
      const nextPerm = await this.getPermissionStatus();
      elPermVal.textContent =
        nextPerm === 'granted'
          ? 'Đã cấp quyền'
          : nextPerm === 'denied'
            ? 'Đang bị chặn (hãy mở lại trong cài đặt trình duyệt / máy)'
            : 'Chưa cấp quyền';
    });
  }
}
