import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  FileSpreadsheet,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  cancelInvoice,
  fetchAllDonHang,
  fetchChiTietDonHangWithProduct,
  type ChiTietDonHangWithProduct,
} from '../services/supabase/invoiceService';
import type {
  CancelInvoiceInsufficientBatch,
  DonHang,
  LoaiDon,
  TrangThaiDonHang,
} from '../types/inventory';
import {
  formatNumber,
  formatVietnamDateTime,
  formatVnd,
  toVietnamYmd,
} from '../utils/formatters';

const ORDERS_PER_PAGE = 25;

export default function OrdersPage() {
  const [orders, setOrders] = useState<DonHang[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Filters
  const [filterType, setFilterType] = useState<'' | LoaiDon>('');
  const [filterStatus, setFilterStatus] = useState<'' | TrangThaiDonHang>('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  // Detail modal
  const [selectedOrder, setSelectedOrder] = useState<DonHang | null>(null);
  const [detailRows, setDetailRows] = useState<ChiTietDonHangWithProduct[]>([]);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Cancel confirmation modal
  const [cancelTarget, setCancelTarget] = useState<DonHang | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelErrorMsg, setCancelErrorMsg] = useState<string | null>(null);
  const [insufficientBatches, setInsufficientBatches] = useState<
    CancelInvoiceInsufficientBatch[]
  >([]);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchAllDonHang();
      setOrders(data);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Không thể tải danh sách đơn hàng.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (filterType && o.loai_don !== filterType) return false;
      if (filterStatus && o.trang_thai !== filterStatus) return false;

      if (fromDate || toDate) {
        const ymd = toVietnamYmd(o.ngay_giao_dich);
        if (fromDate && ymd < fromDate) return false;
        if (toDate && ymd > toDate) return false;
      }

      if (q) {
        const hit =
          o.ma_don_hang.toLowerCase().includes(q) ||
          (o.ten_file_goc ?? '').toLowerCase().includes(q) ||
          (o.ghi_chu ?? '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [orders, filterType, filterStatus, fromDate, toDate, search]);

  useEffect(() => {
    setPage(1);
  }, [filterType, filterStatus, fromDate, toDate, search]);

  const totalPages = Math.max(1, Math.ceil(filteredOrders.length / ORDERS_PER_PAGE));
  const pagedOrders = useMemo(() => {
    const start = (page - 1) * ORDERS_PER_PAGE;
    return filteredOrders.slice(start, start + ORDERS_PER_PAGE);
  }, [filteredOrders, page]);

  const handleOpenDetail = async (order: DonHang) => {
    setSelectedOrder(order);
    setDetailRows([]);
    setDetailError(null);
    setLoadingDetails(true);
    try {
      const rows = await fetchChiTietDonHangWithProduct(order.ma_don_hang);
      setDetailRows(rows);
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : 'Không thể tải chi tiết hóa đơn.'
      );
    } finally {
      setLoadingDetails(false);
    }
  };

  const handleOpenCancelModal = (order: DonHang) => {
    setCancelTarget(order);
    setCancelErrorMsg(null);
    setInsufficientBatches([]);
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    setCancelling(true);
    setCancelErrorMsg(null);
    setInsufficientBatches([]);
    setSuccessMsg(null);

    try {
      const res = await cancelInvoice(cancelTarget.ma_don_hang);
      if (!res.success) {
        setCancelErrorMsg(res.message);
        setInsufficientBatches(res.insufficient_batches ?? []);
        return;
      }

      // Cập nhật ngay trạng thái đơn trong state & modal chi tiết nếu đang mở
      setOrders((prev) =>
        prev.map((o) =>
          o.ma_don_hang === cancelTarget.ma_don_hang
            ? { ...o, trang_thai: 'DA_HUY' }
            : o
        )
      );
      if (selectedOrder?.ma_don_hang === cancelTarget.ma_don_hang) {
        setSelectedOrder({ ...selectedOrder, trang_thai: 'DA_HUY' });
      }
      setSuccessMsg(
        `Đã hủy thành công đơn ${cancelTarget.ma_don_hang} (${
          cancelTarget.loai_don === 'BAN' ? 'đã hoàn trả tồn kho' : 'đã trừ hoàn tồn kho nhập'
        }).`
      );
      setCancelTarget(null);
    } catch (err) {
      setCancelErrorMsg(
        err instanceof Error ? err.message : 'Có lỗi xảy ra khi gọi RPC hủy đơn.'
      );
    } finally {
      setCancelling(false);
    }
  };

  const detailTotals = useMemo(() => {
    let totalQty = 0;
    let totalAmount = 0;
    let totalCost = 0;
    for (const d of detailRows) {
      totalQty += d.so_luong;
      totalAmount += Number(d.thanh_tien);
      totalCost += Math.round(d.so_luong * Number(d.gia_von) * 100) / 100;
    }
    return {
      totalQty,
      totalAmount,
      totalCost,
      totalProfit: totalAmount - totalCost,
    };
  }, [detailRows]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Lịch sử Đơn hàng</h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Tra cứu toàn bộ hóa đơn Nhập / Bán, chi tiết từng lô và hoàn tác an toàn qua RPC
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadOrders()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:border-blue-300 hover:bg-blue-50 text-xs font-semibold text-slate-700 hover:text-blue-700 transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Làm mới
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

      {successMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            className="text-emerald-600 hover:text-emerald-800 p-0.5 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Bộ lọc */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-3 shadow-2xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative sm:col-span-2">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm theo mã đơn hàng, tên file gốc hoặc ghi chú..."
              className="w-full pl-9 pr-3 py-2 text-sm rounded-xl border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
          </div>

          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value as '' | LoaiDon)}
            aria-label="Lọc loại đơn"
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
          >
            <option value="">Tất cả loại đơn</option>
            <option value="NHAP">Nhập kho (NHAP)</option>
            <option value="BAN">Bán hàng (BAN)</option>
          </select>

          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value as '' | TrangThaiDonHang)}
            aria-label="Lọc trạng thái"
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
          >
            <option value="">Tất cả trạng thái</option>
            <option value="HOAN_THANH">Hoàn thành</option>
            <option value="DA_HUY">Đã hủy</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <span className="text-slate-500">Từ ngày:</span>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="bg-transparent font-semibold text-slate-800 focus:outline-none"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <span className="text-slate-500">Đến ngày:</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="bg-transparent font-semibold text-slate-800 focus:outline-none"
              />
            </label>
            {(fromDate || toDate || filterType || filterStatus || search) && (
              <button
                type="button"
                onClick={() => {
                  setFilterType('');
                  setFilterStatus('');
                  setFromDate('');
                  setToDate('');
                  setSearch('');
                }}
                className="text-blue-600 hover:text-blue-800 font-medium px-2 py-1 cursor-pointer"
              >
                Xóa bộ lọc
              </button>
            )}
          </div>

          <span className="text-slate-500">
            Tìm thấy <strong>{formatNumber(filteredOrders.length)}</strong> đơn hàng
          </span>
        </div>
      </div>

      {/* Bảng đơn hàng */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
        <div className="overflow-x-auto">
          <table className="min-w-[820px] w-full text-xs sm:text-sm border-collapse">
            <thead>
              <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <th className="px-4 py-3 text-left font-semibold">Mã đơn hàng</th>
                <th className="px-3 py-3 text-center font-semibold">Loại</th>
                <th className="px-3 py-3 text-left font-semibold">Ngày giao dịch</th>
                <th className="px-3 py-3 text-left font-semibold">File gốc / Ghi chú</th>
                <th className="px-3 py-3 text-right font-semibold">Tổng tiền</th>
                <th className="px-3 py-3 text-center font-semibold">Trạng thái</th>
                <th className="px-4 py-3 text-right font-semibold">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && orders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                    Đang tải lịch sử đơn hàng...
                  </td>
                </tr>
              ) : pagedOrders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    Không có đơn hàng nào khớp bộ lọc.
                  </td>
                </tr>
              ) : (
                pagedOrders.map((order) => {
                  const isImport = order.loai_don === 'NHAP';
                  const isActive = order.trang_thai === 'HOAN_THANH';
                  return (
                    <tr
                      key={order.ma_don_hang}
                      onClick={() => void handleOpenDetail(order)}
                      className={`hover:bg-blue-50/40 transition-colors cursor-pointer ${
                        !isActive ? 'opacity-70 bg-slate-50/50' : ''
                      }`}
                    >
                      <td className="px-4 py-3">
                        <code className="font-bold text-slate-900 text-xs sm:text-sm">
                          {order.ma_don_hang}
                        </code>
                      </td>
                      <td className="px-3 py-3 text-center">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                            isImport
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-blue-50 text-blue-700 border border-blue-200'
                          }`}
                        >
                          {isImport ? (
                            <ArrowDownToLine className="w-3 h-3" />
                          ) : (
                            <ArrowUpFromLine className="w-3 h-3" />
                          )}
                          {isImport ? 'Nhập kho' : 'Bán hàng'}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-slate-700 whitespace-nowrap">
                        {formatVietnamDateTime(order.ngay_giao_dich)}
                      </td>
                      <td className="px-3 py-3 max-w-[240px]">
                        {order.ten_file_goc && (
                          <p className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 truncate max-w-full">
                            <FileSpreadsheet className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate">{order.ten_file_goc}</span>
                          </p>
                        )}
                        {order.ghi_chu && (
                          <p className="text-xs text-slate-500 truncate">{order.ghi_chu}</p>
                        )}
                        {!order.ten_file_goc && !order.ghi_chu && (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right font-bold text-slate-900 whitespace-nowrap">
                        {formatVnd(Number(order.tong_tien))}
                      </td>
                      <td className="px-3 py-3 text-center">
                        <span
                          className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                            isActive
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-slate-200 text-slate-600 line-through'
                          }`}
                        >
                          {isActive ? 'Hoàn thành' : 'Đã hủy'}
                        </span>
                      </td>
                      <td
                        className="px-4 py-3 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleOpenDetail(order)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 hover:border-blue-300 hover:bg-blue-50 text-xs font-medium text-slate-700 hover:text-blue-700 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Chi tiết
                          </button>
                          {isActive && (
                            <button
                              type="button"
                              onClick={() => handleOpenCancelModal(order)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 hover:bg-rose-50 text-xs font-medium text-rose-600 hover:text-rose-700 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              Hủy đơn
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Phân trang */}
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

      {/* MODAL CHI TIẾT ĐƠN HÀNG */}
      {selectedOrder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Chi tiết đơn hàng"
        >
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <code className="text-base font-bold text-slate-900">
                    {selectedOrder.ma_don_hang}
                  </code>
                  <span
                    className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                      selectedOrder.loai_don === 'NHAP'
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-blue-50 text-blue-700'
                    }`}
                  >
                    {selectedOrder.loai_don === 'NHAP' ? 'Nhập kho' : 'Bán hàng'}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                      selectedOrder.trang_thai === 'HOAN_THANH'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {selectedOrder.trang_thai === 'HOAN_THANH' ? 'Hoàn thành' : 'Đã hủy'}
                  </span>
                </div>
                <p className="text-xs text-slate-500">
                  Ngày giao dịch: {formatVietnamDateTime(selectedOrder.ngay_giao_dich)}
                  {selectedOrder.ten_file_goc && ` • File gốc: ${selectedOrder.ten_file_goc}`}
                </p>
                {selectedOrder.ghi_chu && (
                  <p className="text-xs text-slate-600">Ghi chú: {selectedOrder.ghi_chu}</p>
                )}
              </div>

              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                aria-label="Đóng chi tiết"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {detailError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">
                  {detailError}
                </div>
              )}

              {loadingDetails ? (
                <div className="py-12 text-center text-sm text-slate-400">
                  Đang tải danh sách chi tiết từng lô...
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="min-w-[700px] w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                        <th className="px-3 py-2.5 text-left font-semibold">Mã lô (ma_sp)</th>
                        <th className="px-3 py-2.5 text-left font-semibold">Sản phẩm</th>
                        <th className="px-3 py-2.5 text-left font-semibold">Đặc trưng</th>
                        <th className="px-3 py-2.5 text-right font-semibold">SL</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Đơn giá</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Giá vốn</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Thành tiền</th>
                        {selectedOrder.loai_don === 'BAN' && (
                          <th className="px-3 py-2.5 text-right font-semibold">Lợi nhuận</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {detailRows.map((row) => {
                        const lineCost = Math.round(row.so_luong * Number(row.gia_von) * 100) / 100;
                        const lineProfit = Number(row.thanh_tien) - lineCost;
                        return (
                          <tr key={row.ma_ctdh} className="hover:bg-slate-50/60">
                            <td className="px-3 py-2.5 font-mono font-semibold text-slate-800 whitespace-nowrap">
                              {row.ma_sp}
                            </td>
                            <td className="px-3 py-2.5 font-medium text-slate-900">
                              {row.ten_sp}
                            </td>
                            <td className="px-3 py-2.5 text-slate-600">{row.dac_trung}</td>
                            <td className="px-3 py-2.5 text-right font-semibold">
                              {formatNumber(row.so_luong)}
                            </td>
                            <td className="px-3 py-2.5 text-right whitespace-nowrap">
                              {formatVnd(Number(row.don_gia))}
                            </td>
                            <td className="px-3 py-2.5 text-right text-slate-500 whitespace-nowrap">
                              {formatVnd(Number(row.gia_von))}
                            </td>
                            <td className="px-3 py-2.5 text-right font-semibold text-slate-900 whitespace-nowrap">
                              {formatVnd(Number(row.thanh_tien))}
                            </td>
                            {selectedOrder.loai_don === 'BAN' && (
                              <td
                                className={`px-3 py-2.5 text-right font-bold whitespace-nowrap ${
                                  lineProfit < 0 ? 'text-rose-600' : 'text-emerald-700'
                                }`}
                              >
                                {formatVnd(lineProfit)}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                      <tr>
                        <td colSpan={3} className="px-3 py-2.5 text-right">
                          Tổng cộng ({detailRows.length} dòng):
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          {formatNumber(detailTotals.totalQty)}
                        </td>
                        <td className="px-3 py-2.5"></td>
                        <td className="px-3 py-2.5 text-right text-slate-600 whitespace-nowrap">
                          {formatVnd(detailTotals.totalCost)}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          {formatVnd(detailTotals.totalAmount)}
                        </td>
                        {selectedOrder.loai_don === 'BAN' && (
                          <td
                            className={`px-3 py-2.5 text-right whitespace-nowrap ${
                              detailTotals.totalProfit < 0 ? 'text-rose-600' : 'text-emerald-700'
                            }`}
                          >
                            {formatVnd(detailTotals.totalProfit)}
                          </td>
                        )}
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                {selectedOrder.trang_thai === 'HOAN_THANH' && (
                  <button
                    type="button"
                    onClick={() => handleOpenCancelModal(selectedOrder)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                    Hủy / Hoàn tác đơn hàng
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs sm:text-sm font-medium cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* HỘP THOẠI XÁC NHẬN HỦY ĐƠN HÀNG (GỌI RPC cancel_invoice) */}
      {cancelTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Xác nhận hủy đơn hàng"
        >
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-base">
                    Xác nhận hủy đơn hàng
                  </h3>
                  <p className="text-xs text-slate-500">
                    Mã đơn: <code className="font-semibold text-slate-800">{cancelTarget.ma_don_hang}</code>
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={cancelling}
                onClick={() => setCancelTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-sm text-slate-700">
              <p>
                {cancelTarget.loai_don === 'BAN' ? (
                  <>
                    Thao tác này sẽ <strong>hoàn trả toàn bộ số lượng đã bán</strong> về đúng từng
                    lô <code>ma_sp</code> ban đầu và chuyển đơn sang trạng thái{' '}
                    <strong>DA_HUY</strong>.
                  </>
                ) : (
                  <>
                    Thao tác này sẽ <strong>trừ hoàn lại số lượng đã nhập</strong> khỏi tồn kho
                    từng lô tương ứng và chuyển đơn sang trạng thái <strong>DA_HUY</strong>. Hệ
                    thống sẽ tự động chặn nếu bất kỳ lô nào đã được xuất bán và không đủ tồn để
                    hoàn trừ.
                  </>
                )}
              </p>

              {/* Hiển thị lỗi & danh sách lô không đủ tồn nếu RPC từ chối hủy đơn NHAP */}
              {cancelErrorMsg && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-300 bg-rose-50 p-3.5 space-y-2.5 text-rose-800"
                >
                  <div className="flex items-start gap-2 text-xs sm:text-sm font-semibold">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>{cancelErrorMsg}</span>
                  </div>

                  {insufficientBatches.length > 0 && (
                    <div className="overflow-x-auto bg-white rounded-lg border border-rose-200">
                      <table className="min-w-full text-xs">
                        <thead className="bg-rose-50 text-rose-900 border-b border-rose-200">
                          <tr>
                            <th className="px-2.5 py-2 text-left">Mã lô (ma_sp)</th>
                            <th className="px-2.5 py-2 text-left">Sản phẩm</th>
                            <th className="px-2.5 py-2 text-right">Cần trừ</th>
                            <th className="px-2.5 py-2 text-right">Tồn hiện tại</th>
                            <th className="px-2.5 py-2 text-right">Thiếu</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-rose-100">
                          {insufficientBatches.map((b) => (
                            <tr key={b.ma_sp}>
                              <td className="px-2.5 py-2 font-mono font-semibold text-slate-800">
                                {b.ma_sp}
                              </td>
                              <td className="px-2.5 py-2 text-slate-700">
                                {b.ten_sp || '—'}
                                {b.dac_trung ? ` (${b.dac_trung})` : ''}
                              </td>
                              <td className="px-2.5 py-2 text-right font-semibold">
                                {formatNumber(b.can_tru)}
                              </td>
                              <td className="px-2.5 py-2 text-right">
                                {formatNumber(b.so_luong_ton)}
                              </td>
                              <td className="px-2.5 py-2 text-right font-bold text-rose-700">
                                -{formatNumber(b.thieu)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={cancelling}
                onClick={() => setCancelTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-sm font-medium cursor-pointer disabled:opacity-50"
              >
                Đóng
              </button>
              <button
                type="button"
                disabled={cancelling}
                onClick={() => void handleConfirmCancel()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                {cancelling ? (
                  <>
                    <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                    Đang hủy đơn...
                  </>
                ) : (
                  <>
                    <RotateCcw className="w-4 h-4" />
                    Xác nhận hủy đơn
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
