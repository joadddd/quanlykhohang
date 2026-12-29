import { useMemo, useState } from 'react';
import { Package, Search, X } from 'lucide-react';
import { formatNumber, formatVnd, formatYmdToVn } from '../../utils/formatters';
import type { LoaiDon } from '../../types/inventory';
import type { WarehouseProductOption } from './reviewHelpers';

interface ProductPickerModalProps {
  open: boolean;
  mode: LoaiDon;
  products: WarehouseProductOption[];
  currentKeyword?: string;
  onSelect: (option: WarehouseProductOption, specificMaSp?: string) => void;
  onClose: () => void;
}

export default function ProductPickerModal({
  open,
  mode,
  products,
  currentKeyword,
  onSelect,
  onClose,
}: ProductPickerModalProps) {
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.ten_sp.toLowerCase().includes(q) ||
        p.ma_loai.toLowerCase().includes(q) ||
        p.dac_trung.toLowerCase().includes(q) ||
        p.ma_hash_sp.toLowerCase().includes(q) ||
        p.batches.some((b) => b.ma_sp.toLowerCase().includes(q))
    );
  }, [products, search]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Chọn sản phẩm từ kho"
    >
      <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <div>
            <h3 className="font-bold text-slate-900 text-base">
              Chọn sản phẩm đang có trong kho
            </h3>
            {currentKeyword && (
              <p className="text-xs text-slate-500 mt-0.5">
                Đang đối chiếu dòng: <span className="font-medium text-slate-700">“{currentKeyword}”</span>
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Search */}
        <div className="px-5 py-3 border-b border-slate-100 bg-slate-50/70">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm theo tên sản phẩm, mã loại, đặc trưng hoặc mã lô..."
              className="w-full pl-10 pr-3.5 py-2 text-sm rounded-xl border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
          </div>
        </div>

        {/* Product List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-slate-500 text-sm space-y-2">
              <Package className="w-8 h-8 text-slate-300 mx-auto" />
              <p>Không tìm thấy sản phẩm phù hợp trong kho.</p>
            </div>
          ) : (
            filtered.map((item) => (
              <div
                key={item.key}
                className="rounded-xl border border-slate-200 hover:border-blue-300 bg-white p-3.5 transition-colors"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-700">
                        {item.ma_loai}
                      </span>
                      <span className="font-semibold text-sm text-slate-900">
                        {item.ten_sp}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      Đặc trưng: <span className="text-slate-700">{item.dac_trung}</span> • Hash:{' '}
                      <code className="text-[11px] bg-slate-100 px-1 rounded">{item.ma_hash_sp}</code>
                    </p>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <span
                      className={`text-xs font-semibold px-2.5 py-1 rounded-full ${
                        item.totalStock > 0
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-rose-50 text-rose-700'
                      }`}
                    >
                      Tồn: {formatNumber(item.totalStock)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onSelect(item);
                        onClose();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
                    >
                      {mode === 'BAN' ? 'Chọn (FIFO)' : 'Chọn SP'}
                    </button>
                  </div>
                </div>

                {/* Ở chế độ Bán hàng, cho phép chọn đích danh 1 lô còn tồn */}
                {mode === 'BAN' && item.batches.some((b) => b.so_luong_ton > 0) && (
                  <div className="mt-2.5 pt-2.5 border-t border-slate-100 flex flex-wrap gap-1.5">
                    {item.batches
                      .filter((b) => b.so_luong_ton > 0)
                      .map((batch) => (
                        <button
                          key={batch.ma_sp}
                          type="button"
                          onClick={() => {
                            onSelect(item, batch.ma_sp);
                            onClose();
                          }}
                          className="text-[11px] px-2 py-1 rounded-lg border border-slate-200 hover:border-blue-400 hover:bg-blue-50 text-slate-600 hover:text-blue-700 transition-colors cursor-pointer"
                        >
                          Lô <code>{batch.ma_sp}</code> ({formatYmdToVn(batch.ngay_nhap)} • tồn{' '}
                          {formatNumber(batch.so_luong_ton)} • vốn {formatVnd(Number(batch.gia_nhap))})
                        </button>
                      ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
