import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { pipeline } from "node:stream";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = fs.realpathSync(path.resolve(__dirname, "public"));
const PRIVATE_DIR = fs.realpathSync(path.resolve(__dirname, "private"));
const PORT = Number(process.env.PORT || 8080);
const IS_PROD = process.env.NODE_ENV === "production";

const GOOGLE_CLIENT_ID = (process.env.GOOGLE_CLIENT_ID || "").trim();
const GOOGLE_CLIENT_SECRET = (process.env.GOOGLE_CLIENT_SECRET || "").trim();
const SESSION_SECRET = (process.env.SESSION_SECRET || "").trim();
const ALLOWED_EMAILS = new Set(
  (process.env.ALLOWED_EMAILS || "carroll.nic@gmail.com")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
);
const PUBLIC_ORIGIN = (
  process.env.PUBLIC_ORIGIN || (IS_PROD ? "https://niccarroll.org" : "")
)
  .trim()
  .replace(/\/+$/, "");

const OAUTH_CONFIGURED = Boolean(
  GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET && SESSION_SECRET.length >= 32
);
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const GOOGLE_ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".pdf": "application/pdf",
  ".zip": "application/zip",
  ".md": "text/markdown; charset=utf-8",
};

const COMPRESSIBLE = new Set([".html", ".css", ".js", ".mjs", ".json", ".xml", ".txt", ".svg", ".md"]);

function securityHeaders(isPrivate = false) {
  const frameAncestors = isPrivate ? "'none'" : "'self'";
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": isPrivate ? "no-referrer" : "strict-origin-when-cross-origin",
    "Permissions-Policy": isPrivate ? "camera=(self), microphone=(), geolocation=()" : "camera=(), microphone=(), geolocation=()",
    "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
    "X-Frame-Options": isPrivate ? "DENY" : "SAMEORIGIN",
    "Content-Security-Policy": `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://resume.niccarroll.org; object-src 'none'; base-uri 'self'; form-action 'self' https://accounts.google.com; frame-ancestors ${frameAncestors}`,
  };
  if (isPrivate) {
    headers["Cache-Control"] = "no-store, no-cache, must-revalidate, private";
    headers["X-Robots-Tag"] = "noindex, nofollow, noarchive";
    headers["Cross-Origin-Opener-Policy"] = "same-origin";
    headers["Cross-Origin-Resource-Policy"] = "same-origin";
  }
  return headers;
}

function cacheHeaderFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if ([".woff2", ".woff", ".ttf", ".otf"].includes(ext)) return "public, max-age=31536000, immutable";
  if ([".png", ".jpg", ".jpeg", ".webp", ".svg", ".ico"].includes(ext)) return "public, max-age=86400, stale-while-revalidate=604800";
  if ([".css", ".js", ".pdf", ".zip"].includes(ext)) return "public, max-age=3600, stale-while-revalidate=86400";
  return "public, max-age=0, must-revalidate";
}

