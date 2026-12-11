import { randomBytes } from "crypto"
import { Pool, type PoolClient } from "pg"
import { config } from "./config"
import { databasePoolConfig } from "./pgSsl"
import { logError } from "./redact"
import {
    getRule,
    isPublicSlug,
    isSourceApp,
    listPublicRules,
    pointsForQualifyingEvent,
    REFERRALS_REQUIRED,
    rewardsUnlocked,
    spendablePoints,
    type SourceApp,
    type QualificationEvent,
} from "./rules"
import {
    attestationMatches,
    attestationMessage,
    canonicalEmail,
    cashOutUnlocked,
    deviceAllowsPerson,
    holdUntil,
    isCashOutCategory,
    isSelfReferral,
    POINTS_HOLD_DAYS,
    pointsWithinDailyCap,
    PUBLIC_REFERRAL_REJECTION,
} from "./farming"
import { safePictureUrl, type AuthUser } from "./auth"

const pool = new Pool({
    ...databasePoolConfig(config.databaseUrl, config.databaseSslRejectUnauthorized),
    max: 10,
})

function mintGlobalCode(): string {
    return `KL-${randomBytes(3).toString("hex").toUpperCase()}`
}

async function createTable() {
    try {
        await pool.query(`
            CREATE TABLE IF NOT EXISTS careers (
                id SERIAL PRIMARY KEY,
                name VARCHAR(30) NOT NULL,
                email VARCHAR(255) NOT NULL UNIQUE,
                contact BIGINT NOT NULL,
                linkedin VARCHAR(255) NOT NULL
            );
        `)

        await pool.query(`
            CREATE TABLE IF NOT EXISTS global_users (
                id SERIAL PRIMARY KEY,
                google_sub VARCHAR(64) NOT NULL UNIQUE,
                email VARCHAR(255) NOT NULL UNIQUE,
                display_name VARCHAR(255) NOT NULL,
                picture_url TEXT,
                global_code VARCHAR(20) NOT NULL UNIQUE,
                created_at TIMESTAMPTZ DEFAULT NOW(),
                last_login_at TIMESTAMPTZ DEFAULT NOW()
            );
        `)

        await pool.query(`
            CREATE TABLE IF NOT EXISTS app_account_links (
                id SERIAL PRIMARY KEY,
                global_user_id INT NOT NULL REFERENCES global_users(id) ON DELETE CASCADE,
                source_app VARCHAR(32) NOT NULL,
                app_uid VARCHAR(128) NOT NULL,
                referral_code VARCHAR(20),
                linked_at TIMESTAMPTZ DEFAULT NOW(),
                UNIQUE (source_app, app_uid),
                UNIQUE (global_user_id, source_app)
            );
        `)

        await pool.query(`
            CREATE TABLE IF NOT EXISTS referral_codes (
                code VARCHAR(20) PRIMARY KEY,
                source_app VARCHAR(32) NOT NULL,
                global_user_id INT REFERENCES global_users(id) ON DELETE SET NULL,
                owner_email VARCHAR(255),
                created_at TIMESTAMPTZ DEFAULT NOW()
            );
        `)

        await pool.query(`
            ALTER TABLE referral_codes
                ADD COLUMN IF NOT EXISTS global_user_id INT REFERENCES global_users(id) ON DELETE SET NULL;
        `)
        await pool.query(`
            ALTER TABLE referral_codes
                ADD COLUMN IF NOT EXISTS owner_email VARCHAR(255);
        `)
        await pool.query(`
            ALTER TABLE referral_codes
                ADD COLUMN IF NOT EXISTS banned_at TIMESTAMPTZ;
        `)

        await pool.query(`
            CREATE TABLE IF NOT EXISTS referral_events (
                id SERIAL PRIMARY KEY,
                referrer_code VARCHAR(20) NOT NULL,
                referred_email VARCHAR(255) NOT NULL,
                device_id VARCHAR(255),
                source_app VARCHAR(32) DEFAULT 'diabetic',
                points_awarded INT DEFAULT 0,
                status VARCHAR(20) DEFAULT 'pending',
                created_at TIMESTAMPTZ DEFAULT NOW(),
                confirmed_at TIMESTAMPTZ,
                UNIQUE (referred_email, source_app),
                UNIQUE (device_id, source_app)
            );
        `)

        // Soft-migrate legacy unique constraints if present
        try {
            await pool.query(`ALTER TABLE referral_events DROP CONSTRAINT IF EXISTS referral_events_referred_email_key`)
            await pool.query(`ALTER TABLE referral_events DROP CONSTRAINT IF EXISTS referral_events_device_id_key`)
        } catch {
            /* ignore */
        }

        await pool.query(`
            ALTER TABLE referral_events ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ;
        `)
        await pool.query(`
            ALTER TABLE referral_events ADD COLUMN IF NOT EXISTS canonical_email VARCHAR(255);
        `)
        await pool.query(`
            ALTER TABLE referral_events ADD COLUMN IF NOT EXISTS available_at TIMESTAMPTZ;
        `)
        await pool.query(`
            ALTER TABLE referral_events ADD COLUMN IF NOT EXISTS clawed_back BOOLEAN NOT NULL DEFAULT FALSE;
        `)
        await pool.query(`
            ALTER TABLE referral_events ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(128);
        `)
        await pool.query(`
            ALTER TABLE referral_events
            ADD COLUMN IF NOT EXISTS withhold_reason VARCHAR(64);
        `)
        await pool.query(`
            CREATE TABLE IF NOT EXISTS referral_nonces (
                nonce VARCHAR(128) PRIMARY KEY,
                source_app VARCHAR(32) NOT NULL,
                expires_at TIMESTAMPTZ NOT NULL,
                used_at TIMESTAMPTZ
            );
        `)
        await backfillReferralGuards()

        await pool.query(`
            CREATE TABLE IF NOT EXISTS referral_tracking_events (
                id SERIAL PRIMARY KEY,
                referrer_code VARCHAR(20) NOT NULL,
                event_type VARCHAR(50) NOT NULL,
                device_id VARCHAR(255) NOT NULL,
                ip_address VARCHAR(45),
                user_agent TEXT,
                created_at TIMESTAMPTZ DEFAULT NOW()
            );
        `)

        await pool.query(`
            CREATE TABLE IF NOT EXISTS referral_rewards (
                id SERIAL PRIMARY KEY,
                title VARCHAR(255) NOT NULL UNIQUE,
                required_referrals INT DEFAULT 0,
                points_cost INT NOT NULL DEFAULT 500,
                category VARCHAR(100) NOT NULL
            );
        `)

        await pool.query(`
            ALTER TABLE referral_rewards ADD COLUMN IF NOT EXISTS points_cost INT NOT NULL DEFAULT 500;
        `)

        await pool.query(`
            CREATE TABLE IF NOT EXISTS referral_balances (
                referrer_code VARCHAR(20) PRIMARY KEY,
                points_earned INT NOT NULL DEFAULT 0,
                points_spent INT NOT NULL DEFAULT 0,
                updated_at TIMESTAMPTZ DEFAULT NOW()
            );
        `)

        await pool.query(`
            CREATE TABLE IF NOT EXISTS reward_redemptions (
                id SERIAL PRIMARY KEY,
                referrer_code VARCHAR(20) NOT NULL,
                reward_id INT REFERENCES referral_rewards(id),
                contact_email VARCHAR(255) NOT NULL,
                points_spent INT NOT NULL DEFAULT 0,
                status VARCHAR(20) DEFAULT 'pending',
                requested_at TIMESTAMPTZ DEFAULT NOW()
            );
        `)

        await pool.query(`
            ALTER TABLE reward_redemptions ADD COLUMN IF NOT EXISTS points_spent INT NOT NULL DEFAULT 0;
        `)

        await pool.query(`
            CREATE TABLE IF NOT EXISTS app_metrics (
                slug VARCHAR(64) PRIMARY KEY,
                installs INT NOT NULL DEFAULT 0
            );
        `)

        await pool.query(`
            INSERT INTO app_metrics (slug, installs) VALUES
                ('sapient', 0),
                ('adverts', 0),
                ('adverts-rewards', 0),
                ('advert-cohort', 0),
                ('diabetic-buddy', 0)
            ON CONFLICT (slug) DO NOTHING;
        `)

        await pool.query(`
            INSERT INTO referral_rewards (title, required_referrals, points_cost, category) VALUES
                ('$10 Amazon Voucher', 0, 500, 'Shopping'),
                ('$25 Amazon Voucher', 0, 1200, 'Shopping'),
                ('1 Year Premium App', 0, 300, 'Subscription'),
                ('₹500 Flipkart Voucher', 0, 800, 'Shopping'),
                ('Koliath Merchandise', 0, 1500, 'Merchandise')
            ON CONFLICT (title) DO UPDATE SET
                points_cost = EXCLUDED.points_cost,
                category = EXCLUDED.category;
        `)

        console.log("Tables ready")
    } catch (e) {
        logError("Error creating tables", e)
    }
}
void createTable()

