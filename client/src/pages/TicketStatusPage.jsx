import { useState, useEffect, useRef, useCallback } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { ticketsApi } from "../api/api.js";
import StatusChip from "../components/StatusChip.jsx";
import styles from "./TicketStatusPage.module.css";

const POLL_INTERVAL_MS = 5_000; // poll ticket status every 5 s

/**
 * Terminal statuses — polling is not useful once the ticket
 * has left the active queue.
 */
const TERMINAL_STATUSES = new Set(["COMPLETED", "CANCELLED", "NO_SHOW"]);

/**
 * Helpers for managing customer cancellation tokens.
 * Tokens are stored scoped to ticket ID so page refreshes do not lose
 * the customer's ability to cancel an active ticket.
 */
function getStoredCancellationToken(ticketId) {
  try {
    return (
      sessionStorage.getItem(`qflow_cancel_token_${ticketId}`) ||
      localStorage.getItem(`qflow_cancel_token_${ticketId}`) ||
      null
    );
  } catch (_) {
    return null;
  }
}

function clearStoredCancellationToken(ticketId) {
  try {
    sessionStorage.removeItem(`qflow_cancel_token_${ticketId}`);
    localStorage.removeItem(`qflow_cancel_token_${ticketId}`);
  } catch (_) {
    // Ignore storage errors
  }
}

/**
 * TicketStatusPage — public ticket lookup.
 * Fetches GET /tickets/:id on mount and polls every 5 s while the ticket
 * is still active (WAITING, CALLED, SERVING).
 * Cleans up the interval on unmount and avoids overlapping requests.
 *
 * NOTE: Ticket cancellation requires the cryptographically random cancellation
 * token returned during ticket issuance, retained in browser-side storage.
 */
