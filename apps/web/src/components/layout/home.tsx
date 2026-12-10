"use client";

import { Box, Layers, MessagesSquare, Ruler } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { ButtonLink, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { Logo } from "./logo";

const FEATURES = [
  { icon: Ruler, title: "Starts from the real building", body: "Upload floor plans, photographs or a 3D model. Dimensions are extracted, labelled by source and confirmed by the designer." },
  { icon: Layers, title: "Many elevations, one structure", body: "Generate modern, traditional, luxury or budget concepts that keep the confirmed floors, openings and proportions." },
  { icon: Box, title: "Interactive 3D workspace", body: "Rotate, compare and fine-tune materials, colours and facade elements on the parametric model." },
  { icon: MessagesSquare, title: "Customer collaboration", body: "Share options securely, collect comments and modification requests, and record approvals." },
];

export function HomeRedirect() {
  const { user, loading } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (!loading && user) router.replace("/dashboard");
  }, [loading, user, router]);

  if (loading || user) {
    return <div className="flex min-h-screen items-center justify-center"><Spinner /></div>;
  }
  return (
    <div className="min-h-screen bg-warm">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <Logo />
        <div className="flex gap-2">
          <ButtonLink href="/login" variant="ghost">Sign in</ButtonLink>
          <ButtonLink href="/register">Create designer account</ButtonLink>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 pb-20 pt-12">
        <p className="text-[13px] font-medium uppercase tracking-[0.18em] text-bronze">AI Elevation Studio</p>
        <h1 className="mt-4 max-w-3xl font-display text-5xl leading-[1.08] text-charcoal sm:text-6xl">
          Your house. Your structure. Unlimited designs.
        </h1>
        <p className="mt-6 max-w-2xl text-lg text-charcoal-500">
          Customers bring reference photos; you show them those ideas on their own building. Elevation concepts are generated on the
          confirmed geometry of the actual structure, not as unrelated pictures.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <ButtonLink href="/register" variant="accent">Start a project</ButtonLink>
          <ButtonLink href="/login" variant="secondary">I have an invitation</ButtonLink>
        </div>
        <div className="mt-20 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map((f) => (
            <div key={f.title} className="rounded-2xl border border-line bg-white p-5">
              <f.icon className="size-5 text-bronze" />
              <h3 className="mt-3 font-medium text-charcoal">{f.title}</h3>
              <p className="mt-1.5 text-sm text-charcoal-500">{f.body}</p>
            </div>
          ))}
        </div>
        <p className="mt-12 text-xs text-charcoal-300">
          Concept designs are for visualisation and discussion. They are not architect-approved construction documents.
        </p>
      </main>
    </div>
  );
}
