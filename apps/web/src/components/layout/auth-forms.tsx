"use client";

import { ApiError } from "@aes/shared";
import { CheckCircle2, MailCheck } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Button, Field, Input, Notice, Spinner } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage } from "@/lib/utils";

function Heading({ title, sub }: { title: string; sub?: React.ReactNode }) {
  return (
    <div className="mb-7">
      <h1 className="font-display text-3xl text-charcoal">{title}</h1>
      {sub && <p className="mt-2 text-sm text-charcoal-500">{sub}</p>}
    </div>
  );
}

function DevToken({ token, path }: { token?: string | null; path: string }) {
  if (!token) return null;
  return (
    <Notice tone="info" title="Development mode">
      Email delivery is not configured, so the link is shown here:{" "}
      <Link className="break-all font-medium text-info underline" href={`${path}?token=${encodeURIComponent(token)}`}>open link</Link>
    </Notice>
  );
}

export function LoginForm() {
  const { login } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await login(email.trim(), password);
      const next = params.get("next");
      router.replace(next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard");
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <>
      <Heading title="Welcome back" sub="Sign in to your designer, customer or admin account." />
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <Notice tone="danger">{error}</Notice>}
        <Field label="Email" htmlFor="email">
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password" htmlFor="password">
          <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <div className="flex justify-end">
          <Link href="/forgot-password" className="text-[13px] text-bronze hover:underline">Forgot password?</Link>
        </div>
        <Button type="submit" className="w-full" loading={busy} disabled={!email || !password}>Sign in</Button>
      </form>
      <p className="mt-6 text-center text-sm text-charcoal-500">
        New designer? <Link href="/register" className="font-medium text-bronze hover:underline">Create an account</Link>
      </p>
      <p className="mt-2 text-center text-xs text-charcoal-500">Homeowners receive an invitation link from their designer.</p>
    </>
  );
}

export function RegisterForm() {
  const [form, setForm] = useState({ full_name: "", email: "", company: "", password: "" });
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ token?: string | null } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const fe: Record<string, string> = {};
    if (form.full_name.trim().length < 2) fe.full_name = "Enter your name";
    if (!/^\S+@\S+\.\S+$/.test(form.email)) fe.email = "Enter a valid email";
    if (form.password.length < 8 || !/\d/.test(form.password) || !/[a-z]/i.test(form.password)) fe.password = "At least 8 characters with a letter and a number";
    setFields(fe);
    if (Object.keys(fe).length) return;
    setBusy(true);
    setError(undefined);
    try {
      const r = await api.auth.register({ ...form, email: form.email.trim(), company: form.company || undefined });
      setDone({ token: r.dev_token });
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setFields(err.fields);
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="space-y-5">
        <MailCheck className="size-10 text-bronze" />
        <Heading title="Check your inbox" sub={<>We sent a verification link to <b>{form.email}</b>. You can sign in now and verify later.</>} />
        <DevToken token={done.token} path="/verify-email" />
        <Link href="/login" className="block"><Button className="w-full">Continue to sign in</Button></Link>
      </div>
    );
  }

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  return (
    <>
      <Heading title="Create your studio" sub="Designer and architect accounts. Start with the free plan." />
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && !Object.keys(fields).length && <Notice tone="danger">{error}</Notice>}
        <Field label="Full name" htmlFor="name" error={fields.full_name} required>
          <Input id="name" autoComplete="name" value={form.full_name} onChange={set("full_name")} invalid={!!fields.full_name} />
        </Field>
        <Field label="Work email" htmlFor="email" error={fields.email} required>
          <Input id="email" type="email" autoComplete="email" value={form.email} onChange={set("email")} invalid={!!fields.email} />
        </Field>
        <Field label="Company / studio" htmlFor="company" hint="Optional">
          <Input id="company" autoComplete="organization" value={form.company} onChange={set("company")} />
        </Field>
        <Field label="Password" htmlFor="password" error={fields.password} hint="At least 8 characters with a letter and a number" required>
          <Input id="password" type="password" autoComplete="new-password" value={form.password} onChange={set("password")} invalid={!!fields.password} />
        </Field>
        <Button type="submit" className="w-full" loading={busy}>Create account</Button>
      </form>
      <p className="mt-6 text-center text-sm text-charcoal-500">
        Already registered? <Link href="/login" className="font-medium text-bronze hover:underline">Sign in</Link>
      </p>
    </>
  );
}

