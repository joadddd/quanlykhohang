import { Fragment, useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  FileJson,
  FileSpreadsheet,
  FolderPlus,
  Layers,
  Package,
  RefreshCw,
  Search,
  Tags,
  Trash2,
  X,
} from 'lucide-react';
import { getProductKey, normalizeMaLoai } from '../core/skuEngine';
import {
  downloadBackupExcel,
  downloadBackupJson,
  exportFullBackup,
} from '../services/supabase/backupService';
import {
  createLoaiSanPham,
  deleteLoaiSanPham,
  fetchAllChiTietSanPham,
  fetchAllLoaiSanPham,
  updateLoaiSanPhamTenLoai,
  updateProductAlertThreshold,
  updateProductCategory,
} from '../services/supabase/inventoryService';
import type { ChiTietSanPham, LoaiSanPham } from '../types/inventory';
import { formatNumber, formatVnd, formatYmdToVn } from '../utils/formatters';

type SubTab = 'stock' | 'categories';
type StockStatus = 'ok' | 'low' | 'out' | 'muted';

interface GroupedProduct {
  key: string; // getProductKey(ma_hash_sp, ten_sp_chuan, dac_trung_chuan)
  ma_loai: string;
  ma_hash_sp: string;
  ten_sp: string;
  ten_sp_chuan: string;
  dac_trung: string;
  dac_trung_chuan: string;
  totalStock: number;
  totalValue: number;
  mucCanhBao: number;
  status: StockStatus;
  batches: ChiTietSanPham[];
}

