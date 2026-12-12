import { NextRequest, NextResponse } from "next/server";

export const maxDuration = 30;
export const dynamic = "force-dynamic";

const MAX_BYTES = 6 * 1024 * 1024;
const MAX_REDIRECTS = 6;
const TIMEOUT_MS = 12_000;
const MAX_SESSIONS = 250;
const SESSION_TTL_MS = 30 * 60 * 1000;

interface CookieEntry {
  value: string;
  domain: string;
  path: string;
  expiresAt: number;
}

interface SessionStore {
  updatedAt: number;
  cookies: CookieEntry[];
}

const sessionJars = new Map<string, SessionStore>();

function pruneSessions(now: number) {
  for (const [key, store] of sessionJars.entries()) {
    if (now - store.updatedAt > SESSION_TTL_MS) {
      sessionJars.delete(key);
    }
  }
  if (sessionJars.size > MAX_SESSIONS) {
    const oldestKey = sessionJars.keys().next().value;
    if (oldestKey) sessionJars.delete(oldestKey);
  }
}

function getCookieHeader(sessionId: string, url: URL): string {
  const now = Date.now();
  pruneSessions(now);
  const store = sessionJars.get(sessionId);
  if (!store) return "";

  const host = url.hostname.toLowerCase();
  const pathname = url.pathname || "/";
  const active: CookieEntry[] = [];
  const pairs: string[] = [];

  for (const c of store.cookies) {
    if (c.expiresAt > 0 && c.expiresAt <= now) continue;
    active.push(c);

    const domainMatch =
      host === c.domain ||
      (c.domain.startsWith(".") && host.endsWith(c.domain)) ||
      host.endsWith(`.${c.domain}`);
    const pathMatch = pathname.startsWith(c.path || "/");

    if (domainMatch && pathMatch) {
      pairs.push(`${c.value}`);
    }
  }

  store.cookies = active;
  return pairs.join("; ");
}

function storeSetCookies(sessionId: string, setCookieLines: string[], currentUrl: URL) {
  if (!setCookieLines.length) return;
  const now = Date.now();
  pruneSessions(now);

  const existing = sessionJars.get(sessionId) ?? { updatedAt: now, cookies: [] };
  existing.updatedAt = now;

  for (const rawLine of setCookieLines) {
    const parts = rawLine.split(";").map((s) => s.trim());
    const nameValue = parts[0];
    if (!nameValue || !nameValue.includes("=")) continue;

    const cookieName = nameValue.slice(0, nameValue.indexOf("=")).trim();
    let domain = currentUrl.hostname.toLowerCase();
    let cookiePath = "/";
    let expiresAt = 0;

    for (const attr of parts.slice(1)) {
      const lower = attr.toLowerCase();
      if (lower.startsWith("domain=")) {
        domain = attr.slice(7).trim().replace(/^\./, "").toLowerCase();
      } else if (lower.startsWith("path=")) {
        cookiePath = attr.slice(5).trim() || "/";
      } else if (lower.startsWith("max-age=")) {
        const secs = Number(attr.slice(8).trim());
        if (!Number.isNaN(secs)) {
          expiresAt = secs <= 0 ? 1 : now + secs * 1000;
        }
      } else if (lower.startsWith("expires=")) {
        const parsedTime = Date.parse(attr.slice(8).trim());
        if (!Number.isNaN(parsedTime)) {
          expiresAt = parsedTime;
        }
      }
    }

    existing.cookies = existing.cookies.filter(
      (item) => !(item.domain === domain && item.value.startsWith(`${cookieName}=`))
    );

    if (expiresAt === 0 || expiresAt > now) {
      existing.cookies.push({
        value: nameValue,
        domain,
        path: cookiePath,
        expiresAt,
      });
    }
  }

  if (existing.cookies.length > 80) {
    existing.cookies = existing.cookies.slice(-80);
  }

  sessionJars.set(sessionId, existing);
}

