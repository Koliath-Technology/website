import assert from "node:assert/strict"
import test from "node:test"
import { APP_REFERRAL_RULES, pointsForQualifyingEvent, spendablePoints } from "./rules.ts"
import {
    attestationMatches,
    attestationMessage,
    canonicalEmail,
    cashOutUnlocked,
    deviceAllowsPerson,
    holdUntil,
    isSelfReferral,
    pointsWithinDailyCap,
    signAttestation,
} from "./farming.ts"
test("gmail dots and plus-tags collapse to one mailbox", () => {
    const canonical = canonicalEmail("J.ohn+farm@GoogleMail.com")
    assert.equal(canonical, "john@gmail.com")
    assert.equal(canonicalEmail("john@gmail.com"), canonical)
    assert.equal(canonicalEmail("jane+work@outlook.com"), "jane@outlook.com")
    assert.equal(canonicalEmail("real+desk@koliath.in"), "real+desk@koliath.in")
})

test("a referrer cannot collect on their own mailbox", () => {
    assert.equal(isSelfReferral("J.ohn+1@gmail.com", ["john@gmail.com"]), true)
    assert.equal(isSelfReferral("friend@example.com", ["john@gmail.com"]), false)
})

test("daily cap pays the full amount or nothing, so the remainder stays hidden", () => {
    assert.equal(pointsWithinDailyCap(0, 100), 100)
    assert.equal(pointsWithinDailyCap(250, 100), 0)
    assert.equal(pointsWithinDailyCap(200, 100), 100)
    assert.equal(pointsWithinDailyCap(300, 100), 0)
})

test("points sit in a hold and cash-out waits until a voucher would already be affordable", () => {
    const start = new Date("2026-01-01T00:00:00.000Z")
    const until = holdUntil(start, 100)
    assert.equal(until?.toISOString(), "2026-01-15T00:00:00.000Z")
    assert.equal(holdUntil(start, 0), null)
    assert.equal(cashOutUnlocked(5), false)
    assert.equal(cashOutUnlocked(6), true)
})

test("attestation is bound to the nonce and the canonical person", () => {
    const message = attestationMessage({
        nonce: "abc123nonce",
        sourceApp: "diabetic",
        deviceId: "device-1",
        canonicalEmail: "john@gmail.com",
        event: "onboarding_completed",
        idempotencyKey: "idem-12345678",
    })
    const signature = signAttestation("test-secret", message)
    assert.equal(attestationMatches("test-secret", message, signature), true)
    assert.equal(attestationMatches("other-secret", message, signature), false)
    assert.equal(attestationMatches("test-secret", `${message}|x`, signature), false)
})

test("the same three people earn the same amount no matter the signup order", () => {
    assert.equal(pointsForQualifyingEvent(0, 100), 0)
    assert.equal(pointsForQualifyingEvent(1, 100), 0)
    assert.equal(pointsForQualifyingEvent(2, 100), 0)
    assert.equal(pointsForQualifyingEvent(3, 100), 100)
})

test("a device may be shared by a household of two, and the third person is refused", () => {
    assert.equal(deviceAllowsPerson([], "a@gmail.com"), true)
    assert.equal(deviceAllowsPerson(["a@gmail.com"], "a@gmail.com"), true)
    assert.equal(deviceAllowsPerson(["a@gmail.com"], "b@gmail.com"), true)
    assert.equal(deviceAllowsPerson(["a@gmail.com", "b@gmail.com"], "c@gmail.com"), false)
})

test("Diabetic Buddy does not pay on signup, and a reversal can make the balance negative", () => {
    assert.equal(APP_REFERRAL_RULES.diabetic.confirmOn, "onboarding_completed")
    assert.equal(spendablePoints(3, 100, 250), -150)
    assert.equal(spendablePoints(2, 100, 0), 0)
})
