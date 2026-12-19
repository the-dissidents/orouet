import { defineConfig } from "vite";
import adapter from "@sveltejs/adapter-static";
import { sveltekit } from "@sveltejs/kit/vite";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";
import debugInfoSvelte from './vite-plugins/DebugInfoSvelte.ts';
import debugInfoTS from './vite-plugins/DebugInfoTS.ts';
// import Inspect from 'vite-plugin-inspect';
import { visualizer } from "rollup-plugin-visualizer";

const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [
    sveltekit({
      // Tauri doesn't have a Node.js server to do proper SSR
      // so we use adapter-static with a fallback to index.html to put the site in SPA mode
      // See: https://svelte.dev/docs/kit/single-page-apps
      // See: https://v2.tauri.app/start/frontend/sveltekit/ for more info
      adapter: adapter({ fallback: 'index.html' }),
      preprocess: vitePreprocess({
        script: true,
        style: true
      }),
      compilerOptions: {
        experimental: {
          async: true
        }
      }
    }),
    debugInfoSvelte(),
    debugInfoTS(),
    visualizer({
        template: 'treemap',
        gzipSize: true,
    })

    // this somehow conflicts with SCSS preprocessor
    // Inspect(),
  ],
  optimizeDeps: { force: true },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,

  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1444,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1445 } : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"]
    }
  }
}));
