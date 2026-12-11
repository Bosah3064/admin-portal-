import { Timestamp } from "firebase-admin/firestore";
import { AdminApiError, withAdmin } from "@/lib/admin-server";

type RouteContext = { params: Promise<{ uid: string }> };

function toIsoString(value: unknown): string | null {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  return null;
}

export async function GET(request: Request, context: RouteContext) {
  return withAdmin(request, async ({ db }) => {
    const { uid } = await context.params;
    if (!/^[A-Za-z0-9:_-]{1,128}$/.test(uid)) {
      throw new AdminApiError("The account ID is invalid.", 400);
    }

    const snapshot = await db
      .collection("users")
      .doc(uid)
      .collection("payment_history")
      .limit(100)
      .get();
    const payments = snapshot.docs
      .map((document) => {
        const data = document.data();
        return {
          id: document.id,
          plan:
            typeof data.planTitle === "string"
              ? data.planTitle
              : typeof data.plan_title === "string"
                ? data.plan_title
                : "Tapflow subscription",
          amount:
            typeof data.priceFormatted === "string"
              ? data.priceFormatted
              : typeof data.price === "string"
                ? data.price
                : "—",
          paymentMethod:
            typeof data.paymentMethod === "string"
              ? data.paymentMethod
              : typeof data.payment_method === "string"
                ? data.payment_method
                : "—",
          status: typeof data.status === "string" ? data.status : "Recorded",
          purchasedAt: toIsoString(
            data.purchaseDate ?? data.purchase_date ?? data.createdAt,
          ),
        };
      })
      .sort((left, right) => {
        if (!left.purchasedAt) return 1;
        if (!right.purchasedAt) return -1;
        return right.purchasedAt.localeCompare(left.purchasedAt);
      });

    return { payments };
  });
}
