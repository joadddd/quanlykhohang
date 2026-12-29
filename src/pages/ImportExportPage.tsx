import { useCallback, useMemo, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Calendar,
  CheckCircle2,
  Download,
  RotateCcw,
} from 'lucide-react';
import {
  computeMaHashSp,
  getProductKey,
  normalizeDacTrung,
  normalizeMaLoai,
  normalizeTenSp,
  normalizeTuKhoaGoc,
  previewMaSp,
} from '../core/skuEngine';
import {
  downloadImportTemplate,
  downloadSalesTemplate,
} from '../parsers/excelTemplates';
import {
  extractInvoiceRows,
  parseInvoiceFile,
  type InvoiceColumnKey,
  type ParsedInvoiceResult,
} from '../parsers/invoiceParser';
import {
  fetchAllChiTietSanPham,
  fetchAllLoaiSanPham,
} from '../services/supabase/inventoryService';
import {
  checkDuplicateFileHash,
  processImportInvoice,
  processSalesInvoice,
} from '../services/supabase/invoiceService';
import {
  findAnhXaByKeywords,
  upsertAnhXaTenHang,
} from '../services/supabase/mappingService';
import type {
  AnhXaTenHangUpsertInput,
  ChiTietSanPham,
  DonHang,
  ImportInvoiceItemInput,
  LoaiDon,
  LoaiSanPham,
  SalesInvoiceErrorItem,
  SalesInvoiceItemInput,
} from '../types/inventory';
import {
  buildVietnamIsoTimestamp,
  formatNumber,
  formatVnd,
  getTodayVietnamYmd,
} from '../utils/formatters';
import Step1UploadAndMap from '../components/import-export/Step1UploadAndMap';
import Step2ReviewTable from '../components/import-export/Step2ReviewTable';
import {
  evaluateReviewRows,
  groupWarehouseProducts,
  parseNonNegativeNumber,
  parseStrictPositiveInt,
  recomputeRowIdentity,
  type ReviewRow,
  type WarehouseProductOption,
} from '../components/import-export/reviewHelpers';

type WizardStep = 1 | 2 | 3;

interface CompletedResult {
  ma_don_hang: string;
  tong_tien: number;
  so_dong: number;
  savedMappings: number;
  mappingWarning?: string;
}

