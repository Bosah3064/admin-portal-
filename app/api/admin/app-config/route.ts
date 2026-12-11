import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { AdminApiError, withAdmin } from "@/lib/admin-server";

type AppConfigInput = {
  isActive: unknown;
  title: unknown;
  message: unknown;
  startAt: unknown;
  endAt: unknown;
  buttonText?: unknown;
};

function toIsoString(value: unknown): string | null {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== "string") return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function parseDate(value: unknown, label: string): string | null {
  if (value === null || value === "") return null;
  if (typeof value !== "string") {
    throw new AdminApiError(`${label} must be a valid date.`, 400);
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new AdminApiError(`${label} must be a valid date.`, 400);
  }
  return parsed.toISOString();
}

function validateConfig(input: AppConfigInput, withButton: boolean) {
  if (typeof input.isActive !== "boolean") {
    throw new AdminApiError("Choose whether the message is active.", 400);
  }
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const message = typeof input.message === "string" ? input.message.trim() : "";
  const buttonText =
    typeof input.buttonText === "string" ? input.buttonText.trim() : "";
  if (
    title.length > 100 ||
    message.length > 1000 ||
    buttonText.length > 50 ||
    (input.isActive && !title)
  ) {
    throw new AdminApiError(
      "Provide a title for active messages and keep text within the field limits.",
      400,
    );
  }
  const startAt = parseDate(input.startAt, "Start time");
  const endAt = parseDate(input.endAt, "End time");
  if (startAt && endAt && new Date(endAt) <= new Date(startAt)) {
    throw new AdminApiError("End time must be after the start time.", 400);
  }
  return {
    is_active: input.isActive,
    title,
    message,
    start_at: startAt,
    end_at: endAt,
    ...(withButton ? { button_text: buttonText } : {}),
  };
}

export async function GET(request: Request) {
  return withAdmin(request, async ({ db }) => {
    const [priceChange, announcement] = await Promise.all([
      db.collection("app_config").doc("price_change_banner").get(),
      db.collection("app_config").doc("announcement").get(),
    ]);

    const price = priceChange.data() ?? {};
    const notice = announcement.data() ?? {};
    return {
      priceChange: {
        isActive: price.is_active === true,
        title: typeof price.title === "string" ? price.title : "",
        message: typeof price.message === "string" ? price.message : "",
        buttonText:
          typeof price.button_text === "string" ? price.button_text : "",
        startAt: toIsoString(price.start_at),
        endAt: toIsoString(price.end_at),
      },
      announcement: {
        isActive: notice.is_active === true,
        title: typeof notice.title === "string" ? notice.title : "",
        message: typeof notice.message === "string" ? notice.message : "",
        startAt: toIsoString(notice.start_at),
        endAt: toIsoString(notice.end_at),
      },
    };
  });
}

export async function PATCH(request: Request) {
  return withAdmin(request, async ({ db, email: actorEmail }) => {
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await request.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Invalid body");
      }
      body = parsed as Record<string, unknown>;
    } catch {
      throw new AdminApiError("The app configuration is invalid JSON.", 400);
    }

    if (body.kind !== "priceChange" && body.kind !== "announcement") {
      throw new AdminApiError("Choose a valid message type.", 400);
    }
    const kind = body.kind;
    const values = validateConfig(
      {
        isActive: body.isActive,
        title: body.title,
        message: body.message,
        startAt: body.startAt,
        endAt: body.endAt,
        buttonText: body.buttonText,
      },
      kind === "priceChange",
    );
    const documentId =
      kind === "priceChange" ? "price_change_banner" : "announcement";
    const configRef = db
      .collection("app_config")
      .doc(documentId);
    const auditRef = db.collection("admin_audit_log").doc();
    const batch = db.batch();
    batch.set(
      configRef,
      {
        ...values,
        updated_at: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    batch.create(auditRef, {
      action: "update_app_message",
      actor_email: actorEmail,
      config_type: kind,
      message_title: values.title,
      is_active: values.is_active,
      created_at: FieldValue.serverTimestamp(),
    });
    await batch.commit();
    return {
      message:
        kind === "priceChange"
          ? "Price-change banner saved."
          : "In-app announcement saved.",
    };
  });
}
