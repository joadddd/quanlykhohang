import * as XLSX from 'xlsx';

/**
 * Tạo Workbook Excel mẫu cho hóa đơn NHẬP KHO với dữ liệu ví dụ tiếng Việt rõ ràng.
 * Cột Mã loại là tùy chọn — có thể để trống (mặc định vào nhóm CHUNG - Chưa phân loại).
 */
export function createImportTemplateWorkbook(): XLSX.WorkBook {
  const rows = [
    [
      'STT',
      'Mã loại (tùy chọn)',
      'Tên sản phẩm',
      'Đặc trưng',
      'Ngày nhập',
      'Số lượng',
      'Giá nhập',
      'Ghi chú',
    ],
    [1, 'AO', 'Áo T-Shirt Cotton', 'Size L, Màu đen', '30/12/2026', 20, 85000, 'Lô hàng đầu mùa'],
    [
      2,
      '',
      'Nước ngọt Coca-Cola 330ml',
      'Thùng 24 lon',
      '30/12/2026',
      15,
      180000,
      'Có thể bỏ trống Mã loại -> mặc định CHUNG',
    ],
    [3, 'GIAY', 'Giày thể thao năng động', 'Size 38-39, Màu trắng', '30/12/2026', 10, 320000, ''],
  ];

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 6 },
    { wch: 20 },
    { wch: 30 },
    { wch: 24 },
    { wch: 14 },
    { wch: 12 },
    { wch: 14 },
    { wch: 38 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Mau_Nhap_Kho');
  return wb;
}

/**
 * Tạo Workbook Excel mẫu cho hóa đơn BÁN HÀNG với dữ liệu ví dụ tiếng Việt rõ ràng.
 * Không cần cột Mã loại — trừ FIFO dựa trên Tên sản phẩm + Đặc trưng hoặc chỉ định Mã SP đích danh.
 */
export function createSalesTemplateWorkbook(): XLSX.WorkBook {
  const rows = [
    [
      'STT',
      'Mã SP (tùy chọn)',
      'Tên sản phẩm',
      'Đặc trưng',
      'Ngày bán',
      'Số lượng',
      'Giá bán',
      'Ghi chú',
    ],
    [1, '', 'Áo T-Shirt Cotton', 'Màu đen - Size L', '30/12/2026', 3, 150000, 'Trừ tự động FIFO'],
    [2, '', 'Nước ngọt Coca-Cola 330ml', 'Thùng 24 lon', '30/12/2026', 2, 230000, 'Khách lẻ'],
    [
      3,
      '261230-A1B2C3D4',
      'Giày thể thao năng động',
      'Size 38-39, Màu trắng',
      '30/12/2026',
      1,
      490000,
      'Chỉ định đích danh lô (YYMMDD-HASH)',
    ],
  ];

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 6 },
    { wch: 22 },
    { wch: 30 },
    { wch: 24 },
    { wch: 14 },
    { wch: 12 },
    { wch: 14 },
    { wch: 36 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Mau_Ban_Hang');
  return wb;
}

/**
 * Xuất file Excel mẫu NHẬP KHO ra mảng byte Uint8Array.
 */
export function createImportTemplateBuffer(): Uint8Array {
  const wb = createImportTemplateWorkbook();
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new Uint8Array(out);
}

/**
 * Xuất file Excel mẫu BÁN HÀNG ra mảng byte Uint8Array.
 */
export function createSalesTemplateBuffer(): Uint8Array {
  const wb = createSalesTemplateWorkbook();
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new Uint8Array(out);
}

/**
 * Tải xuống file Excel mẫu NHẬP KHO trên trình duyệt.
 */
export function downloadImportTemplate(filename = 'mau-nhap-kho.xlsx'): void {
  const wb = createImportTemplateWorkbook();
  XLSX.writeFile(wb, filename);
}

/**
 * Tải xuống file Excel mẫu BÁN HÀNG trên trình duyệt.
 */
export function downloadSalesTemplate(filename = 'mau-ban-hang.xlsx'): void {
  const wb = createSalesTemplateWorkbook();
  XLSX.writeFile(wb, filename);
}
