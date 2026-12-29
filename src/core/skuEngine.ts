import { sha256Text } from './sha256';

/**
 * Bỏ toàn bộ dấu tiếng Việt (kể cả Đ/đ -> D/d).
 */
export function stripVietnameseDiacritics(input: string): string {
  return input
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Làm sạch 1 chuỗi văn bản: in hoa, bỏ dấu tiếng Việt,
 * giữ chữ cái A-Z, chữ số 0-9, khoảng trắng và dấu `-` nội bộ
 * (ví dụ: T-SHIRT, COCA-COLA, 38-39), loại bỏ ký tự đặc biệt thừa,
 * gộp nhiều khoảng trắng liên tiếp thành 1 và trim.
 */
function cleanTextKeepInternalHyphen(input: string): string {
  let cleaned = stripVietnameseDiacritics(input).toUpperCase();
  cleaned = cleaned.replace(/[^A-Z0-9\s-]/g, ' ');
  cleaned = cleaned.replace(/-+/g, '-');
  cleaned = cleaned.replace(/(^|[^A-Z0-9])-|-(?=$|[^A-Z0-9])/g, '$1 ');
  return cleaned.replace(/\s+/g, ' ').trim();
}

/**
 * Chuẩn hóa `ma_loai`:
 * Chuyển in hoa, bỏ toàn bộ dấu tiếng Việt (Đ -> D),
 * bỏ khoảng trắng và ký tự đặc biệt thừa (chỉ giữ A-Z và 0-9).
 * Trả về `''` khi đầu vào rỗng/khoảng trắng (không báo lỗi).
 */
export function normalizeMaLoai(input?: string | null): string {
  const raw = (input ?? '').trim();
  if (!raw) return '';
  return stripVietnameseDiacritics(raw)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/**
 * Chuẩn hóa `ten_sp` -> `ten_sp_chuan`.
 * Bắt buộc không rỗng sau khi chuẩn hóa.
 */
export function normalizeTenSp(input: string): string {
  const normalized = cleanTextKeepInternalHyphen(input ?? '');
  if (!normalized) {
    throw new Error('Tên sản phẩm không được để trống.');
  }
  return normalized;
}

/**
 * Chuẩn hóa `dac_trung` -> `dac_trung_chuan`:
 * - Trống hoặc toàn khoảng trắng -> 'STD'
 * - Tách theo dấu phẩy (,), chấm phẩy (;), hoặc dấu gạch ngang có khoảng trắng hai bên (' - ')
 * - KHÔNG tách theo dấu '-' dính liền (giữ T-Shirt, Coca-Cola, 38-39)
 * - Làm sạch từng phần tử, bỏ phần tử rỗng, sắp xếp A-Z, nối bằng '|'
 */
export function normalizeDacTrung(input?: string | null): string {
  const raw = (input ?? '').trim();
  if (!raw) {
    return 'STD';
  }

  const parts = raw
    .split(/[,;]|\s+-\s+/)
    .map((part) => cleanTextKeepInternalHyphen(part))
    .filter((part) => part.length > 0);

  if (parts.length === 0) {
    return 'STD';
  }

  parts.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return parts.join('|');
}

/**
 * Chuẩn hóa `tu_khoa_goc` cho bảng `anh_xa_ten_hang`:
 * Dùng chung quy tắc chuẩn hóa với `ten_sp_chuan` để nhất quán khi lưu và tra cứu.
 */
export function normalizeTuKhoaGoc(input: string): string {
  return normalizeTenSp(input);
}

/**
 * Khóa nhận diện sản phẩm thống nhất toàn hệ thống (đủ bộ 3, độc lập với `ma_loai`).
 */
export function getProductKey(
  maHashSp: string,
  tenSpChuan: string,
  dacTrungChuan: string
): string {
  const h = maHashSp.trim().toUpperCase();
  const t = tenSpChuan.trim();
  const d = dacTrungChuan.trim() || 'STD';
  return `${h}::${t}::${d}`;
}

/**
 * Tính `ma_hash_sp`:
 * Băm chuỗi `${ten_sp_chuan}::${dac_trung_chuan}` bằng SHA-256
 * và lấy 8 ký tự Hex đầu tiên viết hoa.
 */
export async function computeMaHashSp(
  tenSpChuan: string,
  dacTrungChuan: string
): Promise<string> {
  const cleanTen = tenSpChuan.trim();
  const cleanDacTrung = dacTrungChuan.trim() || 'STD';
  if (!cleanTen) {
    throw new Error('ten_sp_chuan không được để trống khi tính ma_hash_sp.');
  }
  const digest = await sha256Text(`${cleanTen}::${cleanDacTrung}`);
  return digest.slice(0, 8).toUpperCase();
}

/**
 * Sinh mã sản phẩm dự kiến hiển thị ở UI: `YYMMDD-{MA_HASH_SP}` (độc lập với `ma_loai`).
 * Việc chốt hậu tố `-01`, `-02` thuộc về Backend RPC.
 */
export function previewMaSp(ngayNhap: string, maHashSp: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ngayNhap.trim());
  if (!match) {
    throw new Error(`Ngày nhập không đúng định dạng YYYY-MM-DD: "${ngayNhap}"`);
  }
  const cleanHash = maHashSp.trim().toUpperCase();
  if (!/^[A-F0-9]{8}$/.test(cleanHash)) {
    throw new Error('ma_hash_sp phải gồm đúng 8 ký tự hex [A-F0-9].');
  }
  const yymmdd = `${match[1].slice(2)}${match[2]}${match[3]}`;
  return `${yymmdd}-${cleanHash}`;
}

export interface ProductIdentity {
  product_key: string;
  ma_loai: string;
  ten_sp: string;
  ten_sp_chuan: string;
  dac_trung: string;
  dac_trung_chuan: string;
  ma_hash_sp: string;
  preview_ma_sp?: string;
}

/**
 * Tiện ích chuẩn hóa trọn bộ danh tính sản phẩm và tính `ma_hash_sp`.
 * `maLoai` là tùy chọn (mặc định `'CHUNG'` nếu để trống).
 */
export async function buildProductIdentity(params: {
  maLoai?: string | null;
  tenSp: string;
  dacTrung?: string | null;
  ngayNhap?: string;
}): Promise<ProductIdentity> {
  const ma_loai = normalizeMaLoai(params.maLoai) || 'CHUNG';
  const ten_sp = params.tenSp.trim();
  const ten_sp_chuan = normalizeTenSp(ten_sp);
  const dac_trung = (params.dacTrung ?? '').trim() || 'STD';
  const dac_trung_chuan = normalizeDacTrung(dac_trung);
  const ma_hash_sp = await computeMaHashSp(ten_sp_chuan, dac_trung_chuan);
  const product_key = getProductKey(ma_hash_sp, ten_sp_chuan, dac_trung_chuan);

  const identity: ProductIdentity = {
    product_key,
    ma_loai,
    ten_sp,
    ten_sp_chuan,
    dac_trung,
    dac_trung_chuan,
    ma_hash_sp,
  };

  if (params.ngayNhap) {
    identity.preview_ma_sp = previewMaSp(params.ngayNhap, ma_hash_sp);
  }

  return identity;
}
