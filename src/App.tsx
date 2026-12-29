import { useState } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import Layout, { type NavTabId } from './components/Layout';
import DashboardPage from './pages/DashboardPage';
import ImportExportPage from './pages/ImportExportPage';
import InventoryPage from './pages/InventoryPage';
import LoginPage from './pages/LoginPage';
import OrdersPage from './pages/OrdersPage';

function AuthenticatedApp() {
  const { user, loading } = useAuth();
  const [activeTab, setActiveTab] = useState<NavTabId>('dashboard');

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 text-slate-600 gap-3">
        <span className="w-7 h-7 border-3 border-blue-200 border-t-blue-600 rounded-full animate-spin" />
        <p className="text-sm font-medium">Đang kiểm tra phiên đăng nhập...</p>
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  return (
    <Layout activeTab={activeTab} onSelectTab={setActiveTab}>
      {activeTab === 'dashboard' && <DashboardPage />}
      {activeTab === 'import-export' && <ImportExportPage />}
      {activeTab === 'inventory' && <InventoryPage />}
      {activeTab === 'orders' && <OrdersPage />}
    </Layout>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AuthenticatedApp />
    </AuthProvider>
  );
}
