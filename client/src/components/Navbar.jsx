import { Link, NavLink, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";
import styles from "./Navbar.module.css";

export default function Navbar() {
  const { isAuthenticated, isStaff, user, logout } = useAuth();
  const navigate = useNavigate();

  function handleLogout() {
    logout();
    navigate("/");
  }

  return (
    <header className={styles.navbar}>
      <div className={`container ${styles.inner}`}>
        {/* Logo */}
        <Link to="/" className={styles.logo} aria-label="Q-flow home">
          <span className={styles.logoMark}>Q</span>
          <span className={styles.logoText}>flow</span>
        </Link>

        {/* Navigation links */}
        <nav className={styles.nav} aria-label="Main navigation">
          <NavLink
            to="/"
            className={({ isActive }) =>
              `${styles.navLink} ${isActive ? styles.navLinkActive : ""}`
            }
            end
          >
            Queues
          </NavLink>

          {isStaff && (
            <NavLink
              to="/staff"
              className={({ isActive }) =>
                `${styles.navLink} ${isActive ? styles.navLinkActive : ""}`
              }
            >
              Staff
            </NavLink>
          )}
        </nav>

        {/* Auth section */}
        <div className={styles.auth}>
          {isAuthenticated ? (
            <>
              <span className={styles.userInfo}>
                <span className={styles.userName}>{user?.name}</span>
                <span className={`badge ${user?.role === "ADMIN" ? "badge-serving" : "badge-waiting"}`}>
                  {user?.role}
                </span>
              </span>
              <button
                id="navbar-logout-btn"
                className="btn btn-ghost btn-sm"
                onClick={handleLogout}
              >
                Sign out
              </button>
            </>
          ) : (
            <Link
              to="/login"
              id="navbar-login-link"
              className="btn btn-secondary btn-sm"
            >
              Staff login
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
