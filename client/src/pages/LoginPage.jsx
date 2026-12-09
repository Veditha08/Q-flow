import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";
import { authApi } from "../api/api.js";
import styles from "./LoginPage.module.css";

/**
 * LoginPage — staff/admin login.
 * Connects to authApi.login() and updates AuthContext on success.
 */
export default function LoginPage() {
  const navigate  = useNavigate();
  const { login } = useAuth();

  const [email,    setEmail]    = useState("");
  const [password, setPassword] = useState("");
  const [error,    setError]    = useState("");
  const [loading,  setLoading]  = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    if (loading) return;
    setError("");

    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      setError("Please enter your email and password.");
      return;
    }

    setLoading(true);
    try {
      const res = await authApi.login({ email: cleanEmail, password });
      if (!res?.token || !res?.data) {
        throw new Error("Invalid response received from server.");
      }
      login(res.token, res.data);
      navigate("/staff");
    } catch (err) {
      setError(err.message ?? "Login failed. Please check your credentials.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="container">
      <div className={styles.layout}>
        {/* Card */}
        <div className={`card ${styles.card}`}>
          {/* Header */}
          <div className={styles.header}>
            <span className={styles.logoMark}>Q</span>
            <div>
              <h1 className={styles.title}>Staff sign in</h1>
              <p className={styles.subtitle}>
                Use your Q-flow staff or admin account.
              </p>
            </div>
          </div>

          <div className="divider" />

          {/* Form */}
          <form onSubmit={handleSubmit} noValidate>
            <div className={styles.fields}>
              <div className="form-group">
                <label htmlFor="login-email" className="form-label">
                  Email address
                </label>
                <input
                  id="login-email"
                  type="email"
                  className="form-input"
                  placeholder="staff@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="username"
                  autoFocus
                  disabled={loading}
                />
              </div>

              <div className="form-group">
                <label htmlFor="login-password" className="form-label">
                  Password
                </label>
                <input
                  id="login-password"
                  type="password"
                  className="form-input"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  disabled={loading}
                />
              </div>

              {error && (
                <div className="alert alert-error" role="alert">
                  {error}
                </div>
              )}

              <button
                id="login-submit-btn"
                type="submit"
                className="btn btn-primary btn-full btn-lg"
                disabled={loading}
              >
                {loading ? "Signing in…" : "Sign in"}
              </button>
            </div>
          </form>

          {import.meta.env.DEV && (
            <>
              <div className="divider" />

              <p className={styles.hint}>
                <strong>Development note:</strong> Initial admin credentials are
                configured via <code>DEFAULT_ADMIN_EMAIL</code> and{" "}
                <code>DEFAULT_ADMIN_PASSWORD</code> in the backend{" "}
                <code>.env</code> file (seeded by <code>npm run db:init</code>).
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
