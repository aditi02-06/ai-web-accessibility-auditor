
"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from "firebase/auth";
import { auth } from "./lib/firebase";

type ContrastFinding = {
  selector: string; text: string; foreground: string; background: string;
  ratio: number; requiredRatio: number; criterion: string;
  suggestedForeground?: string; suggestedRatio?: number;
};

type Violation = {
  id: string;
  impact?: string | null;
  description: string;
  help: string;
  helpUrl: string;
  tags?: string[];
  nodes: {
    html: string;
    failureSummary?: string;
    target?: string[];
  }[];
};

type ScanSnapshot = {
  url: string;
  violations: Violation[];
  score: number;
  total: number;
};

type ScanComparison = {
  beforeScore: number;
  afterScore: number;
  beforeTotal: number;
  afterTotal: number;
  fixed: number;
  remaining: number;
  newlyDetected: number;
};

const calculateScore = (items: Violation[], contrastItems: ContrastFinding[] = []) => {
  const penalties: Record<string, number> = {
    critical: 10,
    serious: 7,
    moderate: 4,
    minor: 2,
  };

  const totalPenalty = items.reduce(
    (sum, item) => sum + (penalties[item.impact || "minor"] || 2) * Math.max(1, item.nodes?.length || 0),
    0
  );

  return Math.max(0, 100 - totalPenalty - contrastItems.length * 7);
};

const getImpactStyle = (impact?: string | null) => {
  switch (impact) {
    case "critical":
      return "bg-[#6F1D36] text-white";
    case "serious":
      return "bg-[#A64B55] text-white";
    case "moderate":
      return "bg-[#F3D9BD] text-[#633E2C]";
    default:
      return "bg-[#EFE7DD] text-[#756A67]";
  }
};

const getScoreStatus = (score: number) => {
  if (score >= 90) return "Excellent";
  if (score >= 75) return "Good";
  if (score >= 50) return "Needs Improvement";
  return "Poor";
};

const getScoreColor = (score: number) => {
  if (score >= 90) return "text-green-700";
  if (score >= 75) return "text-[#6F1D36]";
  if (score >= 50) return "text-orange-700";
  return "text-red-700";
};

