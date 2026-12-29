import { type ReactNode } from 'react';
import {
  FileSpreadsheet,
  History,
  LayoutDashboard,
  LogOut,
  Package,
  Warehouse,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

export type NavTabId = 'dashboard' | 'import-export' | 'inventory' | 'orders';

interface NavItem {
  id: NavTabId;
  label: string;
  shortLabel: string;
  icon: typeof LayoutDashboard;
}

const NAV_ITEMS: NavItem[] = [
  {
    id: 'dashboard',
    label: 'Tổng quan',
    shortLabel: 'Tổng quan',
    icon: LayoutDashboard,
  },
  {
    id: 'import-export',
    label: 'Nhập / Xuất Hóa đơn',
    shortLabel: 'Nhập / Xuất',
    icon: FileSpreadsheet,
  },
  {
    id: 'inventory',
    label: 'Kho & Danh mục',
    shortLabel: 'Kho hàng',
    icon: Warehouse,
  },
  {
    id: 'orders',
    label: 'Lịch sử Đơn hàng',
    shortLabel: 'Đơn hàng',
    icon: History,
  },
];

interface LayoutProps {
  activeTab: NavTabId;
  onSelectTab: (tab: NavTabId) => void;
  children: ReactNode;
}

export default function Layout({ activeTab, onSelectTab, children }: LayoutProps) {
  const { user, signOut } = useAuth();

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-slate-50 text-slate-900">
      {/* Sidebar Desktop */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-white border-r border-slate-200 sticky top-0 h-screen">
        <div className="px-5 py-5 border-b border-slate-100 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-sm">
            <Package className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="font-bold text-slate-900 text-sm truncate">Quản Lý Kho Hàng</p>
            <p className="text-xs text-slate-500 truncate">Kho cá nhân • FIFO</p>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Điều hướng chính">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-600' : 'text-slate-400'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-100 space-y-2">
          {user?.email && (
            <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-100">
              <p className="text-[11px] text-slate-400">Tài khoản</p>
              <p className="text-xs font-medium text-slate-700 truncate" title={user.email}>
                {user.email}
              </p>
            </div>
          )}
          <button
            type="button"
            onClick={() => void signOut()}
            className="w-full flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl text-sm font-medium text-slate-600 hover:text-rose-600 hover:bg-rose-50 border border-slate-200 hover:border-rose-200 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Đăng xuất
          </button>
        </div>
      </aside>

      {/* Top Header Mobile */}
      <header className="lg:hidden sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200 px-4 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
            <Package className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="font-bold text-sm text-slate-900 truncate">Quản Lý Kho Hàng</p>
            {user?.email && (
              <p className="text-[11px] text-slate-500 truncate">{user.email}</p>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => void signOut()}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-rose-600 hover:bg-rose-50 border border-slate-200 shrink-0 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          Đăng xuất
        </button>
      </header>

      {/* Main Content */}
      <main className="flex-1 min-w-0 pb-20 lg:pb-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6">
          {children}
        </div>
      </main>

      {/* Bottom Navigation Mobile */}
      <nav
        aria-label="Điều hướng di động"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 grid grid-cols-4 px-1 py-1.5 shadow-[0_-4px_12px_rgba(15,23,42,0.05)]"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                active ? 'text-blue-600 bg-blue-50/70' : 'text-slate-500'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="truncate max-w-full px-1">{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
