import * as XLSX from 'xlsx';
import { stripVietnameseDiacritics } from '../core/skuEngine';
import { computeArrayBufferHash } from './fileHash';
import type { LoaiDon } from '../types/inventory';

export type InvoiceColumnKey =
  | 'ma_loai'
  | 'ten_sp'
  | 'so_luong'
  | 'don_gia'
  | 'dac_trung'
  | 'ma_sp'
  | 'ngay'
  | 'ghi_chu'
  | 'bo_qua';

export const INVOICE_COLUMN_LABELS: Record<InvoiceColumnKey, string> = {
  ten_sp: 'Tên sản phẩm',
  so_luong: 'Số lượng',
  don_gia: 'Đơn giá',
  ma_loai: 'Mã loại / Loại SP (tùy chọn)',
  dac_trung: 'Đặc trưng',
  ma_sp: 'Mã SP (lô)',
  ngay: 'Ngày',
  ghi_chu: 'Ghi chú',
  bo_qua: 'Bỏ qua',
};

export const REQUIRED_INVOICE_COLUMNS: InvoiceColumnKey[] = [
  'ten_sp',
  'so_luong',
  'don_gia',
];

export const OPTIONAL_INVOICE_COLUMNS: InvoiceColumnKey[] = [
  'ma_loai',
  'dac_trung',
  'ma_sp',
  'ngay',
  'ghi_chu',
];

export interface ColumnMappingEntry {
  columnIndex: number;
  header: string;
  field: InvoiceColumnKey;
  label: string;
}

export interface ParsedInvoiceRow {
  rowIndex: number; // Số dòng 1-based trong file gốc (sau dòng tiêu đề)
  ma_loai: string;
  ten_sp: string;
  dac_trung: string;
  ma_sp: string | null;
  so_luong: number | null;
  don_gia: number | null;
  ngay: string | null; // YYYY-MM-DD
  ghi_chu: string | null;
  raw: Record<string, unknown>;
}

export interface ParsedInvoiceResult {
  sheetName: string;
  headers: string[];
  columnMapping: ColumnMappingEntry[];
  rawRows: unknown[][];
  rows: ParsedInvoiceRow[];
  skippedBlankRows: number;
  skippedSummaryRows: number;
  fileHash?: string;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

function formatYmd(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Chuyển đổi ngày tháng từ Excel serial, Date object, hoặc chuỗi Việt Nam
 * (`DD/MM/YYYY`, `DD-MM-YYYY`, `YYYY-MM-DD`) sang `YYYY-MM-DD`.
 * Parse `DD/MM/YYYY` bằng regex, tuyệt đối không gọi `new Date(str)` trực tiếp.
 */
export function parseVietnameseDate(value: unknown): string | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  // 1. Đối tượng Date
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return formatYmd(value.getFullYear(), value.getMonth() + 1, value.getDate());
  }

  // 2. Số serial ngày Excel (VD: 46386 -> 2026-12-30)
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 1 || value > 2958465) {
      return null;
    }
    const parsed = XLSX.SSF.parse_date_code(value);
    if (!parsed || !isValidCalendarDate(parsed.y, parsed.m, parsed.d)) {
      return null;
    }
    return formatYmd(parsed.y, parsed.m, parsed.d);
  }

  // 3. Chuỗi ký tự
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;

    // 3a. ISO YYYY-MM-DD hoặc YYYY/MM/DD (có thể kèm giờ phía sau)
    const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/.exec(trimmed);
    if (isoMatch) {
      const y = Number(isoMatch[1]);
      const m = Number(isoMatch[2]);
      const d = Number(isoMatch[3]);
      return isValidCalendarDate(y, m, d) ? formatYmd(y, m, d) : null;
    }

    // 3b. Chuẩn Việt Nam DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY
    const vnMatch = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[\sT].*)?$/.exec(trimmed);
    if (vnMatch) {
      const d = Number(vnMatch[1]);
      const m = Number(vnMatch[2]);
      const y = Number(vnMatch[3]);
      return isValidCalendarDate(y, m, d) ? formatYmd(y, m, d) : null;
    }

    // 3c. Chuỗi chứa số serial Excel dạng "46386"
    if (/^\d{5}(?:\.\d+)?$/.test(trimmed)) {
      const serial = Number(trimmed);
      const parsed = XLSX.SSF.parse_date_code(serial);
      if (parsed && isValidCalendarDate(parsed.y, parsed.m, parsed.d)) {
        return formatYmd(parsed.y, parsed.m, parsed.d);
      }
    }
  }

  return null;
}

