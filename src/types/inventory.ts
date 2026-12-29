// ============================================================================
// TypeScript types khớp 100% với 5 bảng và 6 hàm RPC (Refactor Cách 2)
// ============================================================================

export type LoaiDon = 'NHAP' | 'BAN';
export type TrangThaiDonHang = 'HOAN_THANH' | 'DA_HUY';

// 1. Bảng loai_san_pham
export interface LoaiSanPham {
  user_id: string;
  ma_loai: string;
  ten_loai: string;
  created_at: string;
}

// 2. Bảng chi_tiet_san_pham
export interface ChiTietSanPham {
  user_id: string;
  ma_sp: string; // YYMMDD-{MA_HASH_SP} hoặc kèm hậu tố -01, -02...
  ma_loai: string; // Mặc định 'CHUNG'
  ma_hash_sp: string;
  ten_sp: string;
  ten_sp_chuan: string;
  dac_trung: string;
  dac_trung_chuan: string;
  ngay_nhap: string; // YYYY-MM-DD
  so_luong_ton: number;
  gia_nhap: number;
  muc_canh_bao: number;
  updated_at: string;
}

// 3. Bảng don_hang
export interface DonHang {
  user_id: string;
  ma_don_hang: string;
  loai_don: LoaiDon;
  ngay_giao_dich: string; // ISO TIMESTAMPTZ
  ten_file_goc: string | null;
  file_hash: string | null;
  tong_tien: number;
  ghi_chu: string | null;
  trang_thai: TrangThaiDonHang;
  created_at: string;
}

// 4. Bảng chi_tiet_don_hang
export interface ChiTietDonHang {
  ma_ctdh: string;
  user_id: string;
  ma_don_hang: string;
  ma_sp: string;
  so_luong: number;
  don_gia: number;
  gia_von: number;
  thanh_tien: number;
}

// 5. Bảng anh_xa_ten_hang
export interface AnhXaTenHang {
  id: string;
  user_id: string;
  tu_khoa_goc: string;
  ma_loai: string;
  ten_sp: string;
  ten_sp_chuan: string;
  dac_trung: string;
  dac_trung_chuan: string;
  ma_hash_sp: string;
}

// ============================================================================
// RPC 1: process_import_invoice
// ============================================================================

export interface ImportInvoiceItemInput {
  ma_loai?: string | null; // Tùy chọn (trống -> 'CHUNG')
  ten_loai?: string | null;
  ten_sp: string;
  ten_sp_chuan: string;
  dac_trung?: string;
  dac_trung_chuan?: string;
  ma_hash_sp: string;
  ngay_nhap?: string; // YYYY-MM-DD
  so_luong: number;
  gia_nhap: number;
}

export interface ProcessImportInvoiceParams {
  p_ngay_giao_dich: string | null;
  p_ten_file_goc: string | null;
  p_file_hash: string | null;
  p_ghi_chu: string | null;
  p_items: ImportInvoiceItemInput[];
}

export interface ProcessImportInvoiceResult {
  success: true;
  ma_don_hang: string;
  tong_tien: number;
  so_dong: number;
}

// ============================================================================
// RPC 2: process_sales_invoice
// ============================================================================

export interface SalesInvoiceItemInput {
  row_index: number;
  ma_sp?: string | null;
  ma_hash_sp?: string | null;
  ten_sp: string;
  ten_sp_chuan?: string | null;
  dac_trung?: string;
  dac_trung_chuan?: string | null;
  ngay_ban?: string | null; // YYYY-MM-DD (tùy chọn, fallback ngày của p_ngay_giao_dich theo UTC+7)
  so_luong: number;
  don_gia: number;
}

export interface ProcessSalesInvoiceParams {
  p_ngay_giao_dich: string | null;
  p_ten_file_goc: string | null;
  p_file_hash: string | null;
  p_ghi_chu: string | null;
  p_items: SalesInvoiceItemInput[];
}

export interface SalesInvoiceErrorItem {
  row_index: number;
  ma_sp: string | null;
  ten_sp: string | null;
  dac_trung: string | null;
  can_ban: number;
  ton_kha_dung: number;
  ly_do: string;
}

export type ProcessSalesInvoiceResult =
  | {
      success: true;
      ma_don_hang: string;
      tong_tien: number;
      so_dong: number;
    }
  | {
      success: false;
      errors: SalesInvoiceErrorItem[];
    };

// ============================================================================
// RPC 3: cancel_invoice
// ============================================================================

export interface CancelInvoiceInsufficientBatch {
  ma_sp: string;
  ten_sp: string | null;
  dac_trung: string | null;
  can_tru: number;
  so_luong_ton: number;
  thieu: number;
}

export type CancelInvoiceResult =
  | {
      success: true;
      ma_don_hang: string;
      loai_don: LoaiDon;
      trang_thai: 'DA_HUY';
    }
  | {
      success: false;
      message: string;
      insufficient_batches?: CancelInvoiceInsufficientBatch[];
    };

// ============================================================================
// RPC 4: get_dashboard_summary
// ============================================================================

export interface DashboardDailyPoint {
  ngay: string; // YYYY-MM-DD
  doanh_thu: number;
  gia_von: number;
  loi_nhuan: number;
}

export interface LowStockAlertItem {
  ma_hash_sp: string;
  ten_sp_chuan: string;
  dac_trung_chuan: string;
  ma_loai: string;
  ten_sp: string;
  dac_trung: string;
  tong_so_luong_ton: number;
  muc_canh_bao: number;
}

export interface DashboardSummary {
  from_date: string;
  to_date: string;
  tong_doanh_thu: number;
  tong_gia_von: number;
  loi_nhuan_gop: number;
  gia_tri_ton_kho: number;
  bieu_do_theo_ngay: DashboardDailyPoint[];
  canh_bao_sap_het_hang: LowStockAlertItem[];
}

// ============================================================================
// RPC 5 & 6: update_product_category & update_product_alert_threshold
// ============================================================================

export interface UpdateProductCategoryResult {
  success: true;
  ma_loai: string;
  updated_batches: number;
}

export interface UpdateProductAlertThresholdResult {
  success: true;
  muc_canh_bao: number;
  updated_batches: number;
}

// ============================================================================
// Backup & Upsert helpers
// ============================================================================

export interface AnhXaTenHangUpsertInput {
  tu_khoa_goc: string;
  ma_loai?: string | null;
  ten_sp: string;
  ten_sp_chuan: string;
  dac_trung?: string;
  dac_trung_chuan?: string;
  ma_hash_sp: string;
}

export interface FullBackupPayload {
  version: string;
  exported_at: string;
  tables: {
    loai_san_pham: LoaiSanPham[];
    chi_tiet_san_pham: ChiTietSanPham[];
    don_hang: DonHang[];
    chi_tiet_don_hang: ChiTietDonHang[];
    anh_xa_ten_hang: AnhXaTenHang[];
  };
}
