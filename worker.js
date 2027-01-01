const DEFAULT_LAT = 19.5558333;
const DEFAULT_LON = -155.1080556;
const LAUNCH_CACHE_URL = "https://kalo-edge-cache.internal/launch-pw-vault-v1";
const LAUNCH_HUB_ORIGIN = "https://launch.cryptobotman.workers.dev";
const PRIVACY_HEADERS = {
  "X-Robots-Tag": "noindex, nofollow, noarchive"
};

function isFamilyHostname(url) {
  const h = (url.hostname || "").toLowerCase();
  if (h.startsWith("ohana.") || h.startsWith("family.")) return true;
  if (url.searchParams.get("ohana") === "1" || url.searchParams.get("family") === "1") return true;
  return false;
}

function buildPortalShimScript(enableCreatorFrame) {
  const flagLine = enableCreatorFrame ? "window.__HUB_FORCED_FRAME__ = true;" : "window.__HUB_FORCED_FRAME__ = false;";
  return `<script>
${flagLine}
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
}

async function fetchEdgeOpenMeteo(lat, lon, ctx) {
  const rLat = Number(lat).toFixed(3);
  const rLon = Number(lon).toFixed(3);
  const upstreamUrl =
    "https://api.open-meteo.com/v1/forecast?latitude=" +
    encodeURIComponent(rLat) +
    "&longitude=" +
    encodeURIComponent(rLon) +
    "&past_days=7&forecast_days=2" +
    "&current=temperature_2m,relative_humidity_2m,is_day,precipitation,rain,showers,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m" +
    "&hourly=soil_moisture_0_to_1cm,soil_moisture_1_to_3cm,soil_moisture_3_to_9cm,soil_moisture_9_to_27cm,dew_point_2m,precipitation,et0_fao_evapotranspiration,shortwave_radiation" +
    "&daily=sunrise,sunset,precipitation_sum,et0_fao_evapotranspiration,shortwave_radiation_sum&timezone=auto&wind_speed_unit=mph";

  const cache = typeof caches !== "undefined" && caches.default ? caches.default : null;
  const cacheKey = new Request("https://kalo-edge-cache.internal/weather-v28?lat=" + rLat + "&lon=" + rLon);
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

async function serveSeamlessPortalPage(targetOrigin, isBackroom, searchStr, isFamily) {
  let cleanSearch = searchStr || "";
  if (isFamily && cleanSearch) {
    const sp = new URLSearchParams(cleanSearch);
    sp.delete("hub_creator");
    sp.delete("hub_view");
    const s = sp.toString();
    cleanSearch = s ? ("?" + s) : "";
  }
  const upstream = await fetch(targetOrigin + "/" + cleanSearch, {
    headers: { "User-Agent": "Kalo-Life-Launcher-Portal/1.0" },
    cf: { cacheTtl: 30 }
  });
  if (!upstream.ok) {
    return Response.redirect(targetOrigin + "/" + cleanSearch, 302);
  }
  let html = await upstream.text();
  if (isBackroom) {
    html = html.replace(
      /if\s*\(window\.parent\s*&&\s*window\.parent\s*!==\s*window\)\s*\{[\s\S]{0,180}?BACKROOM_CLOSE_APP[\s\S]{0,120}?return;\s*\}/,
      "if (false) { return; }"
    );
  }
  const shim = buildPortalShimScript(Boolean(isBackroom && !isFamily));
  html = html.replace(/(\b(?:href|src)\s*=\s*["'])\/(?!\/|https?:)/gi, "$1" + targetOrigin + "/");
  html = html.replace(
    /<head(\s[^>]*)?>/i,
    function (m) { return m + '\n<base href="' + targetOrigin + '/">\n' + shim; }
  );
  return new Response(html, {
    status: 200,
    headers: Object.assign({
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store"
    }, PRIVACY_HEADERS)
  });
}

async function proxyLaunchHubJson(path, request, env) {
  const clientPin = (request.headers.get("X-Hub-Pin") || "").trim();
  const hubPin = clientPin || (env && env.CREATOR_PIN ? String(env.CREATOR_PIN).trim() : "") || "1234";
  const init = {
    method: request.method,
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "Kalo-Launch-Bridge/1.0",
      "X-Hub-Pin": hubPin
    }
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

const FAMILY_ASSET_REWRITES = {
  "/apple-touch-icon.png": "/ohana-apple-touch-icon.png",
  "/icon-192.png": "/ohana-icon-192.png",
  "/icon-512.png": "/ohana-icon-512.png",
  "/favicon-32.png": "/ohana-favicon-32.png",
  "/manifest.json": "/ohana-manifest.json"
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const isFamily = isFamilyHostname(url);

    // 0. Private one-way robots block
    if (url.pathname === "/robots.txt") {
      return new Response("User-agent: *\nDisallow: /\n", {
        status: 200,
        headers: Object.assign({ "Content-Type": "text/plain; charset=utf-8" }, PRIVACY_HEADERS)
      });
    }

    // 1. Zero-prompt edge geo + cached live weather API (works for both Creator & Family)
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

    // Hard-block all Launch password & item-remove admin endpoints on the Family domain!
    if (isFamily && (
      url.pathname === "/api/launch-auth" ||
      url.pathname === "/api/hub-state" ||
      url.pathname === "/api/hub-hidden" ||
      url.pathname === "/api/hub-pause"
    )) {
      return new Response(JSON.stringify({ ok: false, error: "Read-only family edition" }), {
        status: 403,
        headers: Object.assign({ "Content-Type": "application/json; charset=utf-8" }, PRIVACY_HEADERS)
      });
    }

    // 2. First-time settable Launch password vault API (Creator domain only)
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

    // 3. Server-to-server Launch Hub On-Item Play/Remove & Whole-Page Lockout Edge Bridge (Creator domain only)
    if (url.pathname === "/api/hub-state" && request.method === "GET") {
      try { return await proxyLaunchHubJson("/api/admin/dashboard", request, env); }
      catch (_e) { return new Response(JSON.stringify({ ok: false }), { status: 502, headers: { "Content-Type": "application/json" } }); }
    }
    if (url.pathname === "/api/hub-hidden" && request.method === "POST") {
      try { return await proxyLaunchHubJson("/api/admin/hidden-props", request, env); }
      catch (_e) { return new Response(JSON.stringify({ ok: false }), { status: 502, headers: { "Content-Type": "application/json" } }); }
    }
    if (url.pathname === "/api/hub-pause" && request.method === "POST") {
      try { return await proxyLaunchHubJson("/api/admin/config", request, env); }
      catch (_e) { return new Response(JSON.stringify({ ok: false }), { status: 502, headers: { "Content-Type": "application/json" } }); }
    }

    // 4. Seamless same-origin blend-to-page portal routes for backRoom & Plants and People
    if (request.method === "GET" && url.pathname === "/portal/backroom") {
      try { return await serveSeamlessPortalPage("https://backroom.alongwithyou.app", true, url.search, isFamily); }
      catch (_e) { return Response.redirect("https://backroom.alongwithyou.app/", 302); }
    }
    if (request.method === "GET" && url.pathname === "/portal/apothecary") {
      try { return await serveSeamlessPortalPage("https://plantsandpeople.earth", false, url.search, isFamily); }
      catch (_e) { return Response.redirect("https://plantsandpeople.earth/", 302); }
    }

    // 5. On Family domain (ohana.* / family.*), transparently serve the Sheltering Leaf & Sprout icons & ʻOhana manifest!
    if (isFamily && FAMILY_ASSET_REWRITES[url.pathname]) {
      const familyAssetReq = new Request(new URL(FAMILY_ASSET_REWRITES[url.pathname], request.url), request);
      const familyAssetResp = await env.ASSETS.fetch(familyAssetReq);
      const fh = new Headers(familyAssetResp.headers);
      fh.set("X-Robots-Tag", "noindex, nofollow, noarchive");
      fh.set("Cache-Control", "no-cache");
      return new Response(familyAssetResp.body, { status: familyAssetResp.status, headers: fh });
    }

    // 6. Serve static asset via Cloudflare Workers Assets binding
    let assetResp = await env.ASSETS.fetch(request);
    if (assetResp.status === 404 && (url.pathname === "/" || url.pathname === "")) {
      assetResp = await env.ASSETS.fetch(new Request(new URL("/index.html", request.url), request));
    }
    const cType = assetResp.headers.get("content-type") || "";

    // 7. On HTML document navigation, inject zero-prompt weather + domain-matched homescreen icons & Family read-only lock!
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
        let html = await assetResp.text();
        if (isFamily) {
          html = html.replace(
            '<meta name="apple-mobile-web-app-title" content="Kalo" />',
            '<meta name="apple-mobile-web-app-title" content="\u02BBOhana" />'
          );
          html = html.replace(/<link id="kaloFaviconLink"[^>]*>/, '<link id="kaloFaviconLink" rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />');
          html = html.replace(/<link id="kaloAppleIconLink"[^>]*>/, '<link id="kaloAppleIconLink" rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />');
        }
        const socialTitle = isFamily ? "\u02BBOhana" : "Kalo";
        const socialIcon = url.origin + (isFamily ? "/ohana-icon-512.png" : "/icon-512.png");
        html = html.replace(/<meta property="og:title"[^>]*>\s*/g, "");
        html = html.replace(/<meta name="twitter:title"[^>]*>\s*/g, "");
        const modeScript = isFamily ? "window.__KALO_FAMILY_MODE__ = true; " : "";
        const injected = html.replace(
          "<title>index</title>",
          '<link rel="manifest" href="/manifest.json" />\n' +
          '  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />\n' +
          '  <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />\n' +
          '  <meta property="og:title" content="' + socialTitle + '" />\n' +
          '  <meta property="og:image" content="' + socialIcon + '" />\n' +
          '  <meta name="twitter:title" content="' + socialTitle + '" />\n' +
          '  <title>' + socialTitle + '</title>\n' +
          '  <script>' + modeScript + 'window.__KALO_EDGE_BOOT__ = ' + bootPayload + ';</script>'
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
