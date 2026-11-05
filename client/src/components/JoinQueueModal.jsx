import { useState } from "react";
import styles from "./JoinQueueModal.module.css";

/**
 * JoinQueueModal — collects customer_name and submits POST /tickets.
 * Stage 1: UI shell with controlled form input.
 * Stage 2: wires onSubmit to ticketsApi.create().
 *
 * @param {{ queue: object|null, onClose: function, onSubmit: function }} props
 */
export default function JoinQueueModal({ queue, onClose, onSubmit }) {
  const [name, setName]       = useState("");
  const [error, setError]     = useState("");
  const [loading, setLoading] = useState(false);

  if (!queue) return null;

  async function handleSubmit(e) {
    e.preventDefault();
    if (loading) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Please enter your name.");
      return;
    }
    setError("");
    setLoading(true);
    try {
      await onSubmit?.({ queue_id: queue.id, customer_name: trimmed });
    } catch (err) {
      setError(err.message ?? "Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  function handleBackdropClick(e) {
    if (loading) return;
    if (e.target === e.currentTarget) onClose();
  }

  return (
    <div
      className={styles.backdrop}
      onClick={handleBackdropClick}
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
    >
      <div className={`card ${styles.modal}`}>
        {/* Header */}
        <div className={styles.header}>
          <div>
            <p className={styles.queuePrefix}>{queue.prefix}</p>
            <h2 id="modal-title" className={styles.title}>{queue.name}</h2>
          </div>
          <button
            id="modal-close-btn"
            className="btn btn-ghost"
            onClick={onClose}
            aria-label="Close"
            disabled={loading}
          >
            ✕
          </button>
        </div>

        <div className="divider" style={{ marginBlock: "var(--space-4)" }} />

        {/* Form */}
        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="customer-name-input" className="form-label">
              Your name
            </label>
            <input
              id="customer-name-input"
              type="text"
              className="form-input"
              placeholder="e.g. Jane Smith"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              maxLength={100}
              disabled={loading}
            />
            {error && <p className="form-error">{error}</p>}
          </div>

          <div className={styles.actions}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onClose}
              disabled={loading}
            >
              Cancel
            </button>
            <button
              id="modal-join-submit-btn"
              type="submit"
              className="btn btn-primary"
              disabled={loading}
            >
              {loading ? "Joining…" : "Join Queue"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
