import type { ReactNode } from "react"
import { Link } from "react-router-dom"
import { CATALOG, REFERRALS_REQUIRED, REWARD_GATE_COPY, rewardRuleFor } from "../lib/catalog"
import { ContactByEmail } from "./ContactPage"

const UPDATED = "4 December 2026"

function LegalShell({
    kicker,
    title,
    children,
}: {
    kicker: string
    title: string
    children: ReactNode
}) {
    return (
        <div className="min-h-screen pt-28 pb-24 px-6">
            <article className="max-w-3xl mx-auto">
                <p className="text-sm tracking-[0.18em] uppercase text-[var(--accent)] mb-3">{kicker}</p>
                <h1 className="font-display text-4xl md:text-5xl font-semibold tracking-tight mb-3">{title}</h1>
                <p className="text-sm text-[var(--muted)] mb-10">Last updated {UPDATED}</p>
                <div className="space-y-10 text-[var(--ink)] leading-relaxed">{children}</div>
                <nav className="mt-12 pt-8 border-t border-[var(--line)] flex flex-wrap gap-x-6 gap-y-2 text-sm">
                    <Link to="/legal/privacy" className="underline">
                        Privacy
                    </Link>
                    <Link to="/legal/terms" className="underline">
                        Terms
                    </Link>
                    <Link to="/contact" className="underline">
                        Contact
                    </Link>
                </nav>
            </article>
        </div>
    )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
    return (
        <section>
            <h2 className="font-display text-2xl font-semibold mb-3">{title}</h2>
            <div className="space-y-3 text-[var(--muted)]">{children}</div>
        </section>
    )
}

export function LegalIndexPage() {
    return (
        <LegalShell kicker="Legal" title="Privacy and terms">
            <p className="text-lg text-[var(--muted)]">
                These pages cover the Koliath website and the Koliath apps: Sapient, Adverts
                (including Adverts Rewards and Advert Cohort), and Diabetic Buddy.
            </p>
            <ul className="space-y-3 text-lg">
                <li>
                    <Link to="/legal/privacy" className="underline">
                        Privacy policy
                    </Link>
                </li>
                <li>
                    <Link to="/legal/terms" className="underline">
                        Terms of use
                    </Link>
                </li>
            </ul>
        </LegalShell>
    )
}

export function PrivacyPage() {
    return (
        <LegalShell kicker="Legal" title="Privacy policy">
            <Section title="Who this covers">
                <p>
                    Koliath Technology runs koliath.in and the apps listed on it: Sapient, Adverts,
                    Adverts Rewards, Advert Cohort, and Diabetic Buddy. This policy describes the
                    account, referral, and site data those products use. It is not a contact form.
                </p>
            </Section>
            <Section title="Google sign-in">
                <p>
                    Sign-in on koliath.in uses Google through Firebase Authentication. You can browse
                    and download without an account. Sign in only when you want points or a referral
                    link.
                </p>
                <p>When you sign in, we store:</p>
                <ul className="list-disc pl-5 space-y-1">
                    <li>Google account subject id</li>
                    <li>Email address</li>
                    <li>Display name</li>
                    <li>Profile photo URL, when Google provides one</li>
                    <li>A Koliath referral code, and the time you last signed in</li>
                </ul>
                <p>
                    The site does not keep the Google ID token in local storage. The session is an
                    httpOnly cookie on koliath.in.
                </p>
            </Section>
            <Section title="Data the apps store">
                <p>
                    <span className="text-[var(--ink)]">Sapient.</span> A dating profile: the answers
                    you write, city, age and dating preferences, photos you add, likes, and messages.
                    Sapient is for adults 18 or older. Photos stay hidden until a conversation
                    reaches the reveal rule, unless both people turn slow reveal off.
                </p>
                <p>
                    <span className="text-[var(--ink)]">Adverts.</span> Brand campaign briefs,
                    generated creative, licence and likeness requests, talent rate cards, and
                    purchase records needed to book a campaign. Adverts Rewards stores verified
                    watch sessions and a points ledger. Advert Cohort stores the talent profile,
                    inbound requests, and earnings status.
                </p>
                <p>
                    <span className="text-[var(--ink)]">Diabetic Buddy.</span> Health logs you enter:
                    glucose, insulin, food, and activity. Forecasts run on the device. This is a
                    logging companion, not a medical record held for a clinic, and it is not medical
                    advice.
                </p>
                <p>
                    Linking an app account to the Koliath identity stores the app name, that
                    app&apos;s user id, and the referral code used.
                </p>
            </Section>
            <Section title="Referrals and the website">
                <p>
                    A referral visit can store the referral code, a device identifier from
                    FingerprintJS, the IP address, the browser user agent, and the event type (for
                    example a visit or an install attempt). Referral records also store the referred
                    person&apos;s email, a device id, which app they used, whether the reward is
                    still pending, and any points awarded.
                </p>
                <p>
                    Install counts on the public pages are totals per app. They are not a list of
                    people.
                </p>
                <p>{REWARD_GATE_COPY}</p>
            </Section>
            <Section title="Deletion requests">
                <p>
                    To ask us to delete your Koliath account, referral record, or app data, email
                    us. Say which app and the Google email on the account. We do not take deletion
                    requests through a form on this site.
                </p>
                <ContactByEmail />
                <p>
                    Sapient also has Delete account in the app settings. That removes the Sapient
                    profile. Email us if a copy remains on the rewards side.
                </p>
            </Section>
            <Section title="Contact">
                <ContactByEmail />
                <p>
                    The contact page is the same note. It does not collect a message.
                </p>
            </Section>
        </LegalShell>
    )
}

