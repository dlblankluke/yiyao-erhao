import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
  build: {
    outDir: "assets/glisse",
    emptyOutDir: true,
    cssCodeSplit: false,
    lib: {
      entry: "src/glisse-entry.jsx",
      name: "YiyaoGlisseBridge",
      formats: ["iife"],
      fileName: () => "glisse-react.js",
      cssFileName: "glisse-react",
    },
    rollupOptions: {
      output: {
        assetFileNames: (assetInfo) => {
          if (assetInfo.name && assetInfo.name.endsWith(".css")) {
            return "glisse-react.css";
          }
          return "[name][extname]";
        },
      },
    },
  },
});
