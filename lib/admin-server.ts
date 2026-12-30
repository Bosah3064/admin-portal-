import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth, type Auth, type UserRecord } from "firebase-admin/auth";
import {
  getFirestore,
  Timestamp,
  type Firestore,
} from "firebase-admin/firestore";
import { NextResponse } from "next/server";

export type UserTeamSummary = {
  id: string;
  name: string;
  isActive: boolean;
};

export type AccessType =
  | "paid"
  | "manual"
  | "team"
  | "paid+team"
  | "manual+team"
  | "free";

export class AdminApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function getAdminApp() {
  const existing = getApps().find((app) => app.name === "tapflow-admin");
  if (existing) return existing;

  const serializedAccount = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!serializedAccount) {
    throw new AdminApiError("The server Firebase service account is not configured.", 500);
  }

  let serviceAccount: {
    project_id?: string;
    client_email?: string;
    private_key?: string;
  };
  try {
    serviceAccount = JSON.parse(serializedAccount);
  } catch {
    throw new AdminApiError("The server Firebase service account is invalid JSON.", 500);
  }

  if (
    !serviceAccount.project_id ||
    !serviceAccount.client_email ||
    !serviceAccount.private_key
  ) {
    throw new AdminApiError("The server Firebase service account is incomplete.", 500);
  }
  const webProjectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  if (webProjectId && serviceAccount.project_id !== webProjectId) {
    throw new AdminApiError(
      "The Firebase web configuration and service account must use the same project.",
      500,
    );
  }

  return initializeApp(
    {
      credential: cert({
        projectId: serviceAccount.project_id,
        clientEmail: serviceAccount.client_email,
        privateKey: serviceAccount.private_key.replace(/\\n/g, "\n"),
      }),
    },
    "tapflow-admin",
  );
}

export async function requireAdmin(request: Request) {
  const authorization = request.headers.get("authorization");
  const token = authorization?.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : "";
  if (!token) throw new AdminApiError("Sign in is required.", 401);

  const app = getAdminApp();
  let decodedToken;
  try {
    decodedToken = await getAuth(app).verifyIdToken(token, true);
  } catch (error) {
    console.error(
      "[tapflow-admin-api] Firebase ID token verification failed:",
      error instanceof Error ? error.message : "Unknown verification error.",
    );
    throw new AdminApiError(
      "Your session is invalid or expired. Sign in again, and check that Vercel uses the same Firebase project as the app.",
      401,
    );
  }

  const email = decodedToken.email?.trim().toLowerCase();
  const allowedEmails = new Set(
    (process.env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean),
  );
  if (allowedEmails.size === 0) {
    throw new AdminApiError(
      "Admin access is not configured for this deployment. Set ADMIN_EMAILS in Vercel and redeploy.",
      500,
    );
  }
  if (!email) {
    throw new AdminApiError(
      "The signed-in Firebase account does not have an email address.",
      403,
    );
  }
  if (decodedToken.email_verified !== true) {
    throw new AdminApiError(
      "The signed-in Firebase email is not verified. Verify it in Firebase Authentication and sign in again.",
      403,
    );
  }
  if (!allowedEmails.has(email)) {
    throw new AdminApiError(
      "The signed-in Firebase email is not in this deployment's ADMIN_EMAILS allowlist. Check the email shown in the portal against the Vercel value and deployment environment.",
      403,
    );
  }

  return {
    email,
    auth: getAuth(getAdminApp()),
    db: getFirestore(getAdminApp()),
  };
}