async function referralCount(client: Pool | PoolClient, referrerCode: string): Promise<number> {
    const result = await client.query(
        `SELECT COUNT(*)::int AS count FROM referral_events
         WHERE referrer_code = $1 AND status = 'confirmed' AND clawed_back = false`,
        [referrerCode]
    )
    return parseInt(result.rows[0]?.count, 10) || 0
}

async function ledgerForCodes(runner: Pool | PoolClient, codes: string[]) {
    if (codes.length === 0) {
        return { matured: 0, holding: 0, maturedReferrals: 0, countedReferrals: 0 }
    }
    const result = await runner.query(
        `SELECT
            COALESCE(SUM(points_awarded) FILTER (
                WHERE status = 'confirmed' AND clawed_back = false
                  AND available_at IS NOT NULL AND available_at <= NOW()
            ), 0)::int AS matured,
            COALESCE(SUM(points_awarded) FILTER (
                WHERE status = 'confirmed' AND clawed_back = false AND points_awarded > 0
                  AND (available_at IS NULL OR available_at > NOW())
            ), 0)::int AS holding,
            COUNT(*) FILTER (
                WHERE status = 'confirmed' AND clawed_back = false
                  AND available_at IS NOT NULL AND available_at <= NOW()
                  AND points_awarded > 0
            )::int AS matured_referrals,
            COUNT(*) FILTER (
                WHERE status = 'confirmed' AND clawed_back = false
            )::int AS counted
         FROM referral_events
         WHERE referrer_code = ANY($1)`,
        [codes]
    )
    const row = result.rows[0]
    return {
        matured: parseInt(row.matured, 10) || 0,
        holding: parseInt(row.holding, 10) || 0,
        maturedReferrals: parseInt(row.matured_referrals, 10) || 0,
        countedReferrals: parseInt(row.counted, 10) || 0,
    }
}

