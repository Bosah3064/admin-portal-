import type { QueryDocumentSnapshot } from "firebase-admin/firestore";
import {
  AdminApiError,
  isTeamAccessSubscription,
  loadTeamsIndex,
  withAdmin,
} from "@/lib/admin-server";

export async function GET(request: Request) {
  return withAdmin(request, async ({ db }) => {
    try {
      const now = new Date();
      const nowIso = now.toISOString();
      const gracePeriodStart = new Date(
        now.getTime() - 3 * 24 * 60 * 60 * 1000,
      ).toISOString();
      const [
        usersSnapshot,
        currentSubscriptions,
        gracePeriodSubscriptions,
        { teamDocs },
      ] = await Promise.all([
        db.collection("users").count().get(),
        db
          .collectionGroup("subscription")
          .where("expiryDate", ">", nowIso)
          .get(),
        db
          .collectionGroup("subscription")
          .where("expiryDate", ">", gracePeriodStart)
          .where("expiryDate", "<=", nowIso)
          .get(),
        loadTeamsIndex(db),
      ]);

      const subscribedUids = new Set<string>();
      const recordActiveSubscription = (
        subscription: QueryDocumentSnapshot,
        requireAutoRenew: boolean,
      ) => {
        const data = subscription.data() as Record<string, unknown>;
        const status =
          typeof data.status === "string" ? data.status.toLowerCase() : "";
        if (status === "revoked" || status === "inactive") return;
        if (requireAutoRenew && data.isAutoRenewing !== true) return;
        if (isTeamAccessSubscription(data)) return;
        const uid = subscription.ref.parent.parent?.id ?? subscription.ref.path;
        subscribedUids.add(uid);
      };

      for (const subscription of currentSubscriptions.docs) {
        recordActiveSubscription(subscription, false);
      }
      for (const subscription of gracePeriodSubscriptions.docs) {
        recordActiveSubscription(subscription, true);
      }

      const teamAccessUids = new Set<string>();
      for (const team of teamDocs) {
        if (!team.summary.isActive) continue;
        for (const uid of team.memberUids) {
          teamAccessUids.add(uid);
        }
      }

      const overlapUids = new Set<string>();
      for (const uid of teamAccessUids) {
        if (subscribedUids.has(uid)) {
          overlapUids.add(uid);
        }
      }

      const totalWithAccessUids = new Set([
        ...subscribedUids,
        ...teamAccessUids,
      ]);

      return {
        totalUsers: usersSnapshot.data().count,
        activeSubscriptions: subscribedUids.size,
        teamAccessUsers: teamAccessUids.size,
        overlapUsers: overlapUids.size,
        totalWithAccess: totalWithAccessUids.size,
      };
    } catch (error) {
      console.error("[tapflow-admin-api] Could not load dashboard stats:", error);
      if (
        error !== null &&
        typeof error === "object" &&
        "code" in error &&
        error.code === 9
      ) {
        throw new AdminApiError(
          "Firestore needs the collection-group index for subscription expiryDate. Deploy firestore.indexes.json or create the index in Firebase Console.",
          503,
        );
      }
      throw new AdminApiError("Could not load account totals.", 500);
    }
  });
}
