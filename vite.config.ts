import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // The Cloudflare plugin runs the API (worker/) inside the dev server, so
  // "npm run dev" is the whole app.
  plugins: [react(), cloudflare()],
  server: {
    // 5173 belongs to the outrora project. Strict, so a clash is an error
    // rather than a silent move to another port.
    port: 5174,
    strictPort: true,
  },
});