async function backfillReferralGuards() {
    const rows = await pool.query(
        `SELECT id, referred_email, canonical_email, status, points_awarded, confirmed_at, created_at, available_at
         FROM referral_events`
    )
    for (const row of rows.rows) {
        const canonical = canonicalEmail(row.referred_email)
        const matureExisting =
            row.status === "confirmed" && Number(row.points_awarded) > 0
                ? row.confirmed_at || row.created_at
                : null
        if (row.canonical_email !== canonical || (!row.available_at && matureExisting)) {
            await pool.query(
                `UPDATE referral_events
                 SET canonical_email = $2, available_at = COALESCE(available_at, $3)
                 WHERE id = $1`,
                [row.id, canonical, matureExisting]
            )
        }
    }
    const indexes = [
        `CREATE UNIQUE INDEX IF NOT EXISTS referral_events_canonical_email_key
         ON referral_events (canonical_email) WHERE canonical_email IS NOT NULL`,
        `CREATE UNIQUE INDEX IF NOT EXISTS referral_events_device_global_key
         ON referral_events (device_id) WHERE device_id IS NOT NULL AND device_id <> ''`,
        `CREATE UNIQUE INDEX IF NOT EXISTS referral_events_idempotency_key
         ON referral_events (source_app, idempotency_key) WHERE idempotency_key IS NOT NULL`,
    ]
    for (const sql of indexes) {
        try {
            await pool.query(sql)
        } catch (error) {
            logError("referral guard index skipped", error)
        }
    }
}

export async function getHubSnapshot() {
    const metrics = await pool.query(`SELECT slug, installs FROM app_metrics`)
    const installs = new Map<string, number>()
    for (const row of metrics.rows) {
        installs.set(row.slug, parseInt(row.installs, 10) || 0)
    }
    return {
        referralsRequired: REFERRALS_REQUIRED,
        apps: listPublicRules().map((rule) => ({
            ...rule,
            installs: installs.get(rule.slug) ?? 0,
        })),
    }
}

export async function recordInstall(slug: string) {
    if (!isPublicSlug(slug)) {
        throw Object.assign(new Error("Unknown app"), { status: 400 })
    }
    await pool.query(
        `INSERT INTO app_metrics (slug, installs) VALUES ($1, 1)
         ON CONFLICT (slug) DO UPDATE SET installs = app_metrics.installs + 1`,
        [slug]
    )
    return getHubSnapshot()
}

export async function globalUserExists(auth: AuthUser): Promise<boolean> {
    const result = await pool.query(
        `SELECT 1 FROM global_users WHERE google_sub = $1 OR email = $2 LIMIT 1`,
        [auth.googleSub, auth.email.toLowerCase()]
    )
    return result.rows.length > 0
}

export async function upsertGlobalUser(auth: AuthUser) {
    const existing = await pool.query(
        `SELECT * FROM global_users WHERE google_sub = $1 OR email = $2 LIMIT 1`,
        [auth.googleSub, auth.email]
    )

    if (existing.rows[0]) {
        const row = existing.rows[0]
        await pool.query(
            `UPDATE global_users
             SET display_name = $1, picture_url = $2, last_login_at = NOW(), google_sub = $3
             WHERE id = $4`,
            [auth.name, auth.picture ?? null, auth.googleSub, row.id]
        )
        await claimCodesForUser(row.id, auth.email)
        return getGlobalUserById(row.id)
    }

    let code = mintGlobalCode()
    for (let i = 0; i < 5; i++) {
        try {
            const inserted = await pool.query(
                `INSERT INTO global_users (google_sub, email, display_name, picture_url, global_code)
                 VALUES ($1, $2, $3, $4, $5) RETURNING *`,
                [auth.googleSub, auth.email, auth.name, auth.picture ?? null, code]
            )
            const user = inserted.rows[0]
            await registerReferralCode(user.global_code, "global", user.id, user.email)
            await claimCodesForUser(user.id, user.email)
            return user
        } catch (e: unknown) {
            const err = e as { code?: string }
            if (err.code === "23505") {
                code = mintGlobalCode()
                continue
            }
            throw e
        }
    }
    throw new Error("Failed to mint unique global referral code")
}

async function claimCodesForUser(globalUserId: number, email: string) {
    await pool.query(
        `UPDATE referral_codes
         SET global_user_id = $1
         WHERE owner_email = $2 AND (global_user_id IS NULL OR global_user_id = $1)`,
        [globalUserId, email.toLowerCase()]
    )
}

