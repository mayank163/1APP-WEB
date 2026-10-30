import './styles/App.css';
import React, { lazy, Suspense } from 'react';
import RouteErrorBoundary from './components/RouteErrorBoundary';
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ToastContainer } from 'react-toastify';
import { AdminAuthProvider, useAdminAuth } from './context/AdminAuthContext';

// Layout
import MainLayout from './layouts/MainLayout';

// Pages


















import socket from './services/socket';

import { getAdminNavItems } from './navigation/adminNavigation';

const Login = lazy(() => import('./pages/Login'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const BookingManagement = lazy(() => import('./pages/BookingManagement'));
const Categories = lazy(() => import('./pages/Categories'));
const CategoryManagement = lazy(() => import('./pages/CategoryManagement'));
const SubcategoryManagement = lazy(() => import('./pages/SubcategoryManagement'));
const UserManagement = lazy(() => import('./pages/UserManagement'));
const OfferManagement = lazy(() => import('./pages/OfferManagement'));
const BlogManagement = lazy(() => import('./pages/BlogManagement'));
const TechnicianJobs = lazy(() => import('./pages/TechnicianJobs'));
const JobTemplates = lazy(() => import('./pages/JobTemplates'));
const TechnicianVerification = lazy(() => import('./pages/TechnicianVerification'));
const TechnicianPayouts = lazy(() => import('./pages/TechnicianPayouts'));
const TechnicianOverview = lazy(() => import('./pages/TechnicianOverview'));
const SubAdminManagement = lazy(() => import('./pages/SubAdminManagement'));
const TypeManagement = lazy(() => import('./pages/TypeManagement'));
const TechnicianChat = lazy(() => import('./pages/TechnicianChat'));
const SupportCenter = lazy(() => import('./pages/SupportCenter'));
const PlanManagement = lazy(() => import('./pages/PlanManagement'));

const AdminPrivateRoute = ({ children }) => {
  const { admin, loading } = useAdminAuth();
  if (loading) return <div role="status">Checking session...</div>;
  if (!admin || !localStorage.getItem('1app_admin_token')) return <Navigate to="/login" replace />;
  return children;
};

// Guard a route by RBAC permission
const PermRoute = ({ resource, access = 'read', children }) => {
  const { can, admin } = useAdminAuth();
  if (!admin) return null;
  if (!can(resource, access)) {
    return (
      <div className="admin-app-1" >
        <h5>Access Denied</h5>
        <p>You don't have permission to view this section.</p>
      </div>
    );
  }
  return children;
};

const AdminLanding = () => {
  const { admin, can } = useAdminAuth();
  if (!admin) return null;
  const firstItem = getAdminNavItems(can)[0];
  if (!firstItem) {
    return <div className="admin-app-1"><h5>No sections available</h5><p>Contact your administrator to request access.</p></div>;
  }
  if (firstItem.to !== '/') return <Navigate to={firstItem.to} replace />;
  return <Dashboard />;
};

function AppRoutes() {
  const { can } = useAdminAuth();
  return (
    <HashRouter>
      <RouteErrorBoundary>
        <Suspense fallback={<div className="container py-5" role="status">Loading page...</div>}>
        <Routes>
        <Route path="/login" element={<Login />} />
        <Route
          path="/*"
          element={
            <AdminPrivateRoute>
              <MainLayout />
            </AdminPrivateRoute>
          }
        >
          <Route index element={<AdminLanding />} />
          <Route path="support" element={<PermRoute resource="support"><SupportCenter adminMode socket={socket} canWrite={can('support', 'write')} /></PermRoute>} />
          <Route path="bookings" element={<PermRoute resource="bookings" access="read"><BookingManagement /></PermRoute>} />
          <Route path="services" element={<PermRoute resource="services" access="read"><SubcategoryManagement /></PermRoute>} />
          <Route path="categories" element={<PermRoute resource="categories" access="read"><Categories /></PermRoute>} />
          <Route path="subcategories" element={<PermRoute resource="subcategories" access="read"><CategoryManagement /></PermRoute>} />
          <Route path="users" element={<PermRoute resource="users" access="read"><UserManagement /></PermRoute>} />
          <Route path="offers" element={<PermRoute resource="offers" access="read"><OfferManagement /></PermRoute>} />
          <Route path="plans" element={<PermRoute resource="offers" access="read"><PlanManagement /></PermRoute>} />
          <Route path="job-templates" element={<PermRoute resource="technician_jobs" access="read"><JobTemplates /></PermRoute>} />
          <Route path="technician-jobs" element={<PermRoute resource="technician_jobs" access="read"><TechnicianJobs /></PermRoute>} />
          <Route path="technician-payouts" element={<PermRoute resource="technician_jobs" access="read"><TechnicianPayouts /></PermRoute>} />
          <Route path="technician-overview" element={<PermRoute resource="technician_jobs" access="read"><TechnicianOverview /></PermRoute>} />
          <Route path="technician-chat" element={<PermRoute resource="technician_jobs" access="read"><TechnicianChat /></PermRoute>} />
          <Route path="technician-verification" element={<PermRoute resource="technician_verification" access="read"><TechnicianVerification /></PermRoute>} />
          <Route path="blogs" element={<PermRoute resource="blogs" access="read"><BlogManagement /></PermRoute>} />
          <Route path="sub-admins" element={<PermRoute resource="sub_admins" access="read"><SubAdminManagement /></PermRoute>} />
          <Route path="work-types" element={<PermRoute resource="work_types" access="read"><TypeManagement /></PermRoute>} />
          <Route path="service-types" element={<PermRoute resource="service_types" access="read"><TypeManagement /></PermRoute>} />
          <Route path="*" element={<div className="container py-5"><h1>Page not found</h1><a href="#/">Go to home</a></div>} />
        </Route>
      </Routes>
        </Suspense>
        </RouteErrorBoundary>
      <ToastContainer position="bottom-right" autoClose={3000} />
    </HashRouter>
  );
}

function App() {
  return (
    <AdminAuthProvider>
      <AppRoutes />
    </AdminAuthProvider>
  );
}

export default App;
