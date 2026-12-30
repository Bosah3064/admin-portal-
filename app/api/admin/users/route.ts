import { FieldPath } from "firebase-admin/firestore";
import {
  AdminApiError,
  computeAccessDetails,
  extractAuthMetadata,
  loadAuthUsersMap,
  loadTeamsIndex,
  withAdmin,
} from "@/lib/admin-server";

const PAGE_SIZE = 50;
const ALLOWED_STATUS_FILTERS = new Set(["all", "active", "team", "free"]);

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

export async function GET(request: Request) {
  return withAdmin(request, async ({ auth, db }) => {
    const url = new URL(request.url);
    const term = (url.searchParams.get("q") ?? "").trim().toLowerCase();
    const status = url.searchParams.get("status") ?? "all";
    const cursor = url.searchParams.get("cursor");

    if (term.length > 120) {
      throw new AdminApiError("Search text is too long.", 400);
    }
    if (!ALLOWED_STATUS_FILTERS.has(status)) {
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

    const [snapshot, { teamsByUid }] = await Promise.all([
      query.get(),
      loadTeamsIndex(db),
    ]);
    const pageDocs = snapshot.docs.slice(0, PAGE_SIZE);
    const pageUids = pageDocs.map((doc) => doc.id);

    const [authMap, currentSubDocs] = await Promise.all([
      loadAuthUsersMap(auth, pageUids),
      pageDocs.length > 0
        ? db.getAll(
            ...pageDocs.map((doc) =>
              doc.ref.collection("subscription").doc("current"),
            ),
          )
        : Promise.resolve([]),
    ]);

    const serializedUsers = pageDocs.map((userDoc, index) => {
      const profile = (userDoc.data() ?? {}) as Record<string, unknown>;
      const authUser = authMap.get(userDoc.id);
      const currentSubDoc = currentSubDocs[index];
      const currentSubscription =
        currentSubDoc && currentSubDoc.exists
          ? ((currentSubDoc.data() ?? {}) as Record<string, unknown>)
          : null;
      const teams = teamsByUid.get(userDoc.id) ?? [];
      const access = computeAccessDetails(profile, currentSubscription, teams);
      const meta = extractAuthMetadata(authUser, profile);
      const email =
        typeof profile.email === "string" && profile.email.trim()
          ? profile.email.trim()
          : (authUser?.email ?? "");
      const displayName =
        typeof profile.display_name === "string" && profile.display_name.trim()
          ? profile.display_name.trim()
          : (authUser?.displayName ?? "");

      return {
        uid: userDoc.id,
        email,
        displayName,
        registeredAt: meta.registeredAt,
        lastSignInAt: meta.lastSignInAt,
        lastActiveAt: meta.lastActiveAt,
        emailVerified: meta.emailVerified,
        disabled: meta.disabled,
        authExists: meta.authExists,
        providers: meta.providers,
        isActive: access.isActive,
        hasSubscriptionAccess: access.hasSubscriptionAccess,
        isManualGrant: access.isManualGrant,
        hasTeamAccess: access.hasTeamAccess,
        hasDuplicateAccess: access.hasDuplicateAccess,
        accessType: access.accessType,
        teams,
        subscription: access.serializedSubscription,
      };
    });

    const users =
      status === "active"
        ? serializedUsers.filter((user) => user.isActive)
        : status === "team"
          ? serializedUsers.filter((user) => user.hasTeamAccess)
          : status === "free"
            ? serializedUsers.filter((user) => !user.isActive)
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
