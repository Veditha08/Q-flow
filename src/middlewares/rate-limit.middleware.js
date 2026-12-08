const { rateLimit } = require("express-rate-limit");

function limitRequests(limit, windowMs, error) {
    return rateLimit({
        limit,
        windowMs,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        message: { success: false, error },
    });
}

module.exports = {
    loginLimit: limitRequests(20, 15 * 60_000, "Too many login attempts. Try again later."),
    ticketLimit: limitRequests(60, 60_000, "Too many ticket requests. Try again shortly."),
};
