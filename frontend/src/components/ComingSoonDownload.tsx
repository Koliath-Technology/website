/**
 * Unpublished store link. A disabled control, not an anchor, so it cannot be opened.
 */
export function ComingSoonDownload({ tone = "light" }: { tone?: "light" | "dark" }) {
    const toneClass =
        tone === "dark"
            ? "border-slate-500 bg-slate-900 text-slate-300"
            : "border-[var(--line)] bg-[var(--surface)] text-[var(--muted)]"

    return (
        <button
            type="button"
            disabled
            aria-disabled="true"
            className={`inline-flex items-center justify-center rounded-full border border-dashed px-6 h-11 text-sm font-medium cursor-not-allowed ${toneClass}`}
        >
            Coming soon
        </button>
    )
}