const getAiSections = (content: string) => {
  return content
    .split(/(?=^#{1,6}\s|^Issue\s+\d+)/im)
    .map((section) => section.trim())
    .filter(Boolean);
};

const getSectionText = (section: string, heading: string) => {
  const escapedHeading = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const regex = new RegExp(
    `(?:^|\\n)\\s*(?:\\*\\*)?${escapedHeading}(?:\\*\\*)?\\s*:?\\s*([\\s\\S]*?)(?=\\n\\s*(?:\\*\\*)?(?:Problem|Why It Matters|Suggestion|Fix|Code)(?:\\*\\*)?\\s*:|$)`,
    "i"
  );

  return section.match(regex)?.[1]?.trim() || "";
};

export default function Home() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "signup">("signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authMessage, setAuthMessage] = useState("");
  const [url, setUrl] = useState("");
  const [isScanning, setIsScanning] = useState(false);
  const [message, setMessage] = useState("");
  const [violations, setViolations] = useState<Violation[]>([]);
  const [aiExplanation, setAiExplanation] = useState("");
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const [baseline, setBaseline] = useState<ScanSnapshot | null>(null);
  const [comparison, setComparison] = useState<ScanComparison | null>(null);
  const [contrastFindings, setContrastFindings] = useState<ContrastFinding[]>([]);
  const [scanDetails, setScanDetails] = useState<{ title: string; scannedAt: string; pagesScanned: number; incompleteChecks: number; contrastLimitations: number } | null>(null);

  useEffect(() => onAuthStateChanged(auth, (currentUser) => {
    setUser(currentUser);
    setAuthReady(true);
  }), []);

  const handleAuth = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAuthBusy(true);
    setAuthMessage("");
    try {
      if (authMode === "signup") {
        await createUserWithEmailAndPassword(auth, email.trim(), password);
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
      setPassword("");
    } catch (error) {
      const code = (error as { code?: string }).code;
      const messages: Record<string, string> = {
        "auth/email-already-in-use": "An account already exists for this email. Try logging in.",
        "auth/invalid-email": "Enter a valid email address.",
        "auth/weak-password": "Choose a password with at least 6 characters.",
        "auth/invalid-credential": "Email or password is incorrect.",
        "auth/network-request-failed": "Could not reach Firebase. Check your connection and try again.",
        "auth/operation-not-allowed": "Enable Email/Password sign-in in Firebase Console first.",
      };
      setAuthMessage(messages[code || ""] || "Could not authenticate. Please try again.");
    } finally {
      setAuthBusy(false);
    }
  };

  const score = calculateScore(violations, contrastFindings);

  const counts = {
    critical: violations.filter((v) => v.impact === "critical").length,
    serious: violations.filter((v) => v.impact === "serious").length,
    moderate: violations.filter((v) => v.impact === "moderate").length,
    minor: violations.filter((v) => v.impact === "minor").length,
  };

  const handleScan = async (isRescan = false) => {
    const targetUrl = isRescan ? baseline?.url : url.trim();

    if (!targetUrl) {
      setMessage("Please enter a website URL first.");
      return;
    }

    setIsScanning(true);
    setMessage("");
    setCopiedIndex(null);

    if (!isRescan) {
      setViolations([]);
      setAiExplanation("");
      setBaseline(null);
      setComparison(null);
      setContrastFindings([]);
      setScanDetails(null);
    }

    try {
      const idToken = await user?.getIdToken();
      if (!idToken) {
        setMessage("Please log in again before starting a scan.");
        return;
      }
      const response = await fetch("/api/scan", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ url: targetUrl }),
        signal: AbortSignal.timeout(60_000),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        setMessage(data.error || "Something went wrong while scanning.");
        return;
      }

      const newViolations: Violation[] = data.violations || [];
      const newContrastFindings: ContrastFinding[] = data.contrastFindings || [];
      const newScore = calculateScore(newViolations, newContrastFindings);

      setViolations(newViolations);
      setAiExplanation(data.aiExplanation || "");
      setContrastFindings(newContrastFindings);
      setScanDetails({ title: data.title || new URL(data.url || targetUrl).hostname, scannedAt: data.scannedAt || new Date().toISOString(), pagesScanned: data.pagesScanned || 1, incompleteChecks: data.incompleteChecks || 0, contrastLimitations: data.contrastLimitations || 0 });

      if (!isRescan) {
        setBaseline({
          url: data.url || targetUrl,
          violations: newViolations,
          score: newScore,
          total: newViolations.length,
        });

        setMessage("Website scan completed successfully.");
      } else if (baseline) {
        const beforeIds = new Set(
          baseline.violations.map((item) => item.id)
        );

        const afterIds = new Set(
          newViolations.map((item) => item.id)
        );

        const fixed = [...beforeIds].filter(
          (id) => !afterIds.has(id)
        ).length;

        const newlyDetected = [...afterIds].filter(
          (id) => !beforeIds.has(id)
        ).length;

        setComparison({
          beforeScore: baseline.score,
          afterScore: newScore,
          beforeTotal: baseline.total,
          afterTotal: newViolations.length,
          fixed,
          remaining: [...beforeIds].filter((id) => afterIds.has(id)).length,
          newlyDetected,
        });

        setMessage("Website re-scan completed successfully.");
      }
    } catch (error) {
      const timedOut = error instanceof DOMException && error.name === "TimeoutError";
      setMessage(timedOut
        ? "The scan took over 60 seconds and was stopped. Try again or scan a simpler page."
        : "Unable to scan this website. Please try again.");
    } finally {
      setIsScanning(false);
    }
  };

  const copyCode = async (code: string, index: number) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedIndex(index);
      setTimeout(() => setCopiedIndex(null), 2000);
    } catch {
      setMessage("Unable to copy code. Please copy it manually.");
    }
  };

  return (
    <main className="min-h-screen bg-[#F8F3EA] text-[#35272A]">
      {/* Navigation */}
      <nav className="sticky top-0 z-50 border-b border-[#E8DCD2] bg-[#FFFCF7]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <Link href="/" className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#6F1D36] text-xl font-bold text-white shadow-md">
              A
            </div>
            <span className="text-2xl font-extrabold tracking-tight text-[#6F1D36]">
              AccessAI
            </span>
          </Link>

          {user ? (
            <div className="flex items-center gap-3">
              <span className="hidden max-w-56 truncate text-sm text-[#756A67] sm:inline">{user.email}</span>
              <button type="button" onClick={() => void signOut(auth)} className="rounded-xl border border-[#6F1D36] px-4 py-2 text-sm font-bold text-[#6F1D36] hover:bg-[#F0E2E4]">Log out</button>
            </div>
          ) : <span className="hidden rounded-full border border-[#E8DCD2] bg-[#F8F3EA] px-4 py-2 text-sm font-medium text-[#756A67] sm:inline-block">Web Accessibility Auditor</span>}
        </div>
      </nav>

      {/* Hero Section */}
      <section className="relative overflow-hidden px-6 pb-20 pt-20 text-center sm:pt-28">
        <div className="pointer-events-none absolute -left-24 top-10 h-64 w-64 rounded-full bg-[#EEDCE0] opacity-60 blur-3xl" />
        <div className="pointer-events-none absolute -right-24 top-32 h-64 w-64 rounded-full bg-[#EEDFCB] opacity-60 blur-3xl" />

        <div className="relative mx-auto max-w-4xl">
          <span className="inline-flex items-center gap-2 rounded-full border border-[#E8DCD2] bg-[#FFFCF7] px-5 py-2 text-sm font-semibold text-[#6F1D36] shadow-sm">
            <span className="h-2 w-2 rounded-full bg-[#8C4056]" />
            AI-Powered Accessibility Testing
          </span>

          <h1 className="mt-8 text-4xl font-extrabold leading-tight tracking-tight text-[#4A1728] sm:text-5xl md:text-6xl">
            Make Your Website
            <span className="mt-2 block text-[#8C4056]">
              More Accessible.
            </span>
          </h1>

          <p className="mx-auto mt-6 max-w-2xl text-base leading-8 text-[#756A67] sm:text-lg">
            Scan your website for accessibility issues and get simple,
            actionable recommendations to make your website better for
            everyone.
          </p>

          {!authReady ? (
            <p className="mx-auto mt-10 max-w-2xl rounded-2xl border border-[#E8DCD2] bg-[#FFFCF7] p-6 text-sm text-[#756A67]">Loading your account…</p>
          ) : !user ? (
            <form onSubmit={handleAuth} className="mx-auto mt-10 max-w-md rounded-2xl border border-[#E8DCD2] bg-[#FFFCF7] p-6 text-left shadow-xl shadow-[#6F1D36]/10 sm:p-8">
              <div className="mb-6 flex rounded-xl bg-[#F8F3EA] p-1">
                <button type="button" onClick={() => { setAuthMode("signup"); setAuthMessage(""); }} className={`flex-1 rounded-lg px-4 py-2.5 text-sm font-bold ${authMode === "signup" ? "bg-white text-[#6F1D36] shadow-sm" : "text-[#756A67]"}`}>Sign up</button>
                <button type="button" onClick={() => { setAuthMode("login"); setAuthMessage(""); }} className={`flex-1 rounded-lg px-4 py-2.5 text-sm font-bold ${authMode === "login" ? "bg-white text-[#6F1D36] shadow-sm" : "text-[#756A67]"}`}>Log in</button>
              </div>
              <h2 className="text-2xl font-extrabold text-[#4A1728]">{authMode === "signup" ? "Create your account" : "Welcome back"}</h2>
              <p className="mt-2 text-sm text-[#756A67]">Use your email and password to access the website scanner.</p>
              <label htmlFor="auth-email" className="mt-6 block text-sm font-semibold text-[#4A1728]">Email</label>
              <input id="auth-email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} className="mt-2 w-full rounded-xl border border-[#E8DCD2] bg-white px-4 py-3 text-[#35272A] outline-none focus:ring-2 focus:ring-[#8C4056]" />
              <label htmlFor="auth-password" className="mt-4 block text-sm font-semibold text-[#4A1728]">Password</label>
              <input id="auth-password" type="password" autoComplete={authMode === "signup" ? "new-password" : "current-password"} minLength={6} required value={password} onChange={(event) => setPassword(event.target.value)} className="mt-2 w-full rounded-xl border border-[#E8DCD2] bg-white px-4 py-3 text-[#35272A] outline-none focus:ring-2 focus:ring-[#8C4056]" />
              {authMessage && <p role="alert" className="mt-4 rounded-lg bg-[#F0E2E4] px-3 py-2 text-sm text-[#6F1D36]">{authMessage}</p>}
              <button type="submit" disabled={authBusy} className="mt-6 w-full rounded-xl bg-[#6F1D36] px-6 py-3.5 font-bold text-white transition hover:bg-[#541629] disabled:cursor-wait disabled:opacity-60">{authBusy ? "Please wait…" : authMode === "signup" ? "Create account" : "Log in"}</button>
            </form>
          ) : <>
          {/* Website Scanner */}
          <div className="mx-auto mt-10 max-w-2xl rounded-2xl border border-[#E8DCD2] bg-[#FFFCF7] p-3 shadow-xl shadow-[#6F1D36]/10 sm:flex sm:items-center">
            <label htmlFor="website-url" className="sr-only">
              Website URL
            </label>

            <input
              id="website-url"
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !isScanning) handleScan();
              }}
              placeholder="https://example.com"
              className="min-w-0 flex-1 rounded-xl bg-transparent px-4 py-4 text-[#35272A] outline-none placeholder:text-[#A99C96] focus:ring-2 focus:ring-[#E8DCD2]"
            />

            <button
              onClick={() => handleScan()}
              disabled={isScanning}
              className="mt-2 w-full rounded-xl bg-[#6F1D36] px-7 py-4 font-semibold text-white shadow-md shadow-[#6F1D36]/20 transition duration-200 hover:-translate-y-0.5 hover:bg-[#541629] disabled:cursor-not-allowed disabled:opacity-60 sm:mt-0 sm:w-auto"
            >
              {isScanning ? "Scanning..." : "Scan Website"}
            </button>
          </div>

          {baseline && (
            <button
              onClick={() => handleScan(true)}
              disabled={isScanning}
              className="mt-5 rounded-xl border-2 border-[#6F1D36] bg-[#FFFCF7] px-7 py-3 font-semibold text-[#6F1D36] transition hover:bg-[#F0E2E4] disabled:opacity-50"
            >
              {isScanning ? "Scanning..." : "â†» Re-scan Website"}
            </button>
          )}

          {baseline && (
            <p className="mt-3 break-all text-sm text-[#756A67]">
              Baseline website: {baseline.url}
            </p>
          )}

          {message && (
            <p
              role="status"
              className="mx-auto mt-6 max-w-2xl rounded-xl border border-[#E8DCD2] bg-[#FFFCF7] px-5 py-3 text-sm font-medium text-[#6F1D36]"
            >
              {message}
            </p>
          )}
          </>}
        </div>
      </section>

      {/* Loading */}
      {isScanning && (
        <div className="mx-auto mb-12 max-w-2xl px-6">
          <div className="rounded-2xl border border-[#E8DCD2] bg-[#FFFCF7] p-8 text-center shadow-sm">
            <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-[#E8DCD2] border-t-[#6F1D36]" />
            <p className="mt-5 font-bold text-[#6F1D36]">
              Analyzing your website...
            </p>
            <p className="mt-2 text-sm text-[#756A67]">
              AccessAI is checking your website for accessibility issues.
            </p>
          </div>
        </div>
      )}

      {/* Scan Results */}
      {baseline && !isScanning && (
        <section className="mx-auto max-w-7xl space-y-10 px-6 pb-24">
          {/* Comparison */}
          {comparison && (
            <div className="rounded-3xl border border-[#E8DCD2] bg-[#FFFCF7] p-7 shadow-sm sm:p-9">
              <span className="text-sm font-bold uppercase tracking-wider text-[#8C4056]">
                Progress Report
              </span>

              <h2 className="mt-2 text-2xl font-extrabold text-[#4A1728] sm:text-3xl">
                Before vs After Comparison
              </h2>

              <p className="mt-3 text-sm text-[#756A67]">
                Compare the results of your first scan with your latest scan.
              </p>

              <div className="mt-7 grid gap-5 sm:grid-cols-2">
                <div className="rounded-2xl border border-[#E8DCD2] bg-[#F8F3EA] p-6">
                  <p className="font-semibold text-[#756A67]">
                    Before Re-scan
                  </p>
                  <p className="mt-3 text-4xl font-extrabold text-[#6F1D36]">
                    {comparison.beforeScore}/100
                  </p>
                  <p className="mt-2 text-sm text-[#756A67]">
                    {comparison.beforeTotal} accessibility rules
                  </p>
                </div>

                <div className="rounded-2xl border border-[#E8DCD2] bg-[#F0E2E4] p-6">
                  <p className="font-semibold text-[#756A67]">
                    After Re-scan
                  </p>
                  <p className="mt-3 text-4xl font-extrabold text-[#6F1D36]">
                    {comparison.afterScore}/100
                  </p>
                  <p className="mt-2 text-sm text-[#756A67]">
                    {comparison.afterTotal} accessibility rules
                  </p>
                </div>
              </div>

              <div className="mt-6 grid gap-4 sm:grid-cols-3">
                {[
                  { label: "Rules Fixed", value: comparison.fixed },
                  { label: "Rules Remaining", value: comparison.remaining },
                  { label: "New Rules Found", value: comparison.newlyDetected },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-2xl border border-[#E8DCD2] bg-[#FFFCF7] p-5"
                  >
                    <p className="text-sm text-[#756A67]">{item.label}</p>
                    <p className="mt-2 text-3xl font-extrabold text-[#6F1D36]">
                      {item.value}
                    </p>
                  </div>
                ))}
              </div>

              <p className="mt-6 text-sm text-[#756A67]">
                Score change:{" "}
                <strong className="text-[#6F1D36]">
                  {comparison.afterScore - comparison.beforeScore > 0 ? "+" : ""}
                  {comparison.afterScore - comparison.beforeScore} points
                </strong>
              </p>

              <p className="mt-2 text-xs leading-6 text-[#8A7D77]">
                Note: This comparison checks axe-core rule IDs. It does not
                compare individual affected HTML elements.
              </p>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#E8DCD2] bg-[#FFFCF7] p-5">
            <div className="min-w-0">
              <p className="truncate font-bold text-[#4A1728]">{scanDetails?.title || baseline.url}</p>
              <p className="mt-1 text-sm text-[#756A67]">Scanned {scanDetails ? new Date(scanDetails.scannedAt).toLocaleString() : "recently"} | {scanDetails?.pagesScanned || 1} page</p>
            </div>
            <button type="button" onClick={() => {
              const report = { product: "AccessAI", url: baseline.url, ...scanDetails, score, scoreMethod: "100 minus severity-weighted axe findings (critical 10, serious 7, moderate 4, minor 2 per affected element) and 7 per text contrast failure; capped at zero", violations, contrastFindings, aiExplanation, limitations: ["Automated checks do not establish WCAG conformance.", "Only the submitted page was scanned.", "Keyboard and assistive technology checks still require manual review."] };
              const file = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
              const link = document.createElement("a");
              const fileUrl = URL.createObjectURL(file);
              link.href = fileUrl;
              link.download = `accessai-report-${new URL(baseline.url).hostname}.json`;
              link.click();
              window.setTimeout(() => URL.revokeObjectURL(fileUrl), 1000);
            }} className="rounded-xl border border-[#6F1D36] px-4 py-2.5 text-sm font-bold text-[#6F1D36] transition hover:bg-[#F0E2E4]">Download JSON report</button>
          </div>
          {/* Accessibility Score */}
          <div className="rounded-3xl border border-[#E8DCD2] bg-[#FFFCF7] p-7 shadow-sm sm:p-9">
            <span className="text-sm font-bold uppercase tracking-wider text-[#8C4056]">
              Scan Overview
            </span>

            <h2 className="mt-2 text-2xl font-extrabold text-[#4A1728] sm:text-3xl">
              Accessibility Report
            </h2>

            <div className="mt-8 grid gap-10 md:grid-cols-2">
              <div>
                <p className="text-sm font-semibold text-[#756A67]">
                  Accessibility Score
                </p>

                <div className="mt-3 flex items-end gap-3">
                  <span className={`text-6xl font-extrabold ${getScoreColor(score)}`}>
                    {score}
                  </span>
                  <span className="pb-2 text-lg text-[#A99C96]">/100</span>
                </div>

                <p className={`mt-2 font-bold ${getScoreColor(score)}`}>
                  {getScoreStatus(score)}
                </p>

                {scanDetails && scanDetails.incompleteChecks > 0 && <p className="mt-2 text-xs text-[#756A67]">{scanDetails.incompleteChecks} automated checks need manual review.</p>}
                <div className="mt-6 h-3 overflow-hidden rounded-full bg-[#EFE7DD]">
                  <div
                    className="h-full rounded-full bg-[#6F1D36] transition-all duration-700"
                    style={{ width: `${score}%` }}
                  />
                </div>

                <p className="mt-3 text-xs leading-6 text-[#8A7D77]">
                  Score method: 100 minus severity-weighted axe findings and 7 points per text contrast failure, capped at 0. This indicative score is not WCAG certification.
                </p>
              </div>

              <div>
                <p className="mb-4 text-sm font-semibold text-[#756A67]">
                  Issues by Severity
                </p>

                <div className="grid grid-cols-2 gap-3">
                  {[
                    { label: "Critical", value: counts.critical },
                    { label: "Serious", value: counts.serious },
                    { label: "Moderate", value: counts.moderate },
                    { label: "Minor", value: counts.minor },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="rounded-2xl border border-[#E8DCD2] bg-[#F8F3EA] p-5"
                    >
                      <p className="text-sm text-[#756A67]">{item.label}</p>
                      <p className="mt-2 text-3xl font-extrabold text-[#4A1728]">
                        {item.value}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
          <section aria-labelledby="contrast-heading" className="rounded-3xl border border-[#E8DCD2] bg-[#FFFCF7] p-7 shadow-sm sm:p-9">
            <span className="text-sm font-bold uppercase tracking-wider text-[#8C4056]">Text contrast</span>
            <h2 id="contrast-heading" className="mt-2 text-2xl font-extrabold text-[#4A1728] sm:text-3xl">Colour contrast analysis</h2>
            <p className="mt-2 text-sm leading-6 text-[#756A67]">Visible text is compared with its resolved solid background using WCAG relative luminance. Normal text requires 4.5:1; large text requires 3:1. Background images, gradients, and translucent effects are reported as limitations instead of guessed.</p>
            {contrastFindings.length === 0 ? <p className="mt-5 rounded-xl bg-[#F8F3EA] p-4 text-sm text-[#4A1728]">No text contrast failures were identified in the elements AccessAI could evaluate.</p> : <div className="mt-6 space-y-4">{contrastFindings.map((finding, index) => <article key={`${finding.selector}-${index}`} className="rounded-2xl border border-[#E8DCD2] bg-[#F8F3EA] p-5">
              <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-bold text-[#4A1728]">Insufficient text contrast</h3><p className="mt-1 text-xs text-[#756A67]">{finding.selector}</p></div><span className="rounded-full bg-[#6F1D36] px-3 py-1 text-xs font-bold text-white">{finding.ratio}:1 / {finding.requiredRatio}:1 required</span></div>
              <p className="mt-3 break-words text-sm text-[#4A1728]">&quot;{finding.text || "Text element"}&quot;</p><p className="mt-3 text-xs text-[#756A67]">{finding.criterion} | {finding.requiredRatio === 3 ? "Large text" : "Normal text"}</p>
              <div className="mt-4 grid gap-3 sm:grid-cols-2"><div className="rounded-xl border border-[#E8DCD2] bg-white p-3"><span className="text-xs text-[#756A67]">Current | {finding.ratio}:1</span><div className="mt-2 flex items-center gap-2"><span className="h-7 w-7 rounded-md border" style={{ backgroundColor: finding.foreground }} /><code>{finding.foreground}</code><span>on</span><span className="h-7 w-7 rounded-md border" style={{ backgroundColor: finding.background }} /><code>{finding.background}</code></div><div className="mt-3 rounded-lg p-3 text-sm" style={{ color: finding.foreground, backgroundColor: finding.background }}>Text preview</div></div>
              {finding.suggestedForeground ? <div className="rounded-xl border border-[#E8DCD2] bg-white p-3"><span className="text-xs text-[#756A67]">Suggested | {finding.suggestedRatio}:1</span><div className="mt-2 flex items-center gap-2"><span className="h-7 w-7 rounded-md border" style={{ backgroundColor: finding.suggestedForeground }} /><code>{finding.suggestedForeground}</code><span>on</span><span className="h-7 w-7 rounded-md border" style={{ backgroundColor: finding.background }} /><code>{finding.background}</code></div><div className="mt-3 rounded-lg p-3 text-sm" style={{ color: finding.suggestedForeground, backgroundColor: finding.background }}>Text preview</div></div> : <p className="self-center text-sm text-[#756A67]">No safe foreground adjustment could be calculated.</p>}</div>
            </article>)}</div>}
            {(scanDetails?.contrastLimitations || 0) > 0 && <p className="mt-4 text-xs text-[#756A67]">{scanDetails?.contrastLimitations} elements were omitted because of the scan cap or unsupported backgrounds and transparency.</p>}
          </section>
          {/* AI Analysis */}
          {aiExplanation && (
            <div className="rounded-3xl border border-[#E8DCD2] bg-[#FFFCF7] p-7 shadow-sm sm:p-9">
              <span className="text-sm font-bold uppercase tracking-wider text-[#8C4056]">
                AI Assistant
              </span>

              <h2 className="mt-2 text-2xl font-extrabold text-[#4A1728] sm:text-3xl">
                AI Analysis & Recommendations
              </h2>

              <p className="mt-3 text-sm text-[#756A67]">
                Understand accessibility problems and learn how to fix them.
              </p>

              <div className="mt-7 space-y-5">
                {getAiSections(aiExplanation).map((section, index) => {
                  const problem = getSectionText(section, "Problem");
                  const why = getSectionText(section, "Why It Matters");
                  const suggestion =
                    getSectionText(section, "Suggestion") ||
                    getSectionText(section, "Fix");

                  const codeMatch = section.match(
                    /```(?:\w+)?\s*([\s\S]*?)```/
                  );

                  const code = codeMatch?.[1]?.trim() || "";

                  const cleanText = section
                    .replace(/```[\s\S]*?```/g, "")
                    .replace(/^#{1,6}\s*/gm, "")
                    .trim();

                  const heading =
                    section.match(/^#{1,6}\s*(.*)/m)?.[1] ||
                    `Recommendation ${index + 1}`;

                  return (
                    <div
                      key={index}
                      className="rounded-2xl border border-[#E8DCD2] bg-[#F8F3EA] p-6"
                    >
                      <h3 className="text-lg font-bold text-[#6F1D36]">
                        {heading}
                      </h3>

                      {problem && (
                        <div className="mt-4">
                          <p className="font-bold text-[#4A1728]">Problem</p>
                          <p className="mt-1 whitespace-pre-wrap text-sm leading-7 text-[#756A67]">
                            {problem}
                          </p>
                        </div>
                      )}

                      {why && (
                        <div className="mt-4">
                          <p className="font-bold text-[#4A1728]">
                            Why It Matters
                          </p>
                          <p className="mt-1 whitespace-pre-wrap text-sm leading-7 text-[#756A67]">
                            {why}
                          </p>
                        </div>
                      )}

                      {suggestion && (
                        <div className="mt-4">
                          <p className="font-bold text-[#4A1728]">
                            Suggested Fix
                          </p>
                          <p className="mt-1 whitespace-pre-wrap text-sm leading-7 text-[#756A67]">
                            {suggestion}
                          </p>
                        </div>
                      )}

                      {!problem && !why && !suggestion && (
                        <p className="mt-3 whitespace-pre-wrap text-sm leading-7 text-[#756A67]">
                          {cleanText}
                        </p>
                      )}

                      {code && (
                        <div className="mt-5 overflow-hidden rounded-xl bg-[#35272A]">
                          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
                            <span className="text-xs font-semibold text-[#F8F3EA]">
                              Suggested Code
                            </span>

                            <button
                              onClick={() => copyCode(code, index)}
                              className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/20"
                            >
                              {copiedIndex === index ? "Copied!" : "Copy Code"}
                            </button>
                          </div>

                          <pre className="overflow-x-auto p-4 text-sm leading-6 text-[#F8F3EA]">
                            <code>{code}</code>
                          </pre>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Accessibility Issues */}
          <div>
            <div className="mb-6">
              <span className="text-sm font-bold uppercase tracking-wider text-[#8C4056]">
                Detailed Findings
              </span>

              <h2 className="mt-2 text-2xl font-extrabold text-[#4A1728] sm:text-3xl">
                Accessibility Issues
              </h2>

              <p className="mt-2 text-sm text-[#756A67]">
                Review the detected issues and explore their recommended fixes.
              </p>
            </div>

            {violations.length === 0 ? (
              <div className="rounded-3xl border border-[#E8DCD2] bg-[#FFFCF7] px-6 py-14 text-center shadow-sm">
                <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[#F0E2E4] text-3xl font-bold text-[#6F1D36]">
                  âœ“
                </div>

                <h3 className="mt-5 text-xl font-bold text-[#4A1728]">
                  No axe-core violations detected
                </h3>

                <p className="mt-2 text-sm text-[#756A67]">
                  Review the contrast analysis above. Automated results do not replace keyboard, screen reader, or manual accessibility checks.
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                {violations.map((violation, index) => (
                  <article
                    key={`${violation.id}-${index}`}
                    className="rounded-2xl border border-[#E8DCD2] bg-[#FFFCF7] p-6 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="rounded-lg bg-[#F0E2E4] px-3 py-1.5 text-xs font-bold text-[#6F1D36]">
                        {violation.id}
                      </span>

                      <span
                        className={`rounded-full px-3 py-1.5 text-xs font-bold capitalize ${getImpactStyle(
                          violation.impact
                        )}`}
                      >
                        {violation.impact || "Unknown"} Impact
                      </span>
                    </div>

                    <h3 className="mt-5 text-lg font-bold text-[#4A1728]">
                      {violation.help}
                    </h3>

                    <p className="mt-2 text-sm leading-7 text-[#756A67]">
                      {violation.description}
                    </p>
                    {violation.tags?.some((tag) => tag.startsWith("wcag")) && (
                      <p className="mt-3 text-xs text-[#756A67]">
                        Axe WCAG tags: {violation.tags.filter((tag) => tag.startsWith("wcag")).join(", ")}
                      </p>
                    )}

                    {violation.nodes?.length > 0 && (
                      <div className="mt-6">
                        <p className="mb-3 text-sm font-bold text-[#4A1728]">
                          Affected HTML Elements
                        </p>

                        {violation.nodes.slice(0, 3).map((node, nodeIndex) => (
                          <div
                            key={nodeIndex}
                            className="mb-3 overflow-hidden rounded-xl bg-[#35272A] p-4"
                          >
                            {node.target?.length ? <p className="mb-2 break-all text-xs text-[#E8DCD2]">Selector: {node.target.join(", ")}</p> : null}

                            <pre className="overflow-x-auto whitespace-pre-wrap text-xs leading-6 text-[#F8F3EA]">
                              {node.html}
                            </pre>

                            {node.failureSummary && (
                              <p className="mt-3 border-t border-white/10 pt-3 text-xs leading-6 text-[#E8DCD2]">
                                {node.failureSummary}
                              </p>
                            )}
                          </div>
                        ))}

                        {violation.nodes.length > 3 && (
                          <p className="text-xs text-[#756A67]">
                            And {violation.nodes.length - 3} more affected
                            elements.
                          </p>
                        )}
                      </div>
                    )}

                    <a
                      href={violation.helpUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-5 inline-flex text-sm font-bold text-[#8C4056] underline underline-offset-4 transition hover:text-[#541629]"
                    >
                      Learn how to fix this issue</a>
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Footer */}
      <footer className="border-t border-[#E8DCD2] bg-[#FFFCF7] px-6 py-8 text-center">
        <div className="mb-3 flex items-center justify-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#6F1D36] text-xs font-bold text-white">
            A
          </div>
          <span className="font-bold text-[#6F1D36]">AccessAI</span>
        </div>

        <p className="text-sm text-[#756A67]">
          Â© {new Date().getFullYear()} AccessAI. Making the web accessible for everyone.
        </p>
      </footer>
    </main>
  );
}
