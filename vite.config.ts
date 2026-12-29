import { defineConfig } from "vite";

export default defineConfig({
  server: { host: "127.0.0.1", proxy: { "/api": "http://127.0.0.1:8000" } },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("/echarts/")) return "echarts";
          if (id.includes("/zrender/")) return "renderer";
          if (id.includes("/react-dom/")) return "react";
        },
      },
    },
  },
});
