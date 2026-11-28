/**
 * Progress & Completion Date Estimator (YC2, B2)
 *
 * Algorithm (Exponentially Recency-Weighted Moving Average):
 * - Uses a recent window of 21 days (extending up to 30 days if the last
 *   21 days have no ticks), explicitly INCLUDING non-study days (0 ticks).
 * - Each day d (0 = today, 1 = yesterday, ...) gets recency weight:
 *       w(d) = 0.88 ^ d   (half-life ~5.4 days, so recent study habits weigh more)
 * - Active span is capped to days since the earliest tick inside the window
 *   (so brand-new learners are not unfairly penalized for days before joining),
 *   while still requiring at least 2 distinct active learning days before
 *   projecting a completion date.
 * - Daily pace (items/day) = sum(dailyCount[d] * w(d)) / sum(w(d))
 * - Estimated completion date = today + ceil(remaining / pace) days (local time).
 * - Handles two explicit states:
 *   1. "Đã hoàn thành" when remaining === 0 (and total > 0)
 *   2. "Chưa đủ dữ liệu để ước lượng" when 0 learned or fewer than 2 distinct study days.
 */

const PRIMARY_WINDOW_DAYS = 21;
const MAX_WINDOW_DAYS = 30;
const DECAY_FACTOR = 0.88;
const MIN_DISTINCT_STUDY_DAYS = 2;
const MS_PER_DAY = 86400000;

function startOfLocalDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

function formatDateVi(date) {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function formatRateVi(rate) {
  if (rate >= 10) return `${Math.round(rate)} cụm/ngày`;
  return `${rate.toFixed(1).replace('.', ',')} cụm/ngày`;
}

/**
 * Estimate completion date for a set of learned timestamps.
 */
export function estimateCompletion(timestamps, total, learnedCount, now = new Date()) {
  const remaining = Math.max(0, total - learnedCount);

  if (total > 0 && remaining === 0) {
    return {
      status: 'completed',
      label: 'Đã hoàn thành',
      detail: '100% mục tiêu',
      daysRemaining: 0,
      dailyRate: null,
      estimatedDate: null,
    };
  }

  if (!timestamps.length || learnedCount <= 0) {
    return {
      status: 'insufficient',
      label: 'Chưa đủ dữ liệu để ước lượng',
      detail: '',
      daysRemaining: null,
      dailyRate: null,
      estimatedDate: null,
    };
  }

  const todayStart = startOfLocalDay(now).getTime();

  // Bucket timestamps by daysAgo (0 = today, 1 = yesterday, ...)
  const countsByDay = new Map();
  let distinctAllTimeDays = 0;
  const seenDays = new Set();

  for (let i = 0; i < timestamps.length; i++) {
    const ts = timestamps[i];
    if (typeof ts !== 'number' || !Number.isFinite(ts)) continue;
    const dayStart = startOfLocalDay(new Date(ts)).getTime();
    const daysAgo = Math.floor((todayStart - dayStart) / MS_PER_DAY);
    if (daysAgo < 0) continue; // ignore future clock-skew timestamps

    seenDays.add(dayStart);
    if (daysAgo < MAX_WINDOW_DAYS) {
      countsByDay.set(daysAgo, (countsByDay.get(daysAgo) || 0) + 1);
    }
  }
  distinctAllTimeDays = seenDays.size;

  // Require at least 2 distinct study days so single-session spikes do not skew estimates
  if (distinctAllTimeDays < MIN_DISTINCT_STUDY_DAYS) {
    return {
      status: 'insufficient',
      label: 'Chưa đủ dữ liệu để ước lượng',
      detail: '',
      daysRemaining: null,
      dailyRate: null,
      estimatedDate: null,
    };
  }

  const computeWeightedRate = (windowDays) => {
    let oldestInWindow = -1;
    let ticksInWindow = 0;
    for (const [d, c] of countsByDay.entries()) {
      if (d < windowDays) {
        ticksInWindow += c;
        if (d > oldestInWindow) oldestInWindow = d;
      }
    }
    if (ticksInWindow === 0) return 0;

    // Span covers every calendar day from today back to oldestInWindow (including 0-tick days)
    const spanDays = Math.min(windowDays, Math.max(MIN_DISTINCT_STUDY_DAYS, oldestInWindow + 1));
    let weightedSum = 0;
    let weightTotal = 0;

    for (let d = 0; d < spanDays; d++) {
      const w = Math.pow(DECAY_FACTOR, d);
      const count = countsByDay.get(d) || 0;
      weightedSum += count * w;
      weightTotal += w;
    }

    return weightTotal > 0 ? weightedSum / weightTotal : 0;
  };

  let dailyRate = computeWeightedRate(PRIMARY_WINDOW_DAYS);
  if (dailyRate <= 0.001) {
    dailyRate = computeWeightedRate(MAX_WINDOW_DAYS);
  }

  if (dailyRate <= 0.001) {
    return {
      status: 'insufficient',
      label: 'Chưa đủ dữ liệu để ước lượng',
      detail: '',
      daysRemaining: null,
      dailyRate: null,
      estimatedDate: null,
    };
  }

  const daysRemaining = Math.max(1, Math.ceil(remaining / dailyRate));

  if (daysRemaining > 36500) {
    return {
      status: 'estimated',
      label: 'Dự kiến: > 100 năm',
      detail: formatRateVi(dailyRate),
      daysRemaining,
      dailyRate,
      estimatedDate: null,
    };
  }

  const estimatedDate = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + daysRemaining
  );

  return {
    status: 'estimated',
    label: `Dự kiến xong: ${formatDateVi(estimatedDate)}`,
    detail: `~${formatRateVi(dailyRate)} · còn ${daysRemaining.toLocaleString('vi-VN')} ngày`,
    daysRemaining,
    dailyRate,
    estimatedDate,
  };
}

