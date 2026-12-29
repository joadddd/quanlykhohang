import { normalizeMaLoai } from '../../core/skuEngine';
import type {
  ChiTietSanPham,
  LoaiSanPham,
  UpdateProductAlertThresholdResult,
  UpdateProductCategoryResult,
} from '../../types/inventory';
import { DEFAULT_PAGE_SIZE, fetchAllPaginated, supabase } from './client';

// ============================================================================
// CRUD loai_san_pham (chỉ cho phép sửa ten_loai, khóa không sửa ma_loai)
// ============================================================================

export async function fetchAllLoaiSanPham(): Promise<LoaiSanPham[]> {
  return fetchAllPaginated<LoaiSanPham>((from, to) =>
    supabase
      .from('loai_san_pham')
      .select('*')
      .order('ma_loai', { ascending: true })
      .range(from, to)
  );
}

export async function createLoaiSanPham(
  maLoai: string,
  tenLoai: string
): Promise<LoaiSanPham> {
  const cleanMaLoai = normalizeMaLoai(maLoai);
  const cleanTenLoai = tenLoai.trim();
  if (!cleanMaLoai) {
    throw new Error('Mã loại sản phẩm không hợp lệ.');
  }
  if (!cleanTenLoai) {
    throw new Error('Tên loại sản phẩm không được để trống.');
  }

  const { data, error } = await supabase
    .from('loai_san_pham')
    .insert({ ma_loai: cleanMaLoai, ten_loai: cleanTenLoai })
    .select('*')
    .single();

  if (error) {
    throw new Error(error.message);
  }
  return data as LoaiSanPham;
}

/**
 * Cập nhật tên loại sản phẩm (chỉ sửa `ten_loai`, giữ nguyên khóa `ma_loai`).
 */
export async function updateLoaiSanPhamTenLoai(
  maLoai: string,
  tenLoai: string
): Promise<LoaiSanPham> {
  const cleanMaLoai = normalizeMaLoai(maLoai);
  const cleanTenLoai = tenLoai.trim();
  if (!cleanMaLoai) {
    throw new Error('Mã loại sản phẩm không hợp lệ.');
  }
  if (!cleanTenLoai) {
    throw new Error('Tên loại sản phẩm không được để trống.');
  }

  const { data, error } = await supabase
    .from('loai_san_pham')
    .update({ ten_loai: cleanTenLoai })
    .eq('ma_loai', cleanMaLoai)
    .select('*')
    .single();

  if (error) {
    throw new Error(error.message);
  }
  return data as LoaiSanPham;
}

export async function deleteLoaiSanPham(maLoai: string): Promise<void> {
  const cleanMaLoai = normalizeMaLoai(maLoai);
  const { error } = await supabase
    .from('loai_san_pham')
    .delete()
    .eq('ma_loai', cleanMaLoai);

  if (error) {
    throw new Error(error.message);
  }
}

// ============================================================================
// Truy vấn chi_tiet_san_pham (có phân trang .range()) & 2 RPC đồng bộ sản phẩm
// ============================================================================

export interface InventoryFilterOptions {
  maLoai?: string;
  onlyInStock?: boolean;
  search?: string;
}

export async function fetchAllChiTietSanPham(
  filters?: InventoryFilterOptions
): Promise<ChiTietSanPham[]> {
  return fetchAllPaginated<ChiTietSanPham>((from, to) => {
    let query = supabase
      .from('chi_tiet_san_pham')
      .select('*')
      .order('ngay_nhap', { ascending: true })
      .order('ma_sp', { ascending: true });

    if (filters?.maLoai) {
      const clean = normalizeMaLoai(filters.maLoai);
      if (clean) query = query.eq('ma_loai', clean);
    }
    if (filters?.onlyInStock) {
      query = query.gt('so_luong_ton', 0);
    }
    if (filters?.search?.trim()) {
      const term = filters.search.trim();
      query = query.or(
        `ma_sp.ilike.%${term}%,ten_sp.ilike.%${term}%,dac_trung.ilike.%${term}%`
      );
    }

    return query.range(from, to);
  });
}

