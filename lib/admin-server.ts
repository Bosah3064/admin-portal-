import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { NextResponse } from "next/server";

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
