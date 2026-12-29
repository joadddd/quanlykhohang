import type {
  CancelInvoiceResult,
  ChiTietDonHang,
  ChiTietSanPham,
  DonHang,
  LoaiDon,
  ProcessImportInvoiceParams,
  ProcessImportInvoiceResult,
  ProcessSalesInvoiceParams,
  ProcessSalesInvoiceResult,
  TrangThaiDonHang,
} from '../../types/inventory';
import { DEFAULT_PAGE_SIZE, fetchAllPaginated, supabase } from './client';

/**
 * Kiểm tra xem file (theo SHA-256 `file_hash`) đã từng được nhập/bán trước đó chưa.
 */
export async function checkDuplicateFileHash(
  loaiDon: LoaiDon,
  fileHash: string
): Promise<DonHang[]> {
  const cleanHash = fileHash.trim();
  if (!cleanHash) return [];

  const { data, error } = await supabase
    .from('don_hang')
    .select('*')
    .eq('loai_don', loaiDon)
    .eq('file_hash', cleanHash)
    .eq('trang_thai', 'HOAN_THANH')
    .order('ngay_giao_dich', { ascending: false });

  if (error) {
    throw new Error(error.message);
  }
  return (data ?? []) as DonHang[];
}

/**
 * Gọi RPC nguyên tử `process_import_invoice`.
 */
export async function processImportInvoice(
  params: ProcessImportInvoiceParams
): Promise<ProcessImportInvoiceResult> {
  const { data, error } = await supabase.rpc('process_import_invoice', params);
  if (error) {
    throw new Error(error.message);
  }
  return data as ProcessImportInvoiceResult;
}

/**
 * Gọi RPC nguyên tử `process_sales_invoice`.
 */
export async function processSalesInvoice(
  params: ProcessSalesInvoiceParams
): Promise<ProcessSalesInvoiceResult> {
  const { data, error } = await supabase.rpc('process_sales_invoice', params);
  if (error) {
    throw new Error(error.message);
  }
  return data as ProcessSalesInvoiceResult;
}

/**
 * Gọi RPC nguyên tử `cancel_invoice` (cách duy nhất để hủy đơn hàng).
 */
export async function cancelInvoice(maDonHang: string): Promise<CancelInvoiceResult> {
  const { data, error } = await supabase.rpc('cancel_invoice', {
    p_ma_don_hang: maDonHang.trim(),
  });
  if (error) {
    throw new Error(error.message);
  }
  return data as CancelInvoiceResult;
}

export async function fetchAllDonHang(filters?: {
  loaiDon?: LoaiDon;
  trangThai?: TrangThaiDonHang;
}): Promise<DonHang[]> {
  return fetchAllPaginated<DonHang>((from, to) => {
    let query = supabase
      .from('don_hang')
      .select('*')
      .order('ngay_giao_dich', { ascending: false })
      .order('ma_don_hang', { ascending: false });

    if (filters?.loaiDon) {
      query = query.eq('loai_don', filters.loaiDon);
    }
    if (filters?.trangThai) {
      query = query.eq('trang_thai', filters.trangThai);
    }
    return query.range(from, to);
  });
}

export async function fetchDonHangPage(params: {
  page: number;
  pageSize?: number;
  loaiDon?: LoaiDon;
  trangThai?: TrangThaiDonHang;
}): Promise<{ data: DonHang[]; total: number }> {
  const pageSize = params.pageSize ?? DEFAULT_PAGE_SIZE;
  const from = Math.max(0, (params.page - 1) * pageSize);
  const to = from + pageSize - 1;

  let query = supabase
    .from('don_hang')
    .select('*', { count: 'exact' })
    .order('ngay_giao_dich', { ascending: false })
    .order('ma_don_hang', { ascending: false });

  if (params.loaiDon) {
    query = query.eq('loai_don', params.loaiDon);
  }
  if (params.trangThai) {
    query = query.eq('trang_thai', params.trangThai);
  }

  const { data, count, error } = await query.range(from, to);
  if (error) {
    throw new Error(error.message);
  }

  return {
    data: (data ?? []) as DonHang[],
    total: count ?? 0,
  };
}

