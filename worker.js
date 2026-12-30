const DEFAULT_LAT = 19.5558333;
const DEFAULT_LON = -155.1080556;
const LAUNCH_CACHE_URL = "https://kalo-edge-cache.internal/launch-pw-vault-v1";
const LAUNCH_HUB_ORIGIN = "https://launch.cryptobotman.workers.dev";
const PRIVACY_HEADERS = {
  "X-Robots-Tag": "noindex, nofollow, noarchive"
};

const PORTAL_SHIM_SCRIPT = `<script>
window.__HUB_FORCED_FRAME__ = true;
(function(){
  function makeMemStore(){
    var d = Object.create(null);
    return {
      getItem: function(k){ return Object.prototype.hasOwnProperty.call(d, k) ? d[k] : null; },
      setItem: function(k, v){ d[k] = String(v); },
      removeItem: function(k){ delete d[k]; },
      clear: function(){ d = Object.create(null); },
      key: function(i){ var ks = Object.keys(d); return ks[i] || null; },
      get length(){ return Object.keys(d).length; }
    };
  }
  try { window.localStorage.getItem("__kalo_t"); } catch (_e) {
    try { Object.defineProperty(window, "localStorage", { value: makeMemStore(), configurable: true }); } catch (_e2) {}
  }
  try { window.sessionStorage.getItem("__kalo_t"); } catch (_e) {
    try { Object.defineProperty(window, "sessionStorage", { value: makeMemStore(), configurable: true }); } catch (_e2) {}
  }
  try {
    var origPush = history.pushState, origRep = history.replaceState;
    history.pushState = function(){ try { return origPush.apply(this, arguments); } catch (_e) {} };
    history.replaceState = function(){ try { return origRep.apply(this, arguments); } catch (_e) {} };
  } catch (_e) {}
})();
</script>`;

async function fetchEdgeOpenMeteo(lat, lon, ctx) {
  const rLat = Number(lat).toFixed(3);
  const rLon = Number(lon).toFixed(3);
  const upstreamUrl =
    "https://api.open-meteo.com/v1/forecast?latitude=" +
    encodeURIComponent(rLat) +
    "&longitude=" +
    encodeURIComponent(rLon) +
    "&current=temperature_2m,relative_humidity_2m,is_day,precipitation,rain,showers,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m" +
    "&hourly=soil_moisture_0_to_1cm,soil_moisture_1_to_3cm,dew_point_2m,precipitation" +
    "&daily=sunrise,sunset&timezone=auto&wind_speed_unit=mph";

  const cache = typeof caches !== "undefined" && caches.default ? caches.default : null;
  const cacheKey = new Request("https://kalo-edge-cache.internal/weather?lat=" + rLat + "&lon=" + rLon);
  if (cache) {
    const hit = await cache.match(cacheKey);
    if (hit) {
      try { return await hit.json(); } catch (_e) {}
    }
  }

  const resp = await fetch(upstreamUrl, {
    headers: { "User-Agent": "Kalo-Life-Launcher-Edge/1.0" },
    cf: { cacheTtl: 300, cacheEverything: true }
  });
  if (!resp.ok) return null;
  const data = await resp.json();
  if (cache && data && data.current) {
    const cachedResp = new Response(JSON.stringify(data), {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=300"
      }
    });
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(cache.put(cacheKey, cachedResp));
    else await cache.put(cacheKey, cachedResp);
  }
  return data;
}

function resolveEdgeCoords(request, url) {
  const qLat = parseFloat(url.searchParams.get("lat"));
  const qLon = parseFloat(url.searchParams.get("lon"));
  if (Number.isFinite(qLat) && Number.isFinite(qLon) && Math.abs(qLat) <= 90 && Math.abs(qLon) <= 180) {
    return { lat: qLat, lon: qLon, source: "device_query" };
  }
  const cf = request.cf || {};
  const cfLat = parseFloat(cf.latitude);
  const cfLon = parseFloat(cf.longitude);
  if (Number.isFinite(cfLat) && Number.isFinite(cfLon) && Math.abs(cfLat) <= 90 && Math.abs(cfLon) <= 180) {
    return { lat: cfLat, lon: cfLon, source: "cloudflare_edge" };
  }
  return { lat: DEFAULT_LAT, lon: DEFAULT_LON, source: "mountain_view_hi_default" };
}

