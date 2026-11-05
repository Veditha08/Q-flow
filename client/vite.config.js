import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Vite dev server runs on 5173 by default — matches the CORS allowedOrigins
// in the backend (process.env.CLIENT_URL || "http://localhost:5173").
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true, // fail fast rather than silently moving to another port
  },
});