export async function fetchChiTietDonHang(maDonHang: string): Promise<ChiTietDonHang[]> {
  return fetchAllPaginated<ChiTietDonHang>((from, to) =>
    supabase
      .from('chi_tiet_don_hang')
      .select('*')
      .eq('ma_don_hang', maDonHang.trim())
      .order('ma_ctdh', { ascending: true })
      .range(from, to)
  );
}

export interface ChiTietDonHangWithProduct extends ChiTietDonHang {
  ten_sp: string;
  dac_trung: string;
  ma_loai: string;
}

/**
 * Lấy danh sách chi tiết đơn hàng (phân trang `.range()`) kèm thông tin `ten_sp`, `dac_trung`, `ma_loai`
 * của từng lô `ma_sp` từ `chi_tiet_san_pham`.
 */
export async function fetchChiTietDonHangWithProduct(
  maDonHang: string
): Promise<ChiTietDonHangWithProduct[]> {
  const details = await fetchChiTietDonHang(maDonHang);
  if (details.length === 0) return [];

  const uniqueMaSp = Array.from(new Set(details.map((d) => d.ma_sp)));
  const productMap = new Map<string, { ten_sp: string; dac_trung: string; ma_loai: string }>();

  const chunkSize = 200;
  for (let i = 0; i < uniqueMaSp.length; i += chunkSize) {
    const chunk = uniqueMaSp.slice(i, i + chunkSize);
    const { data, error } = await supabase
      .from('chi_tiet_san_pham')
      .select('ma_sp, ten_sp, dac_trung, ma_loai')
      .in('ma_sp', chunk);

    if (error) {
      throw new Error(error.message);
    }
    for (const p of (data ?? []) as { ma_sp: string; ten_sp: string; dac_trung: string; ma_loai: string }[]) {
      productMap.set(p.ma_sp, {
        ten_sp: p.ten_sp,
        dac_trung: p.dac_trung,
        ma_loai: p.ma_loai,
      });
    }
  }

  return details.map((d) => {
    const info = productMap.get(d.ma_sp);
    return {
      ...d,
      ten_sp: info?.ten_sp ?? d.ma_sp,
      dac_trung: info?.dac_trung ?? 'STD',
      ma_loai: info?.ma_loai ?? '',
    };
  });
}

/**
 * Tra cứu tồn kho hợp lệ theo đủ bộ 3 `(ma_hash_sp, ten_sp_chuan, dac_trung_chuan)`
 * (hoặc đích danh `ma_sp`) và tôn trọng điều kiện `ngay_nhap <= ngayBan`, sắp xếp FIFO.
 */
export async function fetchEligibleSalesBatches(params: {
  maSp?: string | null;
  maHashSp?: string;
  tenSpChuan?: string;
  dacTrungChuan?: string;
  ngayBan: string;
}): Promise<ChiTietSanPham[]> {
  return fetchAllPaginated<ChiTietSanPham>((from, to) => {
    let query = supabase
      .from('chi_tiet_san_pham')
      .select('*')
      .gt('so_luong_ton', 0)
      .lte('ngay_nhap', params.ngayBan)
      .order('ngay_nhap', { ascending: true })
      .order('ma_sp', { ascending: true });

    if (params.maSp?.trim()) {
      query = query.eq('ma_sp', params.maSp.trim());
    } else {
      query = query
        .eq('ma_hash_sp', (params.maHashSp ?? '').trim().toUpperCase())
        .eq('ten_sp_chuan', (params.tenSpChuan ?? '').trim())
        .eq('dac_trung_chuan', (params.dacTrungChuan ?? '').trim() || 'STD');
    }

    return query.range(from, to);
  });
}
