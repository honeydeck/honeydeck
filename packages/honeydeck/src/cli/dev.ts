/**
 * `honeydeck dev` — start the Vite development server.
 *
 * Architecture summary:
 *
 *   Vite root = <deck dir>
 *     → deck-local files (CSS, images, components) resolve naturally
 *
 *   `honeydeck:app-shell` plugin
 *     → intercepts GET / and serves src/runtime/app-shell/index.html
 *     → replaces the app-shell placeholder with `@honeydeck/honeydeck/app-shell`
 *     → Vite resolves the app shell through the package entry system
 *
 *   `honeydeckPlugin()` (virtual modules + MDX + Tailwind)
 *     → splits the selected deck entry, serves virtual:honeydeck/* modules, compiles MDX
 *
 * Why this approach?
 *   Vite root controls where CSS/assets/components resolve. Setting it to
 *   the deck dir lets users `@import './styles.css'` etc. normally.
 *   The app shell (main.tsx, Deck.tsx) lives inside the honeydeck package and
 *   is loaded through the `@honeydeck/honeydeck/app-shell` package subpath so
 *   it shares one Honeydeck runtime module graph with deck-authored imports.
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, type Plugin, searchForWorkspaceRoot } from "vite";
import { honeydeckPlugin } from "#vite-plugin/index.ts";
import { injectHoneydeckAppShellEntry } from "./app-shell-entry.ts";
import { hasHelpFlag } from "./args.ts";
import { formatCommandBanner } from "./banner.ts";
import {
	type DeckPathOptions,
	rejectRootOption,
	resolveDeckPath,
	validateDeckPath,
} from "./deck-path.ts";
import { clearViteCacheDir } from "./vite-cache.ts";

// ---------------------------------------------------------------------------
// Paths (all resolved at module load time, before any async work)
// ---------------------------------------------------------------------------

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/** Absolute path to src/runtime/app-shell/ */
const APP_SHELL_DIR = resolve(__dirname, "../runtime/app-shell");

/** Absolute path to src/runtime/app-shell/index.html (the template) */
const INDEX_HTML_PATH = resolve(APP_SHELL_DIR, "index.html");

/**
 * Absolute path to the honeydeck package root (the directory that contains src/).
 * Passed to `server.fs.allow` so Vite can serve package source when the
 * Honeydeck package is symlinked from a workspace outside the deck root.
 */
const PACKAGE_ROOT = resolve(__dirname, "../..");

// ---------------------------------------------------------------------------
// Arg parsing
// ---------------------------------------------------------------------------

export type DevOptions = {
	port: number;
	open: boolean;
	force: boolean;
} & DeckPathOptions;

export function createDevServerConfig(port: number, open: boolean) {
	return {
		port,
		open,
		strictPort: false,
		// Bind to all interfaces so phones/tablets on the same local network can
		// open the printed Network URL.
		host: "0.0.0.0",
	} as const;
}

export function printDevHelp(): void {
	console.log(`
  ✨ honeydeck dev — start the development server

  Usage:
    honeydeck dev [options]

  Options:
    --deck <file.mdx>  Deck entry file          (default: ./deck.mdx)
    -p, --port <n>     Dev server port          (default: 4200)
    -o, --open         Open browser on start
    -f, --force        Clear the Vite cache and re-bundle dependencies
    -h, --help         Show this help page

  Examples:
    honeydeck dev
    honeydeck dev --open
    honeydeck dev --force
    honeydeck dev --deck talk.mdx --port 8080
`);
}

function readOptionValue(
	args: string[],
	index: number,
	option: string,
): string {
	const value = args[index + 1];
	if (!value || value.startsWith("-")) {
		console.error(`❌  Missing value for ${option}`);
		process.exit(1);
	}
	return value;
}

export function parseDevArgs(args: string[]): DevOptions {
	let port = 4200;
	let open = false;
	let force = false;
	let deckPath: string | null = null;

	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === "--port" || arg === "-p") {
			const value = readOptionValue(args, i, arg);
			port = parseInt(value, 10);
			i++;
			if (Number.isNaN(port)) {
				console.error(`❌  Invalid --port value: ${value}`);
				process.exit(1);
			}
		} else if (arg === "--open" || arg === "-o") {
			open = true;
		} else if (arg === "--force" || arg === "-f") {
			force = true;
		} else if (arg === "--deck") {
			const value = readOptionValue(args, i, arg);
			validateDeckPath(value, arg);
			deckPath = value;
			i++;
		} else if (arg === "--root") {
			rejectRootOption();
		}
	}

	return { port, open, force, ...resolveDeckPath(deckPath ?? undefined) };
}

// ---------------------------------------------------------------------------
// App shell Vite plugin
// ---------------------------------------------------------------------------

