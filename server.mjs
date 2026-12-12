import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "public");
const PRIVATE_DIR = path.resolve(__dirname, "private");
const PORT = Number(process.env.PORT || 8080);

const GOOGLE_CLIENT_ID = (process.env.GOOGLE_CLIENT_ID || "").trim();
const GOOGLE_CLIENT_SECRET = (process.env.GOOGLE_CLIENT_SECRET || "").trim();
const SESSION_SECRET = (process.env.SESSION_SECRET || "").trim();
const ALLOWED_EMAILS = new Set(
  (process.env.ALLOWED_EMAILS || "carroll.nic@gmail.com")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
);
const PUBLIC_ORIGIN = (process.env.PUBLIC_ORIGIN || "").trim().replace(/\/+$/, "");

const OAUTH_CONFIGURED = Boolean(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET && SESSION_SECRET);
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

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
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "X-Frame-Options": "SAMEORIGIN",
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self' https://accounts.google.com; frame-ancestors 'self'",
  };
  if (isPrivate) {
    headers["Cache-Control"] = "no-store, no-cache, must-revalidate, private";
    headers["X-Robots-Tag"] = "noindex, nofollow, noarchive";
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
  const out = {};
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function isSecureRequest(req) {
  const xfProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  if (xfProto === "https") return true;
  const host = String(req.headers.host || "").toLowerCase();
  return !host.startsWith("localhost") && !host.startsWith("127.0.0.1");
}

function getOrigin(req) {
  if (PUBLIC_ORIGIN) return PUBLIC_ORIGIN;
  const xfProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  const proto = xfProto || (isSecureRequest(req) ? "https" : "http");
  const host = String(req.headers.host || `localhost:${PORT}`);
  return `${proto}://${host}`;
}

function signToken(payloadObj) {
  const body = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  return `${body}.${sig}`;
}

function verifyToken(token) {
  if (!OAUTH_CONFIGURED || !token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!data || typeof data.exp !== "number" || Date.now() > data.exp) return null;
    if (!data.email || !ALLOWED_EMAILS.has(String(data.email).toLowerCase())) return null;
    return data;
  } catch {
    return null;
  }
}

function getSession(req) {
  const cookies = parseCookies(req);
  return verifyToken(cookies.nc_session);
}

function cookieFlags(req, maxAgeSeconds) {
  const parts = ["HttpOnly", "SameSite=Lax", "Path=/"];
  if (isSecureRequest(req)) parts.push("Secure");
  if (typeof maxAgeSeconds === "number") parts.push(`Max-Age=${maxAgeSeconds}`);
  return parts.join("; ");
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
    fs.createReadStream(filePath).pipe(zlib.createGzip()).pipe(res);
    return;
  }

  const stat = fs.statSync(filePath);
  headers["Content-Length"] = stat.size;
  res.writeHead(statusCode, headers);
  fs.createReadStream(filePath).pipe(res);
}

function safeResolve(baseDir, urlPath) {
  const clean = urlPath.replace(/^\/+/, "");
  const resolved = path.resolve(baseDir, clean);
  if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) return null;
  return resolved;
}