export function ForgotForm() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ token?: string | null } | null>(null);
  const [error, setError] = useState<string>();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const r = await api.auth.forgotPassword(email.trim());
      setSent({ token: r.dev_token });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  if (sent) {
    return (
      <div className="space-y-5">
        <Heading title="Check your email" sub="If an account exists for that address, a reset link is on its way. It expires in 2 hours." />
        <DevToken token={sent.token} path="/reset-password" />
        <Link href="/login" className="text-sm text-bronze hover:underline">Back to sign in</Link>
      </div>
    );
  }
  return (
    <>
      <Heading title="Reset your password" sub="Enter your account email and we'll send you a reset link." />
      <form onSubmit={submit} className="space-y-4">
        {error && <Notice tone="danger">{error}</Notice>}
        <Field label="Email" htmlFor="email">
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Button type="submit" className="w-full" loading={busy} disabled={!email}>Send reset link</Button>
      </form>
      <p className="mt-6 text-center text-sm"><Link href="/login" className="text-bronze hover:underline">Back to sign in</Link></p>
    </>
  );
}

export function ResetForm() {
  const params = useSearchParams();
  const token = params.get("token") ?? "";
  const invite = params.get("invite") === "1";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password !== confirm) return setError("Passwords do not match");
    setBusy(true);
    setError(undefined);
    try {
      await api.auth.resetPassword(token, password);
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  if (!token) return <Notice tone="danger" title="Invalid link">This link is missing its token. Request a new one.</Notice>;
  if (done) {
    return (
      <div className="space-y-5">
        <CheckCircle2 className="size-10 text-success" />
        <Heading title="Password set" sub="You can now sign in with your new password." />
        <Link href="/login" className="block"><Button className="w-full">Sign in</Button></Link>
      </div>
    );
  }
  return (
    <>
      <Heading title={invite ? "Welcome — set your password" : "Choose a new password"} sub={invite ? "Your designer invited you to review your building's elevation designs." : undefined} />
      <form onSubmit={submit} className="space-y-4">
        {error && <Notice tone="danger">{error}</Notice>}
        <Field label="New password" htmlFor="pw" hint="At least 8 characters with a letter and a number">
          <Input id="pw" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label="Confirm password" htmlFor="pw2">
          <Input id="pw2" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        <Button type="submit" className="w-full" loading={busy} disabled={!password || !confirm}>Save password</Button>
      </form>
    </>
  );
}

const verifyRequests = new Map<string, Promise<unknown>>();

export function VerifyEmail() {
  const params = useSearchParams();
  const token = params.get("token");
  const { refresh } = useAuth();
  const [state, setState] = useState<"working" | "ok" | "error">("working");
  const [msg, setMsg] = useState("");
  useEffect(() => {
    if (!token) return;
    let alive = true;
    let req = verifyRequests.get(token);
    if (!req) {
      req = api.auth.verifyEmail(token);
      verifyRequests.set(token, req);
    }
    req
      .then(() => {
        if (!alive) return;
        setState("ok");
        void refresh();
      })
      .catch((e) => {
        if (!alive) return;
        setState("error");
        setMsg(errorMessage(e));
      });
    return () => {
      alive = false;
    };
  }, [token, refresh]);
  if (!token) return <Notice tone="danger" title="Verification failed">The verification link is missing its token.</Notice>;
  if (state === "working") return <div className="flex items-center gap-3 text-sm text-charcoal-500"><Spinner /> Verifying your email…</div>;
  if (state === "error") return <Notice tone="danger" title="Verification failed">{msg}</Notice>;
  return (
    <div className="space-y-5">
      <CheckCircle2 className="size-10 text-success" />
      <Heading title="Email verified" sub="Thanks — your address is confirmed." />
      <Link href="/dashboard" className="block"><Button className="w-full">Go to dashboard</Button></Link>
    </div>
  );
}