/**
 * Làm sạch định dạng số lượng & tiền tệ Việt Nam / Quốc tế thành số hợp lệ.
 * VD: "150.000", "150.000 đ", "150,000 VND", "1.250.000,50", "1,250,000.50".
 * Trả về `null` nếu không hợp lệ (không bao giờ trả về `NaN`).
 */
export function parseVietnameseNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value !== 'string') {
    return null;
  }

  let s = value.trim();
  if (!s) return null;

  // Bỏ đơn vị tiền tệ và khoảng trắng thừa
  s = s
    .replace(/vn[dđ]/gi, '')
    .replace(/[đĐ₫$€£¥]/g, '')
    .replace(/[\s\u00A0]+/g, '');

  if (!s || !/^-?[\d.,]+$/.test(s)) {
    return null;
  }

  const hasDot = s.includes('.');
  const hasComma = s.includes(',');

  let normalized = s;

  if (hasDot && hasComma) {
    const lastDot = s.lastIndexOf('.');
    const lastComma = s.lastIndexOf(',');
    if (lastComma > lastDot) {
      // Kiểu VN/EU: 1.250.000,50
      normalized = s.replace(/\./g, '').replace(',', '.');
    } else {
      // Kiểu US: 1,250,000.50
      normalized = s.replace(/,/g, '');
    }
  } else if (hasDot) {
    const dotCount = (s.match(/\./g) ?? []).length;
    if (dotCount > 1 || /^-?\d+\.\d{3}$/.test(s)) {
      // Phân cách hàng nghìn: 150.000 hoặc 1.250.000
      normalized = s.replace(/\./g, '');
    }
  } else if (hasComma) {
    const commaCount = (s.match(/,/g) ?? []).length;
    if (commaCount > 1 || /^-?\d+,\d{3}$/.test(s)) {
      // Phân cách hàng nghìn: 150,000 hoặc 1,250,000
      normalized = s.replace(/,/g, '');
    } else {
      // Dấu thập phân kiểu VN: 12,5
      normalized = s.replace(',', '.');
    }
  }

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Kiểm tra dòng trống hoàn toàn.
 */
export function isBlankRow(row: unknown[]): boolean {
  if (!row || row.length === 0) return true;
  return row.every((cell) => {
    if (cell === null || cell === undefined) return true;
    if (typeof cell === 'string') return cell.trim() === '';
    return false;
  });
}

const SUMMARY_EXACT_KEYWORDS = new Set([
  'TONG',
  'TONG CONG',
  'TONG TIEN',
  'TONG SO',
  'TONG THANH TIEN',
  'TONG THANH TOAN',
  'CONG',
  'CONG CONG',
  'TOTAL',
  'SUBTOTAL',
  'GRAND TOTAL',
]);

const SUMMARY_PREFIX_KEYWORDS = [
  'TONG CONG',
  'TONG TIEN',
  'TONG THANH TOAN',
  'TONG THANH TIEN',
  'GRAND TOTAL',
  'SUBTOTAL',
  'TOTAL:',
  'TOTAL ',
  'CONG:',
];

/**
 * Kiểm tra dòng tổng kết ở cuối bảng ("Tổng cộng", "Cộng", "Total"...).
 */
export function isSummaryRow(row: unknown[]): boolean {
  if (!row || row.length === 0) return false;
  for (const cell of row) {
    if (typeof cell !== 'string') continue;
    const norm = stripVietnameseDiacritics(cell)
      .toUpperCase()
      .replace(/[:\-–—]+/g, ':')
      .replace(/\s+/g, ' ')
      .trim();
    if (!norm) continue;

    const withoutColon = norm.replace(/:+$/, '').trim();
    if (SUMMARY_EXACT_KEYWORDS.has(withoutColon)) {
      return true;
    }
    if (SUMMARY_PREFIX_KEYWORDS.some((prefix) => norm.startsWith(prefix))) {
      return true;
    }
  }
  return false;
}

