import { useRef, useState, type DragEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  Upload,
} from 'lucide-react';
import {
  INVOICE_COLUMN_LABELS,
  type ColumnMappingEntry,
  type InvoiceColumnKey,
  type ParsedInvoiceResult,
} from '../../parsers/invoiceParser';
import type { DonHang, LoaiDon } from '../../types/inventory';
import { formatVietnamDateTime, formatVnd } from '../../utils/formatters';

const ALL_COLUMN_KEYS: InvoiceColumnKey[] = [
  'ten_sp',
  'so_luong',
  'don_gia',
  'ma_loai',
  'dac_trung',
  'ma_sp',
  'ngay',
  'ghi_chu',
  'bo_qua',
];

// Chỉ còn 3 cột bắt buộc: Tên sản phẩm, Số lượng, Đơn giá (Mã loại là tùy chọn)
const REQUIRED_FIELDS: { key: InvoiceColumnKey; label: string }[] = [
  { key: 'ten_sp', label: 'Tên sản phẩm' },
  { key: 'so_luong', label: 'Số lượng' },
  { key: 'don_gia', label: 'Đơn giá' },
];

interface Step1UploadAndMapProps {
  mode: LoaiDon;
  fileName: string | null;
  parsed: ParsedInvoiceResult | null;
  parsing: boolean;
  parseError: string | null;
  duplicateInvoices: DonHang[];
  duplicateConfirmed: boolean;
  onToggleDuplicateConfirmed: (checked: boolean) => void;
  onSelectFile: (file: File) => void;
  onChangeMapping: (columnIndex: number, nextField: InvoiceColumnKey) => void;
  onContinueToStep2: () => void;
  loadingStep2: boolean;
}

