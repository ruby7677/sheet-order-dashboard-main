import React, { Suspense, lazy } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../components/AuthProvider';

const AdminLoginPage = lazy(() => import('../pages/AdminLoginPage'));
const AdminDashboardPage = lazy(() => import('../pages/AdminDashboardPage'));
const RouteFallback = <div className="min-h-screen flex items-center justify-center">載入中...</div>;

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

const AdminRoutes = [
  {
    path: '/admin',
    element: (
      <Suspense fallback={RouteFallback}>
        <AdminLoginPage />
      </Suspense>
    ),
  },
  {
    path: '/admin/dashboard',
    element: (
      <ProtectedRoute>
        <Suspense fallback={RouteFallback}>
          <AdminDashboardPage />
        </Suspense>
      </ProtectedRoute>
    ),
  },
];

export default AdminRoutes;
