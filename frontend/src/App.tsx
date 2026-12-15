import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './context/AuthContext';
import { UiProvider } from './context/ThemeAndUiContext';
import { Layout } from './components/Layout';
import { LoginPage } from './pages/LoginPage';
import { OverviewPage } from './pages/OverviewPage';
import { ProductsPage } from './pages/ProductsPage';
import { InventoryPage } from './pages/InventoryPage';
import { SalesPage } from './pages/SalesPage';
import { ImportExportPage } from './pages/ImportExportPage';
import { DashboardsPage } from './pages/DashboardsPage';
import { PromptConsolePage } from './pages/PromptConsolePage';
import { AgentsPage } from './pages/AgentsPage';
import { AgentPlaygroundPage } from './pages/AgentPlaygroundPage';
import { AgentSitePage } from './pages/AgentSitePage';
import { UsersPage } from './pages/UsersPage';
import { AuditLogPage } from './pages/AuditLogPage';
import { SetupWizardPage } from './pages/SetupWizardPage';
import { EvaluatorPage } from './pages/EvaluatorPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false },
  },
});

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-300 text-sm">
        Loading AgentStock...
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <UiProvider>
        <AuthProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route
                path="/"
                element={
                  <ProtectedRoute>
                    <Layout />
                  </ProtectedRoute>
                }
              >
                <Route index element={<OverviewPage />} />
                <Route path="products" element={<ProductsPage />} />
                <Route path="inventory" element={<InventoryPage />} />
                <Route path="sales" element={<SalesPage />} />
                <Route path="excel" element={<ImportExportPage />} />
                <Route path="dashboards" element={<DashboardsPage />} />
                <Route path="prompt" element={<PromptConsolePage />} />
                <Route path="agents" element={<AgentsPage />} />
                <Route path="playground" element={<AgentPlaygroundPage />} />
                <Route path="agent-site" element={<AgentSitePage />} />
                <Route path="users" element={<UsersPage />} />
                <Route path="audit" element={<AuditLogPage />} />
                <Route path="setup" element={<SetupWizardPage />} />
                <Route path="evaluate" element={<EvaluatorPage />} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </AuthProvider>
      </UiProvider>
    </QueryClientProvider>
  );
}

export default App;