export async function fetchChiTietSanPhamPage(params: {
  page: number;
  pageSize?: number;
  filters?: InventoryFilterOptions;
}): Promise<{ data: ChiTietSanPham[]; total: number }> {
  const pageSize = params.pageSize ?? DEFAULT_PAGE_SIZE;
  const from = Math.max(0, (params.page - 1) * pageSize);
  const to = from + pageSize - 1;

  let query = supabase
    .from('chi_tiet_san_pham')
    .select('*', { count: 'exact' })
    .order('ngay_nhap', { ascending: false })
    .order('ma_sp', { ascending: true });

  if (params.filters?.maLoai) {
    const clean = normalizeMaLoai(params.filters.maLoai);
    if (clean) query = query.eq('ma_loai', clean);
  }
  if (params.filters?.onlyInStock) {
    query = query.gt('so_luong_ton', 0);
  }
  if (params.filters?.search?.trim()) {
    const term = params.filters.search.trim();
    query = query.or(
      `ma_sp.ilike.%${term}%,ten_sp.ilike.%${term}%,dac_trung.ilike.%${term}%`
    );
  }

  const { data, count, error } = await query.range(from, to);
  if (error) {
    throw new Error(error.message);
  }

  return {
    data: (data ?? []) as ChiTietSanPham[],
    total: count ?? 0,
  };
}

/**
 * Gọi RPC `update_product_alert_threshold` để đồng bộ `muc_canh_bao`
 * cho toàn bộ các lô khớp bộ 3 `(ma_hash_sp, ten_sp_chuan, dac_trung_chuan)`.
 * Quy ước `mucCanhBao = 0` là tắt cảnh báo.
 */
export async function updateProductAlertThreshold(params: {
  maHashSp: string;
  tenSpChuan: string;
  dacTrungChuan: string;
  mucCanhBao: number;
}): Promise<UpdateProductAlertThresholdResult> {
  if (!Number.isInteger(params.mucCanhBao) || params.mucCanhBao < 0) {
    throw new Error('Mức cảnh báo phải là số nguyên lớn hơn hoặc bằng 0.');
  }

  const { data, error } = await supabase.rpc('update_product_alert_threshold', {
    p_ma_hash_sp: params.maHashSp.trim().toUpperCase(),
    p_ten_sp_chuan: params.tenSpChuan.trim(),
    p_dac_trung_chuan: params.dacTrungChuan.trim() || 'STD',
    p_muc_canh_bao: params.mucCanhBao,
  });

  if (error) {
    throw new Error(error.message);
  }
  return data as UpdateProductAlertThresholdResult;
}

/**
 * Gọi RPC `update_product_category` để đổi nhóm hàng (`ma_loai`) đồng bộ
 * cho toàn bộ các lô `chi_tiet_san_pham` và `anh_xa_ten_hang` cùng bộ 3
 * `(ma_hash_sp, ten_sp_chuan, dac_trung_chuan)` trong cùng 1 transaction.
 */
export async function updateProductCategory(params: {
  maHashSp: string;
  tenSpChuan: string;
  dacTrungChuan: string;
  newMaLoai: string;
  newTenLoai?: string | null;
}): Promise<UpdateProductCategoryResult> {
  const cleanMaLoai = normalizeMaLoai(params.newMaLoai) || 'CHUNG';
  const cleanTenLoai =
    cleanMaLoai === 'CHUNG'
      ? 'Chưa phân loại'
      : params.newTenLoai?.trim() || cleanMaLoai;

  const { data, error } = await supabase.rpc('update_product_category', {
    p_ma_hash_sp: params.maHashSp.trim().toUpperCase(),
    p_ten_sp_chuan: params.tenSpChuan.trim(),
    p_dac_trung_chuan: params.dacTrungChuan.trim() || 'STD',
    p_ma_loai: cleanMaLoai,
    p_ten_loai: cleanTenLoai,
  });

  if (error) {
    throw new Error(error.message);
  }
  return data as UpdateProductCategoryResult;
}
