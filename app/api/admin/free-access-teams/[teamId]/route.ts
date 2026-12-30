import { FieldValue } from "firebase-admin/firestore";
import type { Auth, UserRecord } from "firebase-admin/auth";
import { AdminApiError, loadTeamsIndex, withAdmin } from "@/lib/admin-server";
import { serializeFreeAccessTeam } from "@/lib/free-access-teams";

type RouteContext = { params: Promise<{ teamId: string }> };

function isAuthLookupError(error: unknown, codes: string[]) {
  return (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string" &&
    codes.includes(error.code)
  );
}

async function resolveMember(
  auth: Auth,
  input: string,
): Promise<{ uid: string; label: string }> {
  try {
    const user: UserRecord = input.includes("@")
      ? await auth.getUserByEmail(input.toLowerCase())
      : await auth.getUser(input);
    return {
      uid: user.uid,
      label: user.email || user.displayName || user.uid,
    };
  } catch (error) {
    if (
      isAuthLookupError(error, [
        "auth/user-not-found",
        "auth/invalid-email",
        "auth/invalid-uid",
      ])
    ) {
      throw new AdminApiError(
        "No Firebase account matches that email or UID.",
        404,
      );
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
    const currentMembers = Array.isArray(teamData.member_uids)
      ? [
          ...new Set(
            teamData.member_uids.filter(
              (uid): uid is string => typeof uid === "string" && uid.length > 0,
            ),
          ),
        ]
      : [];

    let update: Record<string, unknown>;
    let auditAction: string;
    let memberUid: string | null = null;
    let memberLabel = "";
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
        throw new AdminApiError(
          "Provide a member email address or Firebase UID.",
          400,
        );
      }
      if (action === "removeMember" && currentMembers.includes(memberInput)) {
        memberUid = memberInput;
        try {
          const user = await auth.getUser(memberInput);
          memberLabel = user.email || user.displayName || memberInput;
        } catch {
          memberLabel = memberInput;
        }
      } else {
        const resolved = await resolveMember(auth, memberInput);
        memberUid = resolved.uid;
        memberLabel = resolved.label;
      }

      if (action === "addMember" && currentMembers.includes(memberUid)) {
        const { teamsByUid } = await loadTeamsIndex(db);
        return {
          alreadyMember: true,
          team: await serializeFreeAccessTeam(db, teamId, teamData, {
            auth,
            teamsByUid,
          }),
          message: `${memberLabel} is already a member of ${teamName}.`,
        };
      }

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
      ...(memberLabel ? { member_label: memberLabel } : {}),
      ...(action === "setActive" ? { is_active: body.isActive } : {}),
      created_at: FieldValue.serverTimestamp(),
    });
    await batch.commit();

    const nextMembers =
      action === "addMember" && memberUid
        ? [...new Set([...currentMembers, memberUid])]
        : action === "removeMember" && memberUid
          ? currentMembers.filter((uid) => uid !== memberUid)
          : currentMembers;
    const nextTeamData = {
      ...teamData,
      ...update,
      is_active: nextIsActive,
      member_uids: nextMembers,
    };

    const { teamsByUid } = await loadTeamsIndex(db);
    return {
      team: await serializeFreeAccessTeam(db, teamId, nextTeamData, {
        auth,
        teamsByUid,
      }),
      message:
        action === "addMember"
          ? `Added ${memberLabel} to ${teamName}.`
          : action === "removeMember"
            ? `Removed ${memberLabel} from ${teamName}.`
            : `The ${teamName} team is now ${body.isActive ? "active" : "inactive"}.`,
    };
  });
}
