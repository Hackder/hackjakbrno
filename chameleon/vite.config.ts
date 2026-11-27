import { resolve } from "node:path";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import { DEV_CLIENT_PORT, DEV_SERVER_PORT } from "./src/shared/ports.ts";

const serverOrigin = `http://localhost:${String(DEV_SERVER_PORT)}`;

export default defineConfig({
  plugins: [react()],
  server: {
    port: DEV_CLIENT_PORT,
    strictPort: true,
    proxy: {
      "/api": serverOrigin,
      "/admin-api": serverOrigin,
    },
  },
  build: {
    outDir: "dist",
    rolldownOptions: {
      input: {
        app: resolve(import.meta.dirname, "index.html"),
        admin: resolve(import.meta.dirname, "admin.html"),
      },
    },
  },
});
