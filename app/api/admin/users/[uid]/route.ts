import { createHash } from "node:crypto";
import {
  FieldValue,
  type Firestore,
  type WriteBatch,
} from "firebase-admin/firestore";
import { AdminApiError, withAdmin } from "@/lib/admin-server";

type RouteContext = { params: Promise<{ uid: string }> };
type BatchOperation = (batch: WriteBatch) => void;

function isAuthUserNotFound(error: unknown) {
  return (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "auth/user-not-found"
  );
}

function uniqueDocs<T extends { ref: { path: string } }>(
  snapshots: Array<{ docs: T[] }>,
) {
  const docs = new Map<string, T>();
  for (const snapshot of snapshots) {
    for (const doc of snapshot.docs) docs.set(doc.ref.path, doc);
  }
  return [...docs.values()];
}

async function commitOperations(
  db: Firestore,
  operations: BatchOperation[],
) {
  for (let offset = 0; offset < operations.length; offset += 450) {
    const batch = db.batch();
    operations.slice(offset, offset + 450).forEach((operation) => operation(batch));
    await batch.commit();
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  return withAdmin(request, async ({ auth, db, email: actorEmail }) => {
    const { uid } = await context.params;
    if (!/^[A-Za-z0-9:_-]{1,128}$/.test(uid)) {
      throw new AdminApiError("The account ID is invalid.", 400);
    }

    let body: { confirmUid?: unknown };
    try {
      const requestBody: unknown = await request.json();
      if (!requestBody || typeof requestBody !== "object") {
        throw new AdminApiError("The deletion confirmation is invalid.", 400);
      }
      body = requestBody as typeof body;
    } catch (error) {
      if (error instanceof AdminApiError) throw error;
      throw new AdminApiError("The deletion request is invalid JSON.", 400);
    }
    if (body.confirmUid !== uid) {
      throw new AdminApiError(
        "Type the exact Firebase UID to confirm account deletion.",
        400,
      );
    }

    const profileRef = db.collection("users").doc(uid);
    const profileSnapshot = await profileRef.get();
    const profile = profileSnapshot.data() ?? {};
    const targetEmails = new Set<string>();
    if (typeof profile.email === "string" && profile.email) {
      targetEmails.add(profile.email);
    }
    let authUserExists = true;
    try {
      const target = await auth.getUser(uid);
      if (target.email) targetEmails.add(target.email);
    } catch (error) {
      if (!isAuthUserNotFound(error)) throw error;
      authUserExists = false;
    }

    const uidHash = createHash("sha256").update(uid).digest("hex");
    const deletedAccountRef = db.collection("deleted_accounts").doc(uid);
    const deletionAuditRef = db
      .collection("admin_audit_log")
      .doc(`DELETION-${uidHash}`);

    await deletedAccountRef.set(
      {
        uid_hash: uidHash,
        status: "pending",
        actor_email: actorEmail,
        requested_at: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    if (authUserExists) {
      await auth.updateUser(uid, { disabled: true });
      await auth.revokeRefreshTokens(uid);
    }

    const receiptQueries = [
      db.collection("receipts").where("user_id", "==", uid).get(),
      db.collection("receipts").where("userId", "==", uid).get(),
    ];
    const auditQueries = [
      db.collection("admin_audit_log").where("target_uid", "==", uid).get(),
    ];
    for (const targetEmail of targetEmails) {
      receiptQueries.push(
        db.collection("receipts").where("user_email", "==", targetEmail).get(),
        db.collection("receipts").where("userEmail", "==", targetEmail).get(),
      );
      auditQueries.push(
        db
          .collection("admin_audit_log")
          .where("target_email", "==", targetEmail)
          .get(),
      );
    }

    const [receiptSnapshots, auditSnapshots, teamSnapshot, promoSnapshot] =
      await Promise.all([
        Promise.all(receiptQueries),
        Promise.all(auditQueries),
        db
          .collection("free_access_teams")
          .where("member_uids", "array-contains", uid)
          .get(),
        db
          .collection("promo_codes")
          .where("redeemed_by", "array-contains", uid)
          .get(),
      ]);

    const operations: BatchOperation[] = [];
    for (const receipt of uniqueDocs(receiptSnapshots)) {
      const data = receipt.data() as Record<string, unknown>;
      const status =
        typeof data.status === "string" ? data.status.toUpperCase() : "";
      const price =
        typeof data.price === "string" ? data.price.toLowerCase() : "";
      const paymentMethod =
        typeof data.payment_method === "string"
          ? data.payment_method.toLowerCase()
          : "";
      const isNonPayment =
        ["ADMIN_GRANTED", "ADMIN_REVOKED", "TEAM_ACCESS"].includes(status) ||
        price.includes("no payment") ||
        paymentMethod.includes("manual") ||
        paymentMethod.includes("team access");

      if (isNonPayment) {
        operations.push((batch) => batch.delete(receipt.ref));
      } else {
        operations.push((batch) =>
          batch.update(receipt.ref, {
            user_id: FieldValue.delete(),
            userId: FieldValue.delete(),
            user_email: FieldValue.delete(),
            userEmail: FieldValue.delete(),
            uid: FieldValue.delete(),
            user_uid: FieldValue.delete(),
            email: FieldValue.delete(),
            purchase_token: FieldValue.delete(),
            owner_redacted: true,
            account_deleted_at: FieldValue.serverTimestamp(),
          }),
        );
      }
    }

    for (const audit of uniqueDocs(auditSnapshots)) {
      operations.push((batch) => batch.delete(audit.ref));
    }
    for (const team of teamSnapshot.docs) {
      operations.push((batch) =>
        batch.update(team.ref, {
          member_uids: FieldValue.arrayRemove(uid),
        }),
      );
    }
    for (const promo of promoSnapshot.docs) {
      operations.push((batch) =>
        batch.update(promo.ref, {
          redeemed_by: FieldValue.arrayRemove(uid),
        }),
      );
    }
    await commitOperations(db, operations);

    if (authUserExists) {
      try {
        await auth.deleteUser(uid);
      } catch (error) {
        if (!isAuthUserNotFound(error)) throw error;
      }
    }

    await db.recursiveDelete(profileRef);

    const completionBatch = db.batch();
    completionBatch.set(
      deletedAccountRef,
      {
        status: "completed",
        deleted_at: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    completionBatch.set(
      deletionAuditRef,
      {
        action: "delete_account",
        actor_email: actorEmail,
        target_uid_hash: uidHash,
        target_identity_redacted: true,
        created_at: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    await completionBatch.commit();

    return {
      message:
        "Firebase account data was deleted. Anonymized financial receipts and a minimal deletion audit record were retained.",
    };
  });
}
