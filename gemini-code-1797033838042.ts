"use client";

import React, { useEffect, useMemo, useState } from "react";

type RegionOption = "Auto" | "US" | "EU" | "Asia";

function createSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  }
  return Math.random().toString(36).slice(2, 14);
}

function normalizeInputUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return "https://example.com";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export default function BrowserShellPage() {
  const [sessionId, setSessionId] = useState<string>("session01");
  const [region, setRegion] = useState<RegionOption>("Auto");
  const [inputUrl, setInputUrl] = useState<string>("https://example.com");
  const [history, setHistory] = useState<string[]>(["https://example.com"]);
  const [historyIndex, setHistoryIndex] = useState<number>(0);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [showDiagnostics, setShowDiagnostics] = useState<boolean>(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const rawSession = (params.get("s") || createSessionId()).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32);
    const initialSession = rawSession || createSessionId();
    setSessionId(initialSession);

    const initialUrl = params.get("u");
    if (initialUrl) {
      const normalized = normalizeInputUrl(initialUrl);
      setInputUrl(normalized);
      setHistory([normalized]);
      setHistoryIndex(0);
    }
  }, []);

  const activeUrl = history[historyIndex] ?? "https://example.com";

  const proxySrc = useMemo(() => {
    const params = new URLSearchParams({
      url: activeUrl,
      session: sessionId,
      region,
      r: String(reloadNonce),
    });
    return `/api/proxy?${params.toString()}`;
  }, [activeUrl, sessionId, region, reloadNonce]);

  function navigateTo(raw: string) {
    const normalized = normalizeInputUrl(raw);
    const nextHistory = [...history.slice(0, historyIndex + 1), normalized];
    setHistory(nextHistory);
    setHistoryIndex(nextHistory.length - 1);
    setInputUrl(normalized);
    setShowDiagnostics(false);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    navigateTo(inputUrl);
  }

  function handleBack() {
    if (historyIndex > 0) {
      const nextIdx = historyIndex - 1;
      setHistoryIndex(nextIdx);
      setInputUrl(history[nextIdx]);
      setShowDiagnostics(false);
    }
  }

  function handleForward() {
    if (historyIndex < history.length - 1) {
      const nextIdx = historyIndex + 1;
      setHistoryIndex(nextIdx);
      setInputUrl(history[nextIdx]);
      setShowDiagnostics(false);
    }
  }

  function handleNewSession() {
    const freshId = createSessionId();
    setSessionId(freshId);
    setHistory([activeUrl]);
    setHistoryIndex(0);
    setReloadNonce((n) => n + 1);
    setShowDiagnostics(false);
  }

  async function handleCopyShareLink() {
    const shareUrl = `${window.location.origin}?u=${encodeURIComponent(activeUrl)}&s=${encodeURIComponent(sessionId)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setCopiedLink(false);
    }
  }

  return (
    <div className="flex h-screen flex-col bg-zinc-950 text-zinc-100">
      <header className="flex flex-wrap items-center gap-2 border-b border-zinc-800 bg-zinc-900 px-3 py-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleBack}
            disabled={historyIndex <= 0}
            className="rounded bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Back
          </button>
          <button
            type="button"
            onClick={handleForward}
            disabled={historyIndex >= history.length - 1}
            className="rounded bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Forward
          </button>
          <button
            type="button"
            onClick={() => {
              setReloadNonce((n) => n + 1);
              setShowDiagnostics(false);
            }}
            className="rounded bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
          >
            Reload
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-w-[220px] flex-1 items-center gap-2">
          <input
            type="text"
            value={inputUrl}
            onChange={(e) => setInputUrl(e.target.value)}
            aria-label="Target URL"
            placeholder="Enter URL (e.g. example.com)"
            className="w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm text-zinc-100 placeholder-zinc-500 focus:border-sky-500 focus:outline-none"
          />
          <button
            type="submit"
            className="rounded bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
          >
            Go
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Session Region"
            value={region}
            onChange={(e) => setRegion(e.target.value as RegionOption)}
            className="rounded border border-zinc-700 bg-zinc-800 px-2 py-1.5 text-xs text-zinc-200"
          >
            <option value="Auto">Region: Auto</option>
            <option value="US">Region: US</option>
            <option value="EU">Region: EU</option>
            <option value="Asia">Region: Asia</option>
          </select>

          <button
            type="button"
            onClick={handleNewSession}
            className="rounded bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-amber-300 hover:bg-zinc-700"
          >
            New Session ({sessionId})
          </button>

          <button
            type="button"
            onClick={handleCopyShareLink}
            className="rounded bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
          >
            {copiedLink ? "Copied Link" : "Share Link"}
          </button>

          <button
            type="button"
            onClick={() => setShowDiagnostics((v) => !v)}
            className="rounded bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-300 hover:bg-zinc-700"
          >
            {showDiagnostics ? "Hide Help" : "Frame Help"}
          </button>
        </div>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 bg-zinc-900/60 px-3 py-1 text-[11px] text-zinc-400">
        <span>
          Target: <strong className="font-mono text-zinc-200">{activeUrl}</strong> · Session:{" "}
          <strong className="font-mono text-zinc-200">{sessionId}</strong>
        </span>
        <span>SSRF guards active · HTTP proxy mode (no remote Chromium VM)</span>
      </div>

      {showDiagnostics && (
        <div className="border-b border-amber-500/30 bg-amber-950/30 px-4 py-2.5 text-xs text-amber-100">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <strong>Page blank or blocked?</strong> Heavy SPAs, strict CSP scripts, WebSockets,
              or anti-bot challenges can fail inside a stateless HTTP proxy iframe.
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="rounded bg-amber-500/20 px-2.5 py-1 font-medium text-amber-200 hover:bg-amber-500/30"
              >
                Retry
              </button>
              <a
                href={activeUrl}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="rounded bg-zinc-800 px-2.5 py-1 font-medium text-zinc-100 hover:bg-zinc-700"
              >
                Open Direct
              </a>
            </div>
          </div>
        </div>
      )}

      <main className="relative flex-1 bg-white">
        <iframe
          key={`${sessionId}-${activeUrl}-${reloadNonce}`}
          src={proxySrc}
          title="Proxied Browser Viewport"
          sandbox="allow-scripts allow-forms allow-same-origin allow-popups"
          className="h-full w-full border-0"
        />
      </main>
    </div>
  );
}