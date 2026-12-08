import { useState, useEffect, useCallback } from "react";
import { useAuth } from "../context/AuthContext.jsx";
import { queuesApi, ticketsApi } from "../api/api.js";
import StatusChip from "../components/StatusChip.jsx";
import styles from "./StaffDashboard.module.css";

const POLL_INTERVAL_MS = 15_000; // poll queues every 15 s

/**
 * StaffDashboard — protected page for STAFF and ADMIN.
 * Displays queues, live waiting counts, and controls ticket lifecycle.
 */
export default function StaffDashboard() {
  const { user, token } = useAuth();

  const [queues,          setQueues]          = useState([]);
  const [loadingQueues,   setLoadingQueues]   = useState(true);
  const [queuesError,     setQueuesError]     = useState(null);
  const [selectedQueueId, setSelectedQueueId] = useState("");
  const [currentTicket,   setCurrentTicket]   = useState(null);
  const [actionLoading,   setActionLoading]   = useState(false);
  const [actionError,     setActionError]     = useState("");

  const selectedQueue = queues.find((q) => String(q.id) === selectedQueueId) ?? null;

  // ── Fetch queues ───────────────────────────────────────────────────────────
  const fetchQueues = useCallback(async () => {
    try {
      const res = await queuesApi.getAll();
      setQueues(res.data ?? []);
      setQueuesError(null);
    } catch (err) {
      setQueuesError(err.message ?? "Failed to load queues.");
    } finally {
      setLoadingQueues(false);
    }
  }, []);

  useEffect(() => {
    fetchQueues();
    const interval = setInterval(fetchQueues, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [fetchQueues]);

  const [restoring, setRestoring] = useState(true);
  const [restoreError, setRestoreError] = useState("");
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    async function restore() {
      try {
        const { data } = await ticketsApi.active(token);
        if (!cancelled && data) {
          setSelectedQueueId(String(data.queue_id));
          setCurrentTicket(data);
        }
      } catch (err) {
        if (!cancelled) setRestoreError(err.message);
      } finally {
        if (!cancelled) setRestoring(false);
      }
    }
    restore();
    return () => { cancelled = true; };
  }, [token, restoreAttempt]);

  // ── Ticket actions ─────────────────────────────────────────────────────────
  async function handleCallNext() {
    if (actionLoading || !selectedQueueId) return;
    setActionError("");
    setActionLoading(true);
    try {
      const res = await ticketsApi.callNext({ queue_id: Number(selectedQueueId) }, token);
      setCurrentTicket(res.data);
      fetchQueues();
    } catch (err) {
      setActionError(err.message ?? "Failed to call next ticket.");
    } finally {
      setActionLoading(false);
    }
  }

  async function handleStartServing() {
    if (actionLoading || !currentTicket) return;
    setActionError("");
    setActionLoading(true);
    try {
      const res = await ticketsApi.startServing(currentTicket.id, token);
      setCurrentTicket(res.data);
    } catch (err) {
      setActionError(err.message ?? "Failed to start serving ticket.");
    } finally {
      setActionLoading(false);
    }
  }

  async function handleComplete() {
    if (actionLoading || !currentTicket) return;
    setActionError("");
    setActionLoading(true);
    try {
      await ticketsApi.complete(currentTicket.id, token);
      setCurrentTicket(null);
      fetchQueues();
    } catch (err) {
      setActionError(err.message ?? "Failed to complete ticket.");
    } finally {
      setActionLoading(false);
    }
  }

  async function handleNoShow() {
    if (actionLoading || !currentTicket) return;
    setActionError("");
    setActionLoading(true);
    try {
      await ticketsApi.noShow(currentTicket.id, token);
      setCurrentTicket(null);
      fetchQueues();
    } catch (err) {
      setActionError(err.message ?? "Failed to mark ticket as no-show.");
    } finally {
      setActionLoading(false);
    }
  }

  return (
    <div className="container">
      {/* Page header */}
      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.heading}>Staff Dashboard</h1>
          <p className={styles.subheading}>
            Signed in as <strong>{user?.name}</strong>
            {" · "}
            <span className={`badge ${user?.role === "ADMIN" ? "badge-serving" : "badge-waiting"}`}>
              {user?.role}
            </span>
          </p>
        </div>
      </div>

      {restoreError && (
        <div className="alert alert-error" role="alert">
          {restoreError}{" "}
          <button className="btn btn-secondary" onClick={() => {
            setRestoreError("");
            setRestoring(true);
            setRestoreAttempt(value => value + 1);
          }}>Retry ticket recovery</button>
        </div>
      )}
      <div className={styles.layout}>
        {/* ── Queue selector panel ── */}
        <section className={`card ${styles.sidePanel}`}>
          <h2 className={styles.sectionTitle}>Select queue</h2>

          {loadingQueues ? (
            <div aria-busy="true" aria-label="Loading queues">
              <div className="skeleton" style={{ height: 44, marginBottom: 8, borderRadius: "var(--radius-md)" }} />
              <div className="skeleton" style={{ height: 44, marginBottom: 8, borderRadius: "var(--radius-md)" }} />
              <div className="skeleton" style={{ height: 44, borderRadius: "var(--radius-md)" }} />
            </div>
          ) : queuesError ? (
            <div className="alert alert-error" role="alert" style={{ fontSize: "var(--font-size-xs)" }}>
              <p>{queuesError}</p>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => { setLoadingQueues(true); fetchQueues(); }}
                style={{ marginTop: "var(--space-2)" }}
              >
                Retry
              </button>
            </div>
          ) : queues.length === 0 ? (
            <div className="empty-state" style={{ padding: "var(--space-8) 0" }}>
              <p className="text-sm text-secondary">
                No queues available.
              </p>
              <p className="text-xs" style={{ color: "var(--color-text-placeholder)" }}>
                Ask an admin to set up a service queue.
              </p>
            </div>
          ) : (
            <div className={styles.queueList}>
              {queues.map((q) => (
                <button
                  disabled={restoring || !!restoreError || actionLoading || !!currentTicket}
                  key={q.id}
                  id={`select-queue-${q.id}-btn`}
                  className={`${styles.queueItem} ${String(q.id) === selectedQueueId ? styles.queueItemActive : ""}`}
                  onClick={() => {
                    setSelectedQueueId(String(q.id));
                    setCurrentTicket(null);
                    setActionError("");
                  }}
                >
                  <span className={styles.queueItemPrefix}>{q.prefix}</span>
                  <span className={styles.queueItemName}>{q.name}</span>
                  <span className={styles.queueItemCount}>{q.waiting_count}</span>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* ── Action panel ── */}
        <section className={styles.mainPanel}>
          {!selectedQueueId ? (
            <div className={`card ${styles.placeholder}`}>
              <svg style={{ width: 40, height: 40, opacity: 0.25 }} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 5a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2M9 5a2 2 0 0 0 2-2h2a2 2 0 0 0 2 2" />
              </svg>
              <p className="font-semibold text-secondary">Select a queue to start</p>
            </div>
          ) : (
            <>
              {/* Current ticket card */}
              <div className="card">
                <div className={styles.ticketCardHeader}>
                  <h2 className={styles.sectionTitle}>
                    {selectedQueue?.name ?? "Queue"}
                  </h2>
                  {currentTicket && <StatusChip status={currentTicket.status} />}
                </div>

                {actionError && (
                  <div className="alert alert-error" role="alert" style={{ marginTop: "var(--space-4)" }}>
                    {actionError}
                  </div>
                )}

                {!currentTicket ? (
                  <div className={styles.noTicket}>
                    <p className="text-secondary text-sm">No ticket called yet.</p>
                    <button
                      id="call-next-btn"
                      className="btn btn-primary btn-lg"
                      onClick={handleCallNext}
                      disabled={actionLoading || !selectedQueueId}
                    >
                      {actionLoading ? "Calling…" : "Call next ticket"}
                    </button>
                  </div>
                ) : (
                  <div className={styles.ticketDisplay}>
                    {/* Ticket number */}
                    <div className={styles.ticketNumberWrap}>
                      <span className={styles.ticketNumberLabel}>Now serving</span>
                      <span className={styles.ticketNumber}>{currentTicket.ticket_number}</span>
                      <span className={styles.ticketCustomer}>{currentTicket.customer_name}</span>
                    </div>

                    {/* Action buttons */}
                    <div className={styles.actionButtons}>
                      {currentTicket.status === "CALLED" && (
                        <>
                          <button
                            id="start-serving-btn"
                            className="btn btn-primary"
                            onClick={handleStartServing}
                            disabled={actionLoading}
                          >
                            Start serving
                          </button>
                          <button
                            id="no-show-btn"
                            className="btn btn-danger"
                            onClick={handleNoShow}
                            disabled={actionLoading}
                          >
                            No show
                          </button>
                        </>
                      )}
                      {currentTicket.status === "SERVING" && (
                        <button
                          id="complete-btn"
                          className="btn btn-primary"
                          onClick={handleComplete}
                          disabled={actionLoading}
                        >
                          {actionLoading ? "Updating…" : "Complete"}
                        </button>
                      )}

                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