function normalizeHeaderText(header: string): string {
  return stripVietnameseDiacritics(header)
    .toUpperCase()
    .replace(/\([^)]*\)/g, ' ') // Bỏ chú thích trong ngoặc như "(tùy chọn)"
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectColumnField(header: string): InvoiceColumnKey {
  const h = normalizeHeaderText(header);
  if (!h) return 'bo_qua';

  // Các cột luôn bỏ qua (nhiễu / tính toán sẵn)
  if (
    h === 'STT' ||
    h === 'NO' ||
    h === 'VAT' ||
    h.includes('THUE') ||
    h.includes('CHIET KHAU') ||
    h.includes('DISCOUNT') ||
    h.includes('NHAN VIEN') ||
    h.includes('THANH TIEN') ||
    h.includes('TONG TIEN') ||
    h.includes('NHA CUNG CAP') ||
    h.includes('KHACH HANG')
  ) {
    return 'bo_qua';
  }

  // Mã SP / Mã lô
  if (
    h === 'MA SP' ||
    h === 'MASP' ||
    h === 'MA SAN PHAM' ||
    h === 'MA HANG' ||
    h === 'MA LO' ||
    h === 'SKU' ||
    h === 'PRODUCT CODE'
  ) {
    return 'ma_sp';
  }

  // Mã loại / Loại SP / Nhóm hàng
  if (
    h === 'MA LOAI' ||
    h === 'MALOAI' ||
    h === 'LOAI SP' ||
    h === 'LOAI SAN PHAM' ||
    h === 'LOAI HANG' ||
    h === 'LOAI' ||
    h === 'NHOM HANG' ||
    h === 'NHOM SP' ||
    h === 'MA NHOM' ||
    h === 'DANH MUC' ||
    h === 'CATEGORY'
  ) {
    return 'ma_loai';
  }

  // Tên sản phẩm / Tên hàng
  if (
    h === 'TEN SAN PHAM' ||
    h === 'TEN SP' ||
    h === 'TENSP' ||
    h === 'TEN HANG' ||
    h === 'TEN HANG HOA' ||
    h === 'SAN PHAM' ||
    h === 'MAT HANG' ||
    h === 'HANG HOA' ||
    h === 'PRODUCT' ||
    h === 'PRODUCT NAME' ||
    h === 'ITEM' ||
    h === 'ITEM NAME'
  ) {
    return 'ten_sp';
  }

  // Đặc trưng / Phân loại / Quy cách
  if (
    h === 'DAC TRUNG' ||
    h === 'DACTRUNG' ||
    h === 'PHAN LOAI' ||
    h === 'BIEN THE' ||
    h === 'THUOC TINH' ||
    h === 'SIZE' ||
    h === 'MAU' ||
    h === 'MAU SAC' ||
    h === 'QUY CACH' ||
    h === 'VARIANT' ||
    h === 'SPEC'
  ) {
    return 'dac_trung';
  }

  // Số lượng
  if (
    h === 'SO LUONG' ||
    h === 'SOLUONG' ||
    h === 'SL' ||
    h === 'SO LUONG NHAP' ||
    h === 'SO LUONG BAN' ||
    h === 'QTY' ||
    h === 'QUANTITY'
  ) {
    return 'so_luong';
  }

  // Đơn giá / Giá nhập / Giá bán
  if (
    h === 'DON GIA' ||
    h === 'DONGIA' ||
    h === 'GIA NHAP' ||
    h === 'GIANHAP' ||
    h === 'GIA BAN' ||
    h === 'GIABAN' ||
    h === 'DON GIA NHAP' ||
    h === 'DON GIA BAN' ||
    h === 'GIA VON' ||
    h === 'GIA' ||
    h === 'PRICE' ||
    h === 'UNIT PRICE'
  ) {
    return 'don_gia';
  }

  // Ngày
  if (
    h === 'NGAY' ||
    h === 'NGAY NHAP' ||
    h === 'NGAY BAN' ||
    h === 'NGAY GIAO DICH' ||
    h === 'NGAY HOA DON' ||
    h === 'DATE'
  ) {
    return 'ngay';
  }

  // Ghi chú
  if (h === 'GHI CHU' || h === 'GHICHU' || h === 'NOTE' || h === 'NOTES' || h === 'MO TA') {
    return 'ghi_chu';
  }

  return 'bo_qua';
}

/**
 * Tự động ánh xạ tiêu đề cột Excel/CSV sang các trường chuẩn hóa.
 * Các cột thừa tự động gắn nhãn "Bỏ qua".
 */
export function autoMapColumns(headers: string[]): ColumnMappingEntry[] {
  const claimed = new Set<InvoiceColumnKey>();
  return headers.map((header, columnIndex) => {
    let field = detectColumnField(header);
    if (field !== 'bo_qua') {
      if (claimed.has(field)) {
        field = 'bo_qua';
      } else {
        claimed.add(field);
      }
    }
    return {
      columnIndex,
      header,
      field,
      label: INVOICE_COLUMN_LABELS[field],
    };
  });
}

