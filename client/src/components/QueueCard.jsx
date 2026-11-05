import StatusChip from "./StatusChip.jsx";
import styles from "./QueueCard.module.css";

/**
 * QueueCard — shows a single queue's name, prefix, description,
 * live waiting count, and a join button.
 *
 * Stage 1: accepts `queue` data prop and `onJoin` callback.
 * Both are wired to real API data in Stage 2.
 *
 * @param {{ queue: object, onJoin: function }} props
 */
export default function QueueCard({ queue, onJoin }) {
  const isActive = queue?.is_active ?? true;

  return (
    <article className={`card ${styles.card}`} aria-label={`Queue: ${queue?.name}`}>
      {/* Header row */}
      <div className={styles.header}>
        <span className={styles.prefix}>{queue?.prefix ?? "—"}</span>
        <StatusChip status={isActive ? "active" : "inactive"} />
      </div>

      {/* Queue name */}
      <h2 className={styles.name}>{queue?.name ?? "Queue Name"}</h2>

      {/* Description */}
      {queue?.description && (
        <p className={styles.description}>{queue.description}</p>
      )}

      {/* Waiting count */}
      <div className={styles.meta}>
        <span className={styles.countLabel}>Waiting</span>
        <span className={styles.count}>{queue?.waiting_count ?? 0}</span>
      </div>

      {/* Action */}
      <button
        id={`join-queue-${queue?.id}`}
        className={`btn btn-primary btn-full ${styles.joinBtn}`}
        onClick={() => onJoin?.(queue)}
        disabled={!isActive}
      >
        {isActive ? "Join Queue" : "Unavailable"}
      </button>
    </article>
  );
}
