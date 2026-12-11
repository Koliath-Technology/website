import { createHash, createHmac, timingSafeEqual } from "crypto"

function macEqual(left: string, right: string): boolean {
    const a = createHash("sha256").update(left, "utf8").digest()
    const b = createHash("sha256").update(right, "utf8").digest()
    return timingSafeEqual(a, b)
}

/** Days after a qualifying use check before points can be spent. */
export const POINTS_HOLD_DAYS = 14

/** Points one referral code can be awarded in a rolling day, including points still in the hold. */
export const MAX_POINTS_PER_CODE_PER_DAY = 300

/**
 * Matured referrals that actually earned points before a gift card or
 * merchandise can be redeemed. Six paid referrals are 600 points at the
 * usual 100-point rate, so the lock is still closed when the 500-point
 * voucher first becomes affordable.
 */
export const CASH_OUT_MATURED_REFERRALS = 6

/** Distinct people who may share one device before the next person is withheld. */
export const DEVICE_HOUSEHOLD_LIMIT = 2

export const PUBLIC_REFERRAL_REJECTION = "Referral could not be accepted."

const PLUS_TAG_DOMAINS = new Set([
    "gmail.com",
    "outlook.com",
    "hotmail.com",
    "live.com",
    "yahoo.com",
    "yahoo.co.in",
    "icloud.com",
])

/**
 * One mailbox, one person. Dots and plus-tags are folded for providers that
 * ignore them. Other domains keep plus-tags, because those can be real mailboxes.
 */
export function canonicalEmail(email: string): string {
    const lower = email.trim().toLowerCase()
    const at = lower.lastIndexOf("@")
    if (at <= 0 || at === lower.length - 1) return lower
    let local = lower.slice(0, at)
    let domain = lower.slice(at + 1)
    if (domain === "googlemail.com") domain = "gmail.com"
    if (PLUS_TAG_DOMAINS.has(domain) || domain === "gmail.com") {
        const plus = local.indexOf("+")
        if (plus >= 0) local = local.slice(0, plus)
    }
    if (domain === "gmail.com") local = local.replace(/\./g, "")
    return `${local}@${domain}`
}

export function isSelfReferral(referredEmail: string, ownerEmails: string[]): boolean {
    const referred = canonicalEmail(referredEmail)
    return ownerEmails.some((owner) => owner && canonicalEmail(owner) === referred)
}

/**
 * Award the full amount or nothing. A partial award would tell the caller
 * how much room is left under the cap.
 */
export function pointsWithinDailyCap(
    alreadyAwardedToday: number,
    nextPoints: number,
    cap = MAX_POINTS_PER_CODE_PER_DAY
): number {
    if (nextPoints <= 0) return 0
    if (alreadyAwardedToday + nextPoints > cap) return 0
    return nextPoints
}

/** True when this person is already on the device, or the household still has room. */
export function deviceAllowsPerson(
    existingCanonicalEmails: string[],
    nextCanonical: string,
    limit = DEVICE_HOUSEHOLD_LIMIT
): boolean {
    const distinct = new Set(existingCanonicalEmails.filter((email) => email && email.length > 0))
    if (distinct.has(nextCanonical)) return true
    return distinct.size < limit
}

export function holdUntil(now: Date, points: number, holdDays = POINTS_HOLD_DAYS): Date | null {
    if (points <= 0) return null
    return new Date(now.getTime() + holdDays * 24 * 60 * 60 * 1000)
}

export function isCashOutCategory(category: string): boolean {
    const value = category.trim().toLowerCase()
    return value === "shopping" || value === "merchandise"
}

export function cashOutUnlocked(maturedReferrals: number): boolean {
    return maturedReferrals >= CASH_OUT_MATURED_REFERRALS
}

export function attestationMessage(input: {
    nonce: string
    sourceApp: string
    deviceId: string
    canonicalEmail: string
    event: string
    idempotencyKey: string
}): string {
    return [
        input.nonce,
        input.sourceApp,
        input.deviceId.trim(),
        input.canonicalEmail,
        input.event,
        input.idempotencyKey,
    ].join("|")
}

export function signAttestation(secret: string, message: string): string {
    return createHmac("sha256", secret).update(message, "utf8").digest("hex")
}

export function attestationMatches(secret: string, message: string, given: string): boolean {
    if (!secret || !/^[a-f0-9]{64}$/i.test(given)) return false
    return macEqual(signAttestation(secret, message), given.toLowerCase())
}
