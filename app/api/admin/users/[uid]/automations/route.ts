import { Timestamp } from "firebase-admin/firestore";
import { AdminApiError, withAdmin } from "@/lib/admin-server";

type RouteContext = { params: Promise<{ uid: string }> };

function isValidUid(uid: string) {
  return /^[A-Za-z0-9:_-]{1,128}$/.test(uid);
}

function toIsoString(value: unknown): string | null {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  return null;
}

export async function GET(request: Request, context: RouteContext) {
  return withAdmin(request, async ({ db }) => {
    const { uid } = await context.params;
    if (!isValidUid(uid)) {
      throw new AdminApiError("The account ID is invalid.", 400);
    }

    const snapshot = await db
      .collection("users")
      .doc(uid)
      .collection("automations")
      .limit(100)
      .get();
    const automations = snapshot.docs
      .map((document) => {
        const data = document.data();
        return {
          id: document.id,
          name: typeof data.name === "string" ? data.name : "Saved automation",
          clickIntervalValue:
            typeof data.clickIntervalValue === "number"
              ? data.clickIntervalValue
              : null,
          clickIntervalUnit:
            typeof data.clickIntervalUnit === "string"
              ? data.clickIntervalUnit
              : null,
          longPressDurationValue:
            typeof data.longPressDurationValue === "number"
              ? data.longPressDurationValue
              : null,
          longPressDurationUnit:
            typeof data.longPressDurationUnit === "string"
              ? data.longPressDurationUnit
              : null,
          clickType:
            typeof data.clickType === "string" ? data.clickType : null,
          clickButton:
            typeof data.clickButton === "string" ? data.clickButton : null,
          stopCondition:
            typeof data.stopCondition === "string"
              ? data.stopCondition
              : null,
          stopAfterClicks:
            typeof data.stopAfterClicks === "number"
              ? data.stopAfterClicks
              : null,
          stopAfterDurationValue:
            typeof data.stopAfterDurationValue === "number"
              ? data.stopAfterDurationValue
              : null,
          stopAfterDurationUnit:
            typeof data.stopAfterDurationUnit === "string"
              ? data.stopAfterDurationUnit
              : null,
          activationMode:
            typeof data.activationMode === "string"
              ? data.activationMode
              : null,
          maxRuntimeSeconds:
            typeof data.maxRuntimeSeconds === "number"
              ? data.maxRuntimeSeconds
              : null,
          startCountdown:
            typeof data.startCountdown === "number"
              ? data.startCountdown
              : null,
          tapPointCount:
            typeof data.tapPointCount === "number" ? data.tapPointCount : 0,
          updatedAt: toIsoString(data.portalUpdatedAt),
        };
      })
      .sort((left, right) => {
        if (!left.updatedAt) return 1;
        if (!right.updatedAt) return -1;
        return right.updatedAt.localeCompare(left.updatedAt);
      });

    return { automations };
  });
}