export default function Step1UploadAndMap({
  mode,
  fileName,
  parsed,
  parsing,
  parseError,
  duplicateInvoices,
  duplicateConfirmed,
  onToggleDuplicateConfirmed,
  onSelectFile,
  onChangeMapping,
  onContinueToStep2,
  loadingStep2,
}: Step1UploadAndMapProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onSelectFile(file);
  };

  const mappedSet = new Set(parsed?.columnMapping.map((m) => m.field) ?? []);
  const hasRequiredCore =
    mappedSet.has('ten_sp') && mappedSet.has('so_luong') && mappedSet.has('don_gia');
  const hasDuplicates = duplicateInvoices.length > 0;
  const canProceed =
    Boolean(parsed && parsed.rawRows.length > 0) &&
    hasRequiredCore &&
    (!hasDuplicates || duplicateConfirmed) &&
    !loadingStep2;

  const previewRows = parsed?.rawRows.slice(0, 5) ?? [];

  return (
    <div className="space-y-5">
      {/* Khu vực kéo thả / chọn file */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click();
        }}
        className={`rounded-2xl border-2 border-dashed p-6 sm:p-8 text-center transition-colors cursor-pointer ${
          dragging
            ? 'border-blue-500 bg-blue-50/70'
            : 'border-slate-300 bg-white hover:border-blue-400 hover:bg-slate-50/60'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onSelectFile(file);
            e.target.value = '';
          }}
        />
        <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 mx-auto flex items-center justify-center mb-3">
          {parsing ? (
            <span className="w-6 h-6 border-2 border-blue-200 border-t-blue-600 rounded-full animate-spin" />
          ) : (
            <Upload className="w-6 h-6" />
          )}
        </div>
        <p className="font-semibold text-slate-900 text-sm sm:text-base">
          {fileName ? (
            <span className="inline-flex items-center gap-1.5 text-blue-700">
              <FileSpreadsheet className="w-4 h-4" />
              {fileName}
            </span>
          ) : (
            'Kéo thả file hóa đơn vào đây hoặc bấm để chọn file'
          )}
        </p>
        <p className="text-xs text-slate-500 mt-1">
          Hỗ trợ <strong>.xlsx</strong>, <strong>.xls</strong>, <strong>.csv</strong> • Chỉ bắt
          buộc cột <strong>Tên sản phẩm</strong>, <strong>Số lượng</strong>, <strong>Đơn giá</strong>{' '}
          (cột Mã loại là tùy chọn)
        </p>
      </div>

      {/* Lỗi đọc file */}
      {parseError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
          <span>{parseError}</span>
        </div>
      )}

      {/* Banner cảnh báo tải nhầm file trùng (file_hash) */}
      {hasDuplicates && (
        <div
          role="alert"
          className="rounded-2xl border-2 border-amber-400 bg-amber-50 p-4 space-y-3 shadow-sm"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1 text-sm">
              <p className="font-bold text-amber-900">
                Cảnh báo: Nội dung file này đã từng được xử lý trước đó!
              </p>
              <p className="text-amber-800 text-xs sm:text-sm">
                Hệ thống phát hiện trùng mã băm SHA-256 với{' '}
                <strong>{duplicateInvoices.length}</strong> đơn hàng{' '}
                <strong>{mode === 'NHAP' ? 'Nhập kho' : 'Bán hàng'}</strong> đã hoàn thành:
              </p>
              <ul className="mt-1.5 space-y-1 text-xs text-amber-900">
                {duplicateInvoices.map((inv) => (
                  <li
                    key={inv.ma_don_hang}
                    className="flex flex-wrap items-center gap-x-3 gap-y-0.5 bg-white/80 rounded-lg px-2.5 py-1.5 border border-amber-200"
                  >
                    <code className="font-semibold text-amber-950">{inv.ma_don_hang}</code>
                    <span>Ngày giờ: {formatVietnamDateTime(inv.ngay_giao_dich)}</span>
                    <span>Tổng tiền: {formatVnd(Number(inv.tong_tien))}</span>
                    {inv.ten_file_goc && (
                      <span className="text-amber-700">File: {inv.ten_file_goc}</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-xs sm:text-sm font-medium text-amber-950 bg-white/90 rounded-xl px-3.5 py-2.5 border border-amber-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={duplicateConfirmed}
              onChange={(e) => onToggleDuplicateConfirmed(e.target.checked)}
              className="w-4 h-4 rounded border-amber-400 text-amber-600 focus:ring-amber-500"
            />
            <span>Tôi xác nhận đã kiểm tra và vẫn muốn tiếp tục xử lý file này</span>
          </label>
        </div>
      )}

      {/* Bảng ghép cột & xem trước dữ liệu */}
      {parsed && parsed.headers.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
          <div className="px-4 sm:px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-bold text-slate-900 text-sm sm:text-base">
                Ghép cột dữ liệu (Sheet: {parsed.sheetName})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Phát hiện <strong>{parsed.rows.length}</strong> dòng dữ liệu hợp lệ
                {parsed.skippedBlankRows > 0 && ` • bỏ ${parsed.skippedBlankRows} dòng trống`}
                {parsed.skippedSummaryRows > 0 &&
                  ` • bỏ ${parsed.skippedSummaryRows} dòng tổng kết`}
              </p>
            </div>

            {/* Trạng thái 3 cột bắt buộc */}
            <div className="flex flex-wrap items-center gap-1.5">
              {REQUIRED_FIELDS.map((req) => {
                const ok = mappedSet.has(req.key);
                return (
                  <span
                    key={req.key}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium ${
                      ok
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-rose-50 text-rose-700 border border-rose-200'
                    }`}
                  >
                    {ok ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5" />
                    )}
                    {req.label}
                  </span>
                );
              })}
            </div>
          </div>

          {/* Bảng xem trước + dropdown chọn cột */}
          <div className="overflow-x-auto">
            <table className="min-w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  {parsed.columnMapping.map((col: ColumnMappingEntry) => (
                    <th
                      key={col.columnIndex}
                      className="px-3 py-3 text-left align-top min-w-[155px] border-r border-slate-100 last:border-r-0"
                    >
                      <div
                        className="font-semibold text-slate-700 mb-1.5 truncate max-w-[190px]"
                        title={col.header || `Cột ${col.columnIndex + 1}`}
                      >
                        {col.header || `Cột ${col.columnIndex + 1}`}
                      </div>
                      <select
                        value={col.field}
                        onChange={(e) =>
                          onChangeMapping(col.columnIndex, e.target.value as InvoiceColumnKey)
                        }
                        aria-label={`Ghép cột ${col.header}`}
                        className={`w-full rounded-lg border px-2 py-1.5 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/30 ${
                          col.field === 'bo_qua'
                            ? 'border-slate-200 bg-slate-100 text-slate-500'
                            : 'border-blue-300 bg-blue-50/70 text-blue-800'
                        }`}
                      >
                        {ALL_COLUMN_KEYS.map((k) => (
                          <option key={k} value={k}>
                            {INVOICE_COLUMN_LABELS[k]}
                          </option>
                        ))}
                      </select>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {previewRows.map((rawRow, rIdx) => (
                  <tr key={rIdx} className="hover:bg-slate-50/60">
                    {parsed.columnMapping.map((col) => {
                      const val = rawRow[col.columnIndex];
                      return (
                        <td
                          key={col.columnIndex}
                          className={`px-3 py-2 border-r border-slate-100 last:border-r-0 truncate max-w-[200px] ${
                            col.field === 'bo_qua' ? 'text-slate-400' : 'text-slate-800'
                          }`}
                          title={val !== null && val !== undefined ? String(val) : ''}
                        >
                          {val !== null && val !== undefined && String(val).trim() !== ''
                            ? String(val)
                            : '—'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="px-4 sm:px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-500">
              Hiển thị tối đa 5 dòng đầu để kiểm tra ghép cột. Không bắt buộc ghép cột Mã loại.
            </p>
            <button
              type="button"
              disabled={!canProceed}
              onClick={onContinueToStep2}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {loadingStep2 ? (
                <>
                  <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                  Đang đối chiếu kho &amp; ánh xạ...
                </>
              ) : (
                <>
                  Tiếp tục sang Bước 2
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
