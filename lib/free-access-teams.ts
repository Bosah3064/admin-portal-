import type { Auth } from "firebase-admin/auth";
import type {
  DocumentData,
  DocumentSnapshot,
  Firestore,
} from "firebase-admin/firestore";
import {
  computeAccessDetails,
  extractAuthMetadata,
  loadAuthUsersMap,
  toIsoString,
  type UserTeamSummary,
} from "@/lib/admin-server";

export async function serializeFreeAccessTeam(
  db: Firestore,
  id: string,
  data: DocumentData,
  options?: {
    auth?: Auth;
    teamsByUid?: Map<string, UserTeamSummary[]>;
  },
) {
  const memberUids = Array.isArray(data.member_uids)
    ? [
        ...new Set(
          data.member_uids.filter(
            (uid): uid is string => typeof uid === "string" && uid.length > 0,
          ),
        ),
      ]
    : [];

  const profiles: DocumentSnapshot[] = [];
  const subscriptions: DocumentSnapshot[] = [];
  for (let offset = 0; offset < memberUids.length; offset += 100) {
    const chunk = memberUids.slice(offset, offset + 100);
    const profileRefs = chunk.map((uid) => db.collection("users").doc(uid));
    const subRefs = chunk.map((uid) =>
      db.collection("users").doc(uid).collection("subscription").doc("current"),
    );
    const [profileBatch, subBatch] = await Promise.all([
      db.getAll(...profileRefs),
      db.getAll(...subRefs),
    ]);
    profiles.push(...profileBatch);
    subscriptions.push(...subBatch);
  }

  const authMap = options?.auth
    ? await loadAuthUsersMap(options.auth, memberUids)
    : new Map();
  const profileByUid = new Map(
    profiles.map((profile) => [profile.id, (profile.data() ?? {}) as Record<string, unknown>]),
  );
  const subByUid = new Map(
    subscriptions.map((sub, index) => [
      memberUids[index],
      sub.exists ? ((sub.data() ?? {}) as Record<string, unknown>) : null,
    ]),
  );

  const teamName =
    typeof data.name === "string" && data.name.trim() ? data.name.trim() : id;
  const isActive = data.is_active !== false;

  const members = memberUids
    .map((uid) => {
      const profile = profileByUid.get(uid) ?? {};
      const authUser = authMap.get(uid);
      const userTeams = options?.teamsByUid?.get(uid) ?? [
        { id, name: teamName, isActive },
      ];
      const otherTeams = userTeams.filter((team) => team.id !== id);
      const access = computeAccessDetails(
        profile,
        subByUid.get(uid) ?? null,
        userTeams,
      );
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
        uid,
        email,
        displayName,
        registeredAt: meta.registeredAt,
        lastSignInAt: meta.lastSignInAt,
        lastActiveAt: meta.lastActiveAt,
        emailVerified: meta.emailVerified,
        authExists: meta.authExists,
        providers: meta.providers,
        hasSubscriptionAccess: access.hasSubscriptionAccess,
        isManualGrant: access.isManualGrant,
        subscriptionPlanTitle: access.hasSubscriptionAccess
          ? (access.serializedSubscription?.planTitle ?? "Tapflow VIP Pro")
          : null,
        otherTeams,
      };
    })
    .sort((a, b) =>
      (a.email || a.displayName || a.uid).localeCompare(
        b.email || b.displayName || b.uid,
      ),
    );

  return {
    id,
    name: teamName,
    isActive,
    createdAt: toIsoString(data.created_at),
    updatedAt: toIsoString(data.updated_at),
    members,
  };
}
