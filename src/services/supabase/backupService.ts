import * as XLSX from 'xlsx';
import type {
  AnhXaTenHang,
  ChiTietDonHang,
  ChiTietSanPham,
  DonHang,
  FullBackupPayload,
  LoaiSanPham,
} from '../../types/inventory';
import { fetchAllPaginated, supabase } from './client';

/**
 * Xuất sao lưu trọn bộ 5 bảng bằng truy vấn phân trang `.range()`
 * đảm bảo không bị cắt cụt ở giới hạn 1.000 dòng của PostgREST.
 */
export async function exportFullBackup(): Promise<FullBackupPayload> {
  const [
    loai_san_pham,
    chi_tiet_san_pham,
    don_hang,
    chi_tiet_don_hang,
    anh_xa_ten_hang,
  ] = await Promise.all([
    fetchAllPaginated<LoaiSanPham>((from, to) =>
      supabase
        .from('loai_san_pham')
        .select('*')
        .order('ma_loai', { ascending: true })
        .range(from, to)
    ),
    fetchAllPaginated<ChiTietSanPham>((from, to) =>
      supabase
        .from('chi_tiet_san_pham')
        .select('*')
        .order('ma_sp', { ascending: true })
        .range(from, to)
    ),
    fetchAllPaginated<DonHang>((from, to) =>
      supabase
        .from('don_hang')
        .select('*')
        .order('ngay_giao_dich', { ascending: true })
        .order('ma_don_hang', { ascending: true })
        .range(from, to)
    ),
    fetchAllPaginated<ChiTietDonHang>((from, to) =>
      supabase
        .from('chi_tiet_don_hang')
        .select('*')
        .order('ma_don_hang', { ascending: true })
        .order('ma_ctdh', { ascending: true })
        .range(from, to)
    ),
    fetchAllPaginated<AnhXaTenHang>((from, to) =>
      supabase
        .from('anh_xa_ten_hang')
        .select('*')
        .order('tu_khoa_goc', { ascending: true })
        .range(from, to)
    ),
  ]);

  return {
    version: '1.0',
    exported_at: new Date().toISOString(),
    tables: {
      loai_san_pham,
      chi_tiet_san_pham,
      don_hang,
      chi_tiet_don_hang,
      anh_xa_ten_hang,
    },
  };
}

/**
 * Tải file sao lưu JSON xuống máy người dùng trên trình duyệt.
 */
export function downloadBackupJson(
  payload: FullBackupPayload,
  filename = `sao-luu-kho-hang-${payload.exported_at.slice(0, 10)}.json`
): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Tạo và tải file sao lưu Excel (.xlsx) gồm 5 sheet tương ứng 5 bảng dữ liệu.
 */
export function downloadBackupExcel(
  payload: FullBackupPayload,
  filename = `sao-luu-kho-hang-${payload.exported_at.slice(0, 10)}.xlsx`
): void {
  const wb = XLSX.utils.book_new();

  const appendTableSheet = <T extends object>(sheetName: string, rows: T[], emptyHeaders: string[]) => {
    const ws =
      rows.length > 0
        ? XLSX.utils.json_to_sheet(rows)
        : XLSX.utils.aoa_to_sheet([emptyHeaders]);
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
  };

  appendTableSheet('loai_san_pham', payload.tables.loai_san_pham, [
    'user_id',
    'ma_loai',
    'ten_loai',
    'created_at',
  ]);
  appendTableSheet('chi_tiet_san_pham', payload.tables.chi_tiet_san_pham, [
    'user_id',
    'ma_sp',
    'ma_loai',
    'ma_hash_sp',
    'ten_sp',
    'ten_sp_chuan',
    'dac_trung',
    'dac_trung_chuan',
    'ngay_nhap',
    'so_luong_ton',
    'gia_nhap',
    'muc_canh_bao',
    'updated_at',
  ]);
  appendTableSheet('don_hang', payload.tables.don_hang, [
    'user_id',
    'ma_don_hang',
    'loai_don',
    'ngay_giao_dich',
    'ten_file_goc',
    'file_hash',
    'tong_tien',
    'ghi_chu',
    'trang_thai',
    'created_at',
  ]);
  appendTableSheet('chi_tiet_don_hang', payload.tables.chi_tiet_don_hang, [
    'ma_ctdh',
    'user_id',
    'ma_don_hang',
    'ma_sp',
    'so_luong',
    'don_gia',
    'gia_von',
    'thanh_tien',
  ]);
  appendTableSheet('anh_xa_ten_hang', payload.tables.anh_xa_ten_hang, [
    'id',
    'user_id',
    'tu_khoa_goc',
    'ma_loai',
    'ten_sp',
    'ten_sp_chuan',
    'dac_trung',
    'dac_trung_chuan',
    'ma_hash_sp',
  ]);

  XLSX.writeFile(wb, filename);
}
