import { Suspense, lazy } from "react";
import { Route, Routes } from "react-router-dom";
import Navbar from "./components/Navbar";
import ProtectedRoute from "./components/ProtectedRoute";
import Home from "./pages/Home";
import Login from "./pages/Login";
import Register from "./pages/Register";
import RedirectBridge from "./pages/RedirectBridge";
import NotFound from "./pages/NotFound";
import CommandPalette from "./components/CommandPalette";

// Lazy-load authenticated SaaS modules so public landing, auth, and redirects stay lightweight
const Dashboard = lazy(() => import("./pages/Dashboard"));
const LinksPage = lazy(() => import("./pages/LinksPage"));
const CreateLinkPage = lazy(() => import("./pages/CreateLinkPage"));
const AnalyticsPage = lazy(() => import("./pages/AnalyticsPage"));
const SystemStatusPage = lazy(() => import("./pages/SystemStatusPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const AdminPage = lazy(() => import("./pages/AdminPage"));
const DomainsPage = lazy(() => import("./pages/DomainsPage"));
const WorkspacesPage = lazy(() => import("./pages/WorkspacesPage"));
const BillingPage = lazy(() => import("./pages/BillingPage"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const VerifyEmail = lazy(() => import("./pages/VerifyEmail"));

const CURRENT_YEAR = new Date().getFullYear();

function PageFallback() {
  return (
    <div className="dashboard-container" role="status" aria-live="polite" style={{ textAlign: "center", padding: "80px 20px", color: "var(--text-muted)" }}>
      Loading...
    </div>
  );
}

export default function App() {
  return (
    <div className="app-layout">
      <Navbar />
      <CommandPalette />
      <main className="main-content">
        <Suspense fallback={<PageFallback />}>
          <Routes>
          {/* Public Authentication & Landing */}
          <Route path="/" element={<Home />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/verify-email" element={<VerifyEmail />} />

          {/* Authenticated SaaS Modules */}
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute>
                <Dashboard />
              </ProtectedRoute>
            }
          />
          <Route
            path="/links"
            element={
              <ProtectedRoute>
                <LinksPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/create"
            element={
              <ProtectedRoute>
                <CreateLinkPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/analytics"
            element={
              <ProtectedRoute>
                <AnalyticsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/system-status"
            element={
              <ProtectedRoute>
                <SystemStatusPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/domains"
            element={
              <ProtectedRoute>
                <DomainsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/workspaces"
            element={
              <ProtectedRoute>
                <WorkspacesPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/billing"
            element={
              <ProtectedRoute>
                <BillingPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/settings"
            element={
              <ProtectedRoute>
                <SettingsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin"
            element={
              <ProtectedRoute>
                <AdminPage />
              </ProtectedRoute>
            }
          />

          {/* Short Link Redirect Bridge */}
          <Route path="/:code" element={<RedirectBridge />} />

          {/* Unmatched / 404 */}
          <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </main>
      <footer className="app-footer">
        <p>
          &copy; {CURRENT_YEAR} ShortLink Platform &bull; Built with
          High-Throughput Redis Caching &amp; Asynchronous Click Analytics
        </p>
      </footer>
    </div>
  );
}