function constantTimeEquals(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a.charCodeAt(i) ^ b.charCodeAt(i));
  return diff === 0;
}

async function readEdgeLaunchVault(env) {
  if (env && env.KALO_KV && typeof env.KALO_KV.get === "function") {
    try {
      const raw = await env.KALO_KV.get("launch_pw_v1", "json");
      if (raw && raw.salt && raw.verifier) return raw;
    } catch (_e) {}
  }
  const cache = typeof caches !== "undefined" && caches.default ? caches.default : null;
  if (cache) {
    const hit = await cache.match(new Request(LAUNCH_CACHE_URL));
    if (hit) {
      try {
        const parsed = await hit.json();
        if (parsed && parsed.salt && parsed.verifier) return parsed;
      } catch (_e) {}
    }
  }
  return null;
}

async function writeEdgeLaunchVault(env, ctx, vaultObj) {
  if (env && env.KALO_KV && typeof env.KALO_KV.put === "function") {
    try { await env.KALO_KV.put("launch_pw_v1", JSON.stringify(vaultObj)); } catch (_e) {}
  }
  const cache = typeof caches !== "undefined" && caches.default ? caches.default : null;
  if (cache) {
    const resp = new Response(JSON.stringify(vaultObj), {
      headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=315360000" }
    });
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(cache.put(new Request(LAUNCH_CACHE_URL), resp));
    else await cache.put(new Request(LAUNCH_CACHE_URL), resp);
  }
}

