import { BookOpenCheck, Quote, Sparkles } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { ApiError } from "../../api/client";
import { Logo } from "../../components/AppShell";
import { Button, Input, Label } from "../../components/ui";
import { useAuth } from "./AuthProvider";

export const DEMO_EMAIL = "demo@footnote.dev";
export const DEMO_PASSWORD = "demo-password-1";

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return "Something went wrong. Is the API running?";
}

function AuthLayout({ title, subtitle, children }: { title: string; subtitle: ReactNode; children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_1.1fr]">
      <div className="flex flex-col px-6 py-8 sm:px-12">
        <Logo />
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">{title}</h1>
          <p className="mt-1.5 text-sm text-zinc-500 dark:text-zinc-400">{subtitle}</p>
          <div className="mt-7">{children}</div>
        </div>
        <p className="text-xs text-zinc-400">Footnote · Answers with receipts.</p>
      </div>
      <div className="relative hidden overflow-hidden bg-zinc-950 lg:block">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,rgba(99,102,241,0.35),transparent_55%),radial-gradient(circle_at_80%_80%,rgba(245,158,11,0.18),transparent_50%)]" />
        <div className="relative flex h-full flex-col justify-center px-14 xl:px-20">
          <p className="font-serif text-[34px] leading-tight font-medium text-white xl:text-[40px]">
            Answers with receipts.
          </p>
          <p className="mt-4 max-w-md text-[15px] leading-relaxed text-zinc-400">
            Ask questions across your team's documents. Every claim links to the exact passage it came from - and
            when the docs don't say, Footnote says so.
          </p>
          <div className="mt-10 max-w-md rounded-2xl border border-white/10 bg-white/[0.04] p-5 backdrop-blur">
            <div className="text-[13px] font-medium text-zinc-400">How long do refunds take?</div>
            <p className="mt-2 text-[14.5px] leading-relaxed text-zinc-100">
              Approved refunds are issued to the original payment method within 5-7 business days
              <span className="mx-1 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded bg-brand-500/30 px-1 text-[11px] font-semibold text-brand-200 ring-1 ring-brand-400/40">
                1
              </span>
              and annual plans are prorated
              <span className="mx-1 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded bg-brand-500/30 px-1 text-[11px] font-semibold text-brand-200 ring-1 ring-brand-400/40">
                2
              </span>
              .
            </p>
            <div className="mt-4 flex items-start gap-2 rounded-lg border-l-2 border-amber-400 bg-amber-400/10 px-3 py-2 text-[12.5px] text-amber-100/90">
              <Quote className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>"Refunds are returned to the original payment method within 5-7 business days."</span>
            </div>
          </div>
          <ul className="mt-10 space-y-3 text-[13.5px] text-zinc-300">
            <li className="flex items-center gap-2.5">
              <BookOpenCheck className="h-4 w-4 text-brand-300" /> Hybrid search, reranking and a grounding gate
            </li>
            <li className="flex items-center gap-2.5">
              <Sparkles className="h-4 w-4 text-brand-300" /> Streaming answers with inline citations
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}

function DemoHint({ onUse }: { onUse: () => void }) {
  return (
    <div className="mb-5 rounded-xl border border-brand-100 bg-brand-50/70 px-3.5 py-3 text-[13px] text-brand-900 dark:border-brand-900 dark:bg-brand-950/50 dark:text-brand-200">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="font-medium">Demo account</div>
          <div className="mt-0.5 font-mono text-[12.5px]">
            <span className="whitespace-nowrap">{DEMO_EMAIL}</span> / <span className="whitespace-nowrap">{DEMO_PASSWORD}</span>
          </div>
        </div>
        <button type="button" onClick={onUse} className="shrink-0 cursor-pointer rounded-md px-2 py-0.5 font-medium text-brand-700 ring-1 ring-brand-200 hover:bg-white dark:text-brand-300 dark:ring-brand-800 dark:hover:bg-brand-950">
          Use
        </button>
      </div>
      <div className="mt-1 text-[12px] text-brand-700/80 dark:text-brand-300/70">
        A second member account: member@footnote.dev (same password).
      </div>
    </div>
  );
}

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await login(email.trim(), password);
      const from = (location.state as { from?: string } | null)?.from;
      navigate(from && from !== "/login" ? from : "/chat", { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout title="Welcome back" subtitle="Sign in to your workspace.">
      <DemoHint
        onUse={() => {
          setEmail(DEMO_EMAIL);
          setPassword(DEMO_PASSWORD);
        }}
      />
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div>
          <Label htmlFor="email">Email</Label>
          <Input id="email" data-testid="login-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <div>
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            data-testid="login-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        {error && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-[13px] text-red-700 dark:bg-red-950/50 dark:text-red-300">
            {error}
          </p>
        )}
        <Button type="submit" data-testid="login-submit" className="w-full" loading={busy} disabled={!email || !password}>
          Sign in
        </Button>
      </form>
      <p className="mt-6 text-center text-[13px] text-zinc-500">
        New here?{" "}
        <Link to="/register" className="font-medium text-brand-600 hover:underline dark:text-brand-400">
          Create an account
        </Link>
      </p>
    </AuthLayout>
  );
}

export function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: "", email: "", password: "", workspace_name: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (form.password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await register({
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
        workspace_name: form.workspace_name.trim() || undefined,
      });
      navigate("/documents", { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout title="Create your workspace" subtitle="Upload documents, then ask questions with cited answers.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div>
          <Label htmlFor="name">Your name</Label>
          <Input id="name" autoComplete="name" value={form.name} onChange={set("name")} required />
        </div>
        <div>
          <Label htmlFor="reg-email">Email</Label>
          <Input id="reg-email" type="email" autoComplete="email" value={form.email} onChange={set("email")} required />
        </div>
        <div>
          <Label htmlFor="reg-password">Password</Label>
          <Input id="reg-password" type="password" autoComplete="new-password" value={form.password} onChange={set("password")} placeholder="At least 8 characters" required />
        </div>
        <div>
          <Label htmlFor="ws">Workspace name <span className="font-normal text-zinc-400">(optional)</span></Label>
          <Input id="ws" value={form.workspace_name} onChange={set("workspace_name")} placeholder="Acme Support" />
        </div>
        {error && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-[13px] text-red-700 dark:bg-red-950/50 dark:text-red-300">
            {error}
          </p>
        )}
        <Button type="submit" className="w-full" loading={busy} disabled={!form.name || !form.email || !form.password}>
          Create account
        </Button>
      </form>
      <p className="mt-6 text-center text-[13px] text-zinc-500">
        Already have an account?{" "}
        <Link to="/login" className="font-medium text-brand-600 hover:underline dark:text-brand-400">
          Sign in
        </Link>
      </p>
    </AuthLayout>
  );
}
