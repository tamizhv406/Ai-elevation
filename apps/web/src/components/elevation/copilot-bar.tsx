"use client";

import type {
  CopilotBudgetTier,
  CopilotCreativityLevel,
  CopilotFacadeScope,
  ExtendedPreviewProposal,
} from "@aes/shared";
import { Check, ChevronDown, Eye, History, ImagePlus, Loader2, Palette, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Badge, Button } from "@/components/ui";
import { cn } from "@/lib/utils";

export const COPILOT_QUICK_CHIPS: { label: string; prompt: string }[] = [
  {
    label: "Chettinad Heritage",
    prompt: "Chettinad heritage elevation with Athangudi terracotta veranda tiles, carved teak arched portal, sloped Mangalore chajja and warm dusk sconces",
  },
  {
    label: "Cantilevered Timber Villa",
    prompt: "Ultra-modern cantilevered timber villa with charcoal ribbed cladding, fluted WPC teak louvers, box frame and warm linear dusk lights",
  },
  {
    label: "Backlit CNC Jaali",
    prompt: "Contemporary urban facade with backlit CNC laser-cut metal jaali screen, sandstone cladding, tinted glass railing and warm dusk glow",
  },
  {
    label: "Resort Tropical",
    prompt: "Coastal resort tropical facade with lime-wash plaster, fluted teak slats, rooftop pergola, balcony planter greens and sloped clay tiles",
  },
  {
    label: "Luxury Dusk Glow",
    prompt: "Contemporary luxury facade with travertine stone, bronze accents, wall sconce lights and warm dusk glow",
  },
  {
    label: "Kerala Tropical",
    prompt: "Kerala tropical front elevation with teak wood louvers, warm dusk lights and glass railing",
  },
  {
    label: "Indian Jaali & Sandstone",
    prompt: "Indian contemporary facade with terracotta jaali screen, beige sandstone portal and sloped chajja hoods",
  },
];

export interface CopilotPreviewBanner {
  proposal: ExtendedPreviewProposal;
  comparingBefore: boolean;
}

