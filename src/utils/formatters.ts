/**
 * Tiện ích định dạng tiền tệ & ngày giờ chuẩn Việt Nam (Asia/Ho_Chi_Minh, UTC+7).
 */

const VN_TZ = 'Asia/Ho_Chi_Minh';

const vndFormatter = new Intl.NumberFormat('vi-VN', {
  style: 'currency',
  currency: 'VND',
  maximumFractionDigits: 0,
});

const numberFormatter = new Intl.NumberFormat('vi-VN', {
  maximumFractionDigits: 2,
});

export function formatVnd(amount: number): string {
  if (!Number.isFinite(amount)) return '0 ₫';
  return vndFormatter.format(amount);
}

export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return numberFormatter.format(value);
}

/**
 * Lấy ngày hiện tại theo múi giờ Asia/Ho_Chi_Minh dạng YYYY-MM-DD.
 */
export function getTodayVietnamYmd(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: VN_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);

  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

/**
 * Lấy giờ hiện tại HH:mm:ss theo múi giờ Asia/Ho_Chi_Minh.
 */
function getCurrentVietnamHms(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: VN_TZ,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const hour = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const minute = parts.find((p) => p.type === 'minute')?.value ?? '00';
  const second = parts.find((p) => p.type === 'second')?.value ?? '00';
  return `${hour}:${minute}:${second}`;
}

/**
 * Tạo chuỗi ISO TIMESTAMPTZ kèm múi giờ +07:00 từ ngày YYYY-MM-DD người dùng chọn.
 */
export function buildVietnamIsoTimestamp(ymd: string): string {
  const clean = ymd.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return new Date().toISOString();
  }
  const hms = getCurrentVietnamHms();
  return `${clean}T${hms}+07:00`;
}

/**
 * Hiển thị ngày giờ ISO sang định dạng Việt Nam (DD/MM/YYYY HH:mm) theo UTC+7.
 */
export function formatVietnamDateTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: VN_TZ,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

/**
 * Hiển thị ngày YYYY-MM-DD sang DD/MM/YYYY.
 */
export function formatYmdToVn(ymd: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!match) return ymd;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/**
 * Cộng/trừ số ngày trên chuỗi YYYY-MM-DD (dùng UTC để không bị lệch múi giờ).
 */
export function shiftYmd(ymd: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!match) return ymd;
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Lấy ngày đầu tháng (YYYY-MM-01) từ một chuỗi YYYY-MM-DD.
 */
export function getStartOfMonthYmd(ymd: string): string {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(ymd.trim());
  if (!match) return ymd;
  return `${match[1]}-${match[2]}-01`;
}

/**
 * Chuyển chuỗi ISO TIMESTAMPTZ sang ngày YYYY-MM-DD theo múi giờ Asia/Ho_Chi_Minh.
 */
export function toVietnamYmd(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  return getTodayVietnamYmd(date);
}
