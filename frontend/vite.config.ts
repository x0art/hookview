import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Single-app build: relative asset URLs (base "./") so the FastAPI `GET /`
// handler serving frontend/dist/index.html resolves ./assets/... against /.
// Dev server proxies all API routes to the backend on :8000.
export default defineConfig({
  plugins: [react()],
  base: "./",
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  server: {
    proxy: {
      "/webhook": { target: "http://localhost:8000" },
      "/stream": { target: "http://localhost:8000" },
      "/logs": { target: "http://localhost:8000" },
      "/dbs": { target: "http://localhost:8000" },
      "/uploads": { target: "http://localhost:8000" },
      "/x0art": { target: "http://localhost:8000" },
    },
  },
  test: {
    globals: false,
    environment: "node",
  },
});