/**
 * `honeydeck:app-shell` — serves the Honeydeck index.html for the root route.
 *
 * Handles two concerns:
 *  1. `config` hook: broadens `server.fs.allow` so symlinked package source can
 *     be served when Honeydeck is developed from a workspace.
 *  2. `configureServer` hook: registers a connect middleware that intercepts
 *     GET / (and /index.html), with or without a query string, reads the HTML
 *     template, injects the package app-shell entry, and lets Vite's
 *     `transformIndexHtml` pipeline apply any further HTML transforms (e.g.
 *     inject the HMR client).
 */
/**
 * True for the app-shell HTML request.
 *
 * Query strings are ignored so URLs like `/?honeydeckPdfRender=final` still get
 * the app shell, which is how PDF render mode is previewed against `dev`.
 */
export function isAppShellRequest(requestUrl: string | undefined): boolean {
	const [path = "/"] = (requestUrl ?? "/").split("?");
	return path === "/" || path === "/index.html";
}

export function appShellPlugin(projectRoot: string): Plugin {
	return {
		name: "honeydeck:app-shell",

		config() {
			return {
				server: {
					fs: {
						// Setting server.fs.allow replaces Vite's default allow list.
						// Keep the user's workspace root allowed for normal node_modules
						// serving, then add the Honeydeck package root for workspace-linked
						// package source that may live outside that root.
						allow: [searchForWorkspaceRoot(projectRoot), PACKAGE_ROOT],
					},
				},
			};
		},

		configureServer(server) {
			server.middlewares.use(async (req, res, next) => {
				const url = req.url ?? "/";

				// Only handle the root HTML request; let everything else pass through.
				if (!isAppShellRequest(url)) {
					next();
					return;
				}

				try {
					// Read the template and replace the placeholder with the package
					// app-shell entry. This keeps Honeydeck runtime imports canonical
					// across app shell, built-in components, and user components.
					let html = readFileSync(INDEX_HTML_PATH, "utf-8");
					html = injectHoneydeckAppShellEntry(html);

					// Let Vite's HTML transform pipeline run (injects HMR client, etc.)
					const transformed = await server.transformIndexHtml(url, html);

					res.setHeader("Content-Type", "text/html; charset=utf-8");
					// Match Vite's own HTML handling: never let a browser replay a
					// cached app shell that points at outdated module URLs.
					res.setHeader("Cache-Control", "no-cache");
					res.end(transformed);
				} catch (err) {
					next(err);
				}
			});
		},
	};
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function runDev(args: string[]): Promise<void> {
	if (hasHelpFlag(args)) {
		printDevHelp();
		return;
	}

	const { port, open, force, root, entry, deck } = parseDevArgs(args);

	console.log("\n  ✨ Honeydeck dev starting...\n");
	console.log(`  Root   → ${root}`);
	console.log(`  Deck   → ${deck}`);
	console.log(`  Port   → ${port}`);

	if (force) {
		const cleared = clearViteCacheDir(root);
		console.log(
			cleared ? `  Cache  → cleared ${cleared}` : "  Cache  → nothing to clear",
		);
	}

	const server = await createServer({
		// Set root to the deck dir so local CSS/assets resolve naturally.
		root,

		// `custom` appType: we serve our own index.html; Vite doesn't look for
		// one in the root dir.
		appType: "custom",

		server: createDevServerConfig(port, open),

		// Dependency pre-bundling policy (include/exclude lists and the
		// version-scoped optimizer cache key) lives in honeydeckPlugin().
		//
		// `--force` intentionally does two things: deleting the cache directory
		// above also removes stray sibling generations Vite would keep on disk,
		// while `optimizeDeps.force` makes Vite ignore any cached optimizer
		// metadata it may already hold for this run.
		optimizeDeps: {
			force,
		},

		plugins: [
			// 1. App shell: serve our index.html + configure fs.allow
			appShellPlugin(root),
			// 2. Virtual modules + MDX compilation + Tailwind
			...honeydeckPlugin({ root, entry }),
		],
	});

	await server.listen();

	const resolvedPort = server.config.server.port ?? port;
	// Try to get the network address
	const networkAddresses = server.resolvedUrls?.network ?? [];
	const networkUrl =
		networkAddresses[0] ?? `http://192.168.x.x:${resolvedPort}/`;

	console.log(`\n${formatCommandBanner()}\n`);
	console.log(`  🚀 Local:   http://localhost:${resolvedPort}/`);
	console.log(`  🌐 Network: ${networkUrl}`);
	console.log(`  🎨 Theme:   http://localhost:${resolvedPort}/#/theme`);
	console.log(`\n  👀 Watching for changes...\n`);

	// Keep the process alive (Vite does this, but be explicit).
	process.on("SIGINT", async () => {
		console.log("\n  👋  Shutting down honeydeck dev server…\n");
		await server.close();
		process.exit(0);
	});
}
