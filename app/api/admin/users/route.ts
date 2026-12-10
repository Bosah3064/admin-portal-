import { DocumentSnapshot, FieldPath, Timestamp } from "firebase-admin/firestore";
import { AdminApiError, subscriptionIsActive, withAdmin } from "@/lib/admin-server";

const PAGE_SIZE = 50;

function decodeCursor(cursor: string) {
  try {
    return JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as {
      email?: unknown;
      uid?: unknown;
    };
  } catch {
    throw new AdminApiError("The page cursor is invalid.", 400);
  }
}

function encodeCursor(value: object) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function getProfileGrantIsActive(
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

function profileGrantIsExpired(
  profile: Record<string, unknown>,
  profileSubscription: Record<string, unknown> | null,
) {
  if (profile.is_pro !== true || !profileSubscription) return false;
  const rawExpiry =
    profileSubscription.expiryDate ?? profileSubscription.expiry_date;
  return Boolean(rawExpiry && !subscriptionIsActive(profileSubscription));
}

async function serializeUser(userDoc: DocumentSnapshot) {
  const profile = (userDoc.data() ?? {}) as Record<string, unknown>;
  const currentSubscriptionDoc = await userDoc.ref
    .collection("subscription")
    .doc("current")
    .get();
  const profileSubscription =
    profile.subscription && typeof profile.subscription === "object"
      ? (profile.subscription as Record<string, unknown>)
      : null;
  const currentSubscription = currentSubscriptionDoc.exists
    ? (currentSubscriptionDoc.data() as Record<string, unknown>)
    : null;
  const subscription = currentSubscription ?? profileSubscription;
  const currentIsActive =
    profile.is_pro !== false && subscriptionIsActive(currentSubscription);
  const isActive =
    getProfileGrantIsActive(profile, profileSubscription) || currentIsActive;
  const lastActive = profile.last_active;

  return {
    uid: userDoc.id,
    email: typeof profile.email === "string" ? profile.email : "",
    displayName:
      typeof profile.display_name === "string" ? profile.display_name : "",
    lastActiveAt:
      typeof lastActive === "string"
        ? lastActive
        : lastActive instanceof Timestamp
          ? lastActive.toDate().toISOString()
          : null,
    isActive,
    subscription: subscription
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
          expiryDate:
            typeof subscription.expiryDate === "string"
              ? subscription.expiryDate
              : typeof subscription.expiry_date === "string"
                ? subscription.expiry_date
                : null,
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

export async function GET(request: Request) {
  return withAdmin(request, async ({ db }) => {
    const url = new URL(request.url);
    const term = (url.searchParams.get("q") ?? "").trim().toLowerCase();
    const status = url.searchParams.get("status") ?? "all";
    const cursor = url.searchParams.get("cursor");

    if (term.length > 120) {
      throw new AdminApiError("Search text is too long.", 400);
    }
    if (status !== "all" && status !== "active") {
      throw new AdminApiError("The requested account filter is invalid.", 400);
    }

    let query = db
      .collection("users")
      .orderBy("email")
      .orderBy(FieldPath.documentId())
      .limit(PAGE_SIZE + 1);
    if (term) {
      query = query
        .where("email", ">=", term)
        .where("email", "<=", `${term}\uf8ff`);
    }
    if (cursor) {
      const decoded = decodeCursor(cursor);
      if (typeof decoded.email !== "string" || typeof decoded.uid !== "string") {
        throw new AdminApiError("The page cursor is invalid.", 400);
      }
      query = query.startAfter(decoded.email, decoded.uid);
    }

    const snapshot = await query.get();
    const pageDocs = snapshot.docs.slice(0, PAGE_SIZE);
    const serializedUsers = await Promise.all(pageDocs.map(serializeUser));
    const users =
      status === "active"
        ? serializedUsers.filter((user) => user.isActive)
        : serializedUsers;
    const lastDoc = pageDocs.at(-1);

    return {
      users,
      nextCursor:
        snapshot.docs.length > PAGE_SIZE && lastDoc
          ? encodeCursor({
              email: lastDoc.get("email") ?? "",
              uid: lastDoc.id,
            })
          : null,
    };
  });
}
