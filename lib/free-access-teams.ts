import type {
  DocumentData,
  DocumentSnapshot,
  Firestore,
} from "firebase-admin/firestore";

export async function serializeFreeAccessTeam(
  db: Firestore,
  id: string,
  data: DocumentData,
) {
  const memberUids = Array.isArray(data.member_uids)
    ? [...new Set(
        data.member_uids.filter(
          (uid): uid is string => typeof uid === "string",
        ),
      )]
    : [];
  const profiles: DocumentSnapshot[] = [];
  for (let offset = 0; offset < memberUids.length; offset += 100) {
    const batch = memberUids
      .slice(offset, offset + 100)
      .map((uid) => db.collection("users").doc(uid));
    profiles.push(...(await db.getAll(...batch)));
  }
  const profileByUid = new Map(
    profiles.map((profile) => [profile.id, profile.data() ?? {}]),
  );

  return {
    id,
    name: typeof data.name === "string" ? data.name : id,
    isActive: data.is_active !== false,
    members: memberUids.map((uid) => {
      const profile = profileByUid.get(uid) ?? {};
      return {
        uid,
        email: typeof profile.email === "string" ? profile.email : "",
        displayName:
          typeof profile.display_name === "string" ? profile.display_name : "",
      };
    }),
  };
}