export async function getGlobalUserById(id: number) {
    const result = await pool.query(`SELECT * FROM global_users WHERE id = $1`, [id])
    return result.rows[0] ?? null
}

export async function getGlobalUserByGoogleSub(googleSub: string) {
    const result = await pool.query(`SELECT * FROM global_users WHERE google_sub = $1`, [googleSub])
    return result.rows[0] ?? null
}

export async function getDashboardForUser(globalUserId: number) {
    const user = await getGlobalUserById(globalUserId)
    if (!user) return null

    const codes = await pool.query(
        `SELECT code, source_app AS "sourceApp", created_at AS "createdAt"
         FROM referral_codes
         WHERE code = $3
            OR global_user_id = $1
            OR (LOWER(owner_email) = LOWER($2) AND (global_user_id IS NULL OR global_user_id = $1))
         ORDER BY created_at ASC`,
        [globalUserId, user.email, user.global_code]
    )

    const codeList: string[] = codes.rows.map((r: { code: string }) => r.code)
    if (!codeList.includes(user.global_code)) {
        codeList.push(user.global_code)
    }

    let pointsEarned = 0
    let pointsSpent = 0
    let totalReferrals = 0
    let pendingReferrals = 0
    let confirmedReferrals = 0

    let pointsHolding = 0
    let maturedReferrals = 0
    let countedReferrals = 0

    if (codeList.length > 0) {
        const balance = await pool.query(
            `SELECT COALESCE(SUM(points_spent), 0) AS spent
             FROM referral_balances WHERE referrer_code = ANY($1)`,
            [codeList]
        )
        pointsSpent = parseInt(balance.rows[0].spent, 10) || 0

        const ledger = await ledgerForCodes(pool, codeList)
        pointsEarned = ledger.matured
        pointsHolding = ledger.holding
        maturedReferrals = ledger.maturedReferrals
        countedReferrals = ledger.countedReferrals
        totalReferrals = countedReferrals

        const counts = await pool.query(
            `SELECT status, COUNT(*)::int AS count
             FROM referral_events
             WHERE referrer_code = ANY($1) AND status IN ('pending', 'confirmed') AND clawed_back = false
             GROUP BY status`,
            [codeList]
        )
        for (const row of counts.rows) {
            if (row.status === "pending") pendingReferrals += row.count
            if (row.status === "confirmed") confirmedReferrals += row.count
        }
    }

    const links = await pool.query(
        `SELECT source_app AS "sourceApp", app_uid AS "appUid", referral_code AS "referralCode", linked_at AS "linkedAt"
         FROM app_account_links WHERE global_user_id = $1`,
        [globalUserId]
    )

    const history = await pool.query(
        `SELECT id, referrer_code AS "referrerCode", created_at AS "referredAt", status,
                points_awarded AS "pointsAwarded", source_app AS "sourceApp", confirmed_at AS "confirmedAt"
         FROM referral_events
         WHERE referrer_code = ANY($1)
         ORDER BY created_at DESC
         LIMIT 50`,
        [codeList]
    )

    const redemptions = await pool.query(
        `SELECT status, COUNT(*)::int AS count FROM reward_redemptions
         WHERE referrer_code = ANY($1) GROUP BY status`,
        [codeList]
    )
    let pendingRewards = 0
    let redeemedRewards = 0
    for (const row of redemptions.rows) {
        if (row.status === "pending") pendingRewards += row.count
        if (row.status === "fulfilled") redeemedRewards += row.count
    }

    return {
        id: user.id,
        email: user.email,
        displayName: user.display_name,
        pictureUrl: safePictureUrl(user.picture_url) ?? null,
        globalCode: user.global_code,
        codes: codes.rows,
        linkedApps: links.rows,
        pointsEarned,
        pointsSpent,
        pointsHolding,
        pointsAvailable: spendablePoints(countedReferrals, pointsEarned, pointsSpent),
        rewardsUnlocked: rewardsUnlocked(countedReferrals),
        cashOutUnlocked: cashOutUnlocked(maturedReferrals),
        maturedReferrals,
        holdDays: POINTS_HOLD_DAYS,
        referralsRequired: REFERRALS_REQUIRED,
        totalReferrals,
        pendingReferrals,
        confirmedReferrals,
        pendingRewards,
        redeemedRewards,
        referralHistory: history.rows,
    }
}

export async function linkAppAccount(
    globalUserId: number,
    sourceApp: SourceApp,
    appUid: string,
    referralCode?: string
) {
    const user = await getGlobalUserById(globalUserId)
    if (referralCode) {
        const registered = await registerReferralCode(
            referralCode,
            sourceApp,
            globalUserId,
            user?.email
        )
        if (!registered.linked) {
            throw Object.assign(new Error("Referral code is already linked to another account"), {
                status: 403,
            })
        }
    }

    try {
        await pool.query(
            `INSERT INTO app_account_links (global_user_id, source_app, app_uid, referral_code)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (global_user_id, source_app) DO UPDATE SET
                app_uid = EXCLUDED.app_uid,
                referral_code = COALESCE(EXCLUDED.referral_code, app_account_links.referral_code),
                linked_at = NOW()`,
            [globalUserId, sourceApp, appUid, referralCode ?? null]
        )
    } catch (e: unknown) {
        const err = e as { code?: string }
        if (err.code === "23505") {
            throw Object.assign(new Error("That app account is already linked"), { status: 409 })
        }
        throw e
    }

    return getDashboardForUser(globalUserId)
}