export async function withAdmin(
  request: Request,
  handler: (admin: Awaited<ReturnType<typeof requireAdmin>>) => Promise<unknown>,
) {
  try {
    const admin = await requireAdmin(request);
    return NextResponse.json(await handler(admin), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof AdminApiError) {
      return NextResponse.json(
        { error: error.message },
        {
          status: error.status,
          headers: { "Cache-Control": "no-store" },
        },
      );
    }
    console.error("[tapflow-admin-api] Request failed:", error);
    return NextResponse.json(
      { error: "The admin request failed. Check the server logs." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export function subscriptionIsActive(subscription: Record<string, unknown> | null) {
  if (
    !subscription ||
    (typeof subscription.status === "string" &&
      subscription.status.toLowerCase() === "revoked")
  ) {
    return false;
  }
  const rawExpiry = subscription.expiryDate ?? subscription.expiry_date;
  if (!rawExpiry) return false;

  const expiry =
    typeof rawExpiry === "string"
      ? new Date(rawExpiry)
      : rawExpiry instanceof Date
        ? rawExpiry
        : rawExpiry instanceof Timestamp
          ? rawExpiry.toDate()
          : null;
  if (!expiry || Number.isNaN(expiry.getTime())) return false;

  const gracePeriod =
    subscription.isAutoRenewing === true ||
    subscription.is_auto_renewing === true
      ? 3 * 24 * 60 * 60 * 1000
      : 0;
  return Date.now() <= expiry.getTime() + gracePeriod;
}

export function toIsoString(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (typeof value === "string") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  return null;
}

export function getProfileGrantIsActive(
  profile: Record<string, unknown>,
  profileSubscription: Record<string, unknown> | null,
) {
  if (profile.is_pro !== true) return false;
  if (!profileSubscription) return true;
  if (
    typeof profileSubscription.status === "string" &&
    profileSubscription.status.toLowerCase() === "revoked"
  ) {
    return false;
  }
  const rawExpiry =
    profileSubscription.expiryDate ?? profileSubscription.expiry_date;
  return !rawExpiry || subscriptionIsActive(profileSubscription);
}

export function isManualSubscription(
  subscription: Record<string, unknown> | null,
) {
  if (!subscription) return false;
  const planId =
    typeof subscription.planId === "string"
      ? subscription.planId.toLowerCase()
      : "";
  const source =
    typeof subscription.source === "string"
      ? subscription.source.toLowerCase()
      : "";
  const paymentMethod =
    typeof subscription.paymentMethod === "string"
      ? subscription.paymentMethod.toLowerCase()
      : typeof subscription.payment_method === "string"
        ? subscription.payment_method.toLowerCase()
        : "";
  return (
    planId === "tapflow_manual_subscription" ||
    source === "vercel_admin_portal" ||
    paymentMethod.includes("manual")
  );
}

export function isTeamAccessSubscription(
  subscription: Record<string, unknown> | null,
) {
  if (!subscription) return false;
  const planId =
    typeof subscription.planId === "string"
      ? subscription.planId.toLowerCase()
      : "";
  const status =
    typeof subscription.status === "string"
      ? subscription.status.toLowerCase()
      : "";
  const paymentMethod =
    typeof subscription.paymentMethod === "string"
      ? subscription.paymentMethod.toLowerCase()
      : typeof subscription.payment_method === "string"
        ? subscription.payment_method.toLowerCase()
        : "";
  return (
    planId.includes("team") ||
    status === "team_access" ||
    paymentMethod.includes("team access")
  );
}

export function computeAccessDetails(
  profile: Record<string, unknown>,
  currentSubscription: Record<string, unknown> | null,
  teams: UserTeamSummary[],
) {
  const profileSubscription =
    profile.subscription &&
    typeof profile.subscription === "object" &&
    !Array.isArray(profile.subscription)
      ? (profile.subscription as Record<string, unknown>)
      : null;
  const subscription = currentSubscription ?? profileSubscription;
  const currentIsActive =
    profile.is_pro !== false && subscriptionIsActive(currentSubscription);
  const rawHasSubscription =
    getProfileGrantIsActive(profile, profileSubscription) || currentIsActive;
  const isTeamSub = isTeamAccessSubscription(subscription);
  const activeTeams = teams.filter((team) => team.isActive);
  const hasTeamAccess = activeTeams.length > 0;
  // Don't double-count a synced team-access subscription record as a separate paid/manual grant
  const hasSubscriptionAccess = rawHasSubscription && !isTeamSub;
  const isManualGrant =
    hasSubscriptionAccess && isManualSubscription(subscription);
  const isActive = hasSubscriptionAccess || hasTeamAccess || rawHasSubscription;
  const hasDuplicateAccess = hasSubscriptionAccess && hasTeamAccess;

  let accessType: AccessType = "free";
  if (hasSubscriptionAccess && hasTeamAccess) {
    accessType = isManualGrant ? "manual+team" : "paid+team";
  } else if (hasSubscriptionAccess) {
    accessType = isManualGrant ? "manual" : "paid";
  } else if (hasTeamAccess || (rawHasSubscription && isTeamSub)) {
    accessType = "team";
  }

  return {
    subscription,
    isActive,
    hasSubscriptionAccess,
    isManualGrant,
    hasTeamAccess,
    hasDuplicateAccess,
    accessType,
    serializedSubscription: subscription
      ? {
          planTitle:
            typeof subscription.planTitle === "string"
              ? subscription.planTitle
              : typeof subscription.plan_title === "string"
                ? subscription.plan_title
                : "Tapflow VIP Pro",
          planId:
            typeof subscription.planId === "string"
              ? subscription.planId
              : typeof subscription.productId === "string"
                ? subscription.productId
                : "",
          expiryDate: toIsoString(
            subscription.expiryDate ?? subscription.expiry_date,
          ),
          status:
            typeof subscription.status === "string"
              ? subscription.status
              : isActive
                ? "active"
                : "inactive",
        }
      : null,
  };
}

export async function loadAuthUsersMap(
  auth: Auth,
  uids: string[],
): Promise<Map<string, UserRecord>> {
  const uniqueUids = [...new Set(uids.filter(Boolean))];
  const map = new Map<string, UserRecord>();
  for (let offset = 0; offset < uniqueUids.length; offset += 100) {
    const batch = uniqueUids
      .slice(offset, offset + 100)
      .map((uid) => ({ uid }));
    if (batch.length === 0) continue;
    try {
      const result = await auth.getUsers(batch);
      for (const user of result.users) {
        map.set(user.uid, user);
      }
    } catch (error) {
      console.error(
        "[tapflow-admin-api] Failed to batch-load Firebase Auth users:",
        error instanceof Error ? error.message : "Unknown error",
      );
    }
  }
  return map;
}

export function extractAuthMetadata(
  authUser: UserRecord | undefined,
  profile: Record<string, unknown>,
) {
  const registeredAt =
    toIsoString(authUser?.metadata.creationTime) ??
    toIsoString(profile.created_at ?? profile.createdAt);
  const lastSignInAt = toIsoString(authUser?.metadata.lastSignInTime);
  const lastActiveAt = toIsoString(profile.last_active ?? profile.lastActive);
  const providers = authUser
    ? [
        ...new Set(
          authUser.providerData
            .map((provider) => provider.providerId)
            .filter(Boolean),
        ),
      ]
    : [];
  return {
    registeredAt,
    lastSignInAt,
    lastActiveAt,
    emailVerified: authUser?.emailVerified ?? false,
    disabled: authUser?.disabled ?? false,
    authExists: Boolean(authUser),
    providers,
  };
}

export async function loadTeamsIndex(db: Firestore) {
  const snapshot = await db.collection("free_access_teams").get();
  const teamsByUid = new Map<string, UserTeamSummary[]>();
  const teamDocs = snapshot.docs
    .map((doc) => {
      const data = doc.data();
      const summary: UserTeamSummary = {
        id: doc.id,
        name: typeof data.name === "string" && data.name.trim() ? data.name.trim() : doc.id,
        isActive: data.is_active !== false,
      };
      const memberUids = Array.isArray(data.member_uids)
        ? [
            ...new Set(
              data.member_uids.filter(
                (uid): uid is string => typeof uid === "string" && uid.length > 0,
              ),
            ),
          ]
        : [];
      for (const uid of memberUids) {
        const list = teamsByUid.get(uid) ?? [];
        list.push(summary);
        teamsByUid.set(uid, list);
      }
      return { id: doc.id, data, summary, memberUids };
    })
    .sort((a, b) => a.summary.name.localeCompare(b.summary.name));

  return { teamDocs, teamsByUid };
}