function isBlockedHostname(hostname: string): boolean {
  const clean = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!clean) return true;

  if (
    clean === "localhost" ||
    clean.endsWith(".localhost") ||
    clean.endsWith(".local") ||
    clean.endsWith(".internal") ||
    clean.endsWith(".lan")
  ) {
    return true;
  }

  const ipv4Match = clean.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map(Number);
    if (octets.some((n) => n < 0 || n > 255)) return true;
    const [a, b] = octets;
    if (
      a === 0 ||
      a === 10 ||
      (a === 100 && b >= 64 && b <= 127) ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    ) {
      return true;
    }
  }

  if (
    clean === "::1" ||
    clean === "0:0:0:0:0:0:0:1" ||
    clean.startsWith("fc") ||
    clean.startsWith("fd") ||
    clean.startsWith("fe80:") ||
    clean.startsWith("::ffff:127.") ||
    clean.startsWith("::ffff:10.") ||
    clean.startsWith("::ffff:192.168.") ||
    clean.startsWith("::ffff:169.254.")
  ) {
    return true;
  }

  return false;
}

function normalizeTargetUrl(raw: string): URL | null {
  try {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 2048) return null;
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProtocol);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    if (isBlockedHostname(parsed.hostname)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function toProxyHref(candidate: string | undefined, baseUrl: URL, sessionId: string): string | null {
  if (!candidate) return null;
  const trimmed = candidate.trim();
  if (
    !trimmed ||
    trimmed.startsWith("#") ||
    /^(javascript|mailto|tel|data|blob|vbscript):/i.test(trimmed)
  ) {
    return null;
  }

  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
      return null;
    }
    if (isBlockedHostname(resolved.hostname)) {
      return null;
    }
    return `/api/proxy?url=${encodeURIComponent(resolved.toString())}&session=${encodeURIComponent(sessionId)}`;
  } catch {
    return null;
  }
}

function rewriteCssUrls(css: string, baseUrl: URL, sessionId: string): string {
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (match, quote, rawUrl) => {
    const proxied = toProxyHref(rawUrl, baseUrl, sessionId);
    if (!proxied) return match;
    return `url(${quote}${proxied}${quote})`;
  });
}