const STATUS_META: Record<StockStatus, { label: string; className: string }> = {
  ok: { label: 'Còn hàng', className: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  low: { label: 'Sắp hết', className: 'bg-amber-50 text-amber-800 border-amber-200' },
  out: { label: 'Hết hàng', className: 'bg-rose-50 text-rose-700 border-rose-200' },
  muted: { label: 'Đã tắt cảnh báo', className: 'bg-slate-100 text-slate-600 border-slate-200' },
};

const ITEMS_PER_PAGE = 25;

export default function InventoryPage() {
  const [subTab, setSubTab] = useState<SubTab>('stock');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const [categories, setCategories] = useState<LoaiSanPham[]>([]);
  const [batches, setBatches] = useState<ChiTietSanPham[]>([]);

  // Stock filters & pagination
  const [search, setSearch] = useState('');
  const [filterCategory, setFilterCategory] = useState('');
  const [filterStatus, setFilterStatus] = useState<'' | StockStatus>('');
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());
  const [page, setPage] = useState(1);

  // Inline edit muc_canh_bao (qua RPC update_product_alert_threshold)
  const [editingAlertKey, setEditingAlertKey] = useState<string | null>(null);
  const [editingAlertVal, setEditingAlertVal] = useState<string>('5');
  const [savingAlertKey, setSavingAlertKey] = useState<string | null>(null);

  // Modal đổi nhóm hàng ma_loai (qua RPC update_product_category)
  const [categoryTarget, setCategoryTarget] = useState<GroupedProduct | null>(null);
  const [nextCategoryCode, setNextCategoryCode] = useState('');
  const [nextCategoryName, setNextCategoryName] = useState('');
  const [savingProductCategory, setSavingProductCategory] = useState(false);

  // Category CRUD states
  const [newMaLoai, setNewMaLoai] = useState('');
  const [newTenLoai, setNewTenLoai] = useState('');
  const [creatingCat, setCreatingCat] = useState(false);
  const [editingCatCode, setEditingCatCode] = useState<string | null>(null);
  const [editingCatName, setEditingCatName] = useState('');
  const [savingCatCode, setSavingCatCode] = useState<string | null>(null);

  // Backup state
  const [exportingFormat, setExportingFormat] = useState<'json' | 'xlsx' | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [cats, allBatches] = await Promise.all([
        fetchAllLoaiSanPham(),
        fetchAllChiTietSanPham(),
      ]);
      setCategories(cats);
      setBatches(allBatches);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Không thể tải dữ liệu kho và danh mục.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Gộp chi_tiet_san_pham theo đủ bộ 3 getProductKey(ma_hash_sp, ten_sp_chuan, dac_trung_chuan)
  const groupedProducts = useMemo<GroupedProduct[]>(() => {
    const map = new Map<string, ChiTietSanPham[]>();
    for (const b of batches) {
      const key = getProductKey(b.ma_hash_sp, b.ten_sp_chuan, b.dac_trung_chuan);
      const list = map.get(key) ?? [];
      list.push(b);
      map.set(key, list);
    }

    const result: GroupedProduct[] = [];
    for (const [key, list] of map.entries()) {
      const sorted = [...list].sort((a, b) => {
        if (a.ngay_nhap !== b.ngay_nhap) return a.ngay_nhap.localeCompare(b.ngay_nhap);
        return a.ma_sp.localeCompare(b.ma_sp);
      });
      const latest = sorted[sorted.length - 1];
      const totalStock = sorted.reduce((sum, b) => sum + b.so_luong_ton, 0);
      const totalValue = sorted.reduce(
        (sum, b) => sum + Math.round(b.so_luong_ton * Number(b.gia_nhap) * 100) / 100,
        0
      );
      const mucCanhBao = sorted.reduce((max, b) => Math.max(max, b.muc_canh_bao), 0);

      let status: StockStatus;
      if (mucCanhBao === 0) {
        status = 'muted';
      } else if (totalStock === 0) {
        status = 'out';
      } else if (totalStock <= mucCanhBao) {
        status = 'low';
      } else {
        status = 'ok';
      }

      result.push({
        key,
        ma_loai: latest.ma_loai,
        ma_hash_sp: latest.ma_hash_sp,
        ten_sp: latest.ten_sp,
        ten_sp_chuan: latest.ten_sp_chuan,
        dac_trung: latest.dac_trung,
        dac_trung_chuan: latest.dac_trung_chuan,
        totalStock,
        totalValue,
        mucCanhBao,
        status,
        batches: sorted,
      });
    }

    return result.sort((a, b) => {
      if (a.ma_loai !== b.ma_loai) return a.ma_loai.localeCompare(b.ma_loai);
      return a.ten_sp.localeCompare(b.ten_sp, 'vi');
    });
  }, [batches]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return groupedProducts.filter((p) => {
      if (filterCategory && p.ma_loai !== filterCategory) return false;
      if (filterStatus && p.status !== filterStatus) return false;
      if (q) {
        const hit =
          p.ten_sp.toLowerCase().includes(q) ||
          p.dac_trung.toLowerCase().includes(q) ||
          p.ma_loai.toLowerCase().includes(q) ||
          p.ma_hash_sp.toLowerCase().includes(q) ||
          p.batches.some((b) => b.ma_sp.toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    });
  }, [groupedProducts, search, filterCategory, filterStatus]);

  useEffect(() => {
    setPage(1);
  }, [search, filterCategory, filterStatus]);

  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / ITEMS_PER_PAGE));
  const pagedProducts = useMemo(() => {
    const start = (page - 1) * ITEMS_PER_PAGE;
    return filteredProducts.slice(start, start + ITEMS_PER_PAGE);
  }, [filteredProducts, page]);

  const stockTotals = useMemo(() => {
    let units = 0;
    let value = 0;
    for (const p of filteredProducts) {
      units += p.totalStock;
      value += p.totalValue;
    }
    return { units, value };
  }, [filteredProducts]);

  const toggleExpand = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // Sửa mức cảnh báo qua RPC update_product_alert_threshold
  const handleSaveAlertThreshold = async (product: GroupedProduct) => {
    const parsed = Number(editingAlertVal.trim());
    if (!Number.isInteger(parsed) || parsed < 0) {
      setErrorMsg('Mức cảnh báo phải là số nguyên lớn hơn hoặc bằng 0 (0 = Tắt cảnh báo).');
      return;
    }

    setSavingAlertKey(product.key);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const res = await updateProductAlertThreshold({
        maHashSp: product.ma_hash_sp,
        tenSpChuan: product.ten_sp_chuan,
        dacTrungChuan: product.dac_trung_chuan,
        mucCanhBao: parsed,
      });
      setBatches((prev) =>
        prev.map((b) =>
          getProductKey(b.ma_hash_sp, b.ten_sp_chuan, b.dac_trung_chuan) === product.key
            ? { ...b, muc_canh_bao: res.muc_canh_bao }
            : b
        )
      );
      setEditingAlertKey(null);
      setInfoMsg(
        res.muc_canh_bao === 0
          ? `Đã tắt cảnh báo đồng bộ cho toàn bộ ${res.updated_batches} lô của "${product.ten_sp}".`
          : `Đã cập nhật mức cảnh báo = ${res.muc_canh_bao} đồng bộ cho toàn bộ ${res.updated_batches} lô của "${product.ten_sp}".`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Không thể cập nhật mức cảnh báo.'
      );
    } finally {
      setSavingAlertKey(null);
    }
  };

  // Mở hộp thoại đổi nhóm hàng (ma_loai)
  const handleOpenCategoryModal = (product: GroupedProduct) => {
    setCategoryTarget(product);
    setNextCategoryCode(product.ma_loai);
    const existingCat = categories.find((c) => c.ma_loai === product.ma_loai);
    setNextCategoryName(existingCat?.ten_loai ?? '');
  };

  // Lưu đổi nhóm hàng qua RPC update_product_category
  const handleSaveProductCategory = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!categoryTarget) return;

    setSavingProductCategory(true);
    setErrorMsg(null);
    setInfoMsg(null);

    try {
      const normalized = normalizeMaLoai(nextCategoryCode) || 'CHUNG';
      const existingCat = categories.find((c) => c.ma_loai === normalized);
      const res = await updateProductCategory({
        maHashSp: categoryTarget.ma_hash_sp,
        tenSpChuan: categoryTarget.ten_sp_chuan,
        dacTrungChuan: categoryTarget.dac_trung_chuan,
        newMaLoai: normalized,
        newTenLoai: existingCat ? existingCat.ten_loai : nextCategoryName.trim() || normalized,
      });

      await loadData();
      setInfoMsg(
        `Đã chuyển "${categoryTarget.ten_sp}" sang nhóm ${res.ma_loai} đồng bộ cho ${res.updated_batches} lô hàng và bảng ánh xạ (mã lô ma_sp và lịch sử đơn hàng giữ nguyên).`
      );
      setCategoryTarget(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Không thể đổi nhóm hàng cho sản phẩm.'
      );
    } finally {
      setSavingProductCategory(false);
    }
  };

  const handleCreateCategory = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    const normalized = normalizeMaLoai(newMaLoai);
    if (!normalized) {
      setErrorMsg('Mã loại không hợp lệ (chỉ gồm chữ cái và số sau khi chuẩn hóa).');
      return;
    }
    if (!newTenLoai.trim()) {
      setErrorMsg('Vui lòng nhập tên loại sản phẩm.');
      return;
    }

    setCreatingCat(true);
    try {
      const created = await createLoaiSanPham(normalized, newTenLoai.trim());
      setCategories((prev) =>
        [...prev, created].sort((a, b) => a.ma_loai.localeCompare(b.ma_loai))
      );
      setNewMaLoai('');
      setNewTenLoai('');
      setInfoMsg(`Đã thêm loại sản phẩm "${created.ma_loai} - ${created.ten_loai}".`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể thêm loại sản phẩm.');
    } finally {
      setCreatingCat(false);
    }
  };

  const handleSaveCategoryName = async (maLoai: string) => {
    if (!editingCatName.trim()) {
      setErrorMsg('Tên loại sản phẩm không được để trống.');
      return;
    }
    setSavingCatCode(maLoai);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const updated = await updateLoaiSanPhamTenLoai(maLoai, editingCatName.trim());
      setCategories((prev) =>
        prev.map((c) => (c.ma_loai === maLoai ? updated : c))
      );
      setEditingCatCode(null);
      setInfoMsg(`Đã cập nhật tên loại "${maLoai}" thành "${updated.ten_loai}".`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể cập nhật tên loại.');
    } finally {
      setSavingCatCode(null);
    }
  };

  const handleDeleteCategory = async (cat: LoaiSanPham) => {
    const confirmed = window.confirm(
      `Xóa danh mục "${cat.ma_loai} - ${cat.ten_loai}"?\n(Lưu ý: Không thể xóa nếu đã có sản phẩm hoặc ánh xạ tên hàng thuộc loại này.)`
    );
    if (!confirmed) return;

    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await deleteLoaiSanPham(cat.ma_loai);
      setCategories((prev) => prev.filter((c) => c.ma_loai !== cat.ma_loai));
      setInfoMsg(`Đã xóa danh mục "${cat.ma_loai}".`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể xóa danh mục.';
      setErrorMsg(
        msg.toLowerCase().includes('foreign key')
          ? `Không thể xóa loại "${cat.ma_loai}" vì đang có lô hàng hoặc ánh xạ sử dụng mã loại này.`
          : msg
      );
    }
  };

  const handleExportBackup = async (format: 'json' | 'xlsx') => {
    setExportingFormat(format);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const payload = await exportFullBackup();
      if (format === 'json') {
        downloadBackupJson(payload);
      } else {
        downloadBackupExcel(payload);
      }
      const totalRecords =
        payload.tables.loai_san_pham.length +
        payload.tables.chi_tiet_san_pham.length +
        payload.tables.don_hang.length +
        payload.tables.chi_tiet_don_hang.length +
        payload.tables.anh_xa_ten_hang.length;
      setInfoMsg(
        `Đã xuất sao lưu ${format === 'json' ? 'JSON' : 'Excel (.xlsx - 5 sheet)'} thành công (${formatNumber(totalRecords)} bản ghi từ 5 bảng).`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? `Xuất sao lưu thất bại: ${err.message}` : 'Xuất sao lưu thất bại.'
      );
    } finally {
      setExportingFormat(null);
    }
  };

  const normalizedNewMaLoaiPreview = normalizeMaLoai(newMaLoai);
  const normalizedModalCategoryPreview = normalizeMaLoai(nextCategoryCode) || 'CHUNG';
  const modalCategoryExists = categories.some(
    (c) => c.ma_loai === normalizedModalCategoryPreview
  );

  return (
    <div className="space-y-5">
      {/* Header & Nút Sao lưu */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Kho &amp; Danh mục</h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Quản lý tồn kho theo từng lô FIFO, đổi nhóm hàng đồng bộ, mức cảnh báo và sao lưu dữ liệu
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={exportingFormat !== null}
            onClick={() => void handleExportBackup('json')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 hover:border-blue-300 hover:bg-blue-50 text-xs font-semibold text-slate-700 hover:text-blue-700 transition-colors cursor-pointer disabled:opacity-50"
          >
            <FileJson className="w-4 h-4 text-blue-600" />
            {exportingFormat === 'json' ? 'Đang xuất...' : 'Sao lưu JSON'}
          </button>

          <button
            type="button"
            disabled={exportingFormat !== null}
            onClick={() => void handleExportBackup('xlsx')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 hover:border-emerald-300 hover:bg-emerald-50 text-xs font-semibold text-slate-700 hover:text-emerald-700 transition-colors cursor-pointer disabled:opacity-50"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
            {exportingFormat === 'xlsx' ? 'Đang xuất...' : 'Sao lưu Excel (.xlsx)'}
          </button>

          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 hover:border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Làm mới
          </button>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="bg-white rounded-2xl border border-slate-200 p-1.5 inline-grid grid-cols-2 w-full sm:w-auto gap-1.5 shadow-2xs">
        <button
          type="button"
          onClick={() => setSubTab('stock')}
          className={`inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-colors cursor-pointer ${
            subTab === 'stock'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Package className="w-4 h-4" />
          Tồn kho ({formatNumber(groupedProducts.length)} SP)
        </button>
        <button
          type="button"
          onClick={() => setSubTab('categories')}
          className={`inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-colors cursor-pointer ${
            subTab === 'categories'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Tags className="w-4 h-4" />
          Danh mục loại ({formatNumber(categories.length)})
        </button>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 flex items-start gap-2.5"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      {infoMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Download className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{infoMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setInfoMsg(null)}
            className="text-emerald-600 hover:text-emerald-800 p-0.5 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* TAB 1: DANH SÁCH TỒN KHO GỘP THEO BỘ 3 */}
      {subTab === 'stock' && (
        <div className="space-y-4">
          {/* Thanh tìm kiếm & lọc */}
          <div className="bg-white rounded-2xl border border-slate-200 p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 shadow-2xs">
            <div className="relative sm:col-span-2">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm tên sản phẩm, đặc trưng, mã lô (ma_sp)..."
                className="w-full pl-9 pr-3 py-2 text-sm rounded-xl border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>

            <select
              value={filterCategory}
              onChange={(e) => setFilterCategory(e.target.value)}
              aria-label="Lọc theo loại sản phẩm"
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            >
              <option value="">Tất cả loại sản phẩm</option>
              {categories.map((c) => (
                <option key={c.ma_loai} value={c.ma_loai}>
                  {c.ma_loai} — {c.ten_loai}
                </option>
              ))}
            </select>

            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value as '' | StockStatus)}
              aria-label="Lọc theo trạng thái tồn kho"
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            >
              <option value="">Tất cả trạng thái</option>
              <option value="ok">Còn hàng</option>
              <option value="low">Sắp hết</option>
              <option value="out">Hết hàng</option>
              <option value="muted">Đã tắt cảnh báo</option>
            </select>
          </div>

          {/* Tóm tắt bộ lọc */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 px-1">
            <span>
              Đang hiển thị <strong>{formatNumber(filteredProducts.length)}</strong> sản phẩm (
              <strong>{formatNumber(stockTotals.units)}</strong> đơn vị tồn)
            </span>
            <span>
              Tổng giá trị tồn theo bộ lọc:{' '}
              <strong className="text-slate-900">{formatVnd(stockTotals.value)}</strong>
            </span>
          </div>

          {/* Bảng sản phẩm gộp */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="min-w-[880px] w-full text-xs sm:text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <th className="px-3 py-3 w-10"></th>
                    <th className="px-3 py-3 text-left font-semibold">Nhóm hàng</th>
                    <th className="px-3 py-3 text-left font-semibold">Sản phẩm</th>
                    <th className="px-3 py-3 text-left font-semibold">Đặc trưng</th>
                    <th className="px-3 py-3 text-right font-semibold">Tổng tồn</th>
                    <th className="px-3 py-3 text-right font-semibold">Giá trị tồn</th>
                    <th className="px-3 py-3 text-center font-semibold">Mức cảnh báo</th>
                    <th className="px-3 py-3 text-center font-semibold">Trạng thái</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading && batches.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                        Đang tải dữ liệu tồn kho...
                      </td>
                    </tr>
                  ) : pagedProducts.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                        Không có sản phẩm nào phù hợp với điều kiện lọc.
                      </td>
                    </tr>
                  ) : (
                    pagedProducts.map((product) => {
                      const isExpanded = expandedKeys.has(product.key);
                      const isEditingAlert = editingAlertKey === product.key;
                      const isSavingAlert = savingAlertKey === product.key;
                      const badge = STATUS_META[product.status];

                      return (
                        <Fragment key={product.key}>
                          <tr className="hover:bg-slate-50/70">
                            <td className="px-3 py-3 text-center">
                              <button
                                type="button"
                                onClick={() => toggleExpand(product.key)}
                                aria-label={isExpanded ? 'Thu gọn danh sách lô' : 'Xem từng lô'}
                                className="p-1 rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 cursor-pointer"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="w-4 h-4" />
                                ) : (
                                  <ChevronRight className="w-4 h-4" />
                                )}
                              </button>
                            </td>

                            {/* Nhóm hàng + nút Đổi nhóm */}
                            <td className="px-3 py-3">
                              <button
                                type="button"
                                onClick={() => handleOpenCategoryModal(product)}
                                title="Bấm để đổi nhóm hàng đồng bộ cho mọi lô của sản phẩm này"
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                                  product.ma_loai === 'CHUNG'
                                    ? 'bg-slate-50 border-slate-300 text-slate-600 hover:border-blue-400 hover:bg-blue-50 hover:text-blue-700'
                                    : 'bg-blue-50/60 border-blue-200 text-blue-800 hover:bg-blue-100'
                                }`}
                              >
                                <span>{product.ma_loai}</span>
                                <Edit3 className="w-3 h-3 opacity-60" />
                              </button>
                            </td>

                            <td className="px-3 py-3">
                              <p className="font-semibold text-slate-900">{product.ten_sp}</p>
                              <p className="text-[11px] text-slate-400 flex items-center gap-1.5 mt-0.5">
                                <Layers className="w-3 h-3" />
                                {product.batches.length} lô • Hash:{' '}
                                <code>{product.ma_hash_sp}</code>
                              </p>
                            </td>
                            <td className="px-3 py-3 text-slate-600">{product.dac_trung}</td>
                            <td className="px-3 py-3 text-right font-bold text-slate-900">
                              {formatNumber(product.totalStock)}
                            </td>
                            <td className="px-3 py-3 text-right font-medium text-slate-800 whitespace-nowrap">
                              {formatVnd(product.totalValue)}
                            </td>
                            <td className="px-3 py-3 text-center">
                              {isEditingAlert ? (
                                <div className="inline-flex flex-col items-center gap-1">
                                  <div className="inline-flex items-center gap-1">
                                    <input
                                      type="number"
                                      min={0}
                                      step={1}
                                      value={editingAlertVal}
                                      onChange={(e) => setEditingAlertVal(e.target.value)}
                                      className="w-16 rounded-lg border border-blue-400 bg-white px-2 py-1 text-xs text-center font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                                    />
                                    <button
                                      type="button"
                                      disabled={isSavingAlert}
                                      onClick={() => void handleSaveAlertThreshold(product)}
                                      aria-label="Lưu mức cảnh báo"
                                      className="p-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer disabled:opacity-50"
                                    >
                                      <Check className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingAlertKey(null)}
                                      aria-label="Hủy sửa"
                                      className="p-1 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 cursor-pointer"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                  <span className="text-[10px] text-slate-500">
                                    0 = Tắt cảnh báo
                                  </span>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingAlertKey(product.key);
                                    setEditingAlertVal(String(product.mucCanhBao));
                                  }}
                                  title="Bấm để sửa mức cảnh báo (0 = Tắt cảnh báo)"
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 hover:border-blue-300 hover:bg-blue-50 text-xs font-semibold text-slate-700 hover:text-blue-700 cursor-pointer"
                                >
                                  <span>
                                    {product.mucCanhBao === 0 ? '0 (Tắt)' : product.mucCanhBao}
                                  </span>
                                  <Edit3 className="w-3 h-3 text-slate-400" />
                                </button>
                              )}
                            </td>
                            <td className="px-3 py-3 text-center">
                              <span
                                className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold border ${badge.className}`}
                              >
                                {badge.label}
                              </span>
                            </td>
                          </tr>

                          {/* Bảng con hiển thị từng lô ma_sp */}
                          {isExpanded && (
                            <tr className="bg-slate-50/90">
                              <td colSpan={8} className="px-4 sm:px-8 py-3">
                                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                                  <div className="px-3.5 py-2 bg-slate-100/70 border-b border-slate-200 text-xs font-semibold text-slate-700">
                                    Chi tiết {product.batches.length} lô hàng (thứ tự xuất FIFO từ
                                    trên xuống)
                                  </div>
                                  <table className="min-w-full text-xs">
                                    <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
                                      <tr>
                                        <th className="px-3.5 py-2 text-left">Mã lô (ma_sp)</th>
                                        <th className="px-3.5 py-2 text-left">Ngày nhập</th>
                                        <th className="px-3.5 py-2 text-right">Giá nhập</th>
                                        <th className="px-3.5 py-2 text-right">Tồn kho lô</th>
                                        <th className="px-3.5 py-2 text-right">Giá trị lô</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {product.batches.map((b) => (
                                        <tr
                                          key={b.ma_sp}
                                          className={
                                            b.so_luong_ton === 0
                                              ? 'text-slate-400'
                                              : 'text-slate-800'
                                          }
                                        >
                                          <td className="px-3.5 py-2 font-mono font-semibold">
                                            {b.ma_sp}
                                          </td>
                                          <td className="px-3.5 py-2">
                                            {formatYmdToVn(b.ngay_nhap)}
                                          </td>
                                          <td className="px-3.5 py-2 text-right">
                                            {formatVnd(Number(b.gia_nhap))}
                                          </td>
                                          <td className="px-3.5 py-2 text-right font-semibold">
                                            {formatNumber(b.so_luong_ton)}
                                          </td>
                                          <td className="px-3.5 py-2 text-right">
                                            {formatVnd(b.so_luong_ton * Number(b.gia_nhap))}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                <span>
                  Trang <strong>{page}</strong> / {totalPages}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Trước
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                  >
                    Sau
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: QUẢN LÝ DANH MỤC loai_san_pham (CHỈ SỬA ten_loai) */}
      {subTab === 'categories' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form
            onSubmit={handleCreateCategory}
            className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 h-fit shadow-2xs"
          >
            <div className="flex items-center gap-2">
              <FolderPlus className="w-5 h-5 text-blue-600" />
              <h2 className="font-bold text-slate-900 text-base">Thêm loại sản phẩm mới</h2>
            </div>

            <div>
              <label
                htmlFor="cat-code"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Mã loại (tự chuẩn hóa in hoa không dấu) *
              </label>
              <input
                id="cat-code"
                type="text"
                required
                value={newMaLoai}
                onChange={(e) => setNewMaLoai(e.target.value)}
                placeholder="VD: AO, NUOC, GIAY"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
              {newMaLoai.trim() && (
                <p className="text-[11px] text-slate-500 mt-1">
                  Mã sẽ lưu:{' '}
                  <code className="font-bold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded">
                    {normalizedNewMaLoaiPreview || '(không hợp lệ)'}
                  </code>
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="cat-name"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Tên loại sản phẩm *
              </label>
              <input
                id="cat-name"
                type="text"
                required
                value={newTenLoai}
                onChange={(e) => setNewTenLoai(e.target.value)}
                placeholder="VD: Áo thời trang"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>

            <button
              type="submit"
              disabled={creatingCat}
              className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50"
            >
              {creatingCat ? 'Đang tạo...' : 'Thêm danh mục'}
            </button>
          </form>

          <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
            <div className="px-5 py-4 border-b border-slate-100">
              <h2 className="font-bold text-slate-900 text-base">
                Danh sách loại sản phẩm ({formatNumber(categories.length)})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Khóa <code>ma_loai</code> được cố định sau khi tạo; bạn chỉ có thể sửa tên hiển
                thị (<code>ten_loai</code>). Để chuyển sản phẩm sang nhóm khác, dùng nút đổi nhóm
                ngay ở tab Tồn kho.
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="min-w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
                    <th className="px-4 py-3 text-left font-semibold w-36">Mã loại (khóa)</th>
                    <th className="px-4 py-3 text-left font-semibold">Tên loại</th>
                    <th className="px-4 py-3 text-right font-semibold w-32">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {categories.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-4 py-8 text-center text-slate-500 text-sm">
                        Chưa có loại sản phẩm nào.
                      </td>
                    </tr>
                  ) : (
                    categories.map((cat) => {
                      const isEditing = editingCatCode === cat.ma_loai;
                      const isSaving = savingCatCode === cat.ma_loai;
                      return (
                        <tr key={cat.ma_loai} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3">
                            <code className="px-2 py-1 rounded-md bg-slate-100 text-slate-800 font-bold text-xs">
                              {cat.ma_loai}
                            </code>
                          </td>
                          <td className="px-4 py-3">
                            {isEditing ? (
                              <input
                                type="text"
                                autoFocus
                                value={editingCatName}
                                onChange={(e) => setEditingCatName(e.target.value)}
                                className="w-full rounded-lg border border-blue-400 px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                              />
                            ) : (
                              <span className="font-medium text-slate-900">{cat.ten_loai}</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            {isEditing ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() => void handleSaveCategoryName(cat.ma_loai)}
                                  className="p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer disabled:opacity-50"
                                  aria-label="Lưu tên loại"
                                >
                                  <Check className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingCatCode(null)}
                                  className="p-1.5 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 cursor-pointer"
                                  aria-label="Hủy"
                                >
                                  <X className="w-4 h-4" />
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingCatCode(cat.ma_loai);
                                    setEditingCatName(cat.ten_loai);
                                  }}
                                  title="Sửa tên loại"
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 cursor-pointer"
                                >
                                  <Edit3 className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteCategory(cat)}
                                  title="Xóa danh mục"
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* MODAL ĐỔI NHÓM HÀNG (ma_loai) QUA RPC update_product_category */}
      {categoryTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Đổi nhóm hàng cho sản phẩm"
        >
          <form
            onSubmit={handleSaveProductCategory}
            className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3">
              <div>
                <h3 className="font-bold text-slate-900 text-base">Đổi nhóm hàng</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {categoryTarget.ten_sp} ({categoryTarget.dac_trung}) •{' '}
                  {categoryTarget.batches.length} lô
                </p>
              </div>
              <button
                type="button"
                disabled={savingProductCategory}
                onClick={() => setCategoryTarget(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <p className="text-xs text-blue-800 bg-blue-50 border border-blue-100 rounded-xl px-3.5 py-2.5">
                Đổi nhóm hàng sẽ đồng bộ toàn bộ các lô và ánh xạ tên hàng của sản phẩm này trong
                1 giao dịch — <strong>không làm thay đổi mã lô (ma_sp) hay lịch sử đơn hàng</strong>.
              </p>

              <div>
                <label
                  htmlFor="product-cat-input"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Chọn nhóm có sẵn hoặc nhập mã nhóm mới (để trống = CHUNG)
                </label>
                <input
                  id="product-cat-input"
                  type="text"
                  list="product-change-category-list"
                  value={nextCategoryCode}
                  onChange={(e) => setNextCategoryCode(e.target.value)}
                  placeholder="VD: AO, NUOC, GIAY..."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm uppercase focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                />
                <datalist id="product-change-category-list">
                  <option value="CHUNG">Chưa phân loại</option>
                  {categories
                    .filter((c) => c.ma_loai !== 'CHUNG')
                    .map((c) => (
                      <option key={c.ma_loai} value={c.ma_loai}>
                        {c.ten_loai}
                      </option>
                    ))}
                </datalist>
                <p className="text-[11px] text-slate-500 mt-1">
                  Mã nhóm sẽ áp dụng:{' '}
                  <code className="font-bold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded">
                    {normalizedModalCategoryPreview}
                  </code>
                </p>
              </div>

              {!modalCategoryExists && normalizedModalCategoryPreview !== 'CHUNG' && (
                <div>
                  <label
                    htmlFor="product-cat-new-name"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Tên nhóm mới (tùy chọn — tự tạo trong danh mục)
                  </label>
                  <input
                    id="product-cat-new-name"
                    type="text"
                    value={nextCategoryName}
                    onChange={(e) => setNextCategoryName(e.target.value)}
                    placeholder={`VD: Nhóm ${normalizedModalCategoryPreview}`}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                  />
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={savingProductCategory}
                onClick={() => setCategoryTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-sm font-medium cursor-pointer disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={savingProductCategory}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
              >
                {savingProductCategory ? 'Đang đồng bộ...' : 'Lưu đổi nhóm'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
