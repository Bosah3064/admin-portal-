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
            .count()
            .get(),
          db
            .collectionGroup("subscription")
            .where("isAutoRenewing", "==", true)
            .where("expiryDate", ">", gracePeriodStart)
            .where("expiryDate", "<=", nowIso)
            .count()
            .get(),
        ]);
      return {
        totalUsers: usersSnapshot.data().count,
        activeSubscriptions:
          currentSubscriptions.data().count +
          gracePeriodSubscriptions.data().count,
      };
    } catch (error) {
      console.error("[tapflow-admin-api] Could not load dashboard stats:", error);
      throw new AdminApiError("Could not load account totals.", 500);
    }
  });
}