export default function TicketStatusPage() {
  const { id }     = useParams();
  const navigate   = useNavigate();

  const [ticket,        setTicket]        = useState(null);
  const [loading,       setLoading]       = useState(true);
  const [apiError,      setApiError]      = useState(null);
  const [notFound,      setNotFound]      = useState(false);
  const [cancelling,    setCancelling]    = useState(false);
  const [cancelError,   setCancelError]   = useState(null);
  const [cancelSuccess, setCancelSuccess] = useState(false);

  // Guard: prevent overlapping fetches when poll fires during an in-flight request
  const fetchingRef = useRef(false);

  // ── Fetch ticket ───────────────────────────────────────────────────────────
  const fetchTicket = useCallback(async () => {
    if (fetchingRef.current) return; // skip if previous request still in flight
    fetchingRef.current = true;
    try {
      const res = await ticketsApi.getById(id);
      // res.data: { id, queue_id, queue_name, queue_prefix, customer_name,
      //             ticket_number, sequence_number, status, created_at,
      //             updated_at, people_ahead }
      setTicket(res.data);
      setApiError(null);
      setNotFound(false);
    } catch (err) {
      // Distinguish "ticket not found" from network / server errors
      if (err.message?.includes("not found") || err.message?.includes("404")) {
        setNotFound(true);
      } else {
        setApiError(err.message);
      }
    } finally {
      setLoading(false);
      fetchingRef.current = false;
    }
  }, [id]);

  // Initial fetch + polling; stop polling for terminal statuses
  useEffect(() => {
    fetchTicket();

    // Do not poll if the ticket is already in a terminal state
    if (ticket && TERMINAL_STATUSES.has(ticket.status)) return;

    const interval = setInterval(fetchTicket, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [fetchTicket, ticket?.status]);

  // ── Cancel ticket ──────────────────────────────────────────────────────────
  async function handleCancel() {
    if (cancelling) return;
    const token = getStoredCancellationToken(id);
    if (!token) {
      setCancelError("Cancellation token not found on this device. Only the customer who took this ticket can cancel it.");
      return;
    }
    setCancelError(null);
    setCancelling(true);
    try {
      const res = await ticketsApi.cancel(id, token);
      clearStoredCancellationToken(id);
      // On success the backend returns updated ticket with status "CANCELLED"
      setTicket(res.data);
      setCancelSuccess(true);
    } catch (err) {
      // Backend returns 400 if ticket is no longer WAITING or 403 for invalid/missing token
      setCancelError(err.message);
    } finally {
      setCancelling(false);
    }
  }

  // ── Manual retry ──────────────────────────────────────────────────────────
  function handleRetry() {
    setLoading(true);
    setApiError(null);
    setNotFound(false);
    fetchTicket();
  }

  // ── Helpers ───────────────────────────────────────────────────────────────
  const isTerminal = ticket ? TERMINAL_STATUSES.has(ticket.status) : false;

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="container">
      <div className={styles.layout}>

        {/* Back link */}
        <Link to="/" className={styles.backLink}>
          ← Back to queues
        </Link>

        {/* ── Loading skeleton ── */}
        {loading && (
          <div className="card" aria-busy="true" aria-label="Loading ticket">
            <div className="skeleton" style={{ height: 14, width: "35%", marginBottom: 14 }} />
            <div className="skeleton" style={{ height: 1, marginBottom: 20 }} />
            <div className="skeleton" style={{ height: 80, width: "50%", margin: "0 auto 16px" }} />
            <div className="skeleton" style={{ height: 18, width: "30%", margin: "0 auto 20px" }} />
            <div className="skeleton" style={{ height: 14, width: "60%", margin: "0 auto" }} />
          </div>
        )}

        {/* ── Not found ── */}
        {!loading && notFound && (
          <div className={`card ${styles.card}`}>
            <div className="empty-state" style={{ padding: "var(--space-10) 0" }}>
              <svg style={{ width: 40, height: 40, opacity: 0.3 }} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 3.75h.008v.008H12v-.008Z" />
              </svg>
              <p className="font-semibold">Ticket #{id} not found</p>
              <p className="text-sm text-secondary">
                This ticket may have expired or the ID is incorrect.
              </p>
              <Link to="/" className="btn btn-primary btn-sm">
                Back to queues
              </Link>
            </div>
          </div>
        )}

        {/* ── Network / server error ── */}
        {!loading && apiError && (
          <div className={`card ${styles.card}`}>
            <div className={styles.idBanner}>
              <span className={styles.idLabel}>Ticket #{id}</span>
            </div>
            <div className="divider" />
            <div className={styles.errorBody}>
              <p className={styles.errorText} role="alert">{apiError}</p>
              <button
                id={`ticket-retry-${id}-btn`}
                className="btn btn-secondary btn-sm"
                onClick={handleRetry}
              >
                Retry
              </button>
            </div>
          </div>
        )}

        {/* ── Ticket card ── */}
        {!loading && ticket && (
          <div className={`card ${styles.card}`}>

            {/* Header: queue name + status chip */}
            <div className={styles.idBanner}>
              <span className={styles.idLabel}>
                {ticket.queue_name}
                {ticket.queue_prefix ? ` · ${ticket.queue_prefix}` : ""}
              </span>
              <StatusChip status={ticket.status} />
            </div>

            <div className="divider" />

            {/* Ticket number + meta */}
            <div className={styles.ticketBody}>
              <div className={styles.ticketNumberBox}>
                <span className={styles.ticketNumberLabel}>Your ticket</span>
                <span className={styles.ticketNumber}>{ticket.ticket_number}</span>
                <span className={styles.ticketCustomer}>{ticket.customer_name}</span>
              </div>

              {/* People ahead — only shown when WAITING */}
              {ticket.status === "WAITING" && (
                <div className={styles.metaRow}>
                  <span className={styles.metaItem}>
                    <span className={styles.metaLabel}>People ahead</span>
                    <span className={styles.metaValue}>
                      {ticket.people_ahead === 0 ? "You're next!" : ticket.people_ahead}
                    </span>
                  </span>
                </div>
              )}

              {/* Status context messages for non-WAITING active states */}
              {ticket.status === "CALLED" && (
                <p className={styles.statusNote} aria-live="polite">
                  Your ticket has been called — please proceed to the counter.
                </p>
              )}
              {ticket.status === "SERVING" && (
                <p className={styles.statusNote} aria-live="polite">
                  You are currently being served.
                </p>
              )}

              {/* Terminal state messages */}
              {ticket.status === "COMPLETED" && (
                <p className={styles.statusNote}>
                  Service complete. Thank you!
                </p>
              )}
              {ticket.status === "NO_SHOW" && (
                <p className={styles.statusNote}>
                  This ticket was marked as no-show. Please re-join the queue if needed.
                </p>
              )}
              {ticket.status === "CANCELLED" && (
                <p className={styles.statusNote}>
                  {cancelSuccess
                    ? "Your ticket has been cancelled."
                    : "This ticket has been cancelled."}
                </p>
              )}
            </div>

            <div className="divider" />

            {/* Actions */}
            <div className={styles.actions}>
              {/* Polling indicator for active tickets */}
              {!isTerminal && (
                <span className={styles.pollingNote} aria-live="polite" aria-atomic="true">
                  Auto-refreshing…
                </span>
              )}

              {/* Cancel — only available while WAITING; requires stored cancellation token */}
              {ticket.status === "WAITING" && !cancelSuccess && (
                <div className={styles.cancelGroup}>
                  {cancelError && (
                    <p className={styles.cancelError} role="alert">{cancelError}</p>
                  )}
                  {getStoredCancellationToken(id) ? (
                    <button
                      id={`cancel-ticket-${id}-btn`}
                      className="btn btn-danger btn-sm"
                      onClick={handleCancel}
                      disabled={cancelling}
                      aria-label="Cancel this ticket"
                    >
                      {cancelling ? "Cancelling…" : "Cancel ticket"}
                    </button>
                  ) : (
                    <p className="text-sm text-secondary">
                      Ticket cancellation is only available from the device that requested this ticket.
                    </p>
                  )}
                </div>
              )}

              {/* After cancellation, offer to go back */}
              {cancelSuccess && (
                <Link to="/" className="btn btn-secondary btn-sm">
                  Join another queue
                </Link>
              )}
            </div>
          </div>
        )}

        {/* Auto-refresh notice for terminal tickets */}
        {!loading && isTerminal && (
          <p className={styles.terminalNote}>
            This ticket is no longer active. No further updates will be fetched.
          </p>
        )}

      </div>
    </div>
  );
}