function rewriteHtml(html: string, baseUrl: URL, sessionId: string): string {
  let output = html.replace(
    /(<(?:a|link|script|img|iframe|source|video|audio|embed|form)\b[^>]*?\s(?:href|src|action)=)(["'])([^"']*)\2/gi,
    (full, prefix, quote, value) => {
      const proxied = toProxyHref(value, baseUrl, sessionId);
      return proxied ? `${prefix}${quote}${proxied}${quote}` : full;
    }
  );

  output = output.replace(
    /(style=)(["'])([^"']*)\2/gi,
    (full, prefix, quote, styleValue) => {
      const rewritten = rewriteCssUrls(styleValue, baseUrl, sessionId);
      return `${prefix}${quote}${rewritten}${quote}`;
    }
  );

  output = output.replace(
    /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi,
    (_, openTag, cssContent, closeTag) => {
      return `${openTag}${rewriteCssUrls(cssContent, baseUrl, sessionId)}${closeTag}`;
    }
  );

  const navHelper = `<script>(function(){
    const base = ${JSON.stringify(baseUrl.toString())};
    const sid = ${JSON.stringify(sessionId)};
    document.addEventListener('click', function(e) {
      const anchor = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (!anchor) return;
      const href = anchor.getAttribute('href');
      if (!href || href.startsWith('#') || href.startsWith('/api/proxy')) return;
      try {
        const resolved = new URL(href, base);
        if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
          e.preventDefault();
          window.location.href = '/api/proxy?url=' + encodeURIComponent(resolved.toString()) + '&session=' + encodeURIComponent(sid);
        }
      } catch (_) {}
    }, true);
  })();</script>`;

  if (/<\/body>/i.test(output)) {
    output = output.replace(/<\/body>/i, `${navHelper}</body>`);
  } else {
    output += navHelper;
  }

  return output;
}

async function fetchWithValidatedRedirects(
  initialUrl: URL,
  method: "GET" | "POST",
  bodyBuffer: ArrayBuffer | null,
  contentType: string | null,
  sessionId: string,
  region: string,
  signal: AbortSignal
): Promise<{ response: Response; finalUrl: URL }> {
  let currentUrl = initialUrl;
  let currentMethod: "GET" | "POST" = method;
  let currentBody = bodyBuffer;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (isBlockedHostname(currentUrl.hostname)) {
      throw new Error("Blocked redirect target hostname.");
    }

    const headers = new Headers({
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      Accept:
        "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
      "X-Session-Region-Hint": region,
    });

    if (currentMethod === "POST" && contentType) {
      headers.set("Content-Type", contentType);
    }

    const cookieHeader = getCookieHeader(sessionId, currentUrl);
    if (cookieHeader) {
      headers.set("Cookie", cookieHeader);
    }

    const res = await fetch(currentUrl.toString(), {
      method: currentMethod,
      body: currentMethod === "POST" && currentBody ? currentBody : undefined,
      redirect: "manual",
      signal,
      headers,
    });

    const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
    const setCookies = typeof getSetCookie === "function" ? getSetCookie.call(res.headers) : [];
    if (setCookies.length > 0) {
      storeSetCookies(sessionId, setCookies, currentUrl);
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) {
        return { response: res, finalUrl: currentUrl };
      }
      const nextUrl = new URL(location, currentUrl);
      if (nextUrl.protocol !== "http:" && nextUrl.protocol !== "https:") {
        throw new Error("Unsupported redirect protocol.");
      }
      if (isBlockedHostname(nextUrl.hostname)) {
        throw new Error("Redirect pointed to a restricted host.");
      }
      if (res.status === 303 || (res.status !== 307 && res.status !== 308 && currentMethod === "POST")) {
        currentMethod = "GET";
        currentBody = null;
      }
      currentUrl = nextUrl;
      continue;
    }

    return { response: res, finalUrl: currentUrl };
  }

  throw new Error("Too many redirects.");
}

async function handleProxyRequest(request: NextRequest, method: "GET" | "POST") {
  const rawUrl = request.nextUrl.searchParams.get("url") ?? "";
  const rawSession = request.nextUrl.searchParams.get("session") ?? "default";
  const sessionId = rawSession.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "default";
  const region = (request.nextUrl.searchParams.get("region") ?? "Auto").slice(0, 16);

  const targetUrl = normalizeTargetUrl(rawUrl);
  if (!targetUrl) {
    return NextResponse.json(
      { error: "Invalid or blocked target URL. Only public http/https URLs are allowed." },
      { status: 400 }
    );
  }

  let bodyBuffer: ArrayBuffer | null = null;
  let incomingContentType: string | null = null;

  if (method === "POST") {
    incomingContentType = request.headers.get("content-type");
    const rawBody = await request.arrayBuffer();
    if (rawBody.byteLength > 1024 * 1024) {
      return NextResponse.json({ error: "POST payload exceeds 1 MB limit." }, { status: 413 });
    }
    bodyBuffer = rawBody;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const { response: upstream, finalUrl } = await fetchWithValidatedRedirects(
      targetUrl,
      method,
      bodyBuffer,
      incomingContentType,
      sessionId,
      region,
      controller.signal
    );

    const declaredLength = Number(upstream.headers.get("content-length") || "0");
    if (declaredLength > MAX_BYTES) {
      return NextResponse.json(
        { error: "Upstream response exceeds the 6 MB proxy limit." },
        { status: 413 }
      );
    }

    const arrayBuffer = await upstream.arrayBuffer();
    if (arrayBuffer.byteLength > MAX_BYTES) {
      return NextResponse.json(
        { error: "Upstream response exceeded the 6 MB proxy limit." },
        { status: 413 }
      );
    }

    const upstreamType = upstream.headers.get("content-type") || "application/octet-stream";
    const lowerType = upstreamType.toLowerCase();

    const headers = new Headers();
    headers.set("Content-Type", upstreamType);
    headers.set("Cache-Control", "no-store");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("X-Proxied-Url", finalUrl.toString());

    if (lowerType.includes("text/html")) {
      const html = new TextDecoder("utf-8", { fatal: false }).decode(arrayBuffer);
      return new NextResponse(rewriteHtml(html, finalUrl, sessionId), {
        status: upstream.status,
        headers,
      });
    }

    if (lowerType.includes("text/css")) {
      const css = new TextDecoder("utf-8", { fatal: false }).decode(arrayBuffer);
      return new NextResponse(rewriteCssUrls(css, finalUrl, sessionId), {
        status: upstream.status,
        headers,
      });
    }

    return new NextResponse(arrayBuffer, {
      status: upstream.status,
      headers,
    });
  } catch (err) {
    const message =
      err instanceof Error && err.name === "AbortError"
        ? "Timed out waiting for the target site."
        : err instanceof Error
          ? err.message
          : "Proxy request failed.";
    return NextResponse.json({ error: message }, { status: 502 });
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(request: NextRequest) {
  return handleProxyRequest(request, "GET");
}

export async function POST(request: NextRequest) {
  return handleProxyRequest(request, "POST");
}