async function serveSeamlessPortalPage(targetOrigin, isBackroom, searchStr) {
  const upstream = await fetch(targetOrigin + "/" + (searchStr || ""), {
    headers: { "User-Agent": "Kalo-Life-Launcher-Portal/1.0" },
    cf: { cacheTtl: 30 }
  });
  if (!upstream.ok) {
    return Response.redirect(targetOrigin + "/" + (searchStr || ""), 302);
  }
  let html = await upstream.text();
  if (isBackroom) {
    html = html.replace(
      /if\s*\(window\.parent\s*&&\s*window\.parent\s*!==\s*window\)\s*\{[\s\S]{0,180}?BACKROOM_CLOSE_APP[\s\S]{0,120}?return;\s*\}/,
      "if (false) { return; }"
    );
  }
  html = html.replace(/(\b(?:href|src)\s*=\s*["'])\/(?!\/|https?:)/gi, "$1" + targetOrigin + "/");
  html = html.replace(
    /<head(\s[^>]*)?>/i,
    function (m) { return m + '\n<base href="' + targetOrigin + '/">\n' + PORTAL_SHIM_SCRIPT; }
  );
  return new Response(html, {
    status: 200,
    headers: Object.assign({
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store"
    }, PRIVACY_HEADERS)
  });
}

async function proxyLaunchHubJson(path, request) {
  const init = {
    method: request.method,
    headers: { "Content-Type": "application/json", "User-Agent": "Kalo-Launch-Bridge/1.0" }
  };
  if (request.method === "POST") {
    init.body = await request.text();
  }
  const upstream = await fetch(LAUNCH_HUB_ORIGIN + path, init);
  const body = await upstream.text();
  return new Response(body, {
    status: upstream.status,
    headers: Object.assign({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }, PRIVACY_HEADERS)
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // 0. Private one-way robots block
    if (url.pathname === "/robots.txt") {
      return new Response("User-agent: *\nDisallow: /\n", {
        status: 200,
        headers: Object.assign({ "Content-Type": "text/plain; charset=utf-8" }, PRIVACY_HEADERS)
      });
    }

    // 1. Zero-prompt edge geo + cached live weather API
    if (url.pathname === "/api/edge-weather") {
      const coords = resolveEdgeCoords(request, url);
      let weather = null;
      try {
        weather = await fetchEdgeOpenMeteo(coords.lat, coords.lon, ctx);
      } catch (_e) {}
      return new Response(
        JSON.stringify({
          ok: Boolean(weather),
          lat: coords.lat,
          lon: coords.lon,
          source: coords.source,
          weather: weather
        }),
        {
          headers: Object.assign({
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store"
          }, PRIVACY_HEADERS)
        }
      );
    }

    // 2. First-time settable Launch password vault API (salted SHA-256)
    if (url.pathname === "/api/launch-auth") {
      const existing = await readEdgeLaunchVault(env);
      if (request.method === "GET") {
        return new Response(
          JSON.stringify({ ok: true, hasEdgeVault: Boolean(existing), salt: existing ? existing.salt : null }),
          { headers: Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, PRIVACY_HEADERS) }
        );
      }
      if (request.method === "POST") {
        let body = {};
        try { body = await request.json(); } catch (_e) {}
        if (body.action === "setup" && !existing && typeof body.salt === "string" && typeof body.verifier === "string" && body.verifier.length === 64) {
          await writeEdgeLaunchVault(env, ctx, { salt: body.salt, verifier: body.verifier });
          return new Response(JSON.stringify({ ok: true, unlocked: true }), {
            headers: Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, PRIVACY_HEADERS)
          });
        }
        if (existing && typeof body.verifier === "string") {
          const match = constantTimeEquals(body.verifier, existing.verifier);
          return new Response(JSON.stringify({ ok: true, unlocked: match }), {
            headers: Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, PRIVACY_HEADERS)
          });
        }
        return new Response(JSON.stringify({ ok: false, unlocked: false }), {
          status: 400,
          headers: Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, PRIVACY_HEADERS)
        });
      }
    }

    // 3. Server-to-server Launch Hub On-Item Play/Remove & Whole-Page Lockout Edge Bridge
    if (url.pathname === "/api/hub-state" && request.method === "GET") {
      try { return await proxyLaunchHubJson("/api/admin/dashboard", request); }
      catch (_e) { return new Response(JSON.stringify({ ok: false }), { status: 502, headers: { "Content-Type": "application/json" } }); }
    }
    if (url.pathname === "/api/hub-hidden" && request.method === "POST") {
      try { return await proxyLaunchHubJson("/api/admin/hidden-props", request); }
      catch (_e) { return new Response(JSON.stringify({ ok: false }), { status: 502, headers: { "Content-Type": "application/json" } }); }
    }
    if (url.pathname === "/api/hub-pause" && request.method === "POST") {
      try { return await proxyLaunchHubJson("/api/admin/config", request); }
      catch (_e) { return new Response(JSON.stringify({ ok: false }), { status: 502, headers: { "Content-Type": "application/json" } }); }
    }

    // 4. Seamless same-origin blend-to-page portal routes for backRoom & Plants and People
    if (request.method === "GET" && url.pathname === "/portal/backroom") {
      try { return await serveSeamlessPortalPage("https://backroom.alongwithyou.app", true, url.search); }
      catch (_e) { return Response.redirect("https://backroom.alongwithyou.app/" + url.search, 302); }
    }
    if (request.method === "GET" && url.pathname === "/portal/apothecary") {
      try { return await serveSeamlessPortalPage("https://plantsandpeople.earth", false, url.search); }
      catch (_e) { return Response.redirect("https://plantsandpeople.earth/" + url.search, 302); }
    }

    // 5. Serve static asset via Cloudflare Workers Assets binding
    let assetResp = await env.ASSETS.fetch(request);
    if (assetResp.status === 404 && (url.pathname === "/" || url.pathname === "")) {
      assetResp = await env.ASSETS.fetch(new Request(new URL("/index.html", request.url), request));
    }
    const cType = assetResp.headers.get("content-type") || "";

    // 6. On HTML document navigation, inject zero-prompt window.__KALO_EDGE_BOOT__ + crisp PNG homescreen links!
    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html") && cType.includes("text/html")) {
      try {
        const coords = resolveEdgeCoords(request, url);
        const weather = await fetchEdgeOpenMeteo(coords.lat, coords.lon, ctx);
        const bootPayload = JSON.stringify({
          lat: coords.lat,
          lon: coords.lon,
          source: coords.source,
          weather: weather
        }).replace(/</g, "\\u003c");
        const html = await assetResp.text();
        const injected = html.replace(
          "<title>index</title>",
          '<link rel="manifest" href="/manifest.json" />\n  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />\n  <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />\n  <title>index</title>\n  <script>window.__KALO_EDGE_BOOT__ = ' + bootPayload + ';</script>'
        );
        const headers = new Headers(assetResp.headers);
        headers.set("Cache-Control", "no-cache");
        headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
        return new Response(injected, { status: assetResp.status, headers });
      } catch (_e) {
        return assetResp;
      }
    }

    const outHeaders = new Headers(assetResp.headers);
    outHeaders.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    return new Response(assetResp.body, { status: assetResp.status, headers: outHeaders });
  }
};
