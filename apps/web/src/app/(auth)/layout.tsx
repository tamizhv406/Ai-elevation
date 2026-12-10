import { Logo } from "@/components/layout/logo";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_minmax(460px,40%)]">
      <aside className="relative hidden overflow-hidden bg-charcoal p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <Logo light />
        <div>
          <p className="font-display text-4xl leading-tight">Your house.<br />Your structure.<br /><span className="text-beige">Unlimited designs.</span></p>
          <p className="mt-5 max-w-md text-sm text-white/70">
            Visualise exterior elevation concepts on the confirmed geometry of a real building, then review and approve them together.
          </p>
        </div>
        <svg viewBox="0 0 400 200" className="absolute -bottom-6 right-0 w-[70%] opacity-[0.12]" aria-hidden>
          <path d="M20 190V90l80-50 80 50v100M180 190V60h120v130M300 190V110l80-30v110M10 190h380" fill="none" stroke="#D8C7AE" strokeWidth="3" />
        </svg>
      </aside>
      <main className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden"><Logo /></div>
          {children}
        </div>
      </main>
    </div>
  );
}
