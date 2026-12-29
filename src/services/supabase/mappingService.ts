import { normalizeMaLoai, normalizeTuKhoaGoc } from '../../core/skuEngine';
import type { AnhXaTenHang, AnhXaTenHangUpsertInput } from '../../types/inventory';
import { fetchAllPaginated, supabase } from './client';

export async function fetchAllAnhXaTenHang(): Promise<AnhXaTenHang[]> {
  return fetchAllPaginated<AnhXaTenHang>((from, to) =>
    supabase
      .from('anh_xa_ten_hang')
      .select('*')
      .order('tu_khoa_goc', { ascending: true })
      .range(from, to)
  );
}

/**
 * Tra cứu hàng loạt từ khóa gốc (tự chuẩn hóa giống `ten_sp_chuan`).
 * Trả về Map<tu_khoa_goc_chuan, AnhXaTenHang>.
 */
export async function findAnhXaByKeywords(
  rawKeywords: string[]
): Promise<Map<string, AnhXaTenHang>> {
  const normalizedSet = new Set<string>();
  for (const kw of rawKeywords) {
    try {
      normalizedSet.add(normalizeTuKhoaGoc(kw));
    } catch {
      // Bỏ qua từ khóa rỗng
    }
  }

  const keys = Array.from(normalizedSet);
  const result = new Map<string, AnhXaTenHang>();
  if (keys.length === 0) return result;

  const chunkSize = 200;
  for (let i = 0; i < keys.length; i += chunkSize) {
    const chunk = keys.slice(i, i + chunkSize);
    const { data, error } = await supabase
      .from('anh_xa_ten_hang')
      .select('*')
      .in('tu_khoa_goc', chunk);

    if (error) {
      throw new Error(error.message);
    }
    for (const row of (data ?? []) as AnhXaTenHang[]) {
      result.set(row.tu_khoa_goc, row);
    }
  }

  return result;
}

/**
 * Lưu hoặc cập nhật ánh xạ tên hàng (`ON CONFLICT (user_id, tu_khoa_goc)`).
 * Luôn chuẩn hóa `ma_loai = normalizeMaLoai(ma_loai) || 'CHUNG'` và đảm bảo
 * các `ma_loai` liên quan đã tồn tại trong `loai_san_pham` trước khi upsert để tránh lỗi FK.
 */
export async function upsertAnhXaTenHang(
  input: AnhXaTenHangUpsertInput | AnhXaTenHangUpsertInput[]
): Promise<AnhXaTenHang[]> {
  const list = Array.isArray(input) ? input : [input];
  if (list.length === 0) return [];

  const { data: userData, error: userErr } = await supabase.auth.getUser();
  if (userErr || !userData.user) {
    throw new Error('Vui lòng đăng nhập trước khi lưu ánh xạ tên hàng.');
  }
  const userId = userData.user.id;

  const payload = list.map((item) => ({
    user_id: userId,
    tu_khoa_goc: normalizeTuKhoaGoc(item.tu_khoa_goc),
    ma_loai: normalizeMaLoai(item.ma_loai) || 'CHUNG',
    ten_sp: item.ten_sp.trim(),
    ten_sp_chuan: item.ten_sp_chuan.trim(),
    dac_trung: (item.dac_trung ?? '').trim() || 'STD',
    dac_trung_chuan: (item.dac_trung_chuan ?? '').trim() || 'STD',
    ma_hash_sp: item.ma_hash_sp.trim().toUpperCase(),
  }));

  // Đảm bảo mọi ma_loai đều đã tồn tại trong loai_san_pham (tránh lỗi FK)
  const uniqueCategories = Array.from(new Set(payload.map((p) => p.ma_loai)));
  const categoryRows = uniqueCategories.map((code) => ({
    user_id: userId,
    ma_loai: code,
    ten_loai: code === 'CHUNG' ? 'Chưa phân loại' : code,
  }));

  const { error: catErr } = await supabase
    .from('loai_san_pham')
    .upsert(categoryRows, { onConflict: 'user_id,ma_loai', ignoreDuplicates: true });

  if (catErr) {
    throw new Error(catErr.message);
  }

  const { data, error } = await supabase
    .from('anh_xa_ten_hang')
    .upsert(payload, { onConflict: 'user_id,tu_khoa_goc' })
    .select('*');

  if (error) {
    throw new Error(error.message);
  }
  return (data ?? []) as AnhXaTenHang[];
}

export async function deleteAnhXaTenHang(id: string): Promise<void> {
  const { error } = await supabase
    .from('anh_xa_ten_hang')
    .delete()
    .eq('id', id);

  if (error) {
    throw new Error(error.message);
  }
}
