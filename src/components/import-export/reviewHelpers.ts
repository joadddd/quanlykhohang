import {
  computeMaHashSp,
  getProductKey,
  normalizeDacTrung,
  normalizeTenSp,
  previewMaSp,
} from '../../core/skuEngine';
import type { ChiTietSanPham, LoaiDon } from '../../types/inventory';
import { formatYmdToVn } from '../../utils/formatters';

export interface ReviewRow {
  id: string;
  rowIndex: number;
  rawTenSp: string;
  maLoai: string;
  tenSp: string;
  dacTrung: string;
  maSp: string;
  soLuong: string;
  donGia: string;
  ngay: string; // YYYY-MM-DD
  ghiChu: string;
  tenSpChuan: string;
  dacTrungChuan: string;
  maHashSp: string;
  previewMaSp: string;
  rememberMapping: boolean;
  appliedMappingKey: string | null;
}

export interface WarehouseProductOption {
  key: string; // getProductKey(ma_hash_sp, ten_sp_chuan, dac_trung_chuan)
  ma_loai: string;
  ma_hash_sp: string;
  ten_sp: string;
  ten_sp_chuan: string;
  dac_trung: string;
  dac_trung_chuan: string;
  totalStock: number;
  latestPrice: number;
  batches: ChiTietSanPham[];
}

export interface RowEvaluation {
  status: 'valid' | 'warning' | 'error';
  issues: string[];
  lineTotal: number;
  availableStock?: number;
  lockedMaLoai?: string | null; // Tab NHAP: khóa chỉ đọc nếu SP đã có ma_loai thật (!== 'CHUNG')
  matchedMaLoai?: string | null; // Tab BAN: hiển thị chỉ đọc theo SP khớp trong kho
}

/**
 * Gom nhóm sản phẩm đang có trong kho theo đủ bộ 3 `(ma_hash_sp, ten_sp_chuan, dac_trung_chuan)`.
 */
export function groupWarehouseProducts(
  batches: ChiTietSanPham[]
): WarehouseProductOption[] {
  const map = new Map<string, WarehouseProductOption>();

  const sorted = [...batches].sort((a, b) => {
    if (a.ngay_nhap !== b.ngay_nhap) return a.ngay_nhap.localeCompare(b.ngay_nhap);
    return a.ma_sp.localeCompare(b.ma_sp);
  });

  for (const batch of sorted) {
    const key = getProductKey(batch.ma_hash_sp, batch.ten_sp_chuan, batch.dac_trung_chuan);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        key,
        ma_loai: batch.ma_loai,
        ma_hash_sp: batch.ma_hash_sp,
        ten_sp: batch.ten_sp,
        ten_sp_chuan: batch.ten_sp_chuan,
        dac_trung: batch.dac_trung,
        dac_trung_chuan: batch.dac_trung_chuan,
        totalStock: batch.so_luong_ton,
        latestPrice: Number(batch.gia_nhap),
        batches: [batch],
      });
    } else {
      existing.totalStock += batch.so_luong_ton;
      existing.batches.push(batch);
      existing.ten_sp = batch.ten_sp;
      existing.dac_trung = batch.dac_trung;
      existing.ma_loai = batch.ma_loai;
      existing.latestPrice = Number(batch.gia_nhap);
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (b.totalStock !== a.totalStock) return b.totalStock - a.totalStock;
    return a.ten_sp.localeCompare(b.ten_sp, 'vi');
  });
}

export async function recomputeRowIdentity(
  row: ReviewRow,
  fallbackDate: string
): Promise<ReviewRow> {
  const dacTrungDisplay = row.dacTrung.trim() || 'STD';
  const dacTrungChuan = normalizeDacTrung(dacTrungDisplay);

  let tenSpChuan = '';
  let maHashSp = '';
  let preview = '';

  try {
    if (row.tenSp.trim()) {
      tenSpChuan = normalizeTenSp(row.tenSp);
      maHashSp = await computeMaHashSp(tenSpChuan, dacTrungChuan);
      const effectiveDate = /^\d{4}-\d{2}-\d{2}$/.test(row.ngay.trim())
        ? row.ngay.trim()
        : fallbackDate;
      if (/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) {
        preview = previewMaSp(effectiveDate, maHashSp);
      }
    }
  } catch {
    tenSpChuan = '';
    maHashSp = '';
    preview = '';
  }

  return {
    ...row,
    tenSpChuan,
    dacTrungChuan,
    maHashSp,
    previewMaSp: preview,
  };
}

export function parseStrictPositiveInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const val = Number(trimmed);
  return Number.isSafeInteger(val) && val > 0 ? val : null;
}

