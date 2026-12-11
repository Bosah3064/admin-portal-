import { AdminApiError, withAdmin } from "@/lib/admin-server";

export async function GET(request: Request) {
  return withAdmin(request, async ({ db }) => {
    try {
      const now = new Date();
      const nowIso = now.toISOString();
      const gracePeriodStart = new Date(
        now.getTime() - 3 * 24 * 60 * 60 * 1000,
      ).toISOString();
      const [usersSnapshot, currentSubscriptions, gracePeriodSubscriptions] =
        await Promise.all([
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
        ]);
      const activeCurrentSubscriptionCount =
        currentSubscriptions.docs.filter((subscription) => {
          const status = subscription.get("status");
          return (
            typeof status !== "string" ||
            (status.toLowerCase() !== "revoked" &&
              status.toLowerCase() !== "inactive")
          );
        }).length;
      const autoRenewingGracePeriodCount = gracePeriodSubscriptions.docs.filter(
        (subscription) => {
          const data = subscription.data();
          const status =
            typeof data.status === "string" ? data.status.toLowerCase() : "";
          return (
            data.isAutoRenewing === true &&
            status !== "revoked" &&
            status !== "inactive"
          );
        },
      ).length;
      return {
        totalUsers: usersSnapshot.data().count,
        activeSubscriptions:
          activeCurrentSubscriptionCount + autoRenewingGracePeriodCount,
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
