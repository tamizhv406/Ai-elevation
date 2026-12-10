import Link from "next/link";

export function Logo({ light = false, href = "/" }: { light?: boolean; href?: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-2.5" aria-label="AI Elevation Studio home">
      <svg viewBox="0 0 32 32" className="size-8" aria-hidden>
        <rect width="32" height="32" rx="8" fill={light ? "#FAFAF8" : "#222D3D"} />
        <path d="M7 24V14l9-6 9 6v10" fill="none" stroke="#A67C52" strokeWidth="2" strokeLinejoin="round" />
        <path d="M12 24v-6h8v6M7 24h18" fill="none" stroke={light ? "#222D3D" : "#FAFAF8"} strokeWidth="2" strokeLinejoin="round" />
      </svg>
      <span className={`text-[15px] font-semibold tracking-tight ${light ? "text-white" : "text-charcoal"}`}>
        Elevation<span className="text-bronze">Studio</span>
      </span>
    </Link>
  );
}