export async function registerReferralCode(
    code: string,
    sourceApp: string,
    globalUserId?: number | null,
    ownerEmail?: string | null
) {
    const normalized = code.trim().toUpperCase()
    const ownerId = globalUserId ?? null
    const email = ownerEmail?.toLowerCase() ?? null
    // Never replace an existing owner. A new global_user_id is applied only
    // while the row is unclaimed. source_app / owner_email follow the same rule.
    const result = await pool.query(
        `INSERT INTO referral_codes (code, source_app, global_user_id, owner_email)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (code) DO UPDATE SET
            source_app = CASE
                WHEN referral_codes.global_user_id IS NULL
                  OR referral_codes.global_user_id = EXCLUDED.global_user_id
                THEN EXCLUDED.source_app
                ELSE referral_codes.source_app
            END,
            global_user_id = CASE
                WHEN referral_codes.global_user_id IS NULL THEN EXCLUDED.global_user_id
                ELSE referral_codes.global_user_id
            END,
            owner_email = CASE
                WHEN referral_codes.owner_email IS NULL THEN EXCLUDED.owner_email
                WHEN referral_codes.global_user_id IS NOT NULL
                  AND referral_codes.global_user_id = EXCLUDED.global_user_id
                THEN referral_codes.owner_email
                ELSE referral_codes.owner_email
            END
         RETURNING global_user_id`,
        [normalized, sourceApp, ownerId, email]
    )
    await pool.query(
        `INSERT INTO referral_balances (referrer_code, points_earned, points_spent)
         VALUES ($1, 0, 0)
         ON CONFLICT (referrer_code) DO NOTHING`,
        [normalized]
    )
    const storedOwner = result.rows[0]?.global_user_id as number | null | undefined
    const linked = ownerId == null || (storedOwner != null && Number(storedOwner) === ownerId)
    return { code: normalized, sourceApp, linked }
}

export async function userOwnsCode(globalUserId: number, code: string): Promise<boolean> {
    const normalized = code.trim().toUpperCase()
    const user = await getGlobalUserById(globalUserId)
    if (!user) return false
    if (user.global_code === normalized) return true
    const row = await pool.query(
        `SELECT 1 FROM referral_codes
         WHERE code = $1
           AND (
                global_user_id = $2
                OR (LOWER(owner_email) = LOWER($3) AND (global_user_id IS NULL OR global_user_id = $2))
           )
         LIMIT 1`,
        [normalized, globalUserId, user.email]
    )
    return row.rows.length > 0
}

export async function getReferralStats(code: string) {
    const normalized = code.trim().toUpperCase()

    const codeRow = await pool.query(
        "SELECT code, source_app FROM referral_codes WHERE code = $1",
        [normalized]
    )

    const balanceRow = await pool.query(
        "SELECT points_earned, points_spent FROM referral_balances WHERE referrer_code = $1",
        [normalized]
    )

    const pointsSpent = balanceRow.rows[0]
        ? parseInt(balanceRow.rows[0].points_spent, 10) || 0
        : 0
    const ledger = await ledgerForCodes(pool, [normalized])
    const pointsEarned = ledger.matured
    const totalReferrals = ledger.countedReferrals

    const redemptionsQuery = await pool.query(
        "SELECT status, COUNT(*) FROM reward_redemptions WHERE referrer_code = $1 GROUP BY status",
        [normalized]
    )

    let pendingRewards = 0
    let redeemedRewards = 0
    for (const row of redemptionsQuery.rows) {
        if (row.status === "pending") pendingRewards += parseInt(row.count, 10)
        if (row.status === "fulfilled") redeemedRewards += parseInt(row.count, 10)
    }

    const historyQuery = await pool.query(
        `SELECT id, created_at as "referredAt", status, points_awarded as "pointsAwarded", source_app as "sourceApp"
         FROM referral_events WHERE referrer_code = $1 ORDER BY created_at DESC`,
        [normalized]
    )

    const exists = codeRow.rows.length > 0 || totalReferrals > 0 || balanceRow.rows.length > 0

    return {
        code: normalized,
        exists,
        sourceApp: codeRow.rows[0]?.source_app ?? null,
        totalReferrals,
        pointsEarned,
        pointsSpent,
        pointsHolding: ledger.holding,
        pointsAvailable: spendablePoints(totalReferrals, pointsEarned, pointsSpent),
        rewardsUnlocked: rewardsUnlocked(totalReferrals),
        cashOutUnlocked: cashOutUnlocked(ledger.maturedReferrals),
        maturedReferrals: ledger.maturedReferrals,
        holdDays: POINTS_HOLD_DAYS,
        referralsRequired: REFERRALS_REQUIRED,
        pendingRewards,
        redeemedRewards,
        referralHistory: historyQuery.rows,
    }
}