export default function ImportExportPage() {
  const [mode, setMode] = useState<LoaiDon>('NHAP');
  const [step, setStep] = useState<WizardStep>(1);
  const [defaultDate, setDefaultDate] = useState<string>(() => getTodayVietnamYmd());

  // Step 1 state
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedInvoiceResult | null>(null);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [duplicateInvoices, setDuplicateInvoices] = useState<DonHang[]>([]);
  const [duplicateConfirmed, setDuplicateConfirmed] = useState(false);

  // Step 2 state
  const [loadingStep2, setLoadingStep2] = useState(false);
  const [reviewRows, setReviewRows] = useState<ReviewRow[]>([]);
  const [categories, setCategories] = useState<LoaiSanPham[]>([]);
  const [warehouseBatches, setWarehouseBatches] = useState<ChiTietSanPham[]>([]);
  const [invoiceNote, setInvoiceNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [serverErrorMessage, setServerErrorMessage] = useState<string | null>(null);
  const [serverSalesErrors, setServerSalesErrors] = useState<SalesInvoiceErrorItem[]>([]);

  // Step 3 state
  const [completed, setCompleted] = useState<CompletedResult | null>(null);

  const resetSession = useCallback(() => {
    setStep(1);
    setFileName(null);
    setParsed(null);
    setParseError(null);
    setDuplicateInvoices([]);
    setDuplicateConfirmed(false);
    setReviewRows([]);
    setInvoiceNote('');
    setServerErrorMessage(null);
    setServerSalesErrors([]);
    setCompleted(null);
  }, []);

  const handleSwitchMode = (nextMode: LoaiDon) => {
    if (nextMode === mode) return;
    setMode(nextMode);
    resetSession();
  };

  const handleSelectFile = async (file: File) => {
    setParsing(true);
    setParseError(null);
    setDuplicateInvoices([]);
    setDuplicateConfirmed(false);
    setFileName(file.name);

    try {
      const result = await parseInvoiceFile(file, { invoiceType: mode });
      setParsed(result);

      if (result.fileHash) {
        try {
          const dupes = await checkDuplicateFileHash(mode, result.fileHash);
          setDuplicateInvoices(dupes);
        } catch {
          // Không chặn người dùng nếu mạng tạm gián đoạn khi kiểm tra hash
        }
      }
    } catch (err) {
      setParsed(null);
      setParseError(
        err instanceof Error ? err.message : 'Không thể đọc file. Vui lòng kiểm tra định dạng.'
      );
    } finally {
      setParsing(false);
    }
  };

  const handleChangeMapping = (columnIndex: number, nextField: InvoiceColumnKey) => {
    if (!parsed) return;
    const nextMapping = parsed.columnMapping.map((entry) => {
      if (entry.columnIndex === columnIndex) {
        return { ...entry, field: nextField };
      }
      if (nextField !== 'bo_qua' && entry.field === nextField) {
        return { ...entry, field: 'bo_qua' as InvoiceColumnKey };
      }
      return entry;
    });

    const extracted = extractInvoiceRows(parsed.rawRows, parsed.headers, nextMapping);
    setParsed({
      ...parsed,
      columnMapping: nextMapping,
      rows: extracted.rows,
      skippedBlankRows: extracted.skippedBlankRows,
      skippedSummaryRows: extracted.skippedSummaryRows,
    });
  };

  const handleContinueToStep2 = async () => {
    if (!parsed) return;
    setLoadingStep2(true);
    setServerErrorMessage(null);
    setServerSalesErrors([]);

    try {
      const rawKeywords = parsed.rows.map((r) => r.ten_sp).filter((s) => s.trim() !== '');

      const [cats, batches, mappingMap] = await Promise.all([
        fetchAllLoaiSanPham(),
        fetchAllChiTietSanPham(),
        findAnhXaByKeywords(rawKeywords),
      ]);

      setCategories(cats);
      setWarehouseBatches(batches);

      const groupedWarehouse = groupWarehouseProducts(batches);
      const warehouseByKey = new Map(groupedWarehouse.map((p) => [p.key, p]));

      const builtRows: ReviewRow[] = await Promise.all(
        parsed.rows.map(async (r, idx) => {
          const fileMaLoai = normalizeMaLoai(r.ma_loai);
          let tenSp = r.ten_sp;
          let dacTrung = r.dac_trung || 'STD';
          let appliedMappingKey: string | null = null;
          let mappedRow = undefined;

          // Kiểm tra khớp kho bằng bộ 3 (ma_hash_sp, ten_sp_chuan, dac_trung_chuan)
          let initialProductKey: string | null = null;
          if (tenSp.trim()) {
            try {
              const tChuan = normalizeTenSp(tenSp);
              const dChuan = normalizeDacTrung(dacTrung);
              const hash = await computeMaHashSp(tChuan, dChuan);
              initialProductKey = getProductKey(hash, tChuan, dChuan);
            } catch {
              initialProductKey = null;
            }
          }

          if (r.ten_sp.trim()) {
            try {
              const keyword = normalizeTuKhoaGoc(r.ten_sp);
              mappedRow = mappingMap.get(keyword);
            } catch {
              mappedRow = undefined;
            }
          }

          // Nếu chưa khớp kho bằng tên gốc -> áp dụng ánh xạ tên hàng (anh_xa_ten_hang)
          const initialMatch = initialProductKey ? warehouseByKey.get(initialProductKey) : undefined;
          if (!initialMatch && mappedRow) {
            tenSp = mappedRow.ten_sp;
            dacTrung = mappedRow.dac_trung || 'STD';
            appliedMappingKey = mappedRow.tu_khoa_goc;
          }

          // Tính lại productKey sau khi áp dụng ánh xạ (nếu có)
          let finalProductKey = initialProductKey;
          if (appliedMappingKey && mappedRow) {
            finalProductKey = getProductKey(
              mappedRow.ma_hash_sp,
              mappedRow.ten_sp_chuan,
              mappedRow.dac_trung_chuan
            );
          }

          const existingWarehouseProduct = finalProductKey
            ? warehouseByKey.get(finalProductKey)
            : undefined;

          // Xác định maLoai hiển thị theo đúng thứ tự ưu tiên
          let resolvedMaLoai = 'CHUNG';
          if (mode === 'NHAP') {
            if (existingWarehouseProduct && existingWarehouseProduct.ma_loai !== 'CHUNG') {
              // SP đã có nhãn thật trong kho -> khóa chỉ đọc theo nhãn hiện có
              resolvedMaLoai = existingWarehouseProduct.ma_loai;
            } else if (fileMaLoai && fileMaLoai !== 'CHUNG') {
              // (1) Giá trị trên file khác CHUNG
              resolvedMaLoai = fileMaLoai;
            } else if (mappedRow && mappedRow.ma_loai && mappedRow.ma_loai !== 'CHUNG') {
              // (2) Giá trị từ anh_xa_ten_hang khác CHUNG
              resolvedMaLoai = mappedRow.ma_loai;
            } else {
              // (3) Mặc định CHUNG
              resolvedMaLoai = 'CHUNG';
            }
          } else {
            // Tab BAN: chỉ hiển thị chỉ đọc theo SP khớp trong kho
            resolvedMaLoai = existingWarehouseProduct?.ma_loai ?? '';
          }

          const effectiveDate = r.ngay ?? defaultDate;
          const baseRow: ReviewRow = {
            id: `row-${r.rowIndex}-${idx}`,
            rowIndex: r.rowIndex,
            rawTenSp: r.ten_sp,
            maLoai: resolvedMaLoai,
            tenSp,
            dacTrung,
            maSp: r.ma_sp ?? '',
            soLuong: r.so_luong !== null ? String(r.so_luong) : '',
            donGia: r.don_gia !== null ? String(r.don_gia) : '',
            ngay: effectiveDate,
            ghiChu: r.ghi_chu ?? '',
            tenSpChuan: '',
            dacTrungChuan: 'STD',
            maHashSp: '',
            previewMaSp: '',
            rememberMapping: false,
            appliedMappingKey,
          };

          return recomputeRowIdentity(baseRow, defaultDate);
        })
      );

      setReviewRows(builtRows);
      setStep(2);
    } catch (err) {
      setParseError(
        err instanceof Error
          ? `Không thể tải dữ liệu kho để kiểm duyệt: ${err.message}`
          : 'Lỗi khi tải dữ liệu kho.'
      );
    } finally {
      setLoadingStep2(false);
    }
  };

  const handleUpdateRow = (rowId: string, patch: Partial<ReviewRow>) => {
    setReviewRows((prev) =>
      prev.map((row) => (row.id === rowId ? { ...row, ...patch } : row))
    );

    if (
      patch.tenSp !== undefined ||
      patch.dacTrung !== undefined ||
      patch.ngay !== undefined
    ) {
      const target = reviewRows.find((r) => r.id === rowId);
      if (target) {
        const merged = { ...target, ...patch };
        void recomputeRowIdentity(merged, defaultDate).then((updated) => {
          setReviewRows((curr) =>
            curr.map((r) =>
              r.id === rowId
                ? {
                    ...r,
                    tenSpChuan: updated.tenSpChuan,
                    dacTrungChuan: updated.dacTrungChuan,
                    maHashSp: updated.maHashSp,
                    previewMaSp: updated.previewMaSp,
                  }
                : r
            )
          );
        });
      }
    }
  };

  const handlePickWarehouseProduct = (
    rowId: string,
    product: WarehouseProductOption,
    specificMaSp?: string
  ) => {
    setReviewRows((prev) =>
      prev.map((row) => {
        if (row.id !== rowId) return row;
        const effectiveDate = /^\d{4}-\d{2}-\d{2}$/.test(row.ngay) ? row.ngay : defaultDate;
        let preview = '';
        try {
          preview = previewMaSp(effectiveDate, product.ma_hash_sp);
        } catch {
          preview = '';
        }

        const shouldAutoRemember =
          Boolean(row.rawTenSp.trim()) &&
          row.rawTenSp.trim().toLowerCase() !== product.ten_sp.trim().toLowerCase();

        return {
          ...row,
          maLoai: product.ma_loai,
          tenSp: product.ten_sp,
          dacTrung: product.dac_trung,
          maSp: mode === 'BAN' ? specificMaSp ?? '' : '',
          tenSpChuan: product.ten_sp_chuan,
          dacTrungChuan: product.dac_trung_chuan,
          maHashSp: product.ma_hash_sp,
          previewMaSp: preview,
          rememberMapping: row.rememberMapping || shouldAutoRemember,
          appliedMappingKey: null,
        };
      })
    );
  };

  const handleAddEmptyRow = () => {
    const nextIndex = reviewRows.reduce((max, r) => Math.max(max, r.rowIndex), 1) + 1;
    setReviewRows((prev) => [
      ...prev,
      {
        id: `manual-${Date.now()}-${nextIndex}`,
        rowIndex: nextIndex,
        rawTenSp: '',
        maLoai: mode === 'NHAP' ? 'CHUNG' : '',
        tenSp: '',
        dacTrung: 'STD',
        maSp: '',
        soLuong: '1',
        donGia: '0',
        ngay: defaultDate,
        ghiChu: '',
        tenSpChuan: '',
        dacTrungChuan: 'STD',
        maHashSp: '',
        previewMaSp: '',
        rememberMapping: false,
        appliedMappingKey: null,
      },
    ]);
  };

  const handleRemoveRow = (rowId: string) => {
    setReviewRows((prev) => prev.filter((r) => r.id !== rowId));
  };

  const warehouseProducts = useMemo(
    () => groupWarehouseProducts(warehouseBatches),
    [warehouseBatches]
  );

  const evaluations = useMemo(
    () => evaluateReviewRows(mode, reviewRows, warehouseBatches, defaultDate),
    [mode, reviewRows, warehouseBatches, defaultDate]
  );

  const handleConfirmSubmit = async () => {
    setSubmitting(true);
    setServerErrorMessage(null);
    setServerSalesErrors([]);

    try {
      const ngayGiaoDichIso = buildVietnamIsoTimestamp(defaultDate);
      const tenFileGoc = fileName ?? null;
      const fileHash = parsed?.fileHash ?? null;
      const ghiChu = invoiceNote.trim() || null;

      const finalizedRows = await Promise.all(
        reviewRows.map((r) => recomputeRowIdentity(r, defaultDate))
      );

      let rpcResult: { ma_don_hang: string; tong_tien: number; so_dong: number };

      if (mode === 'NHAP') {
        const items: ImportInvoiceItemInput[] = finalizedRows.map((r) => {
          const qty = parseStrictPositiveInt(r.soLuong);
          const price = parseNonNegativeNumber(r.donGia);
          if (qty === null || price === null) {
            throw new Error(`Dòng #${r.rowIndex} có số lượng hoặc đơn giá không hợp lệ.`);
          }
          const ev = evaluations.get(r.id);
          const cleanMaLoai =
            ev?.lockedMaLoai || normalizeMaLoai(r.maLoai) || 'CHUNG';
          const catMatch = categories.find((c) => c.ma_loai === cleanMaLoai);
          return {
            ma_loai: cleanMaLoai,
            ten_loai:
              cleanMaLoai === 'CHUNG'
                ? 'Chưa phân loại'
                : catMatch?.ten_loai ?? cleanMaLoai,
            ten_sp: r.tenSp.trim(),
            ten_sp_chuan: r.tenSpChuan,
            dac_trung: r.dacTrung.trim() || 'STD',
            dac_trung_chuan: r.dacTrungChuan || 'STD',
            ma_hash_sp: r.maHashSp,
            ngay_nhap: /^\d{4}-\d{2}-\d{2}$/.test(r.ngay.trim())
              ? r.ngay.trim()
              : defaultDate,
            so_luong: qty,
            gia_nhap: price,
          };
        });

        const res = await processImportInvoice({
          p_ngay_giao_dich: ngayGiaoDichIso,
          p_ten_file_goc: tenFileGoc,
          p_file_hash: fileHash,
          p_ghi_chu: ghiChu,
          p_items: items,
        });

        rpcResult = {
          ma_don_hang: res.ma_don_hang,
          tong_tien: Number(res.tong_tien),
          so_dong: res.so_dong,
        };
      } else {
        // Tab BAN: không truyền ma_loai; truyền đủ bộ 3 (ma_hash_sp, ten_sp_chuan, dac_trung_chuan) + ngay_ban
        const items: SalesInvoiceItemInput[] = finalizedRows.map((r) => {
          const qty = parseStrictPositiveInt(r.soLuong);
          const price = parseNonNegativeNumber(r.donGia);
          if (qty === null || price === null) {
            throw new Error(`Dòng #${r.rowIndex} có số lượng hoặc đơn giá không hợp lệ.`);
          }
          const cleanMaSp = r.maSp.trim() || null;
          const rowNgayBan = /^\d{4}-\d{2}-\d{2}$/.test(r.ngay.trim())
            ? r.ngay.trim()
            : defaultDate;
          return {
            row_index: r.rowIndex,
            ma_sp: cleanMaSp,
            ma_hash_sp: r.maHashSp || null,
            ten_sp: r.tenSp.trim() || cleanMaSp || '',
            ten_sp_chuan: r.tenSpChuan || null,
            dac_trung: r.dacTrung.trim() || 'STD',
            dac_trung_chuan: r.dacTrungChuan || 'STD',
            ngay_ban: rowNgayBan,
            so_luong: qty,
            don_gia: price,
          };
        });

        const res = await processSalesInvoice({
          p_ngay_giao_dich: ngayGiaoDichIso,
          p_ten_file_goc: tenFileGoc,
          p_file_hash: fileHash,
          p_ghi_chu: ghiChu,
          p_items: items,
        });

        if (!res.success) {
          setServerSalesErrors(res.errors);
          setServerErrorMessage(
            `Có ${res.errors.length} dòng không đủ tồn hợp lệ hoặc không tìm thấy trên máy chủ. Không có thay đổi nào được ghi vào kho.`
          );
          return;
        }

        rpcResult = {
          ma_don_hang: res.ma_don_hang,
          tong_tien: Number(res.tong_tien),
          so_dong: res.so_dong,
        };
      }

      // Lưu ánh xạ tên hàng cho các dòng có tick "Ghi nhớ"
      const mappingsToSaveMap = new Map<string, AnhXaTenHangUpsertInput>();
      for (const r of finalizedRows) {
        if (!r.rememberMapping || !r.rawTenSp.trim()) continue;
        if (!r.tenSpChuan || !r.maHashSp) continue;
        const ev = evaluations.get(r.id);
        const effectiveMaLoai =
          (mode === 'NHAP' ? ev?.lockedMaLoai : ev?.matchedMaLoai) ||
          normalizeMaLoai(r.maLoai) ||
          'CHUNG';
        try {
          const tuKhoa = normalizeTuKhoaGoc(r.rawTenSp);
          mappingsToSaveMap.set(tuKhoa, {
            tu_khoa_goc: tuKhoa,
            ma_loai: effectiveMaLoai,
            ten_sp: r.tenSp.trim(),
            ten_sp_chuan: r.tenSpChuan,
            dac_trung: r.dacTrung.trim() || 'STD',
            dac_trung_chuan: r.dacTrungChuan || 'STD',
            ma_hash_sp: r.maHashSp,
          });
        } catch {
          // Bỏ qua từ khóa không hợp lệ
        }
      }

      let savedMappings = 0;
      let mappingWarning: string | undefined;
      if (mappingsToSaveMap.size > 0) {
        try {
          const saved = await upsertAnhXaTenHang(Array.from(mappingsToSaveMap.values()));
          savedMappings = saved.length;
        } catch (mapErr) {
          mappingWarning =
            mapErr instanceof Error
              ? `Đơn hàng đã ghi thành công nhưng chưa lưu được ánh xạ tên hàng: ${mapErr.message}`
              : 'Đơn hàng đã ghi thành công nhưng chưa lưu được ánh xạ tên hàng.';
        }
      }

      setCompleted({
        ...rpcResult,
        savedMappings,
        mappingWarning,
      });
      setStep(3);
    } catch (err) {
      setServerErrorMessage(
        err instanceof Error ? err.message : 'Có lỗi xảy ra khi xử lý hóa đơn.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Tiêu đề & Thanh công cụ trên */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
            Nhập / Xuất Hóa đơn
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Tải hóa đơn Excel/CSV, kiểm duyệt nhanh và cộng/trừ kho nguyên tử theo FIFO
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <label className="inline-flex items-center gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-medium text-slate-700 shadow-2xs">
            <Calendar className="w-4 h-4 text-slate-400" />
            <span className="hidden sm:inline">Ngày giao dịch:</span>
            <input
              type="date"
              value={defaultDate}
              onChange={(e) => setDefaultDate(e.target.value || getTodayVietnamYmd())}
              disabled={step === 3}
              className="text-xs font-semibold text-slate-900 focus:outline-none bg-transparent"
            />
          </label>

          <button
            type="button"
            onClick={() => {
              if (mode === 'NHAP') downloadImportTemplate();
              else downloadSalesTemplate();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:border-blue-300 hover:bg-blue-50 text-xs font-semibold text-slate-700 hover:text-blue-700 transition-colors shadow-2xs cursor-pointer"
          >
            <Download className="w-4 h-4" />
            {mode === 'NHAP' ? 'Tải file mẫu Nhập kho' : 'Tải file mẫu Bán hàng'}
          </button>
        </div>
      </div>

      {/* Tab chuyển nhanh Nhập kho / Bán hàng */}
      <div className="bg-white rounded-2xl border border-slate-200 p-1.5 inline-grid grid-cols-2 w-full sm:w-auto gap-1.5 shadow-2xs">
        <button
          type="button"
          onClick={() => handleSwitchMode('NHAP')}
          className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold transition-colors cursor-pointer ${
            mode === 'NHAP'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <ArrowDownToLine className="w-4 h-4" />
          Nhập kho từ file
        </button>
        <button
          type="button"
          onClick={() => handleSwitchMode('BAN')}
          className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold transition-colors cursor-pointer ${
            mode === 'BAN'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <ArrowUpFromLine className="w-4 h-4" />
          Bán hàng trừ kho từ file
        </button>
      </div>

      {/* Thanh tiến trình 3 bước */}
      <ol className="grid grid-cols-3 gap-2 sm:gap-3">
        {[
          { num: 1 as WizardStep, title: 'Tải file & Ghép cột' },
          { num: 2 as WizardStep, title: 'Kiểm duyệt & Bổ sung' },
          { num: 3 as WizardStep, title: 'Xác nhận hoàn tất' },
        ].map((item) => {
          const isCurrent = step === item.num;
          const isDone = step > item.num;
          return (
            <li
              key={item.num}
              className={`rounded-xl border px-3 py-2.5 flex items-center gap-2.5 transition-colors ${
                isCurrent
                  ? 'bg-blue-50/70 border-blue-300 text-blue-900'
                  : isDone
                  ? 'bg-emerald-50/60 border-emerald-200 text-emerald-800'
                  : 'bg-white border-slate-200 text-slate-500'
              }`}
            >
              <span
                className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center shrink-0 ${
                  isCurrent
                    ? 'bg-blue-600 text-white'
                    : isDone
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-200 text-slate-600'
                }`}
              >
                {isDone ? '✓' : item.num}
              </span>
              <span className="text-xs sm:text-sm font-semibold truncate">{item.title}</span>
            </li>
          );
        })}
      </ol>

      {step === 1 && (
        <Step1UploadAndMap
          mode={mode}
          fileName={fileName}
          parsed={parsed}
          parsing={parsing}
          parseError={parseError}
          duplicateInvoices={duplicateInvoices}
          duplicateConfirmed={duplicateConfirmed}
          onToggleDuplicateConfirmed={setDuplicateConfirmed}
          onSelectFile={(file) => void handleSelectFile(file)}
          onChangeMapping={handleChangeMapping}
          onContinueToStep2={() => void handleContinueToStep2()}
          loadingStep2={loadingStep2}
        />
      )}

      {step === 2 && (
        <Step2ReviewTable
          mode={mode}
          rows={reviewRows}
          evaluations={evaluations}
          categories={categories}
          warehouseProducts={warehouseProducts}
          invoiceNote={invoiceNote}
          onChangeInvoiceNote={setInvoiceNote}
          onUpdateRow={handleUpdateRow}
          onPickWarehouseProduct={handlePickWarehouseProduct}
          onAddEmptyRow={handleAddEmptyRow}
          onRemoveRow={handleRemoveRow}
          onBackToStep1={() => {
            setServerErrorMessage(null);
            setServerSalesErrors([]);
            setStep(1);
          }}
          onConfirmSubmit={() => void handleConfirmSubmit()}
          submitting={submitting}
          serverErrorMessage={serverErrorMessage}
          serverSalesErrors={serverSalesErrors}
        />
      )}

      {step === 3 && completed && (
        <div className="bg-white rounded-2xl border border-emerald-200 p-6 sm:p-8 text-center max-w-xl mx-auto shadow-xs space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-emerald-100 text-emerald-600 mx-auto flex items-center justify-center">
            <CheckCircle2 className="w-8 h-8" />
          </div>

          <div className="space-y-1">
            <h2 className="text-xl font-bold text-slate-900">
              {mode === 'NHAP'
                ? 'Nhập kho thành công!'
                : 'Xuất bán & trừ kho FIFO thành công!'}
            </h2>
            <p className="text-sm text-slate-500">
              Dữ liệu tồn kho và lịch sử hóa đơn đã được cập nhật nguyên tử trên Supabase.
            </p>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-sm space-y-2 text-left">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Mã đơn hàng:</span>
              <code className="font-bold text-slate-900 bg-white px-2 py-0.5 rounded border border-slate-200">
                {completed.ma_don_hang}
              </code>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Số dòng chi tiết đã ghi:</span>
              <span className="font-semibold text-slate-900">
                {formatNumber(completed.so_dong)} dòng
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Tổng tiền hóa đơn:</span>
              <span className="font-bold text-emerald-700 text-base">
                {formatVnd(completed.tong_tien)}
              </span>
            </div>
            {completed.savedMappings > 0 && (
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200">
                <span className="text-slate-500">Ánh xạ tên hàng đã ghi nhớ:</span>
                <span className="font-semibold text-blue-700">
                  {completed.savedMappings} mục
                </span>
              </div>
            )}
          </div>

          {completed.mappingWarning && (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5 text-left">
              {completed.mappingWarning}
            </p>
          )}

          <div className="pt-2">
            <button
              type="button"
              onClick={resetSession}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors shadow-xs cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              Tạo phiên {mode === 'NHAP' ? 'nhập kho' : 'bán hàng'} mới
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
