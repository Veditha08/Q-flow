const express = require("express");
const { ticketLimit } = require("../middlewares/rate-limit.middleware");
const router = express.Router();
const ticketController = require("../controllers/ticket.controller");
const { authenticate, authorize } = require("../middlewares/auth.middleware");
const {
    validateCreateTicket,
    validateCallNextTicket,
    validateTicketIdParam,
} = require("../validators/ticket.validator");

// Public Customer Ticket Routes
router.post("/", ticketLimit, validateCreateTicket, ticketController.createTicket);
router.get("/active", authenticate, authorize("STAFF", "ADMIN"), ticketController.getActiveTicket);
router.get("/:id", validateTicketIdParam, ticketController.getTicketById);

// Public Customer Ticket Cancellation:
// Secured via cryptographically random cancellation token issued at creation.
// Requires valid token matching stored SHA-256 hash.
router.patch("/:id/cancel", validateTicketIdParam, ticketController.cancelTicket);

// Protected Staff & Admin Queue Operator Routes
router.post("/next", authenticate, authorize("STAFF", "ADMIN"), validateCallNextTicket, ticketController.callNextTicket);
router.patch("/:id/start-serving", authenticate, authorize("STAFF", "ADMIN"), validateTicketIdParam, ticketController.startServingTicket);
router.patch("/:id/complete", authenticate, authorize("STAFF", "ADMIN"), validateTicketIdParam, ticketController.completeTicket);
router.patch("/:id/no-show", authenticate, authorize("STAFF", "ADMIN"), validateTicketIdParam, ticketController.markNoShowTicket);

module.exports = router;
