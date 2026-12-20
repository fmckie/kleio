import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const isolated = process.env.KLEIO_DEV_SESSION === "1";
const host = process.env.TAURI_DEV_HOST;

// Split big libraries so no chunk exceeds Vite's 500 kB advisory. Groups keep
// their dependencies (the default), which avoids circular chunks; react gets
// the highest priority so the lazy 3D groups can't absorb it and drag three.js
// into the startup load. The 3D stack is reached only through the dynamically
// imported background effect. Paths match / and \ (Windows).
const VENDOR_CHUNKS = [
  { name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 100 },
  { name: "highlight", test: /node_modules[\\/]highlight\.js[\\/]/, priority: 90 },
  {
    name: "markdown",
    test: /node_modules[\\/](marked|micromark|mdast-|hast-|unist-|unified|remark-|rehype-)/,
    priority: 80,
  },
  { name: "three-core", test: /node_modules[\\/]three[\\/]build[\\/]three\.core/, priority: 30 },
  { name: "three", test: /node_modules[\\/]three[\\/]/, priority: 20 },
  {
    name: "three-fx",
    test: /node_modules[\\/](@react-three|postprocessing|n8ao|maath)[\\/]/,
    priority: 10,
  },
];

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [react()],
  envDir: isolated || process.env.KLEIO_LOCAL_BUILD ? false : undefined,
  define: {
    "import.meta.env.KLEIO_ISOLATED": JSON.stringify(isolated),
    "import.meta.env.KLEIO_LOCAL": JSON.stringify(Boolean(process.env.KLEIO_LOCAL_BUILD)),
  },
  // Scan only the app's own entry for dependencies. Without this Vite also scans every .html under gg-app, including
  // the bundled Motion previews in src-tauri/sidecar (they import three from a CDN map), the scan fails, deps are found
  // late, and the dev page reloads mid-load with "504 Outdated Optimize Dep".
  optimizeDeps: { entries: ["index.html"] },
  build: {
    manifest: true, // Lets CI budget initial JS separately from lazy chunks.
    rolldownOptions: {
      output: {
        codeSplitting: { groups: VENDOR_CHUNKS },
      },
    },
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: isolated ? 21420 : 1420,
    strictPort: true,
    host: isolated ? "127.0.0.1" : host || false,
    hmr: isolated
      ? { host: "127.0.0.1", clientPort: 21420 }
      : host
        ? {
            protocol: "ws",
            host,
            port: 1421,
          }
        : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
