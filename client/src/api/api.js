/**
 * Q-flow API wrapper
 *
 * - Reads VITE_API_BASE_URL from .env.local (falls back to localhost:3000)
 * - Attaches Bearer token only when provided
 * - Parses JSON, throws on non-2xx with the backend's error string
 * - Never logs tokens, passwords, or sensitive fields
 */

const BASE_URL =
  import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000/api/v1";

/**
 * Core fetch helper.
 * @param {string}      path   - API path, e.g. "/queues" or "/tickets/5"
 * @param {RequestInit} opts   - fetch options (method, body, …)
 * @param {string|null} token  - JWT bearer token; null for public routes
 * @returns {Promise<object>}  - parsed JSON response body
 * @throws  {Error}            - message taken from backend { error: "…" } shape
 */
async function request(path, opts = {}, token = null) {
  const headers = {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(opts.headers ?? {}),
  };

  let res;
  try {
    res = await fetch(`${BASE_URL}${path}`, { ...opts, headers });
  } catch (networkErr) {
    // fetch() itself throws only on network failure (offline, DNS, etc.)
    throw new Error(
      "Cannot reach the server. Check your network connection and ensure the backend is running."
    );
  }

  let data;
  try {
    data = await res.json();
  } catch {
    throw new Error(`Server returned an unexpected response (HTTP ${res.status}).`);
  }

  if (!res.ok) {
    // Backend error shape: { success: false, error: "human-readable message" }
    throw new Error(data?.error ?? `Request failed (HTTP ${res.status}).`);
  }

  return data;
}

// ── Auth ─────────────────────────────────────────────────────────────────────
export const authApi = {
  login:      (body)        => request("/auth/login",    { method: "POST", body: JSON.stringify(body) }),
  register:   (body, token) => request("/auth/register", { method: "POST", body: JSON.stringify(body) }, token),
  getMe:      (token)       => request("/auth/me",       {}, token),
  createUser: (body, token) => request("/auth/users",    { method: "POST", body: JSON.stringify(body) }, token),
};

// ── Queues ───────────────────────────────────────────────────────────────────
// Response shapes (verified against queue.controller.js):
//   getAll  → { success, count, data: Array<{ id, name, prefix, description, is_active, created_at, waiting_count }> }
//   getById → { success, data: { id, name, prefix, description, is_active, created_at, waiting_count } }
export const queuesApi = {
  getAll:  ()             => request("/queues"),
  getById: (id)           => request(`/queues/${id}`),
  create:  (body, token)  => request("/queues", { method: "POST", body: JSON.stringify(body) }, token),
};

// ── Tickets ──────────────────────────────────────────────────────────────────
// Response shapes (verified against ticket.controller.js):
//   create  → { success, message, data: { id, queue_id, queue_name, customer_name,
//               ticket_number, sequence_number, status:"WAITING", created_at,
//               updated_at, position_in_queue, cancellation_token } }
//   getById → { success, data: { …ticket, queue_name, queue_prefix, people_ahead } }
//             people_ahead is only meaningful when status === "WAITING"
//   cancel  → { success, message, data: { …ticket, queue_name } }
//             Requires { cancellation_token } payload
export const ticketsApi = {
  create:       (body)               => request("/tickets",                     { method: "POST",  body: JSON.stringify(body) }),
  getById:      (id)                 => request(`/tickets/${id}`),
  cancel:       (id, tokenOrPayload) => {
    const body = typeof tokenOrPayload === "string"
      ? { cancellation_token: tokenOrPayload }
      : (tokenOrPayload ?? {});
    return request(`/tickets/${id}/cancel`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
  },
  active: (token) => request("/tickets/active", {}, token),
  callNext:     (body, token)        => request("/tickets/next",                { method: "POST",  body: JSON.stringify(body) }, token),
  startServing: (id, token)          => request(`/tickets/${id}/start-serving`, { method: "PATCH" }, token),
  complete:     (id, token)          => request(`/tickets/${id}/complete`,      { method: "PATCH" }, token),
  noShow:       (id, token)          => request(`/tickets/${id}/no-show`,       { method: "PATCH" }, token),
};
