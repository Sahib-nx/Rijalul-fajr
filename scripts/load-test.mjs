/**
 * Controlled Staging Concurrency & Latency Load-Test Harness (Read-Only)
 *
 * Runs wave-based concurrency benchmarks (25, 50, 100, 250, 500 concurrent
 * requests) against realistic public, community, notification, and admin routes
 * on a LOCAL or explicitly approved STAGING URL.
 *
 * Safety guarantees:
 *   - Strictly read-only (GET requests only; never triggers destructive mutations)
 *   - Never prints or logs cookie/session credentials
 *   - Refuses non-localhost URLs unless BOTH `--allow-staging` and
 *     `--confirm-non-production` are passed
 *
 * Usage:
 *   node scripts/load-test.mjs --url=http://127.0.0.1:3000 --workflow=all --levels=25,50,100,250,500
 *   node scripts/load-test.mjs --url=https://staging.example.vercel.app --allow-staging --confirm-non-production --workflow=community --levels=25,50,100
 *   node scripts/load-test.mjs --dry-run --workflow=all
 */

function parseArgs() {
  const args = new Map();
  const flags = new Set();
  for (const raw of process.argv.slice(2)) {
    if (raw.startsWith("--") && raw.includes("=")) {
      const idx = raw.indexOf("=");
      args.set(raw.slice(2, idx), raw.slice(idx + 1));
    } else if (raw.startsWith("--")) {
      flags.add(raw.slice(2));
    }
  }
  return { args, flags };
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)
  );
  return Number(sorted[idx].toFixed(2));
}

function resolveWorkflowRoutes(workflow, postId) {
  const map = {
    homepage: ["/"],
    auth: ["/auth/login", "/auth/signup", "/auth/forgot-password"],
    community: ["/community", "/community?tab=latest", "/community?tab=explore"],
    gallery: ["/gallery", "/gallery?range=30d"],
    comments: postId ? [`/api/posts/${postId}/comments`, `/community/post/${postId}`] : ["/community"],
    notifications: ["/notifications"],
    admin: ["/admin"],
    members: ["/admin/members"],
    all: [
      "/",
      "/chapters",
      "/events",
      "/gallery",
      "/resources",
      "/community",
      "/community?tab=latest",
      "/notifications",
      "/admin",
      "/admin/members",
    ],
  };

  const routes = map[workflow];
  if (!routes) {
    console.error(
      `Unknown --workflow="${workflow}". Valid options: ${Object.keys(map).join(", ")}`
    );
    process.exit(1);
  }
  return routes;
}

async function runWave(baseUrl, routes, concurrency, cookieHeader) {
  const latencies = [];
  const statusCounts = {};
  let errors = 0;

  const startWall = performance.now();

  await Promise.all(
    Array.from({ length: concurrency }, async (_, i) => {
      const route = routes[i % routes.length];
      const t0 = performance.now();
      try {
        const res = await fetch(`${baseUrl}${route}`, {
          method: "GET",
          headers: cookieHeader ? { Cookie: cookieHeader } : undefined,
          redirect: "manual",
          signal: AbortSignal.timeout(15000),
        });
        await res.arrayBuffer();
        const elapsed = performance.now() - t0;
        latencies.push(elapsed);
        const key = String(res.status);
        statusCounts[key] = (statusCounts[key] ?? 0) + 1;
        if (res.status >= 500) {
          errors += 1;
        }
      } catch {
        latencies.push(performance.now() - t0);
        errors += 1;
        statusCounts["network_error"] = (statusCounts["network_error"] ?? 0) + 1;
      }
    })
  );

  const wallMs = performance.now() - startWall;
  latencies.sort((a, b) => a - b);

  return {
    concurrency,
    wallMs: Number(wallMs.toFixed(1)),
    rps: Number(((concurrency / wallMs) * 1000).toFixed(1)),
    p50Ms: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
    p99Ms: percentile(latencies, 99),
    errors,
    errorRatePct: Number(((errors / concurrency) * 100).toFixed(2)),
    statusCounts,
  };
}

async function main() {
  const { args, flags } = parseArgs();
  const baseUrl = (args.get("url") ?? "http://127.0.0.1:3000").replace(/\/$/, "");
  const workflow = args.get("workflow") ?? "all";
  const postId = args.get("post-id") ?? "";
  const parsed = new URL(baseUrl);
  const isLocal =
    parsed.hostname === "localhost" ||
    parsed.hostname === "127.0.0.1" ||
    parsed.hostname === "::1";

  if (
    !flags.has("dry-run") &&
    !isLocal &&
    !(flags.has("allow-staging") && flags.has("confirm-non-production"))
  ) {
    console.error(
      "Refusing to load-test a non-local URL without --allow-staging --confirm-non-production."
    );
    process.exit(1);
  }

  const levels = (args.get("levels") ?? "25,50,100,250,500")
    .split(",")
    .map((n) => Number(n.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);

  const cookieHeader = process.env.LOAD_TEST_COOKIE ?? "";
  const routes = resolveWorkflowRoutes(workflow, postId);

  if (flags.has("dry-run")) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          target: baseUrl,
          workflow,
          levels,
          routes,
          authenticatedCookiePresent: Boolean(cookieHeader),
        },
        null,
        2
      )
    );
    return;
  }

  const results = [];
  for (const level of levels) {
    const wave = await runWave(baseUrl, routes, level, cookieHeader);
    results.push(wave);
  }

  console.log(
    JSON.stringify(
      {
        target: baseUrl,
        workflow,
        authenticatedCookiePresent: Boolean(cookieHeader),
        routes,
        results,
      },
      null,
      2
    )
  );
}

await main();
