import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: {
    port: 5173,
    proxy: {
      "/api": process.env.VITE_API_TARGET ?? "http://127.0.0.1:8000",
      "/ws": { target: (process.env.VITE_API_TARGET ?? "http://127.0.0.1:8000").replace(/^http/, "ws"), ws: true },
    },
  },
  build: { sourcemap: false, chunkSizeWarningLimit: 700 },
});
