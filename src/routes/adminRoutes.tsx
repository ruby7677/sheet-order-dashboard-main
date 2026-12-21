import { Suspense, lazy } from 'react';
import ProtectedRoute from '../components/ProtectedRoute';

const AdminLoginPage = lazy(() => import('../pages/AdminLoginPage'));
const AdminDashboardPage = lazy(() => import('../pages/AdminDashboardPage'));
const RouteFallback = <div className="min-h-screen flex items-center justify-center">載入中...</div>;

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
