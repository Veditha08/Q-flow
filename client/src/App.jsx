import { Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext.jsx";
import Navbar from "./components/Navbar.jsx";
import CustomerPage from "./pages/CustomerPage.jsx";
import TicketStatusPage from "./pages/TicketStatusPage.jsx";
import LoginPage from "./pages/LoginPage.jsx";
import StaffDashboard from "./pages/StaffDashboard.jsx";

/** Redirect authenticated staff/admin away from the login page. */
function PublicRoute({ children }) {
  const { isAuthenticated, isStaff } = useAuth();
  if (isAuthenticated && isStaff) return <Navigate to="/staff" replace />;
  return children;
}

/** Guard staff-only routes. */
function ProtectedRoute({ children }) {
  const { isAuthenticated, isStaff } = useAuth();
  if (!isAuthenticated || !isStaff) return <Navigate to="/login" replace />;
  return children;
}

function AppRoutes() {
  return (
    <>
      <Navbar />
      <main className="page-content">
        <Routes>
          <Route path="/" element={<CustomerPage />} />
          <Route path="/ticket/:id" element={<TicketStatusPage />} />
          <Route
            path="/login"
            element={
              <PublicRoute>
                <LoginPage />
              </PublicRoute>
            }
          />
          <Route
            path="/staff"
            element={
              <ProtectedRoute>
                <StaffDashboard />
              </ProtectedRoute>
            }
          />
          {/* Fallback */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppRoutes />
    </AuthProvider>
  );
}
