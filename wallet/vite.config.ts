import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { host: "127.0.0.1", port: 1420, strictPort: true },
  // Every font stays a file of its own, so the content policy needs no data: URLs.
  build: { assetsInlineLimit: 0 },
});
