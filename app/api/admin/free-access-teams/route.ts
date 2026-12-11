import { FieldValue } from "firebase-admin/firestore";
import { AdminApiError, withAdmin } from "@/lib/admin-server";
import { serializeFreeAccessTeam } from "@/lib/free-access-teams";

export async function GET(request: Request) {
  return withAdmin(request, async ({ db }) => {
    const snapshot = await db.collection("free_access_teams").get();
    return {
      teams: await Promise.all(
        snapshot.docs.map((document) =>
          serializeFreeAccessTeam(db, document.id, document.data()),
        ),
      ),
    };
  });
}

export async function POST(request: Request) {
  return withAdmin(request, async ({ db, email: actorEmail }) => {
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await request.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Invalid body");
      }
      body = parsed as Record<string, unknown>;
    } catch {
      throw new AdminApiError("The team details are invalid JSON.", 400);
    }

    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || name.length > 80) {
      throw new AdminApiError("Team name must be between 1 and 80 characters.", 400);
    }

    const teamRef = db.collection("free_access_teams").doc();
    const auditRef = db.collection("admin_audit_log").doc();
    const batch = db.batch();
    batch.create(teamRef, {
      name,
      is_active: true,
      member_uids: [],
      created_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    });
    batch.create(auditRef, {
      action: "create_free_access_team",
      actor_email: actorEmail,
      team_id: teamRef.id,
      team_name: name,
      created_at: FieldValue.serverTimestamp(),
    });
    await batch.commit();

    return {
      team: await serializeFreeAccessTeam(db, teamRef.id, {
        name,
        is_active: true,
        member_uids: [],
      }),
      message: `Created the ${name} team.`,
    };
  });
}
