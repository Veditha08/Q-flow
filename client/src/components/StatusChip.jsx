/**
 * StatusChip — colour-coded pill for ticket/queue status values.
 * Maps backend status strings to badge CSS classes defined in index.css.
 */

const STATUS_LABELS = {
  WAITING:   "Waiting",
  CALLED:    "Called",
  SERVING:   "Serving",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
  NO_SHOW:   "No Show",
  // Queue status
  active:    "Active",
  inactive:  "Inactive",
};

const STATUS_CLASSES = {
  WAITING:   "badge-waiting",
  CALLED:    "badge-called",
  SERVING:   "badge-serving",
  COMPLETED: "badge-completed",
  CANCELLED: "badge-cancelled",
  NO_SHOW:   "badge-no_show",
  active:    "badge-active",
  inactive:  "badge-inactive",
};

/**
 * @param {{ status: string }} props
 */
export default function StatusChip({ status }) {
  const key = status?.toUpperCase() ?? "";
  const label = STATUS_LABELS[key] ?? STATUS_LABELS[status] ?? status;
  const cls   = STATUS_CLASSES[key] ?? STATUS_CLASSES[status] ?? "badge-muted";

  return <span className={`badge ${cls}`}>{label}</span>;
}