export async function getAllRewards() {
    const result = await pool.query(
        "SELECT id, title, points_cost, category, required_referrals FROM referral_rewards ORDER BY points_cost ASC"
    )
    return result.rows
}

export async function createRedemption(code: string, rewardId: number, contactEmail: string) {
    const normalized = code.trim().toUpperCase()
    const client = await pool.connect()
    try {
        await client.query("BEGIN")

        await client.query(
            `INSERT INTO referral_balances (referrer_code, points_earned, points_spent)
             VALUES ($1, 0, 0) ON CONFLICT (referrer_code) DO NOTHING`,
            [normalized]
        )
        await client.query(
            "SELECT points_spent FROM referral_balances WHERE referrer_code = $1 FOR UPDATE",
            [normalized]
        )

        const ledger = await ledgerForCodes(client, [normalized])
        if (!rewardsUnlocked(ledger.countedReferrals)) {
            throw Object.assign(
                new Error("Rewards stay locked until you have three referrals."),
                { status: 403 }
            )
        }

        const rewardResult = await client.query(
            "SELECT id, points_cost, title, category FROM referral_rewards WHERE id = $1 FOR SHARE",
            [rewardId]
        )
        if (rewardResult.rows.length === 0) {
            throw Object.assign(new Error("Reward not found"), { status: 404 })
        }
        const reward = rewardResult.rows[0]
        const cost = parseInt(reward.points_cost, 10)

        const balanceResult = await client.query(
            "SELECT points_spent FROM referral_balances WHERE referrer_code = $1",
            [normalized]
        )
        const spent = parseInt(balanceResult.rows[0].points_spent, 10) || 0
        const available = spendablePoints(ledger.countedReferrals, ledger.matured, spent)

        if (isCashOutCategory(rewardResult.rows[0].category) && !cashOutUnlocked(ledger.maturedReferrals)) {
            throw Object.assign(
                new Error(
                    "Gift cards and merchandise unlock after six referrals have matured with points."
                ),
                { status: 403 }
            )
        }

        if (available < cost) {
            throw Object.assign(
                new Error(`Not enough points. Need ${cost}, have ${available}.`),
                { status: 400 }
            )
        }

        await client.query(
            "UPDATE referral_balances SET points_spent = points_spent + $1, updated_at = NOW() WHERE referrer_code = $2",
            [cost, normalized]
        )

        const redemption = await client.query(
            `INSERT INTO reward_redemptions (referrer_code, reward_id, contact_email, points_spent)
             VALUES ($1, $2, $3, $4) RETURNING *`,
            [normalized, rewardId, contactEmail.toLowerCase(), cost]
        )

        await client.query("COMMIT")
        return redemption.rows[0]
    } catch (e) {
        await client.query("ROLLBACK")
        throw e
    } finally {
        client.release()
    }
}

/**
 * Records a referral use check. Points stay in a hold, one canonical person and
 * one device count once across apps, and a self-referral is stored without pay.
 */
export async function issueReferralNonce(sourceApp: SourceApp) {
    const nonce = randomBytes(32).toString("hex")
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000)
    await pool.query(
        `INSERT INTO referral_nonces (nonce, source_app, expires_at) VALUES ($1, $2, $3)`,
        [nonce, sourceApp, expiresAt]
    )
    return { nonce, expiresAt: expiresAt.toISOString() }
}

function qualifyResult(status: string, pointsAwarded: number, counted: number) {
    return {
        success: true,
        status,
        pointsAwarded,
        rewardsUnlocked: rewardsUnlocked(counted),
    }
}