function cellToTrimmedString(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

/**
 * Trích xuất các dòng hóa đơn đã làm sạch theo bảng ánh xạ cột.
 */
export function extractInvoiceRows(
  rawRows: unknown[][],
  headers: string[],
  columnMapping: ColumnMappingEntry[]
): {
  rows: ParsedInvoiceRow[];
  skippedBlankRows: number;
  skippedSummaryRows: number;
} {
  const fieldToIndex = new Map<InvoiceColumnKey, number>();
  for (const entry of columnMapping) {
    if (entry.field !== 'bo_qua' && !fieldToIndex.has(entry.field)) {
      fieldToIndex.set(entry.field, entry.columnIndex);
    }
  }

  const rows: ParsedInvoiceRow[] = [];
  let skippedBlankRows = 0;
  let skippedSummaryRows = 0;

  for (let i = 0; i < rawRows.length; i++) {
    const rawRow = rawRows[i];
    if (isBlankRow(rawRow)) {
      skippedBlankRows++;
      continue;
    }
    if (isSummaryRow(rawRow)) {
      skippedSummaryRows++;
      continue;
    }

    const getCell = (key: InvoiceColumnKey): unknown => {
      const idx = fieldToIndex.get(key);
      return idx !== undefined ? rawRow[idx] : undefined;
    };

    const rawRecord: Record<string, unknown> = {};
    for (let c = 0; c < headers.length; c++) {
      rawRecord[headers[c] || `COL_${c + 1}`] = rawRow[c] ?? null;
    }

    const maSpStr = cellToTrimmedString(getCell('ma_sp'));
    const ghiChuStr = cellToTrimmedString(getCell('ghi_chu'));

    rows.push({
      rowIndex: i + 2, // Dòng 1 là tiêu đề, dữ liệu bắt đầu từ dòng 2
      ma_loai: cellToTrimmedString(getCell('ma_loai')),
      ten_sp: cellToTrimmedString(getCell('ten_sp')),
      dac_trung: cellToTrimmedString(getCell('dac_trung')) || 'STD',
      ma_sp: maSpStr || null,
      so_luong: parseVietnameseNumber(getCell('so_luong')),
      don_gia: parseVietnameseNumber(getCell('don_gia')),
      ngay: parseVietnameseDate(getCell('ngay')),
      ghi_chu: ghiChuStr || null,
      raw: rawRecord,
    });
  }

  return { rows, skippedBlankRows, skippedSummaryRows };
}

/**
 * Đọc và phân tích workbook từ ArrayBuffer / Uint8Array (`.xlsx`, `.xls`, `.csv`).
 */
export function parseInvoiceBuffer(
  data: ArrayBuffer | Uint8Array,
  options?: {
    invoiceType?: LoaiDon;
    customMapping?: ColumnMappingEntry[];
  }
): ParsedInvoiceResult {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const workbook = XLSX.read(bytes, {
    type: 'array',
    cellDates: false,
    raw: true,
    codepage: 65001,
  });

  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error('File không chứa sheet dữ liệu nào.');
  }

  const sheet = workbook.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: null,
    raw: true,
  });

  // Tìm dòng tiêu đề đầu tiên không trống
  let headerRowIdx = -1;
  for (let i = 0; i < matrix.length; i++) {
    if (!isBlankRow(matrix[i])) {
      headerRowIdx = i;
      break;
    }
  }

  if (headerRowIdx === -1) {
    return {
      sheetName,
      headers: [],
      columnMapping: [],
      rawRows: [],
      rows: [],
      skippedBlankRows: matrix.length,
      skippedSummaryRows: 0,
    };
  }

  const headers = matrix[headerRowIdx].map((cell) => cellToTrimmedString(cell));
  const rawRows = matrix.slice(headerRowIdx + 1);
  const columnMapping = options?.customMapping ?? autoMapColumns(headers);
  const extracted = extractInvoiceRows(rawRows, headers, columnMapping);

  return {
    sheetName,
    headers,
    columnMapping,
    rawRows,
    rows: extracted.rows,
    skippedBlankRows: extracted.skippedBlankRows,
    skippedSummaryRows: extracted.skippedSummaryRows,
  };
}

/**
 * Đọc trực tiếp một đối tượng File từ input trình duyệt, trả về dữ liệu đã parse kèm SHA-256 `fileHash`.
 */
export async function parseInvoiceFile(
  file: File,
  options?: {
    invoiceType?: LoaiDon;
    customMapping?: ColumnMappingEntry[];
  }
): Promise<ParsedInvoiceResult> {
  const buffer = await file.arrayBuffer();
  const [parsed, fileHash] = await Promise.all([
    Promise.resolve(parseInvoiceBuffer(buffer, options)),
    computeArrayBufferHash(buffer),
  ]);
  return {
    ...parsed,
    fileHash,
  };
}
