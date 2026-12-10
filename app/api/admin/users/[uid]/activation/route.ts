import { randomUUID } from "node:crypto";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { AdminApiError, withAdmin } from "@/lib/admin-server";

type RouteContext = { params: Promise<{ uid: string }> };

export async function PATCH(request: Request, context: RouteContext) {
  return withAdmin(request, async ({ auth, db, email }) => {
    const { uid } = await context.params;
    if (!/^[A-Za-z0-9:_-]{1,128}$/.test(uid)) {
      throw new AdminApiError("The account ID is invalid.", 400);
    }

    let body: { active?: unknown; expiresOn?: unknown };
    try {
      const requestBody: unknown = await request.json();
      if (!requestBody || typeof requestBody !== "object") {
        throw new AdminApiError("The activation request is invalid.", 400);
      }
      body = requestBody as typeof body;
    } catch (error) {
      if (error instanceof AdminApiError) throw error;
      throw new AdminApiError("The activation request is invalid JSON.", 400);
    }
    if (typeof body.active !== "boolean") {
      throw new AdminApiError("Choose whether the account should be active.", 400);
    }

    let expiry: Date | null = null;
    if (body.active) {
      if (
        typeof body.expiresOn !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(body.expiresOn)
      ) {
        throw new AdminApiError("Choose a valid subscription expiry date.", 400);
      }
      expiry = new Date(`${body.expiresOn}T23:59:59.999Z`);
      if (Number.isNaN(expiry.getTime()) || expiry.getTime() <= Date.now()) {
        throw new AdminApiError("The expiry date must be in the future.", 400);
      }
    }

    let target;
    try {
      target = await auth.getUser(uid);
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "auth/user-not-found"
      ) {
        throw new AdminApiError(
          "No Firebase Auth account exists for this ID.",
          404,
        );
      }
      throw error;
    }

    const profileRef = db.collection("users").doc(uid);
    const subscriptionRef = profileRef.collection("subscription").doc("current");
    const profileSnapshot = await profileRef.get();
    const subscriptionSnapshot = await subscriptionRef.get();
    const currentProfile = profileSnapshot.data() ?? {};
    const rawProfileSubscription = currentProfile.subscription;
    const profileSubscription =
      rawProfileSubscription &&
      typeof rawProfileSubscription === "object" &&
      !Array.isArray(rawProfileSubscription)
        ? (rawProfileSubscription as Record<string, unknown>)
        : {};
    const previousSubscription: Record<string, unknown> =
      subscriptionSnapshot.data() ?? profileSubscription;
    const now = new Date();
    const orderId = `ADMIN-${uid}-${randomUUID()}`;
    const planTitle = "Tapflow VIP Pro (Manual Activation)";
    const subscription = {
      ...previousSubscription,
      planId: "tapflow_manual_subscription",
      planTitle,
      priceFormatted: "Manual activation (no payment)",
      purchaseDate: now.toISOString(),
      expiryDate: (expiry ?? now).toISOString(),
      renewalDate: (expiry ?? now).toISOString(),
      isAutoRenewing: false,
      orderId,
      paymentMethod: "Manual Admin Activation",
      isTrial: false,
      status: body.active ? "active" : "revoked",
      source: "vercel_admin_portal",
      updatedAt: FieldValue.serverTimestamp(),
    };
    const batch = db.batch();
    batch.set(
      profileRef,
      {
        id: uid,
        email: target.email ?? currentProfile.email ?? "",
        display_name:
          target.displayName ?? currentProfile.display_name ?? "",
        is_pro: body.active,
        subscription,
        subscription_updated_at: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    batch.set(subscriptionRef, subscription, { merge: true });
    batch.set(
      profileRef.collection("payment_history").doc(orderId),
      subscription,
    );
    batch.set(db.collection("receipts").doc(orderId), {
      order_id: orderId,
      user_id: uid,
      user_email: target.email ?? "",
      plan_title: planTitle,
      price: "Manual activation (no payment)",
      status: body.active ? "ADMIN_GRANTED" : "ADMIN_REVOKED",
      purchase_date: Timestamp.fromDate(now),
      expiry_date: Timestamp.fromDate(expiry ?? now),
      payment_method: "Manual Admin Activation",
      source: "vercel_admin_portal",
    });
    batch.set(db.collection("admin_audit_log").doc(orderId), {
      actor_email: email,
      target_uid: uid,
      target_email: target.email ?? "",
      action: body.active ? "activate" : "deactivate",
      previous_is_pro: currentProfile.is_pro === true,
      is_pro: body.active,
      expires_at: expiry ? Timestamp.fromDate(expiry) : null,
      created_at: FieldValue.serverTimestamp(),
    });
    await batch.commit();

    return {
      uid,
      active: body.active,
      expiresAt: expiry?.toISOString() ?? null,
      message: body.active
        ? "Tapflow access activated."
        : "Tapflow access deactivated.",
    };
  });
}
