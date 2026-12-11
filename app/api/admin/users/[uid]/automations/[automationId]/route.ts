import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { AdminApiError, withAdmin } from "@/lib/admin-server";

type RouteContext = {
  params: Promise<{ uid: string; automationId: string }>;
};

const allowedUnits = ["milliseconds", "seconds", "minutes"];
const allowedClickTypes = ["singleTap", "doubleTap", "longPress"];
const allowedButtons = ["tap", "swipeUp", "swipeDown", "swipeLeft", "swipeRight"];
const allowedStopConditions = ["manual", "afterClicks", "afterDuration"];
const allowedActivationModes = ["toggle", "holdToRun"];

function isIntegerInRange(value: unknown, min: number, max: number) {
  return Number.isInteger(value) && Number(value) >= min && Number(value) <= max;
}

async function getAutomationRef(
  db: Firestore,
  uid: string,
  automationId: string,
) {
  if (
    !/^[A-Za-z0-9:_-]{1,128}$/.test(uid) ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(automationId)
  ) {
    throw new AdminApiError("The account or automation ID is invalid.", 400);
  }
  const ref = db
    .collection("users")
    .doc(uid)
    .collection("automations")
    .doc(automationId);
  const snapshot = await ref.get();
  if (!snapshot.exists) {
    throw new AdminApiError("The saved automation was not found.", 404);
  }
  return { ref, snapshot };
}

export async function PATCH(request: Request, context: RouteContext) {
  return withAdmin(request, async ({ db, email: actorEmail }) => {
    const { uid, automationId } = await context.params;
    const { ref, snapshot } = await getAutomationRef(db, uid, automationId);
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await request.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Invalid body");
      }
      body = parsed as Record<string, unknown>;
    } catch {
      throw new AdminApiError("The automation update is invalid JSON.", 400);
    }

    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (
      !name ||
      name.length > 80 ||
      !isIntegerInRange(body.clickIntervalValue, 1, 60000) ||
      !allowedUnits.includes(String(body.clickIntervalUnit)) ||
      !allowedClickTypes.includes(String(body.clickType)) ||
      !allowedButtons.includes(String(body.clickButton)) ||
      !isIntegerInRange(body.longPressDurationValue, 1, 60000) ||
      !allowedUnits.includes(String(body.longPressDurationUnit)) ||
      !allowedStopConditions.includes(String(body.stopCondition)) ||
      !isIntegerInRange(body.stopAfterClicks, 1, 1000000) ||
      !isIntegerInRange(body.stopAfterDurationValue, 1, 1000000) ||
      !allowedUnits.includes(String(body.stopAfterDurationUnit)) ||
      !allowedActivationModes.includes(String(body.activationMode)) ||
      !isIntegerInRange(body.maxRuntimeSeconds, 1, 3600) ||
      !isIntegerInRange(body.startCountdown, 0, 60)
    ) {
      throw new AdminApiError(
        "Check the automation name and settings; one or more values are invalid.",
        400,
      );
    }

    const settings = {
      name,
      clickIntervalValue: Number(body.clickIntervalValue),
      clickIntervalUnit: String(body.clickIntervalUnit),
      clickType: String(body.clickType),
      clickButton: String(body.clickButton),
      longPressDurationValue: Number(body.longPressDurationValue),
      longPressDurationUnit: String(body.longPressDurationUnit),
      stopCondition: String(body.stopCondition),
      stopAfterClicks: Number(body.stopAfterClicks),
      stopAfterDurationValue: Number(body.stopAfterDurationValue),
      stopAfterDurationUnit: String(body.stopAfterDurationUnit),
      activationMode: String(body.activationMode),
      maxRuntimeSeconds: Number(body.maxRuntimeSeconds),
      startCountdown: Number(body.startCountdown),
    };
    const auditRef = db.collection("admin_audit_log").doc();
    const batch = db.batch();
    batch.update(ref, {
      ...settings,
      portalUpdatedAt: FieldValue.serverTimestamp(),
    });
    batch.create(auditRef, {
      action: "edit_saved_automation",
      actor_email: actorEmail,
      target_uid: uid,
      automation_id: automationId,
      automation_name: name,
      created_at: FieldValue.serverTimestamp(),
    });
    await batch.commit();
    const currentData = snapshot.data() ?? {};

    return {
      automation: {
        id: ref.id,
        tapPointCount:
          typeof currentData.tapPointCount === "number"
            ? currentData.tapPointCount
            : 0,
        ...settings,
        updatedAt: new Date().toISOString(),
      },
    };
  });
}

export async function DELETE(request: Request, context: RouteContext) {
  return withAdmin(request, async ({ db, email: actorEmail }) => {
    const { uid, automationId } = await context.params;
    const { ref, snapshot } = await getAutomationRef(db, uid, automationId);
    const auditRef = db.collection("admin_audit_log").doc();
    const batch = db.batch();
    batch.delete(ref);
    batch.create(auditRef, {
      action: "delete_saved_automation",
      actor_email: actorEmail,
      target_uid: uid,
      automation_id: automationId,
      automation_name: snapshot.get("name") ?? "Saved automation",
      created_at: FieldValue.serverTimestamp(),
    });
    await batch.commit();
    return { message: "Saved automation deleted." };
  });
}
