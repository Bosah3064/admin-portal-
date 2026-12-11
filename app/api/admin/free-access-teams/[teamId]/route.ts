import { FieldValue } from "firebase-admin/firestore";
import type { Auth } from "firebase-admin/auth";
import { AdminApiError, withAdmin } from "@/lib/admin-server";
import { serializeFreeAccessTeam } from "@/lib/free-access-teams";

type RouteContext = { params: Promise<{ teamId: string }> };
type TeamAction = "addMember" | "removeMember" | "setActive";

function isAuthUserNotFound(error: unknown) {
  return (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "auth/user-not-found"
  );
}

async function resolveMemberUid(
  auth: Auth,
  input: string,
) {
  try {
    return input.includes("@")
      ? (await auth.getUserByEmail(input.toLowerCase())).uid
      : (await auth.getUser(input)).uid;
  } catch (error) {
    if (isAuthUserNotFound(error)) {
      throw new AdminApiError("No Firebase account matches that email or UID.", 404);
    }
    throw error;
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  return withAdmin(request, async ({ auth, db, email: actorEmail }) => {
    const { teamId } = await context.params;
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(teamId)) {
      throw new AdminApiError("The team ID is invalid.", 400);
    }

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await request.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Invalid body");
      }
      body = parsed as Record<string, unknown>;
    } catch {
      throw new AdminApiError("The team update is invalid JSON.", 400);
    }

    const action = body.action;
    if (
      action !== "addMember" &&
      action !== "removeMember" &&
      action !== "setActive"
    ) {
      throw new AdminApiError("Choose a valid team action.", 400);
    }

    const teamRef = db.collection("free_access_teams").doc(teamId);
    const teamSnapshot = await teamRef.get();
    if (!teamSnapshot.exists) {
      throw new AdminApiError("The free-access team was not found.", 404);
    }
    const teamData = teamSnapshot.data() ?? {};
    const teamName =
      typeof teamData.name === "string" ? teamData.name : teamId;
    let update: Record<string, unknown>;
    let auditAction: string;
    let memberUid: string | null = null;
    let nextIsActive = teamData.is_active !== false;

    if (action === "setActive") {
      if (typeof body.isActive !== "boolean") {
        throw new AdminApiError("Choose whether the team is active.", 400);
      }
      nextIsActive = body.isActive;
      update = { is_active: body.isActive };
      auditAction = body.isActive
        ? "activate_free_access_team"
        : "deactivate_free_access_team";
    } else {
      const memberInput =
        typeof body.member === "string" ? body.member.trim() : "";
      if (!memberInput || memberInput.length > 320) {
        throw new AdminApiError("Provide a member email address or Firebase UID.", 400);
      }
      const currentMembers = Array.isArray(teamData.member_uids)
        ? teamData.member_uids.filter(
            (uid): uid is string => typeof uid === "string",
          )
        : [];
      memberUid =
        action === "removeMember" && currentMembers.includes(memberInput)
          ? memberInput
          : await resolveMemberUid(auth, memberInput);
      update = {
        member_uids:
          action === "addMember"
            ? FieldValue.arrayUnion(memberUid)
            : FieldValue.arrayRemove(memberUid),
      };
      auditAction =
        action === "addMember"
          ? "add_free_access_team_member"
          : "remove_free_access_team_member";
    }

    update.updated_at = FieldValue.serverTimestamp();
    const auditRef = db.collection("admin_audit_log").doc();
    const batch = db.batch();
    batch.update(teamRef, update);
    batch.create(auditRef, {
      action: auditAction,
      actor_email: actorEmail,
      team_id: teamId,
      team_name: teamName,
      ...(memberUid ? { member_uid: memberUid } : {}),
      ...(action === "setActive" ? { is_active: body.isActive } : {}),
      created_at: FieldValue.serverTimestamp(),
    });
    await batch.commit();

    const members = Array.isArray(teamData.member_uids)
      ? teamData.member_uids.filter(
          (uid): uid is string => typeof uid === "string",
        )
      : [];
    const nextMembers =
      action === "addMember" && memberUid
        ? [...new Set([...members, memberUid])]
        : action === "removeMember" && memberUid
          ? members.filter((uid) => uid !== memberUid)
          : members;
    const nextTeamData = {
      ...teamData,
      ...update,
      is_active: nextIsActive,
      member_uids: nextMembers,
    };

    return {
      team: await serializeFreeAccessTeam(db, teamId, nextTeamData),
      message:
        action === "addMember"
          ? `Added ${memberUid} to ${teamName}.`
          : action === "removeMember"
            ? `Removed ${memberUid} from ${teamName}.`
            : `The ${teamName} team is now ${body.isActive ? "active" : "inactive"}.`,
    };
  });
}