export function TermsPage() {
    return (
        <LegalShell kicker="Legal" title="Terms of use">
            <Section title="The site and the apps">
                <p>
                    These terms cover koliath.in and the Koliath apps on it: Sapient, Adverts,
                    Adverts Rewards, Advert Cohort, and Diabetic Buddy. Using the site or an app
                    means you accept these terms and the{" "}
                    <Link to="/legal/privacy" className="underline text-[var(--ink)]">
                        privacy policy
                    </Link>
                    .
                </p>
                <p>
                    Sapient is a dating app for adults 18 or older. Adverts is for brand campaigns,
                    licensed talent likeness, and viewer rewards. Diabetic Buddy helps you log
                    glucose and related habits. It does not provide medical advice. Talk to a
                    clinician before you change treatment.
                </p>
            </Section>
            <Section title="Accounts">
                <p>
                    Google sign-in creates one Koliath identity and one referral code. You are
                    responsible for the Google account you use. Do not create an account for
                    someone else, and do not use another person&apos;s code as if it were yours.
                </p>
            </Section>
            <Section title="Referral points">
                <p>{REWARD_GATE_COPY}</p>
                <p>
                    A referral stays pending until that app&apos;s own use check is met. Points are
                    paid only after the check, and only when you already have {REFERRALS_REQUIRED}{" "}
                    referrals. Before that, the points balance you can spend stays at zero.
                </p>
                <ul className="list-disc pl-5 space-y-2">
                    {CATALOG.map((app) => (
                        <li key={app.slug}>
                            <span className="text-[var(--ink)]">{app.name}.</span> {rewardRuleFor(app)}{" "}
                            The amount on a qualifying event is {app.points} points.
                        </li>
                    ))}
                </ul>
                <p>
                    You cannot refer yourself. One referred person counts once per app. Store links
                    that are not published yet do not pay points.
                </p>
            </Section>
            <Section title="Acceptable use">
                <p>
                    Do not scrape the site, attack the rewards API, or submit false install or
                    profile events. Do not upload someone else&apos;s likeness, health data, or
                    photos without their permission.
                </p>
            </Section>
            <Section title="Contact">
                <p>Questions about these terms go by email. There is no contact form.</p>
                <ContactByEmail />
            </Section>
        </LegalShell>
    )
}
