import { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  BookmarkCheck,
  CheckCircle2,
  Lock,
  PackageSearch,
  Plus,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  LoaiDon,
  LoaiSanPham,
  SalesInvoiceErrorItem,
} from '../../types/inventory';
import { formatNumber, formatVnd } from '../../utils/formatters';
import ProductPickerModal from './ProductPickerModal';
import type {
  ReviewRow,
  RowEvaluation,
  WarehouseProductOption,
} from './reviewHelpers';

interface Step2ReviewTableProps {
  mode: LoaiDon;
  rows: ReviewRow[];
  evaluations: Map<string, RowEvaluation>;
  categories: LoaiSanPham[];
  warehouseProducts: WarehouseProductOption[];
  invoiceNote: string;
  onChangeInvoiceNote: (note: string) => void;
  onUpdateRow: (rowId: string, patch: Partial<ReviewRow>) => void;
  onPickWarehouseProduct: (
    rowId: string,
    product: WarehouseProductOption,
    specificMaSp?: string
  ) => void;
  onAddEmptyRow: () => void;
  onRemoveRow: (rowId: string) => void;
  onBackToStep1: () => void;
  onConfirmSubmit: () => void;
  submitting: boolean;
  serverErrorMessage: string | null;
  serverSalesErrors: SalesInvoiceErrorItem[];
}

