import { defineConfig } from "vitest/config";
import preact from "@preact/preset-vite";
import { viteSingleFile } from "vite-plugin-singlefile";
import { lucideCompactPlugin } from "./scripts/vite-plugin-lucide-compact";
import { i18nIndexPlugin } from "./scripts/vite-plugin-i18n-index";
import { stripRepairMessagesPlugin } from "./scripts/vite-plugin-strip-repair-messages";
import { buildCatalog, readPlugins } from "./scripts/lib/plugin-catalog.mjs";
import { coverBlockHtml, insertCoverBlock } from "./src/core/cover-block";
import { buildDefaultCover } from "./src/ui/default-cover";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const DEFAULT_COVER = buildDefaultCover();

const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), "package.json"), "utf-8"));
const appVersion = process.env.FISH_APP_VERSION ?? pkg.version;

const defaultReleaseKeyPath = path.resolve(process.cwd(), "release/keys/update-public.json");
const hasDefaultReleaseKey = !process.env.VITEST && fs.existsSync(defaultReleaseKeyPath);

const updateManifestUrl =
  process.env.FISH_UPDATE_MANIFEST_URL ??
  (hasDefaultReleaseKey ? "https://dl.fish.themindstudio.cc/stable/manifest.json" : "");

const updatePublicKey =
  process.env.FISH_UPDATE_PUBLIC_KEY ??
  (hasDefaultReleaseKey
    ? (() => {
        try {
          return fs.readFileSync(defaultReleaseKeyPath, "utf-8").trim();
        } catch {
          return "";
        }
      })()
    : "");

function pluginKeyFromEnv(): string {
  const raw = process.env.FISH_PLUGIN_PRIVATE_KEY;
  if (!raw) return "";
  let parsed: { privateKey?: JsonWebKey; publicKey?: JsonWebKey };
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("FISH_PLUGIN_PRIVATE_KEY is not valid JSON");
  }
  const publicKey =
    parsed?.publicKey ??
    crypto.createPublicKey({ key: (parsed?.privateKey ?? parsed) as any, format: "jwk" }).export({ format: "jwk" });
  return JSON.stringify(publicKey);
}

const pluginPublicKey =
  process.env.FISH_PLUGIN_PUBLIC_KEY ??
  (() => {
    const fromEnv = pluginKeyFromEnv();
    if (fromEnv) return fromEnv;
    const keyFile = path.resolve(process.cwd(), ".fish-plugin-key.json");
    if (!fs.existsSync(keyFile)) return "";
    try {
      return JSON.stringify(JSON.parse(fs.readFileSync(keyFile, "utf-8")).publicKey ?? "");
    } catch {
      return "";
    }
  })();

const docVersions = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), "src/core/dsl/versions.json"), "utf-8")
);


