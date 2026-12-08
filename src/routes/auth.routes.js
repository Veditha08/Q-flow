const express = require("express");
const { loginLimit } = require("../middlewares/rate-limit.middleware");
const router = express.Router();
const authController = require("../controllers/auth.controller");
const { authenticate, authorize } = require("../middlewares/auth.middleware");
const {
    validateRegister,
    validateLogin,
    validateCreateUser,
} = require("../validators/auth.validator");

// Staff provisioning and public login
router.post("/register", authenticate, authorize("ADMIN"), validateRegister, authController.register);
router.post("/login", loginLimit, validateLogin, authController.login);

// Authenticated User Routes
router.get("/me", authenticate, authController.getMe);

// Admin-only User Creation Route
router.post("/users", authenticate, authorize("ADMIN"), validateCreateUser, authController.createUser);

module.exports = router;
