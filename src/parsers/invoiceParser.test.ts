import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  createImportTemplateBuffer,
  createSalesTemplateBuffer,
} from './excelTemplates';
import { computeArrayBufferHash } from './fileHash';
import {
  autoMapColumns,
  isBlankRow,
  isSummaryRow,
  parseInvoiceBuffer,
  parseVietnameseDate,
  parseVietnameseNumber,
  REQUIRED_INVOICE_COLUMNS,
} from './invoiceParser';

describe('invoiceParser - ngày tháng, tiền tệ VN & cột Mã loại tùy chọn', () => {
  it('chỉ yêu cầu 3 cột bắt buộc (ten_sp, so_luong, don_gia); ma_loai là tùy chọn', () => {
    expect(REQUIRED_INVOICE_COLUMNS).toEqual(['ten_sp', 'so_luong', 'don_gia']);
    expect(REQUIRED_INVOICE_COLUMNS).not.toContain('ma_loai');
  });

  it('chuyển đổi chính xác tiền tệ VN/Quốc tế và không bao giờ trả về NaN', () => {
    expect(parseVietnameseNumber('150.000')).toBe(150000);
    expect(parseVietnameseNumber('150.000 đ')).toBe(150000);
    expect(parseVietnameseNumber('150,000 VND')).toBe(150000);
    expect(parseVietnameseNumber('  1.250.000 VNĐ  ')).toBe(1250000);
    expect(parseVietnameseNumber('1.250.000,50 đ')).toBe(1250000.5);
    expect(parseVietnameseNumber('1,250,000.50')).toBe(1250000.5);
    expect(parseVietnameseNumber('12,5')).toBe(12.5);
    expect(parseVietnameseNumber(42)).toBe(42);

    expect(parseVietnameseNumber('không hợp lệ')).toBeNull();
    expect(parseVietnameseNumber('')).toBeNull();
    expect(parseVietnameseNumber(Number.NaN)).toBeNull();
  });

  it('chuyển đổi chính xác serial ngày Excel (46386), Date object và chuỗi DD/MM/YYYY', () => {
    expect(parseVietnameseDate(46386)).toBe('2026-12-30');
    expect(parseVietnameseDate('46386')).toBe('2026-12-30');

    expect(parseVietnameseDate('05/06/2026')).toBe('2026-06-05');
    expect(parseVietnameseDate('05-06-2026')).toBe('2026-06-05');
    expect(parseVietnameseDate('2026-06-05')).toBe('2026-06-05');
    expect(parseVietnameseDate(new Date(2026, 5, 5))).toBe('2026-06-05');

    expect(parseVietnameseDate('31/02/2026')).toBeNull();
    expect(parseVietnameseDate('99/99/2026')).toBeNull();
  });

  it('nhận diện đúng dòng trống và dòng tổng kết (Tổng cộng, Cộng, Total)', () => {
    expect(isBlankRow([null, '', '   ', undefined])).toBe(true);
    expect(isBlankRow(['', 'AO', 1])).toBe(false);

    expect(isSummaryRow(['Tổng cộng', '', '', 10, '1.500.000 đ'])).toBe(true);
    expect(isSummaryRow(['Cộng:', '', '', 5, 500000])).toBe(true);
    expect(isSummaryRow(['Total', '', 100000])).toBe(true);
    expect(isSummaryRow(['AO', 'Áo thun trắng', 'Size L', 10, 85000])).toBe(false);
  });

  it('tự động ánh xạ cột tiếng Việt/không dấu và gắn nhãn Bỏ qua cho cột thừa', () => {
    const headers = [
      'STT',
      'Loại SP (tùy chọn)',
      'Tên hàng',
      'Đặc trưng',
      'Số lượng',
      'Giá nhập',
      'Ngày nhập',
      'VAT',
      'Chiết khấu',
      'Nhân viên',
      'Ghi chú',
    ];
    const mapped = autoMapColumns(headers);
    const byHeader = Object.fromEntries(mapped.map((m) => [m.header, m.field]));

    expect(byHeader['STT']).toBe('bo_qua');
    expect(byHeader['Loại SP (tùy chọn)']).toBe('ma_loai');
    expect(byHeader['Tên hàng']).toBe('ten_sp');
    expect(byHeader['Đặc trưng']).toBe('dac_trung');
    expect(byHeader['Số lượng']).toBe('so_luong');
    expect(byHeader['Giá nhập']).toBe('don_gia');
    expect(byHeader['Ngày nhập']).toBe('ngay');
    expect(byHeader['VAT']).toBe('bo_qua');
    expect(byHeader['Chiết khấu']).toBe('bo_qua');
    expect(byHeader['Nhân viên']).toBe('bo_qua');
    expect(byHeader['Ghi chú']).toBe('ghi_chu');
  });

  it('file Excel không có cột Mã loại vẫn parse hợp lệ với ma_loai rỗng', () => {
    const aoa = [
      ['STT', 'Tên sản phẩm', 'Đặc trưng', 'Ngày nhập', 'Số lượng', 'Giá nhập', 'VAT'],
      [1, 'Áo T-Shirt', 'Size L, Màu đen', '05/06/2026', '10', '150.000 đ', '10%'],
      [null, '', '', null, null, null, null],
      [2, 'Coca-Cola 330ml', '', 46386, 5, '150,000 VND', '0%'],
      ['Tổng cộng', '', '', '', 15, '2.250.000 đ', ''],
    ];

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    XLSX.utils.book_append_sheet(wb, ws, 'KhongCoMaLoai');
    const buf = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);

    const parsed = parseInvoiceBuffer(buf, { invoiceType: 'NHAP' });
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.skippedBlankRows).toBe(1);
    expect(parsed.skippedSummaryRows).toBe(1);

    expect(parsed.rows[0]).toMatchObject({
      ma_loai: '',
      ten_sp: 'Áo T-Shirt',
      dac_trung: 'Size L, Màu đen',
      ngay: '2026-06-05',
      so_luong: 10,
      don_gia: 150000,
    });

    expect(parsed.rows[1]).toMatchObject({
      ma_loai: '',
      ten_sp: 'Coca-Cola 330ml',
      dac_trung: 'STD',
      ngay: '2026-12-30',
      so_luong: 5,
      don_gia: 150000,
    });
  });

  it('file CSV UTF-8 không có cột Mã loại vẫn parse hợp lệ', () => {
    const csv = [
      'Tên hàng,Đặc trưng,Số lượng,Đơn giá,Ngày',
      'Nước ngọt Coca-Cola,Thùng 24 lon,3,180000,30/12/2026',
      'Tổng cộng,,3,540000,',
    ].join('\n');
    const buf = new TextEncoder().encode(csv);

    const parsed = parseInvoiceBuffer(buf, { invoiceType: 'BAN' });
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.skippedSummaryRows).toBe(1);
    expect(parsed.rows[0]).toMatchObject({
      ma_loai: '',
      ten_sp: 'Nước ngọt Coca-Cola',
      dac_trung: 'Thùng 24 lon',
      so_luong: 3,
      don_gia: 180000,
      ngay: '2026-12-30',
    });
  });

  it('đọc file mẫu nhập kho (có dòng bỏ trống Mã loại), file mẫu bán hàng và băm SHA-256 file', async () => {
    const importBuf = createImportTemplateBuffer();
    const salesBuf = createSalesTemplateBuffer();

    const parsedImport = parseInvoiceBuffer(importBuf, { invoiceType: 'NHAP' });
    const parsedSales = parseInvoiceBuffer(salesBuf, { invoiceType: 'BAN' });

    expect(parsedImport.rows).toHaveLength(3);
    expect(parsedImport.rows[0].ngay).toBe('2026-12-30');
    expect(parsedImport.rows[1].ma_loai).toBe(''); // dòng ví dụ để trống Mã loại

    expect(parsedSales.rows).toHaveLength(3);
    expect(parsedSales.rows[0].ma_loai).toBe('');
    expect(parsedSales.rows[2].ma_sp).toBe('261230-A1B2C3D4');

    const hash1 = await computeArrayBufferHash(importBuf);
    const hash2 = await computeArrayBufferHash(salesBuf);
    expect(hash1).toMatch(/^[0-9a-f]{64}$/);
    expect(hash2).toMatch(/^[0-9a-f]{64}$/);
    expect(hash1).not.toBe(hash2);
  });
});