export function parseNonNegativeNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed || !/^\d+(\.\d+)?$/.test(trimmed)) return null;
  const val = Number(trimmed);
  return Number.isFinite(val) && val >= 0 ? Math.round(val * 100) / 100 : null;
}

/**
 * Đánh giá toàn bộ các dòng ở Bước 2:
 * - Tuyệt đối KHÔNG đánh dấu vàng/đỏ chỉ vì thiếu `ma_loai`.
 * - Gom nhóm và tra cứu theo đủ bộ 3 `getProductKey(ma_hash_sp, ten_sp_chuan, dac_trung_chuan)`.
 * - Tab NHAP: phát hiện sản phẩm đã có `ma_loai` cụ thể (!== 'CHUNG') để khóa chỉ đọc khớp 100% RPC.
 * - Tab BAN: mô phỏng 2 lượt (đích danh `ma_sp` trước -> FIFO sau) và chỉ tính các lô `ngay_nhap <= ngayBan`.
 */
export function evaluateReviewRows(
  mode: LoaiDon,
  rows: ReviewRow[],
  warehouseBatches: ChiTietSanPham[],
  defaultDate: string
): Map<string, RowEvaluation> {
  const results = new Map<string, RowEvaluation>();

  interface DraftBatch {
    ma_sp: string;
    ma_loai: string;
    productKey: string;
    ngay_nhap: string;
    ton_nhap: number;
  }

  const warehouseProducts = groupWarehouseProducts(warehouseBatches);
  const warehouseByKey = new Map<string, WarehouseProductOption>(
    warehouseProducts.map((p) => [p.key, p])
  );
  const batchByMaSp = new Map<string, ChiTietSanPham>(
    warehouseBatches.map((b) => [b.ma_sp, b])
  );

  const draftByMaSp = new Map<string, DraftBatch>();
  const draftByProductKey = new Map<string, DraftBatch[]>();

  if (mode === 'BAN') {
    const sorted = [...warehouseBatches].sort((a, b) => {
      if (a.ngay_nhap !== b.ngay_nhap) return a.ngay_nhap.localeCompare(b.ngay_nhap);
      return a.ma_sp.localeCompare(b.ma_sp);
    });
    for (const b of sorted) {
      const pKey = getProductKey(b.ma_hash_sp, b.ten_sp_chuan, b.dac_trung_chuan);
      const item: DraftBatch = {
        ma_sp: b.ma_sp,
        ma_loai: b.ma_loai,
        productKey: pKey,
        ngay_nhap: b.ngay_nhap,
        ton_nhap: b.so_luong_ton,
      };
      draftByMaSp.set(b.ma_sp, item);
      const list = draftByProductKey.get(pKey) ?? [];
      list.push(item);
      draftByProductKey.set(pKey, list);
    }
  }

  const baseEval = new Map<
    string,
    {
      errors: string[];
      qty: number | null;
      price: number | null;
      lineTotal: number;
      cleanMaSp: string;
      effectiveDate: string;
      productKey: string | null;
      lockedMaLoai: string | null;
      matchedMaLoai: string | null;
    }
  >();

  for (const row of rows) {
    const errors: string[] = [];
    const cleanMaSp = row.maSp.trim();
    const qty = parseStrictPositiveInt(row.soLuong);
    const price = parseNonNegativeNumber(row.donGia);
    const rawNgay = row.ngay.trim();
    const validNgay = rawNgay === '' || /^\d{4}-\d{2}-\d{2}$/.test(rawNgay);
    const effectiveDate = rawNgay && validNgay ? rawNgay : defaultDate;

    const productKey =
      row.maHashSp && row.tenSpChuan
        ? getProductKey(row.maHashSp, row.tenSpChuan, row.dacTrungChuan || 'STD')
        : null;

    let lockedMaLoai: string | null = null;
    let matchedMaLoai: string | null = null;

    if (mode === 'NHAP') {
      if (!row.tenSp.trim() || !row.tenSpChuan || !row.maHashSp) {
        errors.push('Thiếu tên sản phẩm hợp lệ');
      }
      if (productKey) {
        const existing = warehouseByKey.get(productKey);
        if (existing && existing.ma_loai !== 'CHUNG') {
          lockedMaLoai = existing.ma_loai;
        }
      }
    } else {
      // Tab BAN: không bắt buộc ma_loai; chỉ cần ma_sp hoặc bộ 3 (ma_hash_sp, ten_sp_chuan, dac_trung_chuan)
      if (cleanMaSp) {
        matchedMaLoai = batchByMaSp.get(cleanMaSp)?.ma_loai ?? null;
      } else {
        if (!productKey) {
          errors.push('Thiếu tên sản phẩm để tra kho FIFO');
        } else {
          matchedMaLoai = warehouseByKey.get(productKey)?.ma_loai ?? null;
        }
      }
    }

    if (qty === null) errors.push('Số lượng phải là số nguyên dương (> 0)');
    if (price === null) errors.push('Đơn giá phải là số >= 0');
    if (!validNgay) errors.push('Ngày không đúng định dạng YYYY-MM-DD');

    const lineTotal = qty !== null && price !== null ? Math.round(qty * price * 100) / 100 : 0;

    baseEval.set(row.id, {
      errors,
      qty,
      price,
      lineTotal,
      cleanMaSp,
      effectiveDate,
      productKey,
      lockedMaLoai,
      matchedMaLoai,
    });
  }

  const stockInfo = new Map<string, { available: number; stockError?: string }>();

  if (mode === 'BAN') {
    // Lượt 1: Dòng chỉ định đích danh `ma_sp` TRƯỚC
    for (const row of rows) {
      const info = baseEval.get(row.id)!;
      if (!info.cleanMaSp || info.qty === null) continue;

      const batch = draftByMaSp.get(info.cleanMaSp);
      if (!batch) {
        stockInfo.set(row.id, {
          available: 0,
          stockError: `Không tìm thấy mã lô ${info.cleanMaSp} trong kho`,
        });
      } else if (batch.ngay_nhap > info.effectiveDate) {
        stockInfo.set(row.id, {
          available: 0,
          stockError: `Lô ${info.cleanMaSp} có ngày nhập (${formatYmdToVn(batch.ngay_nhap)}) sau ngày bán (${formatYmdToVn(info.effectiveDate)})`,
        });
      } else if (batch.ton_nhap < info.qty) {
        stockInfo.set(row.id, {
          available: batch.ton_nhap,
          stockError: `Lô ${info.cleanMaSp} không đủ tồn (cần ${info.qty}, khả dụng ${batch.ton_nhap})`,
        });
        batch.ton_nhap = 0;
      } else {
        stockInfo.set(row.id, { available: batch.ton_nhap });
        batch.ton_nhap -= info.qty;
      }
    }

    // Lượt 2: Dòng FIFO theo bộ 3 `getProductKey(...)` và chỉ lấy lô `ngay_nhap <= effectiveDate`
    for (const row of rows) {
      const info = baseEval.get(row.id)!;
      if (info.cleanMaSp || info.qty === null || !info.productKey) continue;

      const batches = draftByProductKey.get(info.productKey);
      if (!batches || batches.length === 0) {
        stockInfo.set(row.id, {
          available: 0,
          stockError: 'Không tìm thấy sản phẩm này trong kho',
        });
      } else {
        let eligible = 0;
        let totalAll = 0;
        for (const b of batches) {
          if (b.ton_nhap > 0) {
            totalAll += b.ton_nhap;
            if (b.ngay_nhap <= info.effectiveDate) {
              eligible += b.ton_nhap;
            }
          }
        }

        if (eligible < info.qty) {
          let stockError: string;
          if (totalAll >= info.qty) {
            stockError = `Thiếu tồn hợp lệ do có lô nhập sau ngày bán ${formatYmdToVn(info.effectiveDate)} (khả dụng: ${eligible}, tổng tồn cả lô nhập sau: ${totalAll})`;
          } else if (totalAll > eligible) {
            stockError = `Tồn kho không đủ (khả dụng theo ngày bán: ${eligible}, còn ${totalAll - eligible} thuộc lô nhập sau ngày bán)`;
          } else {
            stockError = `Tồn kho không đủ (cần ${info.qty}, khả dụng sau các dòng trước: ${eligible})`;
          }

          stockInfo.set(row.id, { available: eligible, stockError });
          for (const b of batches) {
            if (b.ngay_nhap <= info.effectiveDate && b.ton_nhap > 0) {
              b.ton_nhap = 0;
            }
          }
        } else {
          stockInfo.set(row.id, { available: eligible });
          let remaining = info.qty;
          for (const b of batches) {
            if (remaining <= 0) break;
            if (b.ngay_nhap > info.effectiveDate || b.ton_nhap <= 0) continue;
            const take = Math.min(remaining, b.ton_nhap);
            b.ton_nhap -= take;
            remaining -= take;
          }
        }
      }
    }
  }

  for (const row of rows) {
    const info = baseEval.get(row.id)!;
    const stock = stockInfo.get(row.id);
    const allErrors = [...info.errors];
    if (stock?.stockError) {
      allErrors.push(stock.stockError);
    }

    results.set(row.id, {
      status: allErrors.length > 0 ? 'error' : 'valid',
      issues: allErrors,
      lineTotal: info.lineTotal,
      availableStock: stock?.available,
      lockedMaLoai: info.lockedMaLoai,
      matchedMaLoai: info.matchedMaLoai,
    });
  }

  return results;
}
