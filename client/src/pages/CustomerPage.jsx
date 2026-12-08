import { useState, useEffect, useCallback } from "react";
import { Link, useNavigate } from "react-router-dom";
import { queuesApi, ticketsApi } from "../api/api.js";
import QueueCard from "../components/QueueCard.jsx";
import JoinQueueModal from "../components/JoinQueueModal.jsx";
import styles from "./CustomerPage.module.css";

const POLL_INTERVAL_MS = 15_000; // refresh queue waiting counts every 15 s

/**
 * CustomerPage — public landing page.
 * Fetches GET /queues on mount, auto-refreshes every 15 s.
 * Opens the JoinQueueModal and calls POST /tickets on submit,
 * then navigates to /ticket/:id using the returned ticket id.
 */
export default function CustomerPage() {
  const navigate = useNavigate();
  const [lastTicketId] = useState(() => {
    try {
      const id = sessionStorage.getItem("qflow_last_ticket_id");
      return /^[1-9]\d*$/.test(id) ? id : null;
    } catch {
      return null;
    }
  });

  const [queues,         setQueues]         = useState([]);
  const [loading,        setLoading]        = useState(true);
  const [apiError,       setApiError]       = useState(null);
  const [selectedQueue,  setSelectedQueue]  = useState(null);
  const [submitting,     setSubmitting]     = useState(false);

  // ── Fetch queues ─────────────────────────────────────────────────────────
  const fetchQueues = useCallback(async () => {
    try {
      const res = await queuesApi.getAll();
      // res.data is Array<{ id, name, prefix, description, is_active, created_at, waiting_count }>
      setQueues(res.data ?? []);
      setApiError(null);
    } catch (err) {
      setApiError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  // Initial fetch + polling
  useEffect(() => {
    fetchQueues();
    const interval = setInterval(fetchQueues, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [fetchQueues]);

  // ── Modal handlers ────────────────────────────────────────────────────────
  function handleJoin(queue) {
    setSelectedQueue(queue);
  }

  function handleModalClose() {
    if (!submitting) setSelectedQueue(null);
  }

  /**
   * Called by JoinQueueModal with { queue_id, customer_name }.
   * Sends POST /tickets and navigates to the new ticket's status page.
   * Throws on error so the modal can display the message.
   */
  async function handleModalSubmit({ queue_id, customer_name }) {
    if (submitting) return;
    setSubmitting(true);
    try {
      const res = await ticketsApi.create({ queue_id, customer_name });
      // res.data.id is the new ticket's database id
      const ticketId = res.data?.id;
      const cancellationToken = res.data?.cancellation_token;
      if (!ticketId) throw new Error("Unexpected response from server. Please try again.");

      // Retain cancellation token scoped to ticket ID across page refreshes
      if (cancellationToken) {
        try {
          sessionStorage.setItem(`qflow_cancel_token_${ticketId}`, cancellationToken);
          localStorage.setItem(`qflow_cancel_token_${ticketId}`, cancellationToken);
        } catch (_) {
          // Ignore browser storage restrictions if present
        }
      }

      try {
        sessionStorage.setItem("qflow_last_ticket_id", String(ticketId));
      } catch {
        // Navigation still works when browser storage is unavailable.
      }
      setSelectedQueue(null);
      navigate(`/ticket/${ticketId}`);
    } finally {
      setSubmitting(false);
    }
    // NOTE: errors are not caught here intentionally — they propagate to
    // JoinQueueModal's catch block which renders them inline.
  }

  // ── Manual retry ──────────────────────────────────────────────────────────
  function handleRetry() {
    setLoading(true);
    setApiError(null);
    fetchQueues();
  }

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="container">
      {/* Page header */}
      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.heading}>Available Queues</h1>
          <p className={styles.subheading}>
            Choose a service, enter your name, and get your place in line.
          </p>
        </div>
        {lastTicketId && (
          <Link className="btn btn-secondary" to={`/ticket/${lastTicketId}`}>
            View my last ticket
          </Link>
        )}
      </div>

      {/* API error banner with retry */}
      {apiError && (
        <div className={styles.errorBanner} role="alert" aria-live="polite">
          <span>{apiError}</span>
          <button
            id="queues-retry-btn"
            className="btn btn-secondary btn-sm"
            onClick={handleRetry}
          >
            Retry
          </button>
        </div>
      )}

      {/* Loading skeletons */}
      {loading && (
        <div className="grid-queues" aria-busy="true" aria-label="Loading queues">
          {[1, 2, 3].map((n) => (
            <div key={n} className="card" aria-hidden="true">
              <div className="skeleton" style={{ height: 14, width: "40%", marginBottom: 12 }} />
              <div className="skeleton" style={{ height: 20, width: "70%", marginBottom: 8 }} />
              <div className="skeleton" style={{ height: 14, width: "90%", marginBottom: 20 }} />
              <div className="skeleton" style={{ height: 48, marginBottom: 12 }} />
              <div className="skeleton" style={{ height: 38, borderRadius: 10 }} />
            </div>
          ))}
        </div>
      )}

      {/* Empty state — only after a successful load with no queues */}
      {!loading && !apiError && queues.length === 0 && (
        <div className="empty-state">
          <svg
            className="empty-state-icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M3.75 12h16.5m-16.5 3.75h16.5M3.75 19.5h16.5M5.625 4.5h12.75a1.875 1.875 0 0 1 0 3.75H5.625a1.875 1.875 0 0 1 0-3.75Z"
            />
          </svg>
          <p className="font-semibold text-lg">No queues available</p>
          <p className="text-sm text-secondary">
            Check back shortly, or ask staff to set up a service queue.
          </p>
          <button
            id="queues-empty-retry-btn"
            className="btn btn-secondary btn-sm"
            onClick={handleRetry}
          >
            Refresh
          </button>
        </div>
      )}

      {/* Queue grid */}
      {!loading && queues.length > 0 && (
        <div className="grid-queues">
          {queues.map((q) => (
            <QueueCard key={q.id} queue={q} onJoin={handleJoin} />
          ))}
        </div>
      )}

      {/* Join modal */}
      {selectedQueue && (
        <JoinQueueModal
          queue={selectedQueue}
          onClose={handleModalClose}
          onSubmit={handleModalSubmit}
        />
      )}
    </div>
  );
}