export default function Step2ReviewTable({
  mode,
  rows,
  evaluations,
  categories,
  warehouseProducts,
  invoiceNote,
  onChangeInvoiceNote,
  onUpdateRow,
  onPickWarehouseProduct,
  onAddEmptyRow,
  onRemoveRow,
  onBackToStep1,
  onConfirmSubmit,
  submitting,
  serverErrorMessage,
  serverSalesErrors,
}: Step2ReviewTableProps) {
  const [pickerRowId, setPickerRowId] = useState<string | null>(null);

  const summary = useMemo(() => {
    let validCount = 0;
    let warningCount = 0;
    let errorCount = 0;
    let totalAmount = 0;
    let rememberCount = 0;

    for (const r of rows) {
      const ev = evaluations.get(r.id);
      if (ev) {
        if (ev.status === 'valid') validCount++;
        else if (ev.status === 'warning') warningCount++;
        else errorCount++;
        totalAmount += ev.lineTotal;
      }
      if (r.rememberMapping && r.rawTenSp.trim()) {
        rememberCount++;
      }
    }

    return { validCount, warningCount, errorCount, totalAmount, rememberCount };
  }, [rows, evaluations]);

  const pickerRow = rows.find((r) => r.id === pickerRowId) ?? null;
  const canSubmit = rows.length > 0 && summary.errorCount === 0 && !submitting;

  return (
    <div className="space-y-4">
      {/* Thẻ tóm tắt nhanh */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 px-4 py-3">
          <p className="text-xs text-slate-500">Tổng số dòng</p>
          <p className="text-lg font-bold text-slate-900 mt-0.5">{formatNumber(rows.length)}</p>
        </div>
        <div className="bg-white rounded-xl border border-emerald-200 px-4 py-3">
          <p className="text-xs text-emerald-700">Dòng hợp lệ</p>
          <p className="text-lg font-bold text-emerald-700 mt-0.5">
            {formatNumber(summary.validCount + summary.warningCount)}
          </p>
        </div>
        <div
          className={`bg-white rounded-xl border px-4 py-3 ${
            summary.errorCount > 0 ? 'border-rose-300 bg-rose-50/40' : 'border-slate-200'
          }`}
        >
          <p className={`text-xs ${summary.errorCount > 0 ? 'text-rose-700' : 'text-slate-500'}`}>
            Dòng cần sửa / lỗi
          </p>
          <p
            className={`text-lg font-bold mt-0.5 ${
              summary.errorCount > 0 ? 'text-rose-700' : 'text-slate-900'
            }`}
          >
            {formatNumber(summary.errorCount)}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-blue-200 bg-blue-50/30 px-4 py-3">
          <p className="text-xs text-blue-700">Tổng tiền dự kiến</p>
          <p className="text-lg font-bold text-blue-700 mt-0.5 truncate">
            {formatVnd(summary.totalAmount)}
          </p>
        </div>
      </div>

      {/* Hiển thị lỗi chi tiết từ Server (giữ nguyên bảng Bước 2 để sửa tiếp) */}
      {(serverErrorMessage || serverSalesErrors.length > 0) && (
        <div
          role="alert"
          className="rounded-2xl border-2 border-rose-300 bg-rose-50 p-4 space-y-2.5"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div className="space-y-1 text-sm text-rose-800">
              <p className="font-bold text-rose-900">
                Chưa thể xác nhận đơn hàng — toàn bộ dữ liệu bạn đang chỉnh vẫn được giữ nguyên
              </p>
              {serverErrorMessage && <p>{serverErrorMessage}</p>}
            </div>
          </div>

          {serverSalesErrors.length > 0 && (
            <div className="overflow-x-auto bg-white rounded-xl border border-rose-200">
              <table className="min-w-full text-xs">
                <thead className="bg-rose-50/70 text-rose-900 border-b border-rose-200">
                  <tr>
                    <th className="px-3 py-2 text-left">Dòng</th>
                    <th className="px-3 py-2 text-left">Sản phẩm / Mã lô</th>
                    <th className="px-3 py-2 text-right">Cần bán</th>
                    <th className="px-3 py-2 text-right">Khả dụng</th>
                    <th className="px-3 py-2 text-left">Lý do</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-rose-100">
                  {serverSalesErrors.map((err, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2 font-semibold text-rose-700">#{err.row_index}</td>
                      <td className="px-3 py-2 text-slate-800">
                        {err.ten_sp || '—'}
                        {err.dac_trung ? ` (${err.dac_trung})` : ''}
                        {err.ma_sp && (
                          <code className="ml-1.5 text-[11px] bg-slate-100 px-1 rounded">
                            {err.ma_sp}
                          </code>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-medium">{err.can_ban}</td>
                      <td className="px-3 py-2 text-right font-medium text-rose-700">
                        {err.ton_kha_dung}
                      </td>
                      <td className="px-3 py-2 text-rose-700">{err.ly_do}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Bảng kiểm duyệt & chỉnh sửa trực tiếp */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-bold text-slate-900 text-sm sm:text-base">
              Kiểm duyệt &amp; bổ sung từng dòng ({mode === 'NHAP' ? 'Nhập kho' : 'Bán hàng'})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {mode === 'NHAP'
                ? 'Xanh: hợp lệ • Đỏ: thiếu tên/SL/giá. Mã loại để trống sẽ mặc định vào nhóm CHUNG.'
                : 'Xanh: hợp lệ • Đỏ: chưa tìm thấy SP, vượt tồn cộng dồn hoặc có lô nhập sau ngày bán.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onAddEmptyRow}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:border-blue-300 hover:bg-blue-50 text-xs font-medium text-slate-700 hover:text-blue-700 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Thêm dòng
          </button>
        </div>

        <datalist id="warehouse-category-list">
          <option value="CHUNG">Chưa phân loại</option>
          {categories
            .filter((cat) => cat.ma_loai !== 'CHUNG')
            .map((cat) => (
              <option key={cat.ma_loai} value={cat.ma_loai}>
                {cat.ten_loai}
              </option>
            ))}
        </datalist>

        <div className="overflow-x-auto">
          <table className="min-w-[1080px] w-full text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <th className="px-3 py-2.5 text-left w-14">TT</th>
                <th className="px-2.5 py-2.5 text-left w-36">
                  {mode === 'NHAP' ? 'Mã loại (tùy chọn)' : 'Nhóm hàng'}
                </th>
                <th className="px-2.5 py-2.5 text-left min-w-[210px]">Tên sản phẩm *</th>
                <th className="px-2.5 py-2.5 text-left w-40">Đặc trưng</th>
                <th className="px-2.5 py-2.5 text-left w-44">
                  {mode === 'NHAP' ? 'Mã SP dự kiến' : 'Mã lô đích danh / FIFO'}
                </th>
                <th className="px-2.5 py-2.5 text-left w-32">Ngày</th>
                <th className="px-2.5 py-2.5 text-right w-24">SL *</th>
                <th className="px-2.5 py-2.5 text-right w-32">
                  {mode === 'NHAP' ? 'Giá nhập *' : 'Đơn giá *'}
                </th>
                <th className="px-2.5 py-2.5 text-right w-28">Thành tiền</th>
                <th className="px-2.5 py-2.5 text-center w-24" title="Lưu vào bảng ánh xạ tên hàng">
                  Ghi nhớ
                </th>
                <th className="px-2 py-2.5 text-center w-10"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row) => {
                const ev = evaluations.get(row.id) ?? {
                  status: 'valid' as const,
                  issues: [],
                  lineTotal: 0,
                };
                const rowTone =
                  ev.status === 'error'
                    ? 'bg-rose-50/60'
                    : ev.status === 'warning'
                    ? 'bg-amber-50/50'
                    : 'bg-emerald-50/25';

                return (
                  <tr key={row.id} className={`${rowTone} align-top`}>
                    {/* Trạng thái */}
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-1.5">
                        {ev.status === 'valid' && (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        )}
                        {ev.status === 'warning' && (
                          <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                        )}
                        {ev.status === 'error' && (
                          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                        )}
                        <span className="font-mono text-[11px] text-slate-500">
                          #{row.rowIndex}
                        </span>
                      </div>
                    </td>

                    {/* Mã loại / Nhóm hàng */}
                    <td className="px-2.5 py-2">
                      {mode === 'BAN' ? (
                        <div className="pt-1">
                          {ev.matchedMaLoai ? (
                            <span className="inline-flex px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold text-xs">
                              {ev.matchedMaLoai}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </div>
                      ) : ev.lockedMaLoai ? (
                        <div className="space-y-1 pt-0.5">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-700 font-semibold text-xs">
                            <Lock className="w-3 h-3 text-slate-400" />
                            {ev.lockedMaLoai}
                          </span>
                          <p className="text-[10px] text-slate-500 leading-tight">
                            Đổi nhóm tại trang Kho &amp; Danh mục
                          </p>
                        </div>
                      ) : (
                        <input
                          type="text"
                          list="warehouse-category-list"
                          value={row.maLoai}
                          onChange={(e) => onUpdateRow(row.id, { maLoai: e.target.value })}
                          placeholder="CHUNG"
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-medium uppercase focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                        />
                      )}
                    </td>

                    {/* Tên sản phẩm + chọn từ kho + thông báo lỗi/ánh xạ */}
                    <td className="px-2.5 py-2 space-y-1">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={row.tenSp}
                          onChange={(e) => onUpdateRow(row.id, { tenSp: e.target.value })}
                          placeholder="Tên sản phẩm..."
                          className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                        />
                        <button
                          type="button"
                          onClick={() => setPickerRowId(row.id)}
                          title="Chọn nhanh sản phẩm từ kho"
                          className="shrink-0 p-1.5 rounded-lg border border-slate-300 bg-white hover:border-blue-400 hover:bg-blue-50 text-slate-600 hover:text-blue-700 cursor-pointer"
                        >
                          <PackageSearch className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {row.appliedMappingKey && (
                        <p className="inline-flex items-center gap-1 text-[11px] text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded">
                          <Sparkles className="w-3 h-3" />
                          Tự điền từ ánh xạ “{row.rawTenSp}”
                        </p>
                      )}

                      {!row.appliedMappingKey &&
                        row.rawTenSp &&
                        row.rawTenSp.trim() !== row.tenSp.trim() && (
                          <p className="text-[11px] text-slate-500 truncate max-w-[240px]">
                            Tên gốc file: “{row.rawTenSp}”
                          </p>
                        )}

                      {ev.issues.length > 0 && (
                        <ul className="space-y-0.5">
                          {ev.issues.map((msg, i) => (
                            <li
                              key={i}
                              className={`text-[11px] font-medium ${
                                ev.status === 'error' ? 'text-rose-700' : 'text-amber-700'
                              }`}
                            >
                              • {msg}
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>

                    {/* Đặc trưng */}
                    <td className="px-2.5 py-2">
                      <input
                        type="text"
                        value={row.dacTrung}
                        onChange={(e) => onUpdateRow(row.id, { dacTrung: e.target.value })}
                        placeholder="STD"
                        className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                      />
                    </td>

                    {/* Mã SP dự kiến (YYMMDD-HASH) hoặc Mã lô đích danh / FIFO */}
                    <td className="px-2.5 py-2">
                      {mode === 'NHAP' ? (
                        <div className="pt-1">
                          {row.previewMaSp ? (
                            <code className="text-[11px] font-semibold bg-slate-100 text-slate-700 px-1.5 py-1 rounded-md block truncate">
                              {row.previewMaSp}
                            </code>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <input
                            type="text"
                            value={row.maSp}
                            onChange={(e) => onUpdateRow(row.id, { maSp: e.target.value })}
                            placeholder="Trống = tự động FIFO"
                            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                          />
                          {typeof ev.availableStock === 'number' && (
                            <p
                              className={`text-[11px] ${
                                ev.status === 'error'
                                  ? 'text-rose-700 font-medium'
                                  : 'text-emerald-700'
                              }`}
                            >
                              Khả dụng theo ngày bán: {formatNumber(ev.availableStock)}
                            </p>
                          )}
                        </div>
                      )}
                    </td>

                    {/* Ngày */}
                    <td className="px-2.5 py-2">
                      <input
                        type="date"
                        value={row.ngay}
                        onChange={(e) => onUpdateRow(row.id, { ngay: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                      />
                    </td>

                    {/* Số lượng */}
                    <td className="px-2.5 py-2">
                      <input
                        type="number"
                        min={1}
                        step={1}
                        value={row.soLuong}
                        onChange={(e) => onUpdateRow(row.id, { soLuong: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-right font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                      />
                    </td>

                    {/* Đơn giá */}
                    <td className="px-2.5 py-2">
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={row.donGia}
                        onChange={(e) => onUpdateRow(row.id, { donGia: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-right font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                      />
                    </td>

                    {/* Thành tiền */}
                    <td className="px-2.5 py-2.5 text-right font-semibold text-slate-800 whitespace-nowrap">
                      {formatVnd(ev.lineTotal)}
                    </td>

                    {/* Checkbox Ghi nhớ cách gọi */}
                    <td className="px-2.5 py-2.5 text-center">
                      <label
                        className="inline-flex flex-col items-center gap-0.5 cursor-pointer select-none"
                        title="Ghi nhớ cách gọi này cho lần sau (lưu vào anh_xa_ten_hang)"
                      >
                        <input
                          type="checkbox"
                          disabled={!row.rawTenSp.trim()}
                          checked={row.rememberMapping}
                          onChange={(e) =>
                            onUpdateRow(row.id, { rememberMapping: e.target.checked })
                          }
                          className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 disabled:opacity-40"
                        />
                        <span className="text-[10px] text-slate-500">Ghi nhớ</span>
                      </label>
                    </td>

                    {/* Xóa dòng */}
                    <td className="px-2 py-2 text-center">
                      <button
                        type="button"
                        onClick={() => onRemoveRow(row.id)}
                        aria-label={`Xóa dòng #${row.rowIndex}`}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}

              {rows.length === 0 && (
                <tr>
                  <td colSpan={11} className="px-4 py-8 text-center text-slate-500">
                    Chưa có dòng sản phẩm nào. Hãy bấm <strong>Thêm dòng</strong> hoặc quay lại
                    Bước 1 để tải file.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Ghi chú hóa đơn + Thanh xác nhận */}
        <div className="px-4 sm:px-5 py-4 bg-slate-50 border-t border-slate-200 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
            <label
              htmlFor="invoice-note"
              className="text-xs font-medium text-slate-700 shrink-0"
            >
              Ghi chú đơn hàng:
            </label>
            <input
              id="invoice-note"
              type="text"
              value={invoiceNote}
              onChange={(e) => onChangeInvoiceNote(e.target.value)}
              placeholder="VD: Nhập lô cuối tháng / Đơn khách lẻ..."
              className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <button
              type="button"
              onClick={onBackToStep1}
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-sm font-medium transition-colors cursor-pointer disabled:opacity-50"
            >
              <ArrowLeft className="w-4 h-4" />
              Quay lại Bước 1
            </button>

            <div className="flex flex-wrap items-center gap-3">
              {summary.rememberCount > 0 && (
                <span className="inline-flex items-center gap-1.5 text-xs text-blue-700 bg-blue-50 border border-blue-200 px-2.5 py-1.5 rounded-lg">
                  <BookmarkCheck className="w-3.5 h-3.5" />
                  Sẽ ghi nhớ {summary.rememberCount} cách gọi
                </span>
              )}

              <button
                type="button"
                disabled={!canSubmit}
                onClick={onConfirmSubmit}
                className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-white text-sm font-semibold transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                  mode === 'NHAP'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {submitting ? (
                  <>
                    <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                    Đang xử lý...
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    {mode === 'NHAP' ? 'Xác nhận Nhập kho' : 'Xác nhận Bán & Trừ kho'}
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Modal chọn nhanh từ kho */}
      <ProductPickerModal
        open={pickerRow !== null}
        mode={mode}
        products={warehouseProducts}
        currentKeyword={pickerRow?.rawTenSp || pickerRow?.tenSp}
        onSelect={(option, specificMaSp) => {
          if (pickerRow) {
            onPickWarehouseProduct(pickerRow.id, option, specificMaSp);
          }
        }}
        onClose={() => setPickerRowId(null)}
      />
    </div>
  );
}