function tryPublicFile(pathname) {
  const candidates = [];
  if (pathname === "/" || pathname === "") {
    candidates.push("index.html");
  } else {
    const trimmed = pathname.replace(/^\/+/, "");
    candidates.push(trimmed);
    if (!trimmed.endsWith("/")) candidates.push(`${trimmed}.html`);
    candidates.push(path.join(trimmed, "index.html"));
  }
  for (const rel of candidates) {
    const full = safeResolve(PUBLIC_DIR, rel);
    if (!full) continue;
    try {
      const st = fs.statSync(full);
      if (st.isFile()) return full;
    } catch {
      // keep trying
    }
  }
  return null;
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

  const clearState = `nc_oauth_state=; ${cookieFlags(req, 0)}`;

  if (errParam || !code || !stateParam || stateParam !== cookies.nc_oauth_state) {
    redirect(res, "/login?err=state", { "Set-Cookie": clearState });
    return;
  }

  try {
    const redirectUri = `${getOrigin(req)}/auth/google/callback`;
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: GOOGLE_CLIENT_ID,
        client_secret: GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });

    if (!tokenRes.ok) {
      redirect(res, "/login?err=token", { "Set-Cookie": clearState });
      return;
    }
    const tokenData = await tokenRes.json();
    if (!tokenData.id_token) {
      redirect(res, "/login?err=token", { "Set-Cookie": clearState });
      return;
    }

    const infoRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(tokenData.id_token)}`
    );
    if (!infoRes.ok) {
      redirect(res, "/login?err=verify", { "Set-Cookie": clearState });
      return;
    }
    const info = await infoRes.json();
    const email = String(info.email || "").toLowerCase();
    const emailVerified = info.email_verified === true || info.email_verified === "true";

    if (info.aud !== GOOGLE_CLIENT_ID || !emailVerified || !ALLOWED_EMAILS.has(email)) {
      redirect(res, "/login?err=unauthorized", { "Set-Cookie": clearState });
      return;
    }

    const sessionToken = signToken({
      email,
      name: String(info.name || "Nic Carroll"),
      exp: Date.now() + SESSION_TTL_MS,
    });
    const setSession = `nc_session=${encodeURIComponent(sessionToken)}; ${cookieFlags(req, Math.floor(SESSION_TTL_MS / 1000))}`;
    redirect(res, "/desk", { "Set-Cookie": [clearState, setSession] });
  } catch {
    redirect(res, "/login?err=server", { "Set-Cookie": clearState });
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const host = String(req.headers.host || "").toLowerCase();
    if (host === "www.niccarroll.org") {
      res.writeHead(301, {
        ...securityHeaders(false),
        Location: `https://niccarroll.org${req.url || "/"}`,
      });
      res.end();
      return;
    }

    const url = new URL(req.url || "/", `http://${host || "localhost"}`);
    const pathname = decodeURIComponent(url.pathname);

    // Anonymous click beacon
    if (pathname === "/_t") {
      res.writeHead(204, securityHeaders(false));
      res.end();
      return;
    }

    // Auth status API (for login page and Post Desk session check)
    if (pathname === "/api/auth/status") {
      const session = getSession(req);
      sendJson(res, 200, {
        configured: OAUTH_CONFIGURED,
        authenticated: Boolean(session),
        email: session ? session.email : null,
        name: session ? session.name : null,
      });
      return;
    }

    // Start Google SSO login
    if (pathname === "/auth/google") {
      if (!OAUTH_CONFIGURED) {
        redirect(res, "/login?err=unconfigured");
        return;
      }
      const state = crypto.randomBytes(24).toString("base64url");
      const redirectUri = `${getOrigin(req)}/auth/google/callback`;
      const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      authUrl.searchParams.set("client_id", GOOGLE_CLIENT_ID);
      authUrl.searchParams.set("redirect_uri", redirectUri);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("scope", "openid email profile");
      authUrl.searchParams.set("state", state);
      authUrl.searchParams.set("prompt", "select_account");
      redirect(res, authUrl.toString(), {
        "Set-Cookie": `nc_oauth_state=${encodeURIComponent(state)}; ${cookieFlags(req, 600)}`,
      });
      return;
    }

    // Google SSO callback
    if (pathname === "/auth/google/callback") {
      await handleGoogleCallback(req, res, url);
      return;
    }

    // Sign out
    if (pathname === "/auth/logout") {
      redirect(res, "/", {
        "Set-Cookie": `nc_session=; ${cookieFlags(req, 0)}`,
      });
      return;
    }

    // Login page
    if (pathname === "/login" || pathname === "/login.html") {
      const session = getSession(req);
      if (session && !url.searchParams.get("err")) {
        redirect(res, "/desk");
        return;
      }
      const loginFile = path.join(PUBLIC_DIR, "login.html");
      sendFile(req, res, loginFile, true);
      return;
    }

    // Protected owner tools: Post Desk
    if (pathname === "/desk" || pathname === "/desk.html") {
      const session = getSession(req);
      if (!session) {
        redirect(res, "/login");
        return;
      }
      const deskFile = path.join(PRIVATE_DIR, "desk.html");
      sendFile(req, res, deskFile, true);
      return;
    }

    // Public static files
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, securityHeaders(false));
      res.end("Method Not Allowed");
      return;
    }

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
    res.writeHead(500, securityHeaders(true));
    res.end("Internal Server Error");
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`nicarroll-site listening on :${PORT} (Google SSO configured: ${OAUTH_CONFIGURED})`);
});
