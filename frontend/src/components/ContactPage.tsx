export function AddressComing({
    className = "text-lg text-[var(--muted)] leading-relaxed",
}: {
    className?: string
}) {
    return <p className={className}>The address is coming.</p>
}

/** Email-only contact. No form, and no invented inbox. */
export function ContactByEmail({ className = "" }: { className?: string }) {
    return (
        <div className={className}>
            <p className="text-lg text-[var(--muted)] leading-relaxed">Contact is by email.</p>
            <AddressComing />
        </div>
    )
}

export default function ContactPage() {
    return (
        <div className="min-h-screen pt-28 pb-24 px-6">
            <div className="max-w-2xl mx-auto">
                <p className="text-sm tracking-[0.18em] uppercase text-[var(--accent)] mb-3">Contact</p>
                <h1 className="font-display text-4xl md:text-5xl font-semibold tracking-tight mb-4">
                    Contact is by email.
                </h1>
                <AddressComing />
            </div>
        </div>
    )
}