export async function qualifyReferral(input: {
    referrerCode: string
    referredEmail: string
    deviceId: string
    sourceApp: SourceApp
    event: QualificationEvent
    nonce?: string
    attestation?: string
    idempotencyKey?: string
    webhookSecret: string
}) {
    if (!isSourceApp(input.sourceApp)) {
        throw Object.assign(new Error(PUBLIC_REFERRAL_REJECTION), { status: 400 })
    }
    if (!input.nonce || !input.attestation || !input.idempotencyKey) {
        return { success: true, status: "recorded", pointsAwarded: 0, rewardsUnlocked: false }
    }
    const nonce = input.nonce
    const attestation = input.attestation
    const idempotencyKey = input.idempotencyKey
    const rule = getRule(input.sourceApp)
    const normalized = input.referrerCode.trim().toUpperCase()
    const email = input.referredEmail.toLowerCase()
    const canonical = canonicalEmail(email)
    const deviceId = input.deviceId.trim()
    const client = await pool.connect()
    try {
        await client.query("BEGIN")

        const codeResult = await client.query(
            `SELECT code, owner_email, global_user_id, banned_at FROM referral_codes WHERE code = $1 FOR UPDATE`,
            [normalized]
        )
        if (codeResult.rows.length === 0) {
            throw Object.assign(new Error("Unknown referral code"), { status: 404, code: "UNKNOWN_CODE" })
        }
        const codeRow = codeResult.rows[0]

        const replay = await client.query(
            `SELECT status, points_awarded FROM referral_events
             WHERE source_app = $1 AND idempotency_key = $2`,
            [input.sourceApp, idempotencyKey]
        )
        if (replay.rows[0]) {
            const counted = await referralCount(client, normalized)
            await client.query("COMMIT")
            const replayStatus = replay.rows[0].status === "withheld" ? "recorded" : replay.rows[0].status
            return qualifyResult(
                replayStatus === "pending" ? "recorded" : replayStatus,
                parseInt(replay.rows[0].points_awarded, 10) || 0,
                counted
            )
        }

        const nonceResult = await client.query(
            `SELECT source_app, expires_at, used_at FROM referral_nonces WHERE nonce = $1 FOR UPDATE`,
            [nonce]
        )
        const nonceRow = nonceResult.rows[0]
        if (
            !nonceRow ||
            nonceRow.used_at ||
            nonceRow.source_app !== input.sourceApp ||
            new Date(nonceRow.expires_at).getTime() <= Date.now()
        ) {
            throw Object.assign(new Error(PUBLIC_REFERRAL_REJECTION), { status: 400 })
        }

        if (input.webhookSecret) {
            const message = attestationMessage({
                nonce,
                sourceApp: input.sourceApp,
                deviceId,
                canonicalEmail: canonical,
                event: input.event,
                idempotencyKey,
            })
            if (!attestationMatches(input.webhookSecret, message, attestation)) {
                throw Object.assign(new Error(PUBLIC_REFERRAL_REJECTION), { status: 400 })
            }
        }

        if (codeRow.banned_at) {
            await client.query(`UPDATE referral_nonces SET used_at = NOW() WHERE nonce = $1`, [nonce])
            await client.query("COMMIT")
            return qualifyResult("recorded", 0, await referralCount(pool, normalized))
        }

        const owners = await client.query(
            `SELECT email FROM global_users WHERE global_code = $1 OR id = $2`,
            [normalized, codeRow.global_user_id]
        )
        const ownerList = [codeRow.owner_email, ...owners.rows.map((row: { email: string }) => row.email)]
        const selfReferral = isSelfReferral(email, ownerList.filter(Boolean))

        const emailRows = await client.query(
            `SELECT * FROM referral_events WHERE canonical_email = $1 FOR UPDATE`,
            [canonical]
        )
        const own = emailRows.rows.find(
            (row: { referrer_code: string; source_app: string }) =>
                row.referrer_code === normalized && row.source_app === input.sourceApp
        )
        const someoneElse = emailRows.rows.some(
            (row: { referrer_code: string; source_app: string }) =>
                row.referrer_code !== normalized || row.source_app !== input.sourceApp
        )

        const deviceRows = await client.query(
            `SELECT id, canonical_email FROM referral_events WHERE device_id = $1 FOR UPDATE`,
            [deviceId]
        )
        const deviceBlocked = !deviceAllowsPerson(
            deviceRows.rows.map((row: { canonical_email: string }) => row.canonical_email),
            canonical
        )

        const withhold = async (reason: string) => {
            logError(`referral withheld: ${reason}`, new Error(reason))
            if (!own && !someoneElse && !deviceBlocked) {
                await client.query(
                    `INSERT INTO referral_events
                        (referrer_code, referred_email, canonical_email, device_id, source_app,
                         points_awarded, status, idempotency_key, withhold_reason)
                     VALUES ($1, $2, $3, $4, $5, 0, 'withheld', $6, $7)`,
                    [normalized, email, canonical, deviceId, input.sourceApp, idempotencyKey, reason]
                )
            }
            await client.query(`UPDATE referral_nonces SET used_at = NOW() WHERE nonce = $1`, [nonce])
            await client.query("COMMIT")
            const counted = await referralCount(pool, normalized)
            return qualifyResult("recorded", 0, counted)
        }

        if (selfReferral || someoneElse || deviceBlocked) {
            const reason = selfReferral ? "self_referral" : someoneElse ? "known_person" : "known_device"
            return await withhold(reason)
        }

        const confirms = input.event === rule.confirmOn
        if (own && (own.status === "confirmed" || own.status === "withheld")) {
            await client.query(`UPDATE referral_nonces SET used_at = NOW() WHERE nonce = $1`, [nonce])
            await client.query("COMMIT")
            const counted = await referralCount(pool, normalized)
            return qualifyResult(own.status === "withheld" ? "recorded" : "already_confirmed", 0, counted)
        }

        if (!confirms && own) {
            await client.query(`UPDATE referral_nonces SET used_at = NOW() WHERE nonce = $1`, [nonce])
            await client.query("COMMIT")
            const counted = await referralCount(pool, normalized)
            return qualifyResult("recorded", 0, counted)
        }

        const countedBefore = await referralCount(client, normalized)
        const rawPoints = confirms ? pointsForQualifyingEvent(countedBefore, rule.points) : 0
        const awardedToday = await client.query(
            `SELECT COALESCE(SUM(points_awarded), 0)::int AS awarded
             FROM referral_events
             WHERE referrer_code = $1 AND status = 'confirmed' AND clawed_back = false
               AND confirmed_at > NOW() - INTERVAL '1 day'`,
            [normalized]
        )
        const pointsAwarded = pointsWithinDailyCap(parseInt(awardedToday.rows[0].awarded, 10) || 0, rawPoints)
        const availableAt = holdUntil(new Date(), pointsAwarded)

        if (!own && !confirms) {
            await client.query(
                `INSERT INTO referral_events
                    (referrer_code, referred_email, canonical_email, device_id, source_app,
                     points_awarded, status, idempotency_key)
                 VALUES ($1, $2, $3, $4, $5, 0, 'pending', $6)`,
                [normalized, email, canonical, deviceId, input.sourceApp, idempotencyKey]
            )
        } else if (!own && confirms) {
            await client.query(
                `INSERT INTO referral_events
                    (referrer_code, referred_email, canonical_email, device_id, source_app,
                     points_awarded, status, confirmed_at, available_at, idempotency_key)
                 VALUES ($1, $2, $3, $4, $5, $6, 'confirmed', NOW(), $7, $8)`,
                [normalized, email, canonical, deviceId, input.sourceApp, pointsAwarded, availableAt, idempotencyKey]
            )
        } else {
            await client.query(
                `UPDATE referral_events
                 SET status = 'confirmed', points_awarded = $2, confirmed_at = NOW(),
                     available_at = $3, idempotency_key = $4
                 WHERE id = $1`,
                [own.id, pointsAwarded, availableAt, idempotencyKey]
            )
        }

        await client.query(`UPDATE referral_nonces SET used_at = NOW() WHERE nonce = $1`, [nonce])
        await client.query("COMMIT")
        const counted = await referralCount(pool, normalized)
        return {
            ...qualifyResult(confirms ? "confirmed" : "recorded", pointsAwarded, counted),
            availableAt: availableAt ? availableAt.toISOString() : null,
        }
    } catch (error) {
        await client.query("ROLLBACK")
        throw error
    } finally {
        client.release()
    }
}