export function CopilotBar({
  prompt,
  onPromptChange,
  scope,
  onScopeChange,
  budgetTier,
  onBudgetTierChange,
  creativityLevel = "balanced",
  onCreativityLevelChange,
  loading,
  recentPrompts,
  preview,
  onGenerate,
  onOpenStyleTransfer,
  onCompareChange,
  onKeep,
  onDiscard,
}: {
  prompt: string;
  onPromptChange: (val: string) => void;
  scope: CopilotFacadeScope;
  onScopeChange: (scope: CopilotFacadeScope) => void;
  budgetTier: CopilotBudgetTier;
  onBudgetTierChange: (tier: CopilotBudgetTier) => void;
  creativityLevel?: CopilotCreativityLevel;
  onCreativityLevelChange?: (level: CopilotCreativityLevel) => void;
  loading: boolean;
  recentPrompts: string[];
  preview: CopilotPreviewBanner | null;
  onGenerate: (overridePrompt?: string) => void;
  onOpenStyleTransfer?: () => void;
  onCompareChange: (comparing: boolean) => void;
  onKeep: () => void;
  onDiscard: () => void;
}) {
  const [recentOpen, setRecentOpen] = useState(false);
  const recentRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(96, Math.max(40, el.scrollHeight))}px`;
  }, [prompt]);

  useEffect(() => {
    if (!recentOpen) return;
    const onOutside = (ev: MouseEvent) => {
      if (recentRef.current && !recentRef.current.contains(ev.target as Node)) {
        setRecentOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [recentOpen]);

  const canSubmit = !loading && prompt.trim().length >= 3;

  return (
    <div
      data-testid="ai-copilot-bar"
      className="space-y-1.5 rounded-[var(--radius-card)] border border-bronze/25 bg-white p-2.5 shadow-[var(--shadow-card)]"
    >
      {/* Top prompt row */}
      <div className="flex flex-wrap items-end gap-1.5">
        <div className="relative flex min-w-[220px] flex-1 items-start gap-2 rounded-xl border border-line bg-warm px-2.5 py-1.5 focus-within:border-bronze focus-within:ring-2 focus-within:ring-bronze/20">
          <Sparkles className="mt-1 size-4 shrink-0 text-bronze" aria-hidden="true" />
          <textarea
            ref={textareaRef}
            rows={2}
            aria-label="AI Design Copilot prompt"
            placeholder="Describe your elevation idea (e.g. Kerala tropical with teak louvers, warm dusk lights & glass railing)..."
            value={prompt}
            onChange={(ev) => onPromptChange(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key === "Enter" && !ev.shiftKey) {
                ev.preventDefault();
                if (canSubmit) onGenerate();
              }
            }}
            className="max-h-24 min-h-[40px] w-full resize-none bg-transparent py-0.5 text-xs leading-snug text-charcoal placeholder:text-charcoal-400 focus:outline-none sm:text-[13px]"
          />
          {recentPrompts.length > 0 && (
            <div ref={recentRef} className="relative shrink-0">
              <button
                type="button"
                aria-label="Recent prompts"
                title="Recent prompts"
                onClick={() => setRecentOpen((o) => !o)}
                className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2 py-1 text-[11px] font-medium text-charcoal-600 hover:bg-mist"
              >
                <History className="size-3" />
                <ChevronDown className="size-3" />
              </button>
              {recentOpen && (
                <div
                  role="menu"
                  aria-label="Recent Copilot prompts"
                  className="absolute right-0 z-30 mt-1.5 w-72 rounded-xl border border-line bg-white p-1.5 text-xs shadow-[var(--shadow-pop)]"
                >
                  <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-charcoal-400">
                    Recent prompts
                  </p>
                  {recentPrompts.map((rp) => (
                    <button
                      key={rp}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onPromptChange(rp);
                        setRecentOpen(false);
                      }}
                      className="block w-full truncate rounded-lg px-2 py-1.5 text-left text-charcoal-700 hover:bg-mist"
                    >
                      {rp}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <Button
          size="sm"
          variant="accent"
          disabled={!canSubmit}
          onClick={() => onGenerate()}
          icon={loading ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
        >
          {loading ? "Designing facade..." : "Generate"}
        </Button>
      </div>

      {/* Scope, budget & reference photo controls */}
      <div className="flex flex-wrap items-center gap-1.5">
        {/* Scope toggle */}
        <div role="group" aria-label="Copilot facade scope" className="flex rounded-lg border border-line bg-mist/60 p-0.5 text-[11px]">
          {(
            [
              { v: "front", label: "Front", ariaLabel: "Copilot scope: Front" },
              { v: "all", label: "All Facades", ariaLabel: "Copilot scope: All Facades" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.v}
              type="button"
              aria-label={opt.ariaLabel}
              aria-pressed={scope === opt.v}
              onClick={() => onScopeChange(opt.v)}
              className={cn(
                "rounded-md px-2 py-0.5 font-medium transition-colors",
                scope === opt.v ? "bg-white text-charcoal shadow-xs" : "text-charcoal-500 hover:text-charcoal",
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* Budget tier pill */}
        <div role="group" aria-label="Copilot budget tier" className="flex rounded-lg border border-line bg-mist/60 p-0.5 text-[11px]">
          {(
            [
              { v: "budget", label: "Budget" },
              { v: "standard", label: "Standard" },
              { v: "premium", label: "Premium" },
              { v: "luxury", label: "Luxury" },
            ] as const
          ).map((tier) => (
            <button
              key={tier.v}
              type="button"
              aria-pressed={budgetTier === tier.v}
              onClick={() => onBudgetTierChange(tier.v)}
              className={cn(
                "rounded-md px-2 py-0.5 font-medium transition-colors",
                budgetTier === tier.v ? "bg-white text-charcoal shadow-xs" : "text-charcoal-500 hover:text-charcoal",
              )}
            >
              {tier.label}
            </button>
          ))}
        </div>

        {/* Creativity level toggle */}
        <div role="group" aria-label="Copilot creativity level" className="flex rounded-lg border border-bronze/25 bg-beige-100/40 p-0.5 text-[11px]">
          {(
            [
              { v: "balanced", label: "Balanced" },
              { v: "bold", label: "Bold Architectural" },
            ] as const
          ).map((lvl) => (
            <button
              key={lvl.v}
              type="button"
              aria-pressed={creativityLevel === lvl.v}
              onClick={() => onCreativityLevelChange?.(lvl.v)}
              className={cn(
                "rounded-md px-2 py-0.5 font-medium transition-colors",
                creativityLevel === lvl.v ? "bg-white text-bronze shadow-xs" : "text-charcoal-600 hover:text-charcoal",
              )}
            >
              {lvl.label}
            </button>
          ))}
        </div>

        {onOpenStyleTransfer && (
          <Button
            size="sm"
            variant="secondary"
            disabled={loading}
            onClick={onOpenStyleTransfer}
            icon={<ImagePlus className="size-3.5 text-bronze" />}
          >
            Match Reference Photo
          </Button>
        )}
      </div>

      {/* 5 Quick Architectural Prompt Chips */}
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Quick architectural prompts">
        <span className="shrink-0 text-[11px] font-medium text-charcoal-400">Try:</span>
        {COPILOT_QUICK_CHIPS.map((chip) => (
          <button
            key={chip.label}
            type="button"
            disabled={loading}
            onClick={() => {
              onPromptChange(chip.prompt);
              onGenerate(chip.prompt);
            }}
            className="shrink-0 rounded-full border border-line bg-warm px-2.5 py-1 text-[11px] font-medium text-charcoal-700 transition-colors hover:border-bronze hover:bg-beige-100/60 hover:text-charcoal disabled:opacity-50"
          >
            {chip.label}
          </button>
        ))}
      </div>

      {/* Live AI Proposal Card */}
      {preview && (
        <div
          data-testid="ai-proposal-card"
          className="animate-canva-pop space-y-2.5 rounded-xl border border-bronze/40 bg-beige-100/45 p-3"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge
                  tone="bronze"
                  title={
                    preview.proposal.engine === "llm_assisted_v1"
                      ? "Live LLM architectural assistant"
                      : "Built-in instant architectural AI engine — works with zero delay"
                  }
                >
                  {preview.proposal.source === "style_transfer" ? (
                    <Palette className="size-3" />
                  ) : (
                    <Sparkles className="size-3" />
                  )}
                  {preview.proposal.source === "style_transfer"
                    ? "Style DNA · Instant"
                    : preview.proposal.engine === "llm_assisted_v1"
                      ? "AI Architect · Live"
                      : "Studio AI · Instant"}
                </Badge>
                {preview.comparingBefore && (
                  <Badge tone="warning" className="font-semibold">
                    Showing Before
                  </Badge>
                )}
              </div>
              <p className="text-xs font-medium text-charcoal sm:text-[13px]">{preview.proposal.summary}</p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onPointerDown={() => onCompareChange(true)}
                onPointerUp={() => onCompareChange(false)}
                onPointerLeave={() => onCompareChange(false)}
                onPointerCancel={() => onCompareChange(false)}
                onKeyDown={(ev) => {
                  if (ev.key === " " || ev.key === "Enter") onCompareChange(true);
                }}
                onKeyUp={(ev) => {
                  if (ev.key === " " || ev.key === "Enter") onCompareChange(false);
                }}
                className="inline-flex h-8 select-none items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 text-xs font-medium text-charcoal-700 transition-colors hover:bg-mist active:bg-beige-100"
              >
                <Eye className="size-3.5" />
                Hold to Compare (Before)
              </button>
              <Button size="sm" variant="secondary" icon={<X className="size-3.5" />} onClick={onDiscard}>
                Discard
              </Button>
              <Button size="sm" variant="accent" icon={<Check className="size-3.5" />} onClick={onKeep}>
                Keep Changes
              </Button>
            </div>
          </div>

          {preview.proposal.extracted_palette && preview.proposal.extracted_palette.length > 0 && (
            <div className="space-y-1.5" data-testid="style-dna-swatches">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-charcoal-500">Extracted Palette:</span>
                {preview.proposal.extracted_palette.map((hex) => (
                  <span
                    key={hex}
                    className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2 py-0.5 text-[11px] font-medium text-charcoal-700"
                  >
                    <span className="size-3 rounded-full border border-black/15" style={{ background: hex }} />
                    {hex}
                  </span>
                ))}
              </div>
              {preview.proposal.matched_materials && preview.proposal.matched_materials.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-charcoal-500">Matched Finishes:</span>
                  {preview.proposal.matched_materials.slice(0, 4).map((m) => (
                    <span
                      key={m.zone}
                      className="inline-flex items-center gap-1 rounded-md border border-bronze/20 bg-white px-2 py-0.5 text-[10px] font-medium text-charcoal-600"
                    >
                      <span className="size-2.5 rounded-sm border border-black/15" style={{ background: m.hex }} />
                      {m.zone.replace("_", " ")}: {m.label}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {preview.proposal.changes.length > 0 && (
            <div className="flex flex-wrap gap-1.5" data-testid="ai-proposal-changes">
              {preview.proposal.changes.map((c, idx) => (
                <span
                  key={`${c.category}-${idx}`}
                  className="inline-flex items-center rounded-full border border-bronze/25 bg-white px-2 py-0.5 text-[11px] font-medium text-charcoal-700"
                >
                  {c.description}
                </span>
              ))}
            </div>
          )}

          {preview.proposal.warnings.length > 0 && (
            <p className="text-[11px] text-amber-800" data-testid="ai-proposal-warnings">
              {preview.proposal.warnings.join(" · ")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