/**
 * Compute progress report across all categories (read dynamically from meta.json)
 * plus a global summary row for the entire app.
 */
export function calculateProgressReport(categories, learnedMap, loadedCounts = {}, now = new Date()) {
  const timestampsByCat = new Map();
  const allTimestamps = [];
  const validCatIds = new Set(categories.map((c) => c.id));

  for (const cat of categories) {
    timestampsByCat.set(cat.id, []);
  }

  for (const entry of Object.values(learnedMap)) {
    if (!Array.isArray(entry)) continue;
    const [ts, catId] = entry;
    if (validCatIds.has(catId)) {
      timestampsByCat.get(catId).push(ts);
      allTimestamps.push(ts);
    }
  }

  let overallTotal = 0;
  let overallLearned = 0;

  const perCategory = categories.map((cat) => {
    const total = typeof loadedCounts[cat.id] === 'number' ? loadedCounts[cat.id] : (cat.count || 0);
    const tsList = timestampsByCat.get(cat.id) || [];
    const learnedCount = Math.min(total, tsList.length);
    const percent = total > 0 ? (learnedCount / total) * 100 : 0;

    overallTotal += total;
    overallLearned += learnedCount;

    return {
      id: cat.id,
      title: cat.title,
      total,
      learnedCount,
      percent,
      estimate: estimateCompletion(tsList, total, learnedCount, now),
    };
  });

  const overallPercent = overallTotal > 0 ? (overallLearned / overallTotal) * 100 : 0;
  const overall = {
    total: overallTotal,
    learnedCount: overallLearned,
    percent: overallPercent,
    estimate: estimateCompletion(allTimestamps, overallTotal, overallLearned, now),
  };

  return { overall, perCategory };
}

export function formatPercent(pct) {
  if (pct <= 0) return '0%';
  if (pct >= 100) return '100%';
  if (pct < 1) return `${pct.toFixed(1).replace('.', ',')}%`;
  return `${pct.toFixed(1).replace(/\.0$/, '').replace('.', ',')}%`;
}