export async function clawbackReferral(
    referrerCode: string,
    referredEmail: string,
    sourceApp: SourceApp,
    reason: "refund" | "cancellation" | "ban"
) {
    const normalized = referrerCode.trim().toUpperCase()
    const canonical = canonicalEmail(referredEmail)
    const client = await pool.connect()
    try {
        await client.query("BEGIN")
        await client.query(
            `INSERT INTO referral_balances (referrer_code, points_earned, points_spent)
             VALUES ($1, 0, 0) ON CONFLICT (referrer_code) DO NOTHING`,
            [normalized]
        )
        await client.query(
            "SELECT points_spent FROM referral_balances WHERE referrer_code = $1 FOR UPDATE",
            [normalized]
        )
        const existing = await client.query(
            `SELECT id, referrer_code, clawed_back FROM referral_events
             WHERE canonical_email = $1 AND source_app = $2
             FOR UPDATE`,
            [canonical, sourceApp]
        )
        const row = existing.rows.find(
            (item: { referrer_code: string }) => item.referrer_code === normalized
        )
        if (!row) {
            throw Object.assign(new Error(PUBLIC_REFERRAL_REJECTION), { status: 400 })
        }
        if (row.clawed_back) {
            await client.query("COMMIT")
            return { success: true, status: "already_clawed_back", pointsAwarded: 0 }
        }
        await client.query(
            `UPDATE referral_events SET clawed_back = true, withhold_reason = $2 WHERE id = $1`,
            [row.id, reason]
        )
        if (reason === "ban") {
            await client.query(
                `UPDATE referral_codes SET banned_at = COALESCE(banned_at, NOW()) WHERE code = $1`,
                [normalized]
            )
        }
        await client.query("COMMIT")
        return { success: true, status: "clawed_back", pointsAwarded: 0 }
    } catch (error) {
        await client.query("ROLLBACK")
        throw error
    } finally {
        client.release()
    }
}


export async function trackReferralEvent(
    code: string,
    eventType: string,
    deviceId: string,
    ipAddress?: string,
    userAgent?: string
) {
    const normalized = code.trim().toUpperCase()
    const recentEvent = await pool.query(
        `SELECT id FROM referral_tracking_events
         WHERE referrer_code = $1 AND event_type = $2 AND device_id = $3
           AND created_at > NOW() - INTERVAL '1 hour'`,
        [normalized, eventType, deviceId]
    )

    if (recentEvent.rows.length === 0) {
        await pool.query(
            `INSERT INTO referral_tracking_events (referrer_code, event_type, device_id, ip_address, user_agent)
             VALUES ($1, $2, $3, $4, $5)`,
            [normalized, eventType, deviceId, ipAddress ?? null, userAgent ?? null]
        )
    }
}

export async function validateReferralCode(code: string): Promise<boolean> {
    const normalized = code.trim().toUpperCase()
    if (!/^[A-Z]{2}-[A-Z0-9]{4,12}$|^[A-Z0-9]{4,12}$/.test(normalized)) {
        return false
    }
    const result = await pool.query("SELECT code FROM referral_codes WHERE code = $1", [normalized])
    return result.rows.length > 0
}