function parseCookies(req) {
  const out = Object.create(null);
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 1) continue;
    const k = part.slice(0, idx).trim();
    if (!k || k in out) continue;
    const v = part.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function parseHostname(hostHeader) {
  try {
    return new URL(`http://${hostHeader}`).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function isSecureRequest(req) {
  if (PUBLIC_ORIGIN.startsWith("https://")) return true;
  const xfProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  if (xfProto === "https") return true;
  const hostname = parseHostname(String(req.headers.host || ""));
  return hostname !== "localhost" && hostname !== "127.0.0.1";
}

function getOrigin(req) {
  if (PUBLIC_ORIGIN) return PUBLIC_ORIGIN;
  const xfProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  const proto = xfProto === "https" || xfProto === "http" ? xfProto : (isSecureRequest(req) ? "https" : "http");
  const hostname = parseHostname(String(req.headers.host || ""));
  if (hostname === "localhost" || hostname === "127.0.0.1") {
    return `${proto}://${String(req.headers.host)}`;
  }
  return "https://niccarroll.org";
}

function sessionCookieName(req) {
  return isSecureRequest(req) ? "__Host-nc_session" : "nc_session";
}

function oauthCookieName(req) {
  return isSecureRequest(req) ? "__Host-nc_oauth" : "nc_oauth";
}

function cookieFlags(req, maxAgeSeconds) {
  const parts = ["HttpOnly", "SameSite=Lax", "Path=/"];
  if (isSecureRequest(req)) parts.push("Secure");
  if (typeof maxAgeSeconds === "number") parts.push(`Max-Age=${maxAgeSeconds}`);
  return parts.join("; ");
}

function timingSafeEqualStr(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function signToken(payloadObj) {
  const body = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  return `${body}.${sig}`;
}

function verifySignedPayload(token) {
  if (!OAUTH_CONFIGURED || !token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  if (!timingSafeEqualStr(sig, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!data || typeof data.exp !== "number" || Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

function getSession(req) {
  const cookies = parseCookies(req);
  const data = verifySignedPayload(cookies[sessionCookieName(req)]);
  if (!data || !data.email || !ALLOWED_EMAILS.has(String(data.email).toLowerCase())) return null;
  return data;
}

function redirect(res, location, extraHeaders = {}) {
  res.writeHead(302, { ...securityHeaders(true), Location: location, ...extraHeaders });
  res.end();
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    ...securityHeaders(true),
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function sendFile(req, res, filePath, isPrivate = false, statusCode = 200) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME[ext] || "application/octet-stream";
  const headers = {
    ...securityHeaders(isPrivate),
    "Content-Type": contentType,
  };
  if (!isPrivate) headers["Cache-Control"] = cacheHeaderFor(filePath);

  if (req.method === "HEAD") {
    const stat = fs.statSync(filePath);
    headers["Content-Length"] = stat.size;
    res.writeHead(statusCode, headers);
    res.end();
    return;
  }

  const acceptEnc = String(req.headers["accept-encoding"] || "");
  if (COMPRESSIBLE.has(ext) && acceptEnc.includes("gzip")) {
    headers["Content-Encoding"] = "gzip";
    headers["Vary"] = "Accept-Encoding";
    res.writeHead(statusCode, headers);
    pipeline(fs.createReadStream(filePath), zlib.createGzip(), res, () => {});
    return;
  }

  const stat = fs.statSync(filePath);
  headers["Content-Length"] = stat.size;
  res.writeHead(statusCode, headers);
  pipeline(fs.createReadStream(filePath), res, () => {});
}

function safeResolvePublic(relPath) {
  const clean = relPath.replace(/^\/+/, "");
  const segments = clean.split("/").filter(Boolean);
  for (const seg of segments) {
    if (seg.startsWith(".") && seg !== ".well-known") return null;
  }
  const resolved = path.resolve(PUBLIC_DIR, clean);
  if (resolved !== PUBLIC_DIR && !resolved.startsWith(PUBLIC_DIR + path.sep)) return null;
  try {
    const real = fs.realpathSync(resolved);
    if (real !== PUBLIC_DIR && !real.startsWith(PUBLIC_DIR + path.sep)) return null;
    if (fs.statSync(real).isFile()) return real;
  } catch {
    return null;
  }
  return null;
}

function tryPublicFile(pathname) {
  const candidates = [];
  if (pathname === "/" || pathname === "") {
    candidates.push("index.html");
  } else {
    const trimmed = pathname.replace(/^\/+/, "");
    candidates.push(trimmed);
    candidates.push(`${trimmed}.html`);
    candidates.push(path.join(trimmed, "index.html"));
  }
  for (const rel of candidates) {
    const full = safeResolvePublic(rel);
    if (full) return full;
  }
  return null;
}

function normalizePathname(rawPathname) {
  if (rawPathname.includes("\0")) return null;
  const collapsed = rawPathname.replace(/\/+/g, "/");
  return collapsed.length > 1 && collapsed.endsWith("/") ? collapsed.slice(0, -1) : collapsed;
}

function isSameOriginPost(req) {
  const sfs = String(req.headers["sec-fetch-site"] || "").toLowerCase();
  if (sfs && sfs !== "same-origin" && sfs !== "none") return false;
  const origin = String(req.headers.origin || "").replace(/\/+$/, "");
  if (origin && origin !== getOrigin(req)) return false;
  return true;
}

async function handleGoogleCallback(req, res, url) {
  if (!OAUTH_CONFIGURED) {
    redirect(res, "/login?err=unconfigured");
    return;
  }
  const cookies = parseCookies(req);
  const stateParam = url.searchParams.get("state") || "";
  const code = url.searchParams.get("code") || "";
  const errParam = url.searchParams.get("error") || "";
  const clearOauth = `${oauthCookieName(req)}=; ${cookieFlags(req, 0)}`;

  const oauthData = verifySignedPayload(cookies[oauthCookieName(req)]);
  if (errParam || !code || !oauthData || !timingSafeEqualStr(stateParam, oauthData.state)) {
    redirect(res, "/login?err=state", { "Set-Cookie": clearOauth });
    return;
  }

  try {
    const redirectUri = `${getOrigin(req)}/auth/google/callback`;
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(10000),
      body: new URLSearchParams({
        code,
        client_id: GOOGLE_CLIENT_ID,
        client_secret: GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code_verifier: oauthData.verifier,
      }),
    });

    if (!tokenRes.ok) {
      redirect(res, "/login?err=token", { "Set-Cookie": clearOauth });
      return;
    }
    const tokenData = await tokenRes.json();
    if (!tokenData.id_token) {
      redirect(res, "/login?err=token", { "Set-Cookie": clearOauth });
      return;
    }

    const infoRes = await fetch("https://oauth2.googleapis.com/tokeninfo", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(10000),
      body: new URLSearchParams({ id_token: tokenData.id_token }),
    });
    if (!infoRes.ok) {
      redirect(res, "/login?err=verify", { "Set-Cookie": clearOauth });
      return;
    }
    const info = await infoRes.json();
    const email = String(info.email || "").toLowerCase();
    const emailVerified = info.email_verified === true || info.email_verified === "true";
    const expMs = Number(info.exp) * 1000;

    if (
      info.aud !== GOOGLE_CLIENT_ID ||
      !GOOGLE_ISSUERS.has(String(info.iss || "")) ||
      !Number.isFinite(expMs) ||
      expMs <= Date.now() ||
      !emailVerified ||
      !ALLOWED_EMAILS.has(email)
    ) {
      redirect(res, "/login?err=unauthorized", { "Set-Cookie": clearOauth });
      return;
    }

    const sessionToken = signToken({
      email,
      name: String(info.name || "Nic Carroll"),
      exp: Date.now() + SESSION_TTL_MS,
    });
    const setSession = `${sessionCookieName(req)}=${encodeURIComponent(sessionToken)}; ${cookieFlags(req, Math.floor(SESSION_TTL_MS / 1000))}`;
    redirect(res, "/owner", { "Set-Cookie": [clearOauth, setSession] });
  } catch {
    redirect(res, "/login?err=server", { "Set-Cookie": clearOauth });
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const rawHost = String(req.headers.host || "");
    const hostname = parseHostname(rawHost);
    if (hostname === "www.niccarroll.org") {
      const targetPath = req.url && req.url.startsWith("/") ? req.url : "/";
      res.writeHead(301, {
        ...securityHeaders(false),
        Location: `https://niccarroll.org${targetPath}`,
      });
      res.end();
      return;
    }

    let url;
    let pathname;
    try {
      const normalizedUrl = (req.url || "/").replace(/^\/+/, "/");
      url = new URL(normalizedUrl, `http://${hostname || "localhost"}`);
      pathname = normalizePathname(decodeURIComponent(url.pathname));
    } catch {
      res.writeHead(400, securityHeaders(true));
      res.end("Bad Request");
      return;
    }
    if (!pathname) {
      res.writeHead(400, securityHeaders(true));
      res.end("Bad Request");
      return;
    }

    // Sign out (POST only with same-origin check to prevent logout CSRF)
    if (pathname === "/auth/logout") {
      if (req.method !== "POST") {
        res.writeHead(405, { ...securityHeaders(true), Allow: "POST" });
        res.end("Method Not Allowed");
        return;
      }
      if (!isSameOriginPost(req)) {
        res.writeHead(403, securityHeaders(true));
        res.end("Forbidden");
        return;
      }
      redirect(res, "/", {
        "Set-Cookie": `${sessionCookieName(req)}=; ${cookieFlags(req, 0)}`,
      });
      return;
    }

    // All other routes accept GET or HEAD only
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { ...securityHeaders(false), Allow: "GET, HEAD" });
      res.end("Method Not Allowed");
      return;
    }

    // Anonymous click beacon
    if (pathname === "/_t") {
      res.writeHead(204, securityHeaders(false));
      res.end();
      return;
    }

    // Auth status API (minimal OPSEC response when unauthenticated)
    if (pathname === "/api/auth/status") {
      const session = getSession(req);
      if (!session) {
        sendJson(res, 200, { authenticated: false });
        return;
      }
      sendJson(res, 200, {
        authenticated: true,
        email: session.email,
        name: session.name,
      });
      return;
    }

    // Start Google SSO login with signed state + PKCE (S256)
    if (pathname === "/auth/google") {
      if (!OAUTH_CONFIGURED) {
        redirect(res, "/login?err=unconfigured");
        return;
      }
      const state = crypto.randomBytes(24).toString("base64url");
      const verifier = crypto.randomBytes(32).toString("base64url");
      const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
      const oauthCookieVal = signToken({ state, verifier, exp: Date.now() + 10 * 60 * 1000 });
      const redirectUri = `${getOrigin(req)}/auth/google/callback`;
      const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      authUrl.searchParams.set("client_id", GOOGLE_CLIENT_ID);
      authUrl.searchParams.set("redirect_uri", redirectUri);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("scope", "openid email profile");
      authUrl.searchParams.set("state", state);
      authUrl.searchParams.set("code_challenge", challenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      authUrl.searchParams.set("prompt", "select_account");
      redirect(res, authUrl.toString(), {
        "Set-Cookie": `${oauthCookieName(req)}=${encodeURIComponent(oauthCookieVal)}; ${cookieFlags(req, 600)}`,
      });
      return;
    }

    // Google SSO callback
    if (pathname === "/auth/google/callback") {
      await handleGoogleCallback(req, res, url);
      return;
    }

    // Login page (served from private/ so it can never bypass private headers)
    if (pathname === "/login" || pathname === "/login.html") {
      const session = getSession(req);
      if (session && !url.searchParams.get("err")) {
        redirect(res, "/owner");
        return;
      }
      sendFile(req, res, path.join(PRIVATE_DIR, "login.html"), true);
      return;
    }

    // Protected owner routes
    const privateRoutes = {
      "/owner": "owner.html",
      "/owner.html": "owner.html",
      "/card-studio": "card-studio.html",
      "/card-studio.html": "card-studio.html",
      "/desk": "desk.html",
      "/desk.html": "desk.html",
      "/stats": "stats.html",
      "/stats.html": "stats.html",
      "/guide": "guide.html",
      "/guide.html": "guide.html",
    };
    if (pathname === "/cpe" || pathname === "/cpe.html") {
      const session = getSession(req);
      if (!session) {
        redirect(res, "/login");
        return;
      }
      redirect(res, "https://cpe-tracker-388842205758.us-east1.run.app");
      return;
    }

    if (Object.hasOwn(privateRoutes, pathname)) {
      const session = getSession(req);
      if (!session) {
        redirect(res, "/login");
        return;
      }
      sendFile(req, res, path.join(PRIVATE_DIR, privateRoutes[pathname]), true);
      return;
    }

    // Public static files
    const filePath = tryPublicFile(pathname);
    if (filePath) {
      sendFile(req, res, filePath, false);
      return;
    }

    // InSTALLments fallback
    if (pathname.startsWith("/installments/")) {
      res.writeHead(302, { ...securityHeaders(false), Location: "/installments.html" });
      res.end();
      return;
    }

    // 404 fallback to home page (matching nginx.conf)
    sendFile(req, res, path.join(PUBLIC_DIR, "index.html"), false, 404);
  } catch (err) {
    console.error("Request error:", err);
    if (!res.headersSent) {
      res.writeHead(500, securityHeaders(true));
      res.end("Internal Server Error");
    }
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`nicarroll-site listening on :${PORT} (Google SSO configured: ${OAUTH_CONFIGURED})`);
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 8000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