const DOC_BLOCK_RE = /(<script\s+id=["']design-doc["'][^>]*>)[\s\S]*?(<\/script>)/i;
const ASSETS_BLOCK_RE = /<script\s+id=["']fish-assets["'][^>]*>[\s\S]*?<\/script>/i;

const config = {
  define: {
    __FISH_APP_VERSION__: JSON.stringify(pkg.version),
    __FISH_UPDATE_MANIFEST_URL__: JSON.stringify(updateManifestUrl),
    __FISH_UPDATE_PUBLIC_KEY__: JSON.stringify(updatePublicKey),
    __FISH_PLUGIN_PUBLIC_KEY__: JSON.stringify(pluginPublicKey)
  },
  plugins: [
    stripRepairMessagesPlugin(),
    i18nIndexPlugin(),
    lucideCompactPlugin(),
    preact(),
    viteSingleFile({
      useRecommendedBuildConfig: true,
      removeViteModuleLoader: true
    }),
    {
      name: "fish-version-stamp",
      transformIndexHtml(html) {
        return html
          .replaceAll("__FISH_APP_VERSION__", pkg.version)
          .replaceAll("__FISH_DOC_VERSION__", docVersions.current);
      }
    },
    {
      name: "clean-inlined-css",
      enforce: "post",
      transformIndexHtml(html) {
        return html
          .replaceAll("-webkit-appearance:button", "-webkit-appearance:button;appearance:button")
          .replaceAll("-webkit-appearance:textfield", "-webkit-appearance:textfield;appearance:textfield")
          .replaceAll("display:block;vertical-align:middle", "display:block");
      }
    },
    {
      name: "fish-shell-split",
      apply: "build",
      enforce: "post",
      generateBundle(_options, bundle) {
        for (const [name, chunk] of Object.entries(bundle)) {
          if (chunk.type !== "asset" || !name.endsWith(".html")) continue;
          const source = String(chunk.source);
          if (!DOC_BLOCK_RE.test(source)) {
            this.error(`${name} has no #design-doc block — the build template must keep the case document`);
            return;
          }
          const shell = source.replace(DOC_BLOCK_RE, "$1$2").replace(ASSETS_BLOCK_RE, "");
          chunk.source = insertCoverBlock(shell, coverBlockHtml(DEFAULT_COVER.svg, DEFAULT_COVER.background));
        }
      }
    },
    {
      name: "fish-dev-standalone-server",
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url === "/__fish_bundle__" || req.url === "/__fish_bundle__.html") {
            const distFile = path.resolve(process.cwd(), "dist/index.html");
            if (fs.existsSync(distFile)) {
              res.setHeader("Content-Type", "text/html; charset=utf-8");
              res.end(fs.readFileSync(distFile, "utf-8"));
              return;
            }
          }
          next();
        });
      }
    },
    {
      name: "fish-dev-plugin-catalog",
      apply: "serve",
      configureServer(server) {
        const root = process.cwd();
        server.middlewares.use((req, res, next) => {
          const url = (req.url ?? "").split("?")[0];
          if (url === "/catalog.json") {
            try {
              const plugins = readPlugins(path.resolve(root, "dist-plugins"));
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.setHeader("Cache-Control", "no-store");
              res.end(JSON.stringify(buildCatalog(appVersion, plugins)));
            } catch (err) {
              server.config.logger.warn(`[plugins] ${err instanceof Error ? err.message : String(err)}`);
              res.statusCode = 404;
              res.setHeader("Content-Type", "text/plain; charset=utf-8");
              res.end(`${err instanceof Error ? err.message : String(err)}\nrun: node scripts/build-plugin.mjs --all`);
            }
            return;
          }
          const bundle = /^\/plugins\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)\/plugin\.js$/.exec(url);
          if (bundle) {
            const file = path.resolve(root, "dist-plugins", bundle[1], bundle[2], "plugin.js");
            if (fs.existsSync(file)) {
              res.setHeader("Content-Type", "text/javascript; charset=utf-8");
              res.setHeader("Cache-Control", "no-store");
              res.end(fs.readFileSync(file));
            } else {
              res.statusCode = 404;
              res.end(`not built: ${bundle[1]}@${bundle[2]}\n`);
            }
            return;
          }
          next();
        });
      }
    }
  ],
  esbuild: {
    legalComments: "none"
  },
  build: {
    target: "es2020",
    modulePreload: false,
    minify: "terser",

    terserOptions: {
      ecma: 2020,
      toplevel: true,
      compress: {
        ecma: 2020,
        passes: 3,
        toplevel: true,
        pure_getters: true,
        unsafe_arrows: true
      },
      mangle: { toplevel: true },
      format: { comments: false, ecma: 2020 }
    },
    cssMinify: true,
    outDir: "dist",
    emptyOutDir: true
  },
  test: {
    setupFiles: ["tests/setup.ts"],
    isolate: false,
    testTimeout: 30000,
    hookTimeout: 30000,
    exclude: ["**/node_modules/**", "**/dist/**", "**/tests/e2e/**", "**/scratch/**", "scratch/**"]
  }
};

export default defineConfig(({ command }) => {
  const isDevServer = command === "serve" && !process.env.VITEST && process.env.NODE_ENV !== "production";
  return isDevServer
    ? { ...config, define: { ...config.define, __FISH_PLUGIN_CATALOG_URL__: JSON.stringify("/catalog.json") } }
    : config;
});
