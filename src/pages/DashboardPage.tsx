import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BellOff,
  Calendar,
  Coins,
  Package,
  RefreshCw,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { getProductKey } from '../core/skuEngine';
import { getDashboardSummary } from '../services/supabase/dashboardService';
import { updateProductAlertThreshold } from '../services/supabase/inventoryService';
import type { DashboardSummary, LowStockAlertItem } from '../types/inventory';
import {
  formatNumber,
  formatVnd,
  formatYmdToVn,
  getStartOfMonthYmd,
  getTodayVietnamYmd,
  shiftYmd,
} from '../utils/formatters';

type DatePreset = 'today' | '7days' | 'this_month' | 'custom';

function formatShortDate(ymd: string): string {
  const parts = ymd.split('-');
  if (parts.length !== 3) return ymd;
  return `${parts[2]}/${parts[1]}`;
}

function formatAxisVnd(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}tỷ`;
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}tr`;
  if (abs >= 1_000) return `${Math.round(value / 1_000)}k`;
  return String(value);
}

export default function DashboardPage() {
  const todayVn = useMemo(() => getTodayVietnamYmd(), []);
  const [preset, setPreset] = useState<DatePreset>('7days');
  const [fromDate, setFromDate] = useState<string>(() => shiftYmd(todayVn, -6));
  const [toDate, setToDate] = useState<string>(todayVn);

  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [mutingKey, setMutingKey] = useState<string | null>(null);

  const loadSummary = useCallback(async (from: string, to: string) => {
    if (!from || !to) return;
    if (from > to) {
      setErrorMsg('Ngày bắt đầu không được lớn hơn ngày kết thúc.');
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await getDashboardSummary(from, to);
      setSummary(data);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Không thể tải dữ liệu tổng quan từ máy chủ.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary(fromDate, toDate);
  }, [fromDate, toDate, loadSummary]);

  const handleSelectPreset = (nextPreset: DatePreset) => {
    const nowVn = getTodayVietnamYmd();
    setPreset(nextPreset);
    if (nextPreset === 'today') {
      setFromDate(nowVn);
      setToDate(nowVn);
    } else if (nextPreset === '7days') {
      setFromDate(shiftYmd(nowVn, -6));
      setToDate(nowVn);
    } else if (nextPreset === 'this_month') {
      setFromDate(getStartOfMonthYmd(nowVn));
      setToDate(nowVn);
    }
  };

  const handleDisableAlert = async (item: LowStockAlertItem) => {
    const key = getProductKey(item.ma_hash_sp, item.ten_sp_chuan, item.dac_trung_chuan);
    setMutingKey(key);
    setErrorMsg(null);
    try {
      await updateProductAlertThreshold({
        maHashSp: item.ma_hash_sp,
        tenSpChuan: item.ten_sp_chuan,
        dacTrungChuan: item.dac_trung_chuan,
        mucCanhBao: 0,
      });
      await loadSummary(fromDate, toDate);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? `Không thể tắt cảnh báo cho "${item.ten_sp}": ${err.message}`
          : 'Không thể tắt cảnh báo.'
      );
    } finally {
      setMutingKey(null);
    }
  };

  const doanhThu = Number(summary?.tong_doanh_thu ?? 0);
  const giaVon = Number(summary?.tong_gia_von ?? 0);
  const loiNhuan = Number(summary?.loi_nhuan_gop ?? 0);
  const giaTriTon = Number(summary?.gia_tri_ton_kho ?? 0);
  const marginPct = doanhThu > 0 ? ((loiNhuan / doanhThu) * 100).toFixed(1) : '0.0';

  const chartData = useMemo(
    () =>
      (summary?.bieu_do_theo_ngay ?? []).map((pt) => ({
        ...pt,
        label: formatShortDate(pt.ngay),
        doanh_thu: Number(pt.doanh_thu),
        loi_nhuan: Number(pt.loi_nhuan),
      })),
    [summary]
  );

  const alerts = summary?.canh_bao_sap_het_hang ?? [];

  return (
    <div className="space-y-6">
      {/* Header & Bộ lọc thời gian (Asia/Ho_Chi_Minh) */}
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Tổng quan kinh doanh</h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Số liệu tính trực tiếp trên PostgreSQL theo múi giờ Việt Nam (UTC+7)
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadSummary(fromDate, toDate)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:border-blue-300 hover:bg-blue-50 text-xs font-semibold text-slate-700 hover:text-blue-700 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Làm mới
          </button>
        </div>

        {/* Filter bar */}
        <div className="bg-white rounded-2xl border border-slate-200 p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shadow-2xs">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'today', label: 'Hôm nay' },
                { id: '7days', label: '7 ngày qua' },
                { id: 'this_month', label: 'Tháng này' },
                { id: 'custom', label: 'Tùy chọn' },
              ] as { id: DatePreset; label: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleSelectPreset(opt.id)}
                className={`px-3 py-1.5 rounded-xl text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
                  preset === opt.id
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <span className="text-slate-500">Từ:</span>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setPreset('custom');
                  setFromDate(e.target.value);
                }}
                className="bg-transparent font-semibold text-slate-800 focus:outline-none"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <span className="text-slate-500">Đến:</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => {
                  setPreset('custom');
                  setToDate(e.target.value);
                }}
                className="bg-transparent font-semibold text-slate-800 focus:outline-none"
              />
            </label>
          </div>
        </div>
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

      {/* 4 thẻ KPI */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">Tổng doanh thu</span>
            <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
              <Wallet className="w-4 h-4" />
            </div>
          </div>
          <p className="text-xl sm:text-2xl font-bold text-slate-900 mt-2 truncate">
            {loading && !summary ? '...' : formatVnd(doanhThu)}
          </p>
          <p className="text-[11px] text-slate-400 mt-1">
            Đơn bán hoàn thành ({formatYmdToVn(fromDate)} – {formatYmdToVn(toDate)})
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">Tổng giá vốn</span>
            <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
              <Coins className="w-4 h-4" />
            </div>
          </div>
          <p className="text-xl sm:text-2xl font-bold text-slate-900 mt-2 truncate">
            {loading && !summary ? '...' : formatVnd(giaVon)}
          </p>
          <p className="text-[11px] text-slate-400 mt-1">
            Tính theo giá nhập snapshot từng lô FIFO
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-emerald-200/80 p-4 sm:p-5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-emerald-700">Lợi nhuận gộp</span>
            <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <p
            className={`text-xl sm:text-2xl font-bold mt-2 truncate ${
              loiNhuan < 0 ? 'text-rose-600' : 'text-emerald-700'
            }`}
          >
            {loading && !summary ? '...' : formatVnd(loiNhuan)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            Biên lợi nhuận gộp: <strong>{marginPct}%</strong>
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-indigo-200/80 p-4 sm:p-5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-indigo-700">Tổng giá trị tồn kho hiện tại</span>
            <div className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Package className="w-4 h-4" />
            </div>
          </div>
          <p className="text-xl sm:text-2xl font-bold text-indigo-900 mt-2 truncate">
            {loading && !summary ? '...' : formatVnd(giaTriTon)}
          </p>
          <p className="text-[11px] text-indigo-600/80 mt-1">
            Tính tại thời điểm hiện tại (không phụ thuộc bộ lọc thời gian)
          </p>
        </div>
      </div>

      {/* Biểu đồ Doanh thu & Lợi nhuận theo ngày */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="font-bold text-slate-900 text-base">
              Biểu đồ Doanh thu &amp; Lợi nhuận theo ngày
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Chỉ tổng hợp đơn bán ở trạng thái HOAN_THANH
            </p>
          </div>
        </div>

        {chartData.length === 0 ? (
          <div className="h-64 flex items-center justify-center text-sm text-slate-400">
            Chưa có dữ liệu trong khoảng thời gian đã chọn.
          </div>
        ) : (
          <div className="w-full h-72 sm:h-80">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  tickLine={false}
                  axisLine={{ stroke: '#cbd5e1' }}
                />
                <YAxis
                  tickFormatter={formatAxisVnd}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  tickLine={false}
                  axisLine={false}
                  width={54}
                />
                <Tooltip
                  formatter={(value: unknown, name: string) => [
                    formatVnd(Number(value ?? 0)),
                    name === 'doanh_thu' ? 'Doanh thu' : 'Lợi nhuận gộp',
                  ]}
                  labelFormatter={(label) => `Ngày ${label}`}
                  contentStyle={{
                    borderRadius: '12px',
                    border: '1px solid #e2e8f0',
                    fontSize: '12px',
                  }}
                />
                <Legend
                  formatter={(value) => (value === 'doanh_thu' ? 'Doanh thu' : 'Lợi nhuận gộp')}
                  wrapperStyle={{ fontSize: '12px' }}
                />
                <Bar
                  dataKey="doanh_thu"
                  name="doanh_thu"
                  fill="#2563eb"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={36}
                />
                <Bar
                  dataKey="loi_nhuan"
                  name="loi_nhuan"
                  fill="#10b981"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={36}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Bảng Cảnh báo sắp hết hàng */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
        <div className="px-4 sm:px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-bold text-slate-900 text-base">
                Cảnh báo sắp hết hàng ({formatNumber(alerts.length)})
              </h2>
              <p className="text-xs text-slate-500">
                Các sản phẩm có mức cảnh báo &gt; 0 và tổng tồn kho ≤ mức cảnh báo (bao gồm hết hàng = 0)
              </p>
            </div>
          </div>
        </div>

        {alerts.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm text-slate-500">
            Không có sản phẩm nào đang ở dưới ngưỡng cảnh báo.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-xs sm:text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <th className="px-4 py-3 text-left font-semibold">Loại</th>
                  <th className="px-4 py-3 text-left font-semibold">Sản phẩm</th>
                  <th className="px-4 py-3 text-left font-semibold">Đặc trưng</th>
                  <th className="px-4 py-3 text-right font-semibold">Tổng tồn</th>
                  <th className="px-4 py-3 text-right font-semibold">Mức cảnh báo</th>
                  <th className="px-4 py-3 text-center font-semibold">Trạng thái</th>
                  <th className="px-4 py-3 text-right font-semibold">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {alerts.map((item) => {
                  const key = getProductKey(
                    item.ma_hash_sp,
                    item.ten_sp_chuan,
                    item.dac_trung_chuan
                  );
                  const isOut = item.tong_so_luong_ton === 0;
                  const isMuting = mutingKey === key;

                  return (
                    <tr key={key} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <span className="inline-flex px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold text-xs">
                          {item.ma_loai}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-900">{item.ten_sp}</td>
                      <td className="px-4 py-3 text-slate-600">{item.dac_trung}</td>
                      <td
                        className={`px-4 py-3 text-right font-bold ${
                          isOut ? 'text-rose-600' : 'text-amber-700'
                        }`}
                      >
                        {formatNumber(item.tong_so_luong_ton)}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-600">
                        {formatNumber(item.muc_canh_bao)}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span
                          className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                            isOut
                              ? 'bg-rose-100 text-rose-700'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {isOut ? 'Hết hàng' : 'Sắp hết'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          disabled={isMuting}
                          onClick={() => void handleDisableAlert(item)}
                          title="Đặt mức cảnh báo = 0 đồng bộ cho mọi lô của sản phẩm này"
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 hover:border-slate-300 hover:bg-slate-100 text-slate-600 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <BellOff className="w-3.5 h-3.5" />
                          {isMuting ? 'Đang tắt...' : 'Tắt cảnh báo'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
