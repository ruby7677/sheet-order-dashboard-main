import React from 'react';
import { ThemeProvider } from 'next-themes';
import AdminRoutes from './routes/adminRoutes';
import { Toaster } from "@/components/ui/toaster";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "./components/AuthProvider";
import ErrorBoundary from "./components/ErrorBoundary";
import Index from "./pages/Index";
import NotFound from "./pages/NotFound";

const isStaging = import.meta.env.VITE_ENVIRONMENT === 'staging';

// 創建受保護的路由組件
const ProtectedRoute = ({ children }: { children: React.ReactNode }) => {
  const { isAuthenticated, isLoading } = useAuth();
  const location = useLocation();
  
  if (isLoading) {
    return <div className="min-h-screen flex items-center justify-center">載入中...</div>;
  }
  
  return isAuthenticated ? <>{children}</> : (
    <Navigate to="/admin" replace state={{ from: location }} />
  );
};

const App = () => (
  <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
    <ErrorBoundary>
      <AuthProvider>
        {isStaging && (
          <aside
            role="status"
            className="w-full border-b border-amber-300 bg-amber-50 px-3 py-2 text-center text-xs leading-relaxed text-amber-950 dark:border-amber-800 dark:bg-amber-950/70 dark:text-amber-200 sm:text-sm"
          >
            測試環境｜僅使用隔離測試資料；下單通知均為模擬。請勿輸入真實客戶或訂單資料。
          </aside>
        )}
        <Toaster />
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<ProtectedRoute><Index /></ProtectedRoute>} />
            <Route path="/manual-orders" element={<ProtectedRoute><Index initialMode="manual" /></ProtectedRoute>} />
            <Route path="/products" element={<ProtectedRoute><Index initialMode="products" /></ProtectedRoute>} />
            <Route path="/delivery-settings" element={<ProtectedRoute><Index initialMode="delivery-settings" /></ProtectedRoute>} />
            <Route path="/stores" element={<ProtectedRoute><Index initialMode="stores" /></ProtectedRoute>} />
            {AdminRoutes.map((route, idx) => (
              <Route key={idx} path={route.path} element={route.element} />
            ))}
            {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ErrorBoundary>
  </ThemeProvider>
);

export default App;
