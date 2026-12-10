"use client";

import { formatDate, formatDateTime, type User } from "@aes/shared";
import { KeyRound, LogOut, User as UserIcon } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Badge, Button, Card, ConfirmDialog, Field, Input, Notice, PageHeader, ProgressBar, SectionTitle, useToast } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage } from "@/lib/utils";

export function SettingsPage() {
  const { user, setUser, refresh, logout } = useAuth();
  const toast = useToast();
  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const [pwErrors, setPwErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [logoutAll, setLogoutAll] = useState(false);

  useEffect(() => { void refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!user) return null;

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    const fe: Record<string, string> = {};
    if (!pw.current) fe.current = "Enter your current password";
    if (pw.next.length < 8) fe.next = "At least 8 characters";
    if (pw.next !== pw.confirm) fe.confirm = "Passwords do not match";
    setPwErrors(fe);
    if (Object.keys(fe).length) return;
    setBusy("pw");
    try {
      await api.auth.changePassword(pw.current, pw.next);
      setPw({ current: "", next: "", confirm: "" });
      toast.success("Password changed. Other sessions have been signed out.");
    } catch (err) {
      if (err instanceof ApiError && err.fields) setPwErrors({ current: err.fields.current_password ?? "", next: err.fields.new_password ?? "" });
      toast.error(errorMessage(err));
    } finally { setBusy(null); }
  }

  const u = user.usage;
  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Settings" />
      <ProfileCard key={user.id} user={user} onSaved={(u) => setUser({ ...user, ...u, usage: user.usage })} />


      {u && (
        <Card>
          <SectionTitle title="Plan & usage" description={`Usage period started ${formatDate(u.period_start)}`} />
          <div className="mb-4 flex items-center gap-2"><span className="text-lg font-semibold">{u.plan_name}</span><Badge tone={u.status === "active" ? "success" : "warning"}>{u.status}</Badge></div>
          <div className="grid gap-5 sm:grid-cols-2">
            <div><div className="mb-1.5 flex justify-between text-[13px]"><span>Elevation generations this month</span><span className="font-medium">{u.generations_used} / {u.generation_limit}</span></div><ProgressBar value={u.generation_limit ? u.generations_used / u.generation_limit : 0} /></div>
            <div><div className="mb-1.5 flex justify-between text-[13px]"><span>Active projects</span><span className="font-medium">{u.projects_used} / {u.max_projects}</span></div><ProgressBar value={u.max_projects ? u.projects_used / u.max_projects : 0} /></div>
          </div>
          <p className="mt-4 text-xs text-charcoal-500">Plan changes are handled by an administrator. Online payment is not integrated in this build.</p>
        </Card>
      )}

      <Card>
        <SectionTitle title="Change password" />
        <form onSubmit={changePassword} className="grid gap-4 sm:grid-cols-3">
          <Field label="Current password" htmlFor="pw_cur" error={pwErrors.current}><Input id="pw_cur" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
          <Field label="New password" htmlFor="pw_new" error={pwErrors.next} hint="8+ characters with letters and a number"><Input id="pw_new" type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
          <Field label="Confirm new password" htmlFor="pw_conf" error={pwErrors.confirm}><Input id="pw_conf" type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} /></Field>
          <div className="flex justify-end sm:col-span-3"><Button type="submit" variant="secondary" icon={<KeyRound className="size-4" />} loading={busy === "pw"}>Change password</Button></div>
        </form>
      </Card>

      <Card>
        <SectionTitle title="Sessions" />
        <Notice>Signing out everywhere revokes every session, including the mobile app, and signs you out here too.</Notice>
        <div className="mt-4 flex justify-end"><Button variant="danger" icon={<LogOut className="size-4" />} onClick={() => setLogoutAll(true)}>Sign out of all devices</Button></div>
      </Card>
      <ConfirmDialog open={logoutAll} onClose={() => setLogoutAll(false)} danger title="Sign out everywhere?" confirmLabel="Sign out everywhere" loading={busy === "all"}
        message="All your sessions on every device will end." onConfirm={async () => {
          setBusy("all");
          try { await api.auth.logoutAll(); await logout(); } catch (err) { toast.error(errorMessage(err)); setBusy(null); }
        }} />
    </div>
  );
}

function ProfileCard({ user, onSaved }: { user: User; onSaved: (u: User) => void }) {
  const toast = useToast();
  const [profile, setProfile] = useState({ full_name: user.full_name, phone: user.phone ?? "", company: user.company ?? "" });
  const [busy, setBusy] = useState(false);
  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      onSaved(await api.auth.updateMe({ full_name: profile.full_name.trim(), phone: profile.phone.trim() || null, company: profile.company.trim() || null }));
      toast.success("Profile updated");
    } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
  }
  return (
    <Card>
      <SectionTitle title="Profile" />
      <form onSubmit={saveProfile} className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" htmlFor="s_name" required><Input id="s_name" value={profile.full_name} onChange={(e) => setProfile({ ...profile, full_name: e.target.value })} /></Field>
          <Field label="Email" htmlFor="s_email" hint={user.email_verified ? "Verified" : "Not verified yet"}><Input id="s_email" value={user.email} disabled /></Field>
          <Field label="Phone" htmlFor="s_phone"><Input id="s_phone" value={profile.phone} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} /></Field>
          {user.role !== "customer" && <Field label="Company / studio" htmlFor="s_co"><Input id="s_co" value={profile.company} onChange={(e) => setProfile({ ...profile, company: e.target.value })} /></Field>}
          <div className="flex items-center justify-between gap-3 sm:col-span-2">
            <p className="text-xs text-charcoal-500"><Badge className="mr-1.5 capitalize">{user.role}</Badge>Member since {formatDate(user.created_at)}{user.last_login_at ? ` · last sign-in ${formatDateTime(user.last_login_at)}` : ""}</p>
            <Button type="submit" icon={<UserIcon className="size-4" />} loading={busy} disabled={profile.full_name.trim().length < 2}>Save profile</Button>
          </div>
        </form>
      </Card>
  );
}
