"use client";

import {
  onIdTokenChanged,
  reload,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signOut,
  type Auth,
  type User,
} from "firebase/auth";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { getEphemeralClientAuth } from "@/lib/firebase-client";

const INACTIVITY_TIMEOUT_MS = 3 * 60 * 1000;
const INACTIVITY_WARNING_SECONDS = 30;
const ACTIVITY_EVENTS: Array<keyof WindowEventMap> = [
  "pointerdown",
  "mousedown",
  "mousemove",
  "keydown",
  "scroll",
  "touchstart",
  "click",
  "focus",
];

type UserTeamSummary = {
  id: string;
  name: string;
  isActive: boolean;
};

type AccessType =
  | "paid"
  | "manual"
  | "team"
  | "paid+team"
  | "manual+team"
  | "free";

type AdminUser = {
  uid: string;
  email: string;
  displayName: string;
  registeredAt: string | null;
  lastSignInAt: string | null;
  lastActiveAt: string | null;
  emailVerified: boolean;
  disabled: boolean;
  authExists: boolean;
  providers: string[];
  isActive: boolean;
  hasSubscriptionAccess: boolean;
  isManualGrant: boolean;
  hasTeamAccess: boolean;
  hasDuplicateAccess: boolean;
  accessType: AccessType;
  teams: UserTeamSummary[];
  subscription: {
    planTitle: string;
    planId: string;
    expiryDate: string | null;
    status: string;
  } | null;
};

type UserResponse = { users: AdminUser[]; nextCursor: string | null };
type StatusFilter = "all" | "active" | "team" | "free";
type Stats = {
  totalUsers: number;
  activeSubscriptions: number;
  teamAccessUsers: number;
  overlapUsers: number;
  totalWithAccess: number;
};
type PaymentRecord = {
  id: string;
  plan: string;
  amount: string;
  paymentMethod: string;
  status: string;
  purchasedAt: string | null;
};
type AutomationRecord = {
  id: string;
  name: string;
  clickIntervalValue: number | null;
  clickIntervalUnit: string | null;
  longPressDurationValue: number | null;
  longPressDurationUnit: string | null;
  clickType: string | null;
  clickButton: string | null;
  stopCondition: string | null;
  stopAfterClicks: number | null;
  stopAfterDurationValue: number | null;
  stopAfterDurationUnit: string | null;
  activationMode: string | null;
  maxRuntimeSeconds: number | null;
  startCountdown: number | null;
  tapPointCount: number;
  updatedAt: string | null;
};
type AppMessageConfig = {
  isActive: boolean;
  title: string;
  message: string;
  startAt: string | null;
  endAt: string | null;
  buttonText?: string;
};
type AppConfigResponse = {
  priceChange: AppMessageConfig;
  announcement: AppMessageConfig;
};
type FreeAccessTeamMember = {
  uid: string;
  email: string;
  displayName: string;
  registeredAt: string | null;
  lastSignInAt: string | null;
  lastActiveAt: string | null;
  emailVerified: boolean;
  authExists: boolean;
  providers: string[];
  hasSubscriptionAccess: boolean;
  isManualGrant: boolean;
  subscriptionPlanTitle: string | null;
  otherTeams: UserTeamSummary[];
};
type FreeAccessTeam = {
  id: string;
  name: string;
  isActive: boolean;
  createdAt: string | null;
  updatedAt: string | null;
  members: FreeAccessTeamMember[];
};
type DashboardSection = "accounts" | "messages" | "teams";
type InspectorTab = "overview" | "payments" | "automations";

const emptyMessageConfig: AppMessageConfig = {
  isActive: false,
  title: "",
  message: "",
  startAt: null,
  endAt: null,
};

async function responseJson<T>(response: Response): Promise<T> {
  const body = (await response.json()) as T & { error?: string };
  if (!response.ok) {
    throw new Error(body.error ?? "The request could not be completed.");
  }
  return body;
}

function formatDate(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      });
}

function formatRelativeTime(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const diffMs = Date.now() - date.getTime();
  const absSeconds = Math.round(Math.abs(diffMs) / 1000);
  if (absSeconds < 60) return diffMs >= 0 ? "Just now" : "Soon";
  const minutes = Math.round(absSeconds / 60);
  if (minutes < 60) return diffMs >= 0 ? `${minutes}m ago` : `in ${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return diffMs >= 0 ? `${hours}h ago` : `in ${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 30) return diffMs >= 0 ? `${days}d ago` : `in ${days}d`;
  const months = Math.round(days / 30);
  if (months < 12) return diffMs >= 0 ? `${months}mo ago` : `in ${months}mo`;
  const years = Math.round(days / 365);
  return diffMs >= 0 ? `${years}y ago` : `in ${years}y`;
}

function formatCountdown(seconds: number) {
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function shortUid(uid: string) {
  if (uid.length <= 14) return uid;
  return `${uid.slice(0, 6)}…${uid.slice(-4)}`;
}

function userPrimaryLabel(displayName: string, email: string, uid: string) {
  const name = displayName.trim();
  const mail = email.trim();
  return name || mail || uid;
}

function userSecondaryLabel(displayName: string, email: string, uid: string) {
  const name = displayName.trim();
  const mail = email.trim();
  if (name && mail) return mail;
  return `UID ${shortUid(uid)}`;
}

function formatProvider(providerId: string) {
  switch (providerId) {
    case "google.com":
      return "Google";
    case "password":
      return "Email / Password";
    case "apple.com":
      return "Apple";
    case "phone":
      return "Phone";
    case "anonymous":
      return "Anonymous";
    default:
      return providerId;
  }
}

function accessBadgeInfo(accessType: AccessType) {
  switch (accessType) {
    case "paid":
      return {
        label: "VIP Active",
        className: "active",
        detail: "Paid subscription",
      };
    case "manual":
      return {
        label: "Manual VIP",
        className: "manual",
        detail: "Manual admin grant",
      };
    case "team":
      return {
        label: "Team Free",
        className: "team",
        detail: "Complimentary team access",
      };
    case "paid+team":
      return {
        label: "VIP + Team",
        className: "overlap",
        detail: "Overlapping paid subscription and free-access team",
      };
    case "manual+team":
      return {
        label: "Manual + Team",
        className: "overlap",
        detail: "Overlapping manual VIP grant and free-access team",
      };
    default:
      return {
        label: "Free",
        className: "inactive",
        detail: "No active access",
      };
  }
}

function dateDaysFromNow(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

function defaultExpiryDate() {
  return dateDaysFromNow(30);
}

function dateTimeLocalValue(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}

function initialsFor(label: string) {
  const clean = label.trim();
  if (!clean) return "TF";
  const parts = clean.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function messageStatus(config: AppMessageConfig) {
  if (!config.isActive) return { label: "Inactive", status: "inactive" };
  const now = Date.now();
  const start = config.startAt ? new Date(config.startAt).getTime() : null;
  const end = config.endAt ? new Date(config.endAt).getTime() : null;
  if (start !== null && start > now) {
    return { label: "Scheduled", status: "scheduled" };
  }
  if (end !== null && end <= now) {
    return { label: "Ended", status: "inactive" };
  }
  return { label: "Live", status: "active" };
}

function SectionIcon({ section }: { section: DashboardSection }) {
  if (section === "accounts") {
    return (
      <svg
        aria-hidden="true"
        fill="none"
        height="18"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.8"
        viewBox="0 0 24 24"
        width="18"
      >
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    );
  }
  if (section === "messages") {
    return (
      <svg
        aria-hidden="true"
        fill="none"
        height="18"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.8"
        viewBox="0 0 24 24"
        width="18"
      >
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      </svg>
    );
  }
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="18"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.8"
      viewBox="0 0 24 24"
      width="18"
    >
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

function TeamMemberAdder({
  getToken,
  team,
  busy,
  onAdd,
}: {
  getToken: () => Promise<string>;
  team: FreeAccessTeam;
  busy: boolean;
  onAdd: (
    team: FreeAccessTeam,
    member: string,
    label?: string,
  ) => Promise<boolean>;
}) {
  const [input, setInput] = useState("");
  const [results, setResults] = useState<AdminUser[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [addLoading, setAddLoading] = useState(false);
  const [searchError, setSearchError] = useState("");
  const term = input.trim();
  const normalizedTerm = term.toLowerCase();

  useEffect(() => {
    let cancelled = false;
    if (normalizedTerm.length < 2 || /\s/.test(normalizedTerm)) {
      setResults([]);
      setSearchError("");
      setSearchLoading(false);
      return;
    }

    const timer = window.setTimeout(() => {
      const searchUsers = async () => {
        setSearchLoading(true);
        setSearchError("");
        try {
          const token = await getToken();
          const params = new URLSearchParams({
            q: normalizedTerm,
            status: "all",
          });
          const response = await fetch(`/api/admin/users?${params}`, {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
          });
          const result = await responseJson<UserResponse>(response);
          if (!cancelled) {
            setResults(result.users);
          }
        } catch (error) {
          if (!cancelled) {
            setResults([]);
            setSearchError(
              error instanceof Error
                ? error.message
                : "Could not search accounts.",
            );
          }
        } finally {
          if (!cancelled) setSearchLoading(false);
        }
      };

      void searchUsers();
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [getToken, normalizedTerm]);

  async function submitMember(member: string, label?: string) {
    setAddLoading(true);
    try {
      if (await onAdd(team, member, label)) {
        setInput("");
        setResults([]);
      }
    } finally {
      setAddLoading(false);
    }
  }

  async function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!term) return;
    await submitMember(term);
  }

  const memberUidSet = new Set(team.members.map((member) => member.uid));

  return (
    <div className="member-search">
      <form className="unified-member-form" onSubmit={handleFormSubmit}>
        <label>
          Add member (search email or paste exact email / Firebase UID)
          <input
            autoComplete="off"
            placeholder="Start typing an email, or paste full email / UID"
            value={input}
            onChange={(event) => setInput(event.target.value)}
          />
        </label>
        <button
          className="button-sm"
          disabled={!term || busy || addLoading}
          type="submit"
        >
          {addLoading || busy ? "Adding…" : "Add to team"}
        </button>
      </form>
      {term.length === 1 && (
        <p className="muted" style={{ margin: 0, fontSize: "0.77rem" }}>
          Type at least 2 characters to search matching accounts.
        </p>
      )}
      {searchLoading && (
        <p className="muted" style={{ margin: 0, fontSize: "0.77rem" }}>
          Searching accounts…
        </p>
      )}
      {searchError && (
        <p className="alert error" style={{ margin: 0 }}>
          {searchError}
        </p>
      )}
      {!searchLoading &&
        !searchError &&
        normalizedTerm.length >= 2 &&
        results.length > 0 && (
          <div className="member-search-results">
            {results.map((user) => {
              const alreadyInTeam = memberUidSet.has(user.uid);
              const badge = accessBadgeInfo(user.accessType);
              const primary = userPrimaryLabel(
                user.displayName,
                user.email,
                user.uid,
              );
              const secondary = userSecondaryLabel(
                user.displayName,
                user.email,
                user.uid,
              );
              const otherTeams = user.teams.filter((t) => t.id !== team.id);

              return (
                <div className="member-search-result" key={user.uid}>
                  <span className="avatar-circle small">
                    {initialsFor(primary)}
                  </span>
                  <div className="member-search-meta">
                    <div className="member-search-title-row">
                      <strong>{primary}</strong>
                      <span className={`status-pill compact ${badge.className}`}>
                        {badge.label}
                      </span>
                    </div>
                    <small>{secondary}</small>
                    <small>
                      Registered: {formatDate(user.registeredAt)}
                      {user.registeredAt
                        ? ` (${formatRelativeTime(user.registeredAt)})`
                        : ""}
                    </small>
                    {otherTeams.length > 0 && (
                      <small className="text-amber">
                        Also in: {otherTeams.map((t) => t.name).join(", ")}
                      </small>
                    )}
                    {user.hasSubscriptionAccess && (
                      <small className="text-amber">
                        Already has {user.isManualGrant ? "manual VIP" : "paid VIP"}
                      </small>
                    )}
                  </div>
                  <button
                    className="button-secondary button-sm"
                    disabled={alreadyInTeam || busy || addLoading}
                    onClick={() => void submitMember(user.uid, user.email || primary)}
                    type="button"
                  >
                    {alreadyInTeam ? "In team" : "Add"}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      {!searchLoading &&
        !searchError &&
        normalizedTerm.length >= 2 &&
        results.length === 0 && (
          <p className="muted" style={{ margin: 0, fontSize: "0.77rem" }}>
            No email-prefix match found. You can still click &ldquo;Add to team&rdquo;
            to look up an exact email address or Firebase UID directly.
          </p>
        )}
    </div>
  );
}

function AppMessageEditor({
  title,
  kind,
  config,
  saving,
  onChange,
  onSave,
}: {
  title: string;
  kind: "priceChange" | "announcement";
  config: AppMessageConfig;
  saving: boolean;
  onChange: (value: AppMessageConfig) => void;
  onSave: (kind: "priceChange" | "announcement", value: AppMessageConfig) => void;
}) {
  function setDate(field: "startAt" | "endAt", value: string) {
    const date = value ? new Date(value) : null;
    onChange({
      ...config,
      [field]: date && !Number.isNaN(date.getTime()) ? date.toISOString() : null,
    });
  }

  return (
    <form
      className="app-message-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(kind, config);
      }}
    >
      <label className="switch-row">
        <span>Active in mobile app</span>
        <input
          checked={config.isActive}
          onChange={(event) =>
            onChange({ ...config, isActive: event.target.checked })
          }
          type="checkbox"
        />
      </label>
      <label>
        Title
        <input
          maxLength={100}
          placeholder="e.g. Weekend VIP Launch Offer"
          required={config.isActive}
          value={config.title}
          onChange={(event) =>
            onChange({ ...config, title: event.target.value })
          }
        />
      </label>
      <label>
        Message
        <textarea
          maxLength={1000}
          placeholder="Write the message users will see inside Tapflow…"
          rows={3}
          value={config.message}
          onChange={(event) =>
            onChange({ ...config, message: event.target.value })
          }
        />
      </label>
      {kind === "priceChange" && (
        <label>
          Button text
          <input
            maxLength={50}
            placeholder="Subscribe in advance"
            value={config.buttonText ?? ""}
            onChange={(event) =>
              onChange({ ...config, buttonText: event.target.value })
            }
          />
        </label>
      )}
      <div className="app-message-dates">
        <label>
          Start (optional)
          <input
            type="datetime-local"
            value={dateTimeLocalValue(config.startAt)}
            onChange={(event) => setDate("startAt", event.target.value)}
          />
        </label>
        <label>
          End (optional)
          <input
            type="datetime-local"
            value={dateTimeLocalValue(config.endAt)}
            onChange={(event) => setDate("endAt", event.target.value)}
          />
        </label>
      </div>
      <button disabled={saving}>
        {saving ? "Saving…" : `Save ${title.toLowerCase()}`}
      </button>
    </form>
  );
}

export function AdminDashboard() {
  const [activeSection, setActiveSection] =
    useState<DashboardSection>("accounts");
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("overview");
  const [copiedUid, setCopiedUid] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [configurationError, setConfigurationError] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [remainingSeconds, setRemainingSeconds] = useState(
    Math.floor(INACTIVITY_TIMEOUT_MS / 1000),
  );
  const [busy, setBusy] = useState(false);
  const [queryInput, setQueryInput] = useState("");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState("");
  const [selectedUser, setSelectedUser] = useState<AdminUser | null>(null);
  const [inspectorTeamId, setInspectorTeamId] = useState("");
  const [paymentHistory, setPaymentHistory] = useState<PaymentRecord[]>([]);
  const [paymentHistoryLoading, setPaymentHistoryLoading] = useState(false);
  const [paymentHistoryError, setPaymentHistoryError] = useState("");
  const [automations, setAutomations] = useState<AutomationRecord[]>([]);
  const [automationsLoading, setAutomationsLoading] = useState(false);
  const [automationsError, setAutomationsError] = useState("");
  const [automationActionId, setAutomationActionId] = useState("");
  const [priceChangeConfig, setPriceChangeConfig] =
    useState<AppMessageConfig>(emptyMessageConfig);
  const [announcementConfig, setAnnouncementConfig] =
    useState<AppMessageConfig>(emptyMessageConfig);
  const [appConfigLoading, setAppConfigLoading] = useState(false);
  const [appConfigSaving, setAppConfigSaving] = useState("");
  const [appConfigError, setAppConfigError] = useState("");
  const [teams, setTeams] = useState<FreeAccessTeam[]>([]);
  const [teamsLoading, setTeamsLoading] = useState(false);
  const [teamsError, setTeamsError] = useState("");
  const [teamActionId, setTeamActionId] = useState("");
  const [teamSaving, setTeamSaving] = useState(false);
  const [expiresOn, setExpiresOn] = useState(defaultExpiryDate);
  const [deletionConfirmation, setDeletionConfirmation] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [verificationMessage, setVerificationMessage] = useState("");
  const [reloadCounter, setReloadCounter] = useState(0);

  const authRef = useRef<Auth | null>(null);
  const lastActivityRef = useRef<number>(Date.now());
  const signingOutRef = useRef(false);

  const clearSensitiveState = useCallback(() => {
    setUsers([]);
    setNextCursor(null);
    setCursor(null);
    setStats(null);
    setStatsError("");
    setSelectedUser(null);
    setInspectorTeamId("");
    setPaymentHistory([]);
    setPaymentHistoryError("");
    setAutomations([]);
    setAutomationsError("");
    setTeams([]);
    setTeamsError("");
    setPriceChangeConfig(emptyMessageConfig);
    setAnnouncementConfig(emptyMessageConfig);
    setAppConfigError("");
    setDeletionConfirmation("");
    setActionError("");
    setNotice("");
    setVerificationMessage("");
    setQueryInput("");
    setQuery("");
    setPassword("");
    setShowPassword(false);
  }, []);

  const expireAndSignOut = useCallback(
    async (reason?: string) => {
      if (signingOutRef.current) return;
      signingOutRef.current = true;
      try {
        const auth = authRef.current ?? (await getEphemeralClientAuth());
        await signOut(auth);
      } catch {
        // Always clear client state even if signOut fails offline.
      } finally {
        clearSensitiveState();
        setAuthUser(null);
        setRemainingSeconds(Math.floor(INACTIVITY_TIMEOUT_MS / 1000));
        if (reason) setLoginError(reason);
        signingOutRef.current = false;
      }
    },
    [clearSensitiveState],
  );

  // Enforce fresh login on every visit/reload by switching Firebase Auth to
  // in-memory persistence and clearing any previously persisted session.
  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    const initAuth = async () => {
      try {
        const auth = await getEphemeralClientAuth();
        authRef.current = auth;
        await signOut(auth);
        if (cancelled) return;
        unsubscribe = onIdTokenChanged(auth, (user) => {
          if (user) {
            lastActivityRef.current = Date.now();
            setRemainingSeconds(Math.floor(INACTIVITY_TIMEOUT_MS / 1000));
          }
          setAuthUser(user);
        });
      } catch (error) {
        if (!cancelled) {
          setConfigurationError(
            error instanceof Error
              ? error.message
              : "Firebase is not configured.",
          );
        }
      } finally {
        if (!cancelled) setAuthReady(true);
      }
    };

    void initAuth();
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  // Track user activity and automatically sign out after 3 minutes of inactivity.
  useEffect(() => {
    if (!authUser) return;
    lastActivityRef.current = Date.now();
    setRemainingSeconds(Math.floor(INACTIVITY_TIMEOUT_MS / 1000));

    const checkExpiry = () => {
      const elapsed = Date.now() - lastActivityRef.current;
      if (elapsed >= INACTIVITY_TIMEOUT_MS) {
        void expireAndSignOut(
          "Your session expired after 3 minutes of inactivity. Please sign in again.",
        );
        return true;
      }
      return false;
    };

    const handleActivity = () => {
      if (checkExpiry()) return;
      lastActivityRef.current = Date.now();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        checkExpiry();
      }
    };

    for (const eventName of ACTIVITY_EVENTS) {
      window.addEventListener(eventName, handleActivity, { passive: true });
    }
    document.addEventListener("visibilitychange", handleVisibilityChange);

    const interval = window.setInterval(() => {
      if (checkExpiry()) return;
      const left = Math.ceil(
        (INACTIVITY_TIMEOUT_MS - (Date.now() - lastActivityRef.current)) / 1000,
      );
      setRemainingSeconds(Math.max(0, left));
    }, 1000);

    return () => {
      for (const eventName of ACTIVITY_EVENTS) {
        window.removeEventListener(eventName, handleActivity);
      }
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.clearInterval(interval);
    };
  }, [authUser, expireAndSignOut]);

  const getActiveIdToken = useCallback(async () => {
    const user = authRef.current?.currentUser ?? authUser;
    if (!user) {
      throw new Error("Sign in is required.");
    }
    if (Date.now() - lastActivityRef.current >= INACTIVITY_TIMEOUT_MS) {
      await expireAndSignOut(
        "Your session expired after 3 minutes of inactivity. Please sign in again.",
      );
      throw new Error("Session expired after 3 minutes of inactivity.");
    }
    lastActivityRef.current = Date.now();
    return user.getIdToken();
  }, [authUser, expireAndSignOut]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(queryInput.trim().toLowerCase());
      setCursor(null);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [queryInput]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!authUser || !authUser.emailVerified) {
      setUsers([]);
      setStats(null);
      setActionError("");
      return;
    }

    let cancelled = false;
    const loadUsers = async () => {
      setBusy(true);
      setActionError("");
      try {
        const token = await getActiveIdToken();
        const params = new URLSearchParams({
          q: query,
          status: statusFilter,
        });
        if (cursor) params.set("cursor", cursor);
        const response = await fetch(`/api/admin/users?${params}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        const result = await responseJson<UserResponse>(response);
        if (!cancelled) {
          setUsers((previous) =>
            cursor ? [...previous, ...result.users] : result.users,
          );
          setNextCursor(result.nextCursor);
          setSelectedUser((previous) => {
            if (!previous) return null;
            const refreshed = result.users.find(
              (item) => item.uid === previous.uid,
            );
            return refreshed ?? previous;
          });
        }
      } catch (error) {
        if (!cancelled) {
          setActionError(
            error instanceof Error ? error.message : "Could not load accounts.",
          );
        }
      } finally {
        if (!cancelled) setBusy(false);
      }
    };

    const loadStats = async () => {
      setStatsLoading(true);
      setStatsError("");
      try {
        const token = await getActiveIdToken();
        const response = await fetch("/api/admin/stats", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        const result = await responseJson<Stats>(response);
        if (!cancelled) setStats(result);
      } catch (error) {
        if (!cancelled) {
          setStatsError(
            error instanceof Error
              ? error.message
              : "Could not load account totals.",
          );
        }
      } finally {
        if (!cancelled) setStatsLoading(false);
      }
    };

    void loadUsers();
    void loadStats();
    return () => {
      cancelled = true;
    };
  }, [authUser, cursor, getActiveIdToken, query, reloadCounter, statusFilter]);

  const selectedUid = selectedUser?.uid ?? null;

  useEffect(() => {
    setExpiresOn(
      selectedUser?.subscription?.expiryDate?.slice(0, 10) ??
        defaultExpiryDate(),
    );
    setDeletionConfirmation("");
    setInspectorTab("overview");
    setInspectorTeamId("");
    setCopiedUid(false);
    setPaymentHistory([]);
    setPaymentHistoryError("");
    setAutomations([]);
    setAutomationsError("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedUid]);

  useEffect(() => {
    if (!authUser?.emailVerified || !selectedUid) return;

    let cancelled = false;
    const loadPaymentHistory = async () => {
      setPaymentHistoryLoading(true);
      setPaymentHistoryError("");
      try {
        const token = await getActiveIdToken();
        const response = await fetch(
          `/api/admin/users/${encodeURIComponent(selectedUid)}/payment-history`,
          {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
          },
        );
        const result = await responseJson<{ payments: PaymentRecord[] }>(
          response,
        );
        if (!cancelled) setPaymentHistory(result.payments);
      } catch (error) {
        if (!cancelled) {
          setPaymentHistoryError(
            error instanceof Error
              ? error.message
              : "Could not load payment history.",
          );
        }
      } finally {
        if (!cancelled) setPaymentHistoryLoading(false);
      }
    };

    const loadAutomations = async () => {
      setAutomationsLoading(true);
      setAutomationsError("");
      try {
        const token = await getActiveIdToken();
        const response = await fetch(
          `/api/admin/users/${encodeURIComponent(selectedUid)}/automations`,
          {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
          },
        );
        const result = await responseJson<{ automations: AutomationRecord[] }>(
          response,
        );
        if (!cancelled) setAutomations(result.automations);
      } catch (error) {
        if (!cancelled) {
          setAutomationsError(
            error instanceof Error
              ? error.message
              : "Could not load saved automations.",
          );
        }
      } finally {
        if (!cancelled) setAutomationsLoading(false);
      }
    };

    void loadPaymentHistory();
    void loadAutomations();
    return () => {
      cancelled = true;
    };
  }, [authUser, getActiveIdToken, selectedUid]);

  useEffect(() => {
    if (!authUser?.emailVerified) return;

    let cancelled = false;
    const loadAppConfig = async () => {
      setAppConfigLoading(true);
      setAppConfigError("");
      try {
        const token = await getActiveIdToken();
        const response = await fetch("/api/admin/app-config", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        const result = await responseJson<AppConfigResponse>(response);
        if (!cancelled) {
          setPriceChangeConfig(result.priceChange);
          setAnnouncementConfig(result.announcement);
        }
      } catch (error) {
        if (!cancelled) {
          setAppConfigError(
            error instanceof Error
              ? error.message
              : "Could not load in-app messages.",
          );
        }
      } finally {
        if (!cancelled) setAppConfigLoading(false);
      }
    };

    const loadTeams = async () => {
      setTeamsLoading(true);
      setTeamsError("");
      try {
        const token = await getActiveIdToken();
        const response = await fetch("/api/admin/free-access-teams", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        const result = await responseJson<{ teams: FreeAccessTeam[] }>(
          response,
        );
        if (!cancelled) setTeams(result.teams);
      } catch (error) {
        if (!cancelled) {
          setTeamsError(
            error instanceof Error
              ? error.message
              : "Could not load free-access teams.",
          );
        }
      } finally {
        if (!cancelled) setTeamsLoading(false);
      }
    };

    void loadAppConfig();
    void loadTeams();
    return () => {
      cancelled = true;
    };
  }, [authUser, getActiveIdToken, reloadCounter]);

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoginError("");
    setBusy(true);
    try {
      const auth = await getEphemeralClientAuth();
      authRef.current = auth;
      lastActivityRef.current = Date.now();
      setRemainingSeconds(Math.floor(INACTIVITY_TIMEOUT_MS / 1000));
      await signInWithEmailAndPassword(auth, email.trim(), password);
      setPassword("");
      setShowPassword(false);
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : "Sign-in failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    await expireAndSignOut();
  }

  async function resendVerificationEmail() {
    if (!authUser) return;
    setBusy(true);
    setActionError("");
    setVerificationMessage("");
    try {
      await sendEmailVerification(authUser);
      setVerificationMessage(
        `A verification link was sent to ${authUser.email ?? "your email"}. Open it, then return here and check your status.`,
      );
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "Could not send the verification email.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function refreshVerificationStatus() {
    if (!authUser) return;
    setBusy(true);
    setActionError("");
    setVerificationMessage("");
    try {
      await reload(authUser);
      await getActiveIdToken();
      await authUser.getIdToken(true);
      if (!authRef.current?.currentUser?.emailVerified) {
        setVerificationMessage(
          "Firebase still reports this email as unverified. Open the verification link before checking again.",
        );
      }
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "Could not refresh the email verification status.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function copySelectedUid() {
    if (!selectedUser) return;
    try {
      await navigator.clipboard.writeText(selectedUser.uid);
      setCopiedUid(true);
      window.setTimeout(() => setCopiedUid(false), 1800);
    } catch {
      setActionError("Could not copy UID to clipboard.");
    }
  }

  async function updateActivation(active: boolean) {
    if (!authUser || !selectedUser) return;
    const displayLabel = selectedUser.email || selectedUser.uid;
    if (
      active &&
      selectedUser.hasTeamAccess &&
      !window.confirm(
        `${displayLabel} already has free access through ${selectedUser.teams
          .filter((t) => t.isActive)
          .map((t) => t.name)
          .join(", ")}. Grant manual VIP override through ${expiresOn} anyway?`,
      )
    ) {
      return;
    }
    if (
      active &&
      !selectedUser.hasTeamAccess &&
      !window.confirm(
        `Activate manual VIP access for ${displayLabel} through ${expiresOn}?`,
      )
    ) {
      return;
    }
    if (
      !active &&
      !window.confirm(
        `Revoke manual/subscription VIP access for ${displayLabel}? This does not cancel Google Play billing${
          selectedUser.hasTeamAccess
            ? " and does not remove their free-access team membership"
            : ""
        }.`,
      )
    ) {
      return;
    }

    setBusy(true);
    setActionError("");
    setNotice("");
    try {
      const token = await getActiveIdToken();
      const response = await fetch(
        `/api/admin/users/${encodeURIComponent(selectedUser.uid)}/activation`,
        {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ active, expiresOn }),
        },
      );
      const result = await responseJson<{ message: string }>(response);
      setNotice(result.message);
      setSelectedUser((previous) => {
        if (!previous) return previous;
        const hasTeam = previous.teams.some((team) => team.isActive);
        const accessType: AccessType =
          active && hasTeam
            ? "manual+team"
            : active
              ? "manual"
              : hasTeam
                ? "team"
                : "free";
        return {
          ...previous,
          isActive: active || hasTeam,
          hasSubscriptionAccess: active,
          isManualGrant: active,
          hasTeamAccess: hasTeam,
          hasDuplicateAccess: active && hasTeam,
          accessType,
          subscription: {
            planTitle: "Tapflow VIP Pro (Manual Activation)",
            planId: "tapflow_manual_subscription",
            expiryDate: active ? `${expiresOn}T23:59:59.999Z` : null,
            status: active ? "active" : "revoked",
          },
        };
      });
      setCursor(null);
      setReloadCounter((value) => value + 1);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Could not update access.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function updateAutomation(
    event: FormEvent<HTMLFormElement>,
    automationId: string,
  ) {
    event.preventDefault();
    if (!authUser || !selectedUser) return;

    const formData = new FormData(event.currentTarget);
    const payload = {
      name: String(formData.get("name") ?? ""),
      clickIntervalValue: Number(formData.get("clickIntervalValue")),
      clickIntervalUnit: String(formData.get("clickIntervalUnit") ?? ""),
      clickType: String(formData.get("clickType") ?? ""),
      clickButton: String(formData.get("clickButton") ?? ""),
      longPressDurationValue: Number(formData.get("longPressDurationValue")),
      longPressDurationUnit: String(
        formData.get("longPressDurationUnit") ?? "",
      ),
      stopCondition: String(formData.get("stopCondition") ?? ""),
      stopAfterClicks: Number(formData.get("stopAfterClicks")),
      stopAfterDurationValue: Number(formData.get("stopAfterDurationValue")),
      stopAfterDurationUnit: String(
        formData.get("stopAfterDurationUnit") ?? "",
      ),
      activationMode: String(formData.get("activationMode") ?? ""),
      maxRuntimeSeconds: Number(formData.get("maxRuntimeSeconds")),
      startCountdown: Number(formData.get("startCountdown")),
    };

    setAutomationActionId(automationId);
    setAutomationsError("");
    setNotice("");
    try {
      const token = await getActiveIdToken();
      const response = await fetch(
        `/api/admin/users/${encodeURIComponent(selectedUser.uid)}/automations/${encodeURIComponent(automationId)}`,
        {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        },
      );
      const result = await responseJson<{ automation: AutomationRecord }>(
        response,
      );
      setAutomations((previous) =>
        previous.map((item) =>
          item.id === automationId ? result.automation : item,
        ),
      );
      setNotice(
        "Automation updated. The user's app applies it when connected; touch points remain on the device.",
      );
    } catch (error) {
      setAutomationsError(
        error instanceof Error
          ? error.message
          : "Could not update the saved automation.",
      );
    } finally {
      setAutomationActionId("");
    }
  }

  async function deleteAutomation(automation: AutomationRecord) {
    if (!authUser || !selectedUser) return;
    if (
      !window.confirm(
        `Delete "${automation.name}" from this account? It will also be removed from the user's app when the app reconnects.`,
      )
    ) {
      return;
    }

    setAutomationActionId(automation.id);
    setAutomationsError("");
    setNotice("");
    try {
      const token = await getActiveIdToken();
      const response = await fetch(
        `/api/admin/users/${encodeURIComponent(selectedUser.uid)}/automations/${encodeURIComponent(automation.id)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      const result = await responseJson<{ message: string }>(response);
      setAutomations((previous) =>
        previous.filter((item) => item.id !== automation.id),
      );
      setNotice(result.message);
    } catch (error) {
      setAutomationsError(
        error instanceof Error
          ? error.message
          : "Could not delete the saved automation.",
      );
    } finally {
      setAutomationActionId("");
    }
  }

  async function saveAppConfig(
    kind: "priceChange" | "announcement",
    config: AppMessageConfig,
  ) {
    if (!authUser) return;
    setAppConfigSaving(kind);
    setAppConfigError("");
    setActionError("");
    setNotice("");
    try {
      const token = await getActiveIdToken();
      const response = await fetch("/api/admin/app-config", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ kind, ...config }),
      });
      const result = await responseJson<{ message: string }>(response);
      setNotice(result.message);
    } catch (error) {
      setAppConfigError(
        error instanceof Error
          ? error.message
          : "Could not save the in-app message.",
      );
    } finally {
      setAppConfigSaving("");
    }
  }

  async function createFreeAccessTeam(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!authUser) return;
    const form = event.currentTarget;
    const formData = new FormData(form);
    const name = String(formData.get("teamName") ?? "").trim();
    setTeamSaving(true);
    setTeamsError("");
    setNotice("");
    try {
      const token = await getActiveIdToken();
      const response = await fetch("/api/admin/free-access-teams", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name }),
      });
      const result = await responseJson<{
        team: FreeAccessTeam;
        message: string;
      }>(response);
      setTeams((previous) =>
        [...previous, result.team].sort((a, b) => a.name.localeCompare(b.name)),
      );
      form.reset();
      setNotice(result.message);
    } catch (error) {
      setTeamsError(
        error instanceof Error ? error.message : "Could not create the team.",
      );
    } finally {
      setTeamSaving(false);
    }
  }

  async function updateFreeAccessTeam(
    team: FreeAccessTeam,
    action: "addMember" | "removeMember" | "setActive",
    member?: string,
    isActive?: boolean,
    label?: string,
  ): Promise<boolean> {
    if (!authUser) return false;
    const displayTarget = label || member || "";
    const confirmation =
      action === "addMember"
        ? `Add ${displayTarget} to ${team.name} for free Tapflow Pro access?`
        : action === "removeMember"
          ? `Remove ${displayTarget} from ${team.name} and revoke team access?`
          : `${isActive ? "Activate" : "Deactivate"} ${team.name}? This changes access for all team members.`;
    if (!window.confirm(confirmation)) return false;

    setTeamActionId(team.id);
    setTeamsError("");
    setActionError("");
    setNotice("");
    try {
      const token = await getActiveIdToken();
      const response = await fetch(
        `/api/admin/free-access-teams/${encodeURIComponent(team.id)}`,
        {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ action, member, isActive }),
        },
      );
      const result = await responseJson<{
        team: FreeAccessTeam;
        message: string;
      }>(response);
      setTeams((previous) =>
        previous.map((item) => (item.id === team.id ? result.team : item)),
      );
      setNotice(result.message);
      setCursor(null);
      setReloadCounter((value) => value + 1);
      return true;
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : "Could not update the free-access team.";
      setTeamsError(msg);
      if (activeSection === "accounts") setActionError(msg);
      return false;
    } finally {
      setTeamActionId("");
    }
  }

  async function deleteAccount() {
    if (!authUser || !selectedUser) return;
    if (deletionConfirmation !== selectedUser.uid) {
      setActionError("Type the exact Firebase UID to confirm deletion.");
      return;
    }
    if (
      !window.confirm(
        `Permanently delete ${selectedUser.email || selectedUser.uid} and its Firebase account?`,
      )
    ) {
      return;
    }

    setBusy(true);
    setActionError("");
    setNotice("");
    try {
      const token = await getActiveIdToken();
      const response = await fetch(
        `/api/admin/users/${encodeURIComponent(selectedUser.uid)}`,
        {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ confirmUid: selectedUser.uid }),
        },
      );
      const result = await responseJson<{ message: string }>(response);
      setNotice(result.message);
      setUsers((previous) =>
        previous.filter((item) => item.uid !== selectedUser.uid),
      );
      setSelectedUser(null);
      setDeletionConfirmation("");
      setCursor(null);
      setReloadCounter((value) => value + 1);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Could not delete the account.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (!authReady) {
    return (
      <main className="login-shell">
        <section className="login-card" style={{ textAlign: "center" }}>
          <div className="brand-mark" style={{ margin: "0 auto 16px" }}>
            T
          </div>
          <p className="muted" style={{ margin: 0 }}>
            Preparing secure session…
          </p>
        </section>
      </main>
    );
  }

  if (!authUser) {
    return (
      <main className="login-shell">
        <section className="login-card">
          <div className="login-header">
            <div className="brand-mark">T</div>
            <span className="security-badge">3-min Idle Expiry</span>
          </div>
          <p className="eyebrow">TAPFLOW OPERATIONS</p>
          <h1>Admin Console</h1>
          <p className="muted">
            Sign in with an authorized, verified Firebase administrator account.
          </p>
          {configurationError && (
            <p className="alert error">{configurationError}</p>
          )}
          {loginError && <p className="alert error">{loginError}</p>}
          <form onSubmit={handleLogin} className="login-form">
            <label>
              Admin email
              <input
                autoComplete="username"
                placeholder="admin@tapflow.app"
                required
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
            <label>
              Password
              <div className="password-field">
                <input
                  autoComplete="current-password"
                  id="admin-password"
                  placeholder="Enter your password"
                  required
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
                <button
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  className="password-toggle"
                  onClick={() => setShowPassword((visible) => !visible)}
                  type="button"
                >
                  <svg
                    aria-hidden="true"
                    fill="none"
                    height="20"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="1.8"
                    viewBox="0 0 24 24"
                    width="20"
                  >
                    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
                    <circle cx="12" cy="12" r="3" />
                    {showPassword && <path d="m3 3 18 18" />}
                  </svg>
                </button>
              </div>
            </label>
            <button disabled={busy || Boolean(configurationError)}>
              {busy ? "Signing in…" : "Sign in to Console"}
            </button>
          </form>
          <p className="footnote">
            Fresh sign-in is required on every visit. Sessions expire
            automatically after 3 minutes of inactivity.
          </p>
        </section>
      </main>
    );
  }

  const totalWithAccess = stats?.totalWithAccess ?? 0;
  const proRate =
    stats && stats.totalUsers > 0
      ? Math.round((totalWithAccess / stats.totalUsers) * 100)
      : 0;
  const liveMessageCount =
    (messageStatus(priceChangeConfig).status === "active" ? 1 : 0) +
    (messageStatus(announcementConfig).status === "active" ? 1 : 0);
  const uniqueTeamMemberCount = new Set(
    teams.flatMap((team) => team.members.map((member) => member.uid)),
  ).size;
  const activeTeamCount = teams.filter((team) => team.isActive).length;
  const sessionExpiringSoon = remainingSeconds <= INACTIVITY_WARNING_SECONDS;

  const navItems: {
    section: DashboardSection;
    label: string;
    badge: string;
  }[] = [
    {
      section: "accounts",
      label: "Accounts",
      badge: stats ? String(stats.totalUsers) : String(users.length),
    },
    {
      section: "messages",
      label: "In-app messages",
      badge: String(liveMessageCount),
    },
    {
      section: "teams",
      label: "Free access teams",
      badge: String(teams.length),
    },
  ];

  const sectionMeta: Record<
    DashboardSection,
    { title: string; subtitle: string }
  > = {
    accounts: {
      title: "Accounts & Entitlements",
      subtitle:
        "Inspect registrations, sign-in activity, receipts, scripts, team grants, and manual VIP overrides.",
    },
    messages: {
      title: "In-App Messages",
      subtitle:
        "Schedule live banners and promo notices rendered inside the Tapflow Android app.",
    },
    teams: {
      title: "Free Access Teams",
      subtitle:
        "Grant or revoke complimentary Pro access with duplicate-access checks and member registration details.",
    },
  };

  const selectedBadge = selectedUser
    ? accessBadgeInfo(selectedUser.accessType)
    : null;
  const availableTeamsForSelected = selectedUser
    ? teams.filter(
        (team) => !selectedUser.teams.some((assigned) => assigned.id === team.id),
      )
    : [];

  return (
    <div className="admin-frame">
      <aside className="sidebar" aria-label="Primary navigation">
        <div className="sidebar-brand">
          <div className="brand-mark small">T</div>
          <div>
            <strong>Tapflow</strong>
            <span>Operations Console</span>
          </div>
        </div>

        <nav className="sidebar-nav" role="tablist" aria-label="Admin sections">
          {navItems.map(({ section, label, badge }) => (
            <button
              aria-controls={`${section}-panel`}
              aria-selected={activeSection === section}
              className={
                activeSection === section ? "nav-item selected" : "nav-item"
              }
              id={`${section}-tab`}
              key={section}
              onClick={() => setActiveSection(section)}
              role="tab"
              type="button"
            >
              <span className="nav-item-label">
                <SectionIcon section={section} />
                <span>{label}</span>
              </span>
              <span className="nav-badge">{badge}</span>
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="admin-profile-chip">
            <div className="avatar-circle">
              {initialsFor(authUser.email ?? "AD")}
            </div>
            <div className="admin-profile-meta">
              <strong>{authUser.email}</strong>
              <span>
                {authUser.emailVerified ? "Verified Admin" : "Unverified"}
              </span>
            </div>
          </div>
          <button
            className="button-secondary button-sm"
            onClick={() => void handleSignOut()}
            type="button"
          >
            Sign out
          </button>
        </div>
      </aside>

      <main className="dashboard-main">
        <header className="topbar">
          <div className="topbar-title">
            <h1>{sectionMeta[activeSection].title}</h1>
            <p>{sectionMeta[activeSection].subtitle}</p>
          </div>
          <div className="topbar-actions">
            <span
              className={`session-timer ${sessionExpiringSoon ? "warning" : ""}`}
              title="Automatically signs out after 3 minutes of inactivity"
            >
              Session {formatCountdown(remainingSeconds)}
            </span>
            <span className="live-indicator">
              <span className="live-dot" />
              Firebase Live
            </span>
            <button
              className="button-secondary button-sm"
              disabled={busy || statsLoading}
              onClick={() => {
                setCursor(null);
                setReloadCounter((value) => value + 1);
              }}
              type="button"
            >
              Refresh data
            </button>
          </div>
        </header>

        <div className="mobile-tabs" role="tablist" aria-label="Mobile sections">
          {navItems.map(({ section, label, badge }) => (
            <button
              aria-selected={activeSection === section}
              className={
                activeSection === section ? "nav-item selected" : "nav-item"
              }
              key={section}
              onClick={() => setActiveSection(section)}
              role="tab"
              type="button"
            >
              <span>{label}</span>
              <span className="nav-badge">{badge}</span>
            </button>
          ))}
        </div>

        {!authUser.emailVerified && (
          <section className="panel" aria-live="polite">
            <h2>Verify your admin email</h2>
            <p className="muted">
              Firebase reports {authUser.email || "this account"} as unverified.
              Verify the address to unlock administrator endpoints.
            </p>
            <div className="preset-row">
              <button disabled={busy} onClick={resendVerificationEmail}>
                Resend verification email
              </button>
              <button
                className="button-secondary"
                disabled={busy}
                onClick={refreshVerificationStatus}
              >
                I verified it — check again
              </button>
            </div>
            {verificationMessage && (
              <p className="alert success" style={{ marginTop: 14 }}>
                {verificationMessage}
              </p>
            )}
          </section>
        )}

        <section className="stat-grid" aria-label="System overview metrics">
          <article className="stat-card">
            <div className="stat-top">
              <span>Total accounts</span>
              <span className="eyebrow" style={{ margin: 0 }}>
                USERS
              </span>
            </div>
            <strong>
              {statsLoading ? "…" : (stats?.totalUsers ?? "—")}
            </strong>
            <span className="stat-sub">Registered Firebase profiles</span>
          </article>

          <article className="stat-card green">
            <div className="stat-top">
              <span>Active access</span>
              <span className="status-pill active">{proRate}% rate</span>
            </div>
            <strong>{statsLoading ? "…" : totalWithAccess}</strong>
            <div className="progress-track" aria-hidden="true">
              <div
                className="progress-fill"
                style={{ width: `${Math.min(100, proRate)}%` }}
              />
            </div>
            <span className="stat-sub">
              {stats
                ? `${stats.activeSubscriptions} paid/manual · ${stats.teamAccessUsers} team${
                    stats.overlapUsers > 0
                      ? ` · ${stats.overlapUsers} overlap`
                      : ""
                  }`
                : "Deduplicated Pro & team users"}
            </span>
          </article>

          <article className="stat-card sky">
            <div className="stat-top">
              <span>In-app banners</span>
              <span
                className={`status-pill ${liveMessageCount > 0 ? "active" : "inactive"}`}
              >
                {liveMessageCount > 0 ? "Live" : "Idle"}
              </span>
            </div>
            <strong>{appConfigLoading ? "…" : `${liveMessageCount} / 2`}</strong>
            <span className="stat-sub">Price notice &amp; announcement</span>
          </article>

          <article className="stat-card amber">
            <div className="stat-top">
              <span>Access teams</span>
              <span className="status-pill active">
                {activeTeamCount} active
              </span>
            </div>
            <strong>{teamsLoading ? "…" : teams.length}</strong>
            <span className="stat-sub">
              {uniqueTeamMemberCount} unique member
              {uniqueTeamMemberCount === 1 ? "" : "s"}
            </span>
          </article>
        </section>

        {statsError && (
          <div className="alert error" role="alert">
            <span>{statsError}</span>
            <button
              className="button-secondary button-sm"
              onClick={() => setReloadCounter((value) => value + 1)}
              type="button"
            >
              Retry totals
            </button>
          </div>
        )}

        {activeSection === "accounts" && (
          <section
            id="accounts-panel"
            role="tabpanel"
            aria-labelledby="accounts-tab"
          >
            {actionError && <p className="alert error">{actionError}</p>}

            <section className="workspace">
              <div className="users-panel panel">
                <div className="panel-heading">
                  <div>
                    <h2>
                      {statusFilter === "all"
                        ? "User directory"
                        : statusFilter === "active"
                          ? "Users with access"
                          : statusFilter === "team"
                            ? "Free-access team members"
                            : "Free accounts"}
                    </h2>
                    <p className="muted">
                      {statusFilter === "all"
                        ? "Select any account row to inspect registration details, teams, receipts, or scripts."
                        : "Filtered view of the currently loaded page. Click Load more for additional pages."}
                    </p>
                  </div>
                  <div
                    className="filter-pills"
                    role="group"
                    aria-label="Account filter"
                  >
                    {(
                      [
                        ["all", "All"],
                        ["active", "With access"],
                        ["team", "Team free"],
                        ["free", "Free"],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        className={
                          statusFilter === value
                            ? "filter-pill active"
                            : "filter-pill"
                        }
                        key={value}
                        onClick={() => {
                          setStatusFilter(value);
                          setCursor(null);
                        }}
                        type="button"
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="search-box">
                  <svg
                    aria-hidden="true"
                    fill="none"
                    height="16"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    viewBox="0 0 24 24"
                    width="16"
                  >
                    <circle cx="11" cy="11" r="8" />
                    <path d="m21 21-4.3-4.3" />
                  </svg>
                  <input
                    aria-label="Search accounts by email"
                    type="search"
                    placeholder="Search by email prefix (e.g. john@)…"
                    value={queryInput}
                    onChange={(event) => setQueryInput(event.target.value)}
                  />
                  {queryInput && (
                    <button
                      aria-label="Clear search"
                      className="search-clear"
                      onClick={() => setQueryInput("")}
                      type="button"
                    >
                      ×
                    </button>
                  )}
                </div>

                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Account</th>
                        <th>Access</th>
                        <th>Plan / Team</th>
                        <th>Registered</th>
                        <th>Expires</th>
                      </tr>
                    </thead>
                    <tbody>
                      {busy && users.length === 0
                        ? Array.from({ length: 5 }).map((_, idx) => (
                            <tr key={`skeleton-${idx}`}>
                              <td>
                                <div
                                  className="skeleton-bar"
                                  style={{ width: "75%" }}
                                />
                              </td>
                              <td>
                                <div
                                  className="skeleton-bar"
                                  style={{ width: 68 }}
                                />
                              </td>
                              <td>
                                <div
                                  className="skeleton-bar"
                                  style={{ width: "65%" }}
                                />
                              </td>
                              <td>
                                <div
                                  className="skeleton-bar"
                                  style={{ width: "70%" }}
                                />
                              </td>
                              <td>
                                <div
                                  className="skeleton-bar"
                                  style={{ width: "65%" }}
                                />
                              </td>
                            </tr>
                          ))
                        : users.map((item) => {
                            const badge = accessBadgeInfo(item.accessType);
                            const primary = userPrimaryLabel(
                              item.displayName,
                              item.email,
                              item.uid,
                            );
                            const secondary = userSecondaryLabel(
                              item.displayName,
                              item.email,
                              item.uid,
                            );
                            const activeTeamNames = item.teams
                              .filter((team) => team.isActive)
                              .map((team) => team.name);

                            return (
                              <tr
                                className={
                                  selectedUser?.uid === item.uid
                                    ? "selected-row"
                                    : ""
                                }
                                key={item.uid}
                                onClick={() => setSelectedUser(item)}
                              >
                                <td>
                                  <div className="account-cell">
                                    <span className="avatar-circle">
                                      {initialsFor(primary)}
                                    </span>
                                    <span className="account-cell-text">
                                      <strong title={primary}>{primary}</strong>
                                      <span className="table-secondary">
                                        {secondary}
                                      </span>
                                    </span>
                                  </div>
                                </td>
                                <td>
                                  <span
                                    className={`status-pill ${badge.className}`}
                                    title={badge.detail}
                                  >
                                    {badge.label}
                                  </span>
                                </td>
                                <td>
                                  {item.hasSubscriptionAccess ? (
                                    <>
                                      <span>
                                        {item.subscription?.planTitle ??
                                          "Tapflow VIP Pro"}
                                      </span>
                                      {activeTeamNames.length > 0 && (
                                        <span className="table-secondary text-amber">
                                          + Team: {activeTeamNames.join(", ")}
                                        </span>
                                      )}
                                    </>
                                  ) : activeTeamNames.length > 0 ? (
                                    <span>{activeTeamNames.join(", ")}</span>
                                  ) : (
                                    "—"
                                  )}
                                </td>
                                <td
                                  title={
                                    item.registeredAt
                                      ? new Date(item.registeredAt).toISOString()
                                      : undefined
                                  }
                                >
                                  <span>{formatDate(item.registeredAt)}</span>
                                  {item.registeredAt && (
                                    <span className="table-secondary">
                                      {formatRelativeTime(item.registeredAt)}
                                    </span>
                                  )}
                                </td>
                                <td>
                                  {item.hasTeamAccess &&
                                  !item.hasSubscriptionAccess
                                    ? "While in team"
                                    : formatDate(
                                        item.subscription?.expiryDate ?? null,
                                      )}
                                </td>
                              </tr>
                            );
                          })}
                      {!busy && users.length === 0 && (
                        <tr>
                          <td colSpan={5} className="empty-row">
                            No matching accounts found.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="table-footer">
                  <span>
                    {busy ? "Loading accounts…" : `${users.length} loaded`}
                  </span>
                  <button
                    className="button-secondary button-sm"
                    disabled={!nextCursor || busy}
                    onClick={() => setCursor(nextCursor)}
                    type="button"
                  >
                    Load more accounts
                  </button>
                </div>
              </div>

              <aside className="detail-panel panel">
                {selectedUser && selectedBadge ? (
                  <>
                    <div className="inspector-header">
                      <div className="inspector-user">
                        <div className="avatar-circle">
                          {initialsFor(
                            userPrimaryLabel(
                              selectedUser.displayName,
                              selectedUser.email,
                              selectedUser.uid,
                            ),
                          )}
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <p className="eyebrow" style={{ marginBottom: 2 }}>
                            ACCOUNT INSPECTOR
                          </p>
                          <h2 className="break-word" style={{ marginBottom: 0 }}>
                            {selectedUser.displayName || "Tapflow user"}
                          </h2>
                          <span className="table-secondary">
                            {selectedUser.email || "No email recorded"}
                          </span>
                        </div>
                      </div>
                      <span
                        className={`status-pill ${selectedBadge.className}`}
                        title={selectedBadge.detail}
                      >
                        {selectedBadge.label}
                      </span>
                    </div>

                    <div className="uid-row">
                      <code title={selectedUser.uid}>{selectedUser.uid}</code>
                      <button
                        className="button-secondary button-sm"
                        onClick={() => void copySelectedUid()}
                        type="button"
                      >
                        {copiedUid ? "Copied!" : "Copy UID"}
                      </button>
                    </div>

                    <div
                      className="inspector-tabs"
                      role="tablist"
                      aria-label="Account detail tabs"
                    >
                      {(
                        [
                          ["overview", "Overview"],
                          ["payments", `Payments (${paymentHistory.length})`],
                          ["automations", `Scripts (${automations.length})`],
                        ] as const
                      ).map(([tab, label]) => (
                        <button
                          aria-selected={inspectorTab === tab}
                          className={
                            inspectorTab === tab
                              ? "inspector-tab active"
                              : "inspector-tab"
                          }
                          key={tab}
                          onClick={() => setInspectorTab(tab)}
                          role="tab"
                          type="button"
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    {inspectorTab === "overview" && (
                      <>
                        {selectedUser.hasDuplicateAccess && (
                          <div className="alert warning">
                            <span>
                              Overlapping access: this user has both{" "}
                              {selectedUser.isManualGrant
                                ? "a manual VIP grant"
                                : "an active subscription"}{" "}
                              and free-access team membership.
                            </span>
                          </div>
                        )}

                        <dl className="detail-list">
                          <div>
                            <dt>Registered at</dt>
                            <dd
                              title={
                                selectedUser.registeredAt
                                  ? new Date(
                                      selectedUser.registeredAt,
                                    ).toISOString()
                                  : undefined
                              }
                            >
                              {formatDate(selectedUser.registeredAt)}
                              {selectedUser.registeredAt && (
                                <span className="detail-sub">
                                  {formatRelativeTime(selectedUser.registeredAt)}
                                </span>
                              )}
                            </dd>
                          </div>
                          <div>
                            <dt>Last sign-in</dt>
                            <dd
                              title={
                                selectedUser.lastSignInAt
                                  ? new Date(
                                      selectedUser.lastSignInAt,
                                    ).toISOString()
                                  : undefined
                              }
                            >
                              {formatDate(selectedUser.lastSignInAt)}
                              {selectedUser.lastSignInAt && (
                                <span className="detail-sub">
                                  {formatRelativeTime(selectedUser.lastSignInAt)}
                                </span>
                              )}
                            </dd>
                          </div>
                          <div>
                            <dt>Last active (app)</dt>
                            <dd>{formatDate(selectedUser.lastActiveAt)}</dd>
                          </div>
                          <div>
                            <dt>Email status</dt>
                            <dd>
                              <span
                                className={`status-pill compact ${selectedUser.emailVerified ? "active" : "inactive"}`}
                              >
                                {selectedUser.emailVerified
                                  ? "Verified"
                                  : "Unverified"}
                              </span>
                            </dd>
                          </div>
                          <div>
                            <dt>Sign-in method</dt>
                            <dd>
                              {selectedUser.providers.length > 0
                                ? selectedUser.providers
                                    .map(formatProvider)
                                    .join(", ")
                                : "—"}
                            </dd>
                          </div>
                          <div>
                            <dt>Auth account</dt>
                            <dd>
                              {!selectedUser.authExists
                                ? "Missing in Auth"
                                : selectedUser.disabled
                                  ? "Disabled"
                                  : "Active"}
                            </dd>
                          </div>
                          <div>
                            <dt>Access source</dt>
                            <dd>{selectedBadge.detail}</dd>
                          </div>
                          <div>
                            <dt>Current plan</dt>
                            <dd>
                              {selectedUser.hasSubscriptionAccess
                                ? (selectedUser.subscription?.planTitle ??
                                  "Tapflow VIP Pro")
                                : selectedUser.hasTeamAccess
                                  ? "Complimentary team Pro"
                                  : "No active plan"}
                            </dd>
                          </div>
                          <div>
                            <dt>Subscription status</dt>
                            <dd>
                              {selectedUser.subscription?.status ??
                                (selectedUser.hasTeamAccess
                                  ? "team_access"
                                  : "Free")}
                            </dd>
                          </div>
                          <div>
                            <dt>Expiry</dt>
                            <dd>
                              {selectedUser.hasTeamAccess &&
                              !selectedUser.hasSubscriptionAccess
                                ? "While in active team"
                                : formatDate(
                                    selectedUser.subscription?.expiryDate ??
                                      null,
                                  )}
                            </dd>
                          </div>
                        </dl>

                        <div className="inspector-section">
                          <div className="inspector-section-head">
                            <h3>Free-access teams</h3>
                            <span className="table-secondary">
                              {selectedUser.teams.length} assigned
                            </span>
                          </div>
                          {selectedUser.teams.length > 0 ? (
                            <ul className="inspector-team-list">
                              {selectedUser.teams.map((assignedTeam) => {
                                const fullTeam = teams.find(
                                  (team) => team.id === assignedTeam.id,
                                );
                                return (
                                  <li key={assignedTeam.id}>
                                    <span>
                                      <strong>{assignedTeam.name}</strong>
                                      <span
                                        className={`status-pill compact ${assignedTeam.isActive ? "active" : "inactive"}`}
                                      >
                                        {assignedTeam.isActive
                                          ? "Active"
                                          : "Inactive"}
                                      </span>
                                    </span>
                                    {fullTeam && (
                                      <button
                                        className="button-danger button-sm"
                                        disabled={teamActionId === fullTeam.id}
                                        onClick={() =>
                                          void updateFreeAccessTeam(
                                            fullTeam,
                                            "removeMember",
                                            selectedUser.uid,
                                            undefined,
                                            selectedUser.email ||
                                              selectedUser.uid,
                                          )
                                        }
                                        type="button"
                                      >
                                        Remove
                                      </button>
                                    )}
                                  </li>
                                );
                              })}
                            </ul>
                          ) : (
                            <p
                              className="muted"
                              style={{ margin: 0, fontSize: "0.8rem" }}
                            >
                              Not in any free-access team.
                            </p>
                          )}
                          {availableTeamsForSelected.length > 0 && (
                            <div className="inspector-team-add">
                              <select
                                aria-label="Choose a team to add this user to"
                                value={inspectorTeamId}
                                onChange={(event) =>
                                  setInspectorTeamId(event.target.value)
                                }
                              >
                                <option value="">Add to a team…</option>
                                {availableTeamsForSelected.map((team) => (
                                  <option key={team.id} value={team.id}>
                                    {team.name}
                                    {team.isActive ? "" : " (Inactive)"}
                                  </option>
                                ))}
                              </select>
                              <button
                                className="button-secondary button-sm"
                                disabled={
                                  !inspectorTeamId ||
                                  teamActionId === inspectorTeamId
                                }
                                onClick={() => {
                                  const targetTeam =
                                    availableTeamsForSelected.find(
                                      (team) => team.id === inspectorTeamId,
                                    );
                                  if (!targetTeam) return;
                                  void updateFreeAccessTeam(
                                    targetTeam,
                                    "addMember",
                                    selectedUser.uid,
                                    undefined,
                                    selectedUser.email || selectedUser.uid,
                                  ).then((ok) => {
                                    if (ok) setInspectorTeamId("");
                                  });
                                }}
                                type="button"
                              >
                                Add
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="activation-form">
                          {selectedUser.hasTeamAccess && (
                            <p className="inline-warning">
                              This user already has free access via{" "}
                              <strong>
                                {selectedUser.teams
                                  .filter((team) => team.isActive)
                                  .map((team) => team.name)
                                  .join(", ")}
                              </strong>
                              . Only grant manual VIP if you need a separate
                              override.
                            </p>
                          )}
                          <label>
                            Manual VIP expiry date
                            <input
                              type="date"
                              min={new Date().toISOString().slice(0, 10)}
                              value={expiresOn}
                              onChange={(event) =>
                                setExpiresOn(event.target.value)
                              }
                            />
                          </label>
                          <div className="preset-row">
                            {[
                              [7, "+7d"],
                              [30, "+30d"],
                              [90, "+90d"],
                              [365, "+1y"],
                            ].map(([days, label]) => (
                              <button
                                className="preset-chip"
                                key={label}
                                onClick={() =>
                                  setExpiresOn(dateDaysFromNow(Number(days)))
                                }
                                type="button"
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                          <button
                            disabled={busy || !expiresOn}
                            onClick={() => void updateActivation(true)}
                            type="button"
                          >
                            {selectedUser.hasTeamAccess
                              ? `Grant manual VIP override until ${expiresOn}`
                              : `Activate VIP until ${expiresOn}`}
                          </button>
                          <button
                            className="button-danger"
                            disabled={
                              busy || !selectedUser.hasSubscriptionAccess
                            }
                            onClick={() => void updateActivation(false)}
                            type="button"
                          >
                            Revoke manual / subscription VIP
                          </button>
                          <p className="footnote">
                            Grants VIP in Tapflow database immediately; users can
                            tap Restore Purchases inside the app to sync.
                          </p>
                        </div>

                        <details className="delete-account">
                          <summary>Danger zone: Delete account</summary>
                          <p>
                            Permanently deletes the Firebase account, profile,
                            and non-payment records. Paid receipts remain
                            anonymized. Does not cancel Google Play billing.
                          </p>
                          <label>
                            Type Firebase UID to confirm
                            <input
                              autoComplete="off"
                              placeholder={selectedUser.uid}
                              spellCheck={false}
                              value={deletionConfirmation}
                              onChange={(event) =>
                                setDeletionConfirmation(event.target.value)
                              }
                            />
                          </label>
                          <button
                            className="button-danger"
                            disabled={
                              busy || deletionConfirmation !== selectedUser.uid
                            }
                            onClick={() => void deleteAccount()}
                            type="button"
                          >
                            Permanently delete account
                          </button>
                        </details>
                      </>
                    )}

                    {inspectorTab === "payments" && (
                      <div>
                        {paymentHistoryLoading && (
                          <p className="muted">Loading payment history…</p>
                        )}
                        {paymentHistoryError && (
                          <p className="alert error">{paymentHistoryError}</p>
                        )}
                        {!paymentHistoryLoading &&
                          !paymentHistoryError &&
                          paymentHistory.length === 0 && (
                            <p className="empty-panel">
                              No payment receipts found for this account.
                            </p>
                          )}
                        {paymentHistory.length > 0 && (
                          <div className="account-data-list">
                            {paymentHistory.map((payment) => (
                              <article
                                key={payment.id}
                                className="account-data-card"
                              >
                                <div className="account-data-heading">
                                  <strong>{payment.plan}</strong>
                                  <span>{payment.amount}</span>
                                </div>
                                <span>
                                  {payment.paymentMethod} · {payment.status}
                                </span>
                                <span>{formatDate(payment.purchasedAt)}</span>
                              </article>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {inspectorTab === "automations" && (
                      <div className="account-data-list">
                        <p className="muted" style={{ marginBottom: 4 }}>
                          Changes sync to the user&apos;s app on reconnect;
                          touch points remain local on device.
                        </p>
                        {automationsLoading && (
                          <p className="muted">Loading saved automations…</p>
                        )}
                        {automationsError && (
                          <p className="alert error">{automationsError}</p>
                        )}
                        {!automationsLoading &&
                          !automationsError &&
                          automations.length === 0 && (
                            <p className="empty-panel">
                              No synced automations for this account yet.
                            </p>
                          )}
                        {automations.map((automation) => (
                          <article
                            key={automation.id}
                            className="account-data-card"
                          >
                            <div className="account-data-heading">
                              <strong>{automation.name}</strong>
                              <span>
                                {automation.tapPointCount} touch point
                                {automation.tapPointCount === 1 ? "" : "s"}
                              </span>
                            </div>
                            <span>
                              {automation.clickType ?? "Unknown action"} ·{" "}
                              {automation.clickButton ?? "Unknown gesture"}
                            </span>
                            <span>
                              Interval:{" "}
                              {automation.clickIntervalValue === null
                                ? "—"
                                : `${automation.clickIntervalValue} ${automation.clickIntervalUnit ?? ""}`}
                              {" · "}Stop: {automation.stopCondition ?? "—"}
                            </span>
                            <span>{formatDate(automation.updatedAt)}</span>
                            <details className="automation-edit">
                              <summary>Edit script settings</summary>
                              <form
                                className="automation-edit-form"
                                onSubmit={(event) =>
                                  updateAutomation(event, automation.id)
                                }
                              >
                                <label>
                                  Name
                                  <input
                                    name="name"
                                    defaultValue={automation.name}
                                    maxLength={80}
                                    required
                                  />
                                </label>
                                <label>
                                  Click interval
                                  <input
                                    name="clickIntervalValue"
                                    type="number"
                                    min={1}
                                    max={60000}
                                    defaultValue={
                                      automation.clickIntervalValue ?? 100
                                    }
                                    required
                                  />
                                </label>
                                <label>
                                  Interval unit
                                  <select
                                    name="clickIntervalUnit"
                                    defaultValue={
                                      automation.clickIntervalUnit ??
                                      "milliseconds"
                                    }
                                  >
                                    <option value="milliseconds">
                                      Milliseconds
                                    </option>
                                    <option value="seconds">Seconds</option>
                                    <option value="minutes">Minutes</option>
                                  </select>
                                </label>
                                <label>
                                  Action
                                  <select
                                    name="clickType"
                                    defaultValue={
                                      automation.clickType ?? "singleTap"
                                    }
                                  >
                                    <option value="singleTap">Single tap</option>
                                    <option value="doubleTap">Double tap</option>
                                    <option value="longPress">Long press</option>
                                  </select>
                                </label>
                                <label>
                                  Gesture
                                  <select
                                    name="clickButton"
                                    defaultValue={
                                      automation.clickButton ?? "tap"
                                    }
                                  >
                                    <option value="tap">Tap</option>
                                    <option value="swipeUp">Swipe up</option>
                                    <option value="swipeDown">Swipe down</option>
                                    <option value="swipeLeft">Swipe left</option>
                                    <option value="swipeRight">
                                      Swipe right
                                    </option>
                                  </select>
                                </label>
                                <label>
                                  Long press duration
                                  <input
                                    name="longPressDurationValue"
                                    type="number"
                                    min={1}
                                    max={60000}
                                    defaultValue={
                                      automation.longPressDurationValue ?? 500
                                    }
                                    required
                                  />
                                </label>
                                <label>
                                  Long press unit
                                  <select
                                    name="longPressDurationUnit"
                                    defaultValue={
                                      automation.longPressDurationUnit ??
                                      "milliseconds"
                                    }
                                  >
                                    <option value="milliseconds">
                                      Milliseconds
                                    </option>
                                    <option value="seconds">Seconds</option>
                                    <option value="minutes">Minutes</option>
                                  </select>
                                </label>
                                <label>
                                  Stop condition
                                  <select
                                    name="stopCondition"
                                    defaultValue={
                                      automation.stopCondition ?? "manual"
                                    }
                                  >
                                    <option value="manual">Manual</option>
                                    <option value="afterClicks">
                                      After clicks
                                    </option>
                                    <option value="afterDuration">
                                      After duration
                                    </option>
                                  </select>
                                </label>
                                <label>
                                  Stop after clicks
                                  <input
                                    name="stopAfterClicks"
                                    type="number"
                                    min={1}
                                    max={1000000}
                                    defaultValue={
                                      automation.stopAfterClicks ?? 100
                                    }
                                    required
                                  />
                                </label>
                                <label>
                                  Stop after duration
                                  <input
                                    name="stopAfterDurationValue"
                                    type="number"
                                    min={1}
                                    max={1000000}
                                    defaultValue={
                                      automation.stopAfterDurationValue ?? 30
                                    }
                                    required
                                  />
                                </label>
                                <label>
                                  Stop duration unit
                                  <select
                                    name="stopAfterDurationUnit"
                                    defaultValue={
                                      automation.stopAfterDurationUnit ??
                                      "seconds"
                                    }
                                  >
                                    <option value="milliseconds">
                                      Milliseconds
                                    </option>
                                    <option value="seconds">Seconds</option>
                                    <option value="minutes">Minutes</option>
                                  </select>
                                </label>
                                <label>
                                  Activation
                                  <select
                                    name="activationMode"
                                    defaultValue={
                                      automation.activationMode ?? "toggle"
                                    }
                                  >
                                    <option value="toggle">Toggle</option>
                                    <option value="holdToRun">
                                      Hold to run
                                    </option>
                                  </select>
                                </label>
                                <label>
                                  Max runtime (sec)
                                  <input
                                    name="maxRuntimeSeconds"
                                    type="number"
                                    min={1}
                                    max={3600}
                                    defaultValue={
                                      automation.maxRuntimeSeconds ?? 3600
                                    }
                                    required
                                  />
                                </label>
                                <label>
                                  Start countdown (sec)
                                  <input
                                    name="startCountdown"
                                    type="number"
                                    min={0}
                                    max={60}
                                    defaultValue={
                                      automation.startCountdown ?? 3
                                    }
                                    required
                                  />
                                </label>
                                <div className="automation-edit-actions">
                                  <button
                                    disabled={
                                      automationActionId === automation.id
                                    }
                                  >
                                    {automationActionId === automation.id
                                      ? "Saving…"
                                      : "Save automation"}
                                  </button>
                                  <button
                                    className="button-danger"
                                    type="button"
                                    disabled={
                                      automationActionId === automation.id
                                    }
                                    onClick={() => deleteAutomation(automation)}
                                  >
                                    Delete automation
                                  </button>
                                </div>
                              </form>
                            </details>
                          </article>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="detail-empty">
                    <div className="detail-icon">
                      <SectionIcon section="accounts" />
                    </div>
                    <h2>Select a user account</h2>
                    <p className="muted">
                      Click any account row on the left to inspect registration
                      time, sign-in activity, free-access teams, receipts,
                      scripts, or manual VIP overrides.
                    </p>
                  </div>
                )}
              </aside>
            </section>
          </section>
        )}

        {activeSection === "messages" && (
          <section
            className="panel"
            id="messages-panel"
            role="tabpanel"
            aria-labelledby="messages-tab"
          >
            <div className="panel-heading">
              <div>
                <p className="eyebrow">CUSTOMER COMMUNICATIONS</p>
                <h2>In-app messages &amp; promo banners</h2>
                <p className="muted">
                  Live preview updates as you type and renders at the top of the
                  Tapflow Home screen.
                </p>
              </div>
            </div>
            {appConfigError && <p className="alert error">{appConfigError}</p>}
            {appConfigLoading ? (
              <p className="muted">Loading message settings…</p>
            ) : (
              <div className="app-config-grid">
                {(
                  [
                    ["priceChange", "Price-change banner", priceChangeConfig],
                    ["announcement", "Announcement", announcementConfig],
                  ] as const
                ).map(([kind, title, config]) => {
                  const status = messageStatus(config);
                  return (
                    <section className="message-card" key={kind}>
                      <div className="message-card-heading">
                        <h3>{title}</h3>
                        <span className={`status-pill ${status.status}`}>
                          {status.label}
                        </span>
                      </div>
                      <article className="message-preview">
                        <span className="eyebrow">MOBILE APP PREVIEW</span>
                        <strong>{config.title || "Your message title"}</strong>
                        <p>
                          {config.message ||
                            "Your message will appear here when saved."}
                        </p>
                        {kind === "priceChange" && config.buttonText && (
                          <span className="preview-button">
                            {config.buttonText}
                          </span>
                        )}
                      </article>
                      <AppMessageEditor
                        title={
                          kind === "priceChange"
                            ? "price-change banner"
                            : "announcement"
                        }
                        kind={kind}
                        config={config}
                        saving={appConfigSaving === kind}
                        onChange={
                          kind === "priceChange"
                            ? setPriceChangeConfig
                            : setAnnouncementConfig
                        }
                        onSave={saveAppConfig}
                      />
                    </section>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {activeSection === "teams" && (
          <section
            className="panel teams-panel"
            id="teams-panel"
            role="tabpanel"
            aria-labelledby="teams-tab"
          >
            <div className="panel-heading">
              <div>
                <p className="eyebrow">COMPLIMENTARY ACCESS</p>
                <h2>Free access teams</h2>
                <p className="muted">
                  Members of an active team automatically appear as{" "}
                  <strong>Team Free</strong> in Accounts. Overlapping paid or
                  manual grants are flagged automatically.
                </p>
              </div>
            </div>
            {teamsError && <p className="alert error">{teamsError}</p>}
            <form className="create-team-form" onSubmit={createFreeAccessTeam}>
              <label>
                New team name
                <input
                  name="teamName"
                  maxLength={80}
                  placeholder="e.g. Community Partners"
                  required
                />
              </label>
              <button disabled={teamSaving}>
                {teamSaving ? "Creating…" : "Create team"}
              </button>
            </form>
            {teamsLoading ? (
              <p className="muted">Loading teams…</p>
            ) : teams.length === 0 ? (
              <p className="empty-panel">No free-access teams yet.</p>
            ) : (
              <div className="team-list">
                {teams.map((team) => (
                  <article className="team-card" key={team.id}>
                    <div className="team-card-heading">
                      <div>
                        <h3>{team.name}</h3>
                        <span className="table-secondary">
                          {team.members.length} member
                          {team.members.length === 1 ? "" : "s"}
                          {team.createdAt
                            ? ` · Created ${formatDate(team.createdAt)}`
                            : ""}
                        </span>
                      </div>
                      <div className="team-card-actions">
                        <span
                          className={`status-pill ${team.isActive ? "active" : "inactive"}`}
                        >
                          {team.isActive ? "Active" : "Inactive"}
                        </span>
                        <button
                          className="button-secondary button-sm"
                          disabled={teamActionId === team.id}
                          onClick={() =>
                            void updateFreeAccessTeam(
                              team,
                              "setActive",
                              undefined,
                              !team.isActive,
                            )
                          }
                          type="button"
                        >
                          {team.isActive ? "Deactivate team" : "Activate team"}
                        </button>
                      </div>
                    </div>

                    <TeamMemberAdder
                      busy={teamActionId === team.id}
                      getToken={getActiveIdToken}
                      onAdd={(selectedTeam, member, label) =>
                        updateFreeAccessTeam(
                          selectedTeam,
                          "addMember",
                          member,
                          undefined,
                          label,
                        )
                      }
                      team={team}
                    />

                    {team.members.length > 0 ? (
                      <ul className="team-member-list">
                        {team.members.map((member) => {
                          const primary = userPrimaryLabel(
                            member.displayName,
                            member.email,
                            member.uid,
                          );
                          const secondary = userSecondaryLabel(
                            member.displayName,
                            member.email,
                            member.uid,
                          );
                          return (
                            <li key={member.uid}>
                              <div className="team-member-left">
                                <span className="avatar-circle small">
                                  {initialsFor(primary)}
                                </span>
                                <div className="team-member-identity">
                                  <div className="team-member-title-row">
                                    <strong>{primary}</strong>
                                    <span
                                      className={`status-pill compact ${member.emailVerified ? "active" : "inactive"}`}
                                    >
                                      {member.emailVerified
                                        ? "Verified"
                                        : "Unverified"}
                                    </span>
                                    {member.hasSubscriptionAccess && (
                                      <span className="status-pill compact overlap">
                                        Also{" "}
                                        {member.isManualGrant
                                          ? "Manual VIP"
                                          : "Paid VIP"}
                                      </span>
                                    )}
                                    {member.otherTeams.length > 0 && (
                                      <span className="status-pill compact team">
                                        Also in:{" "}
                                        {member.otherTeams
                                          .map((t) => t.name)
                                          .join(", ")}
                                      </span>
                                    )}
                                  </div>
                                  <code>{secondary}</code>
                                  <div className="team-member-dates">
                                    <span
                                      title={
                                        member.registeredAt
                                          ? new Date(
                                              member.registeredAt,
                                            ).toISOString()
                                          : undefined
                                      }
                                    >
                                      Registered: {formatDate(member.registeredAt)}
                                      {member.registeredAt
                                        ? ` (${formatRelativeTime(member.registeredAt)})`
                                        : ""}
                                    </span>
                                    <span>
                                      Last sign-in:{" "}
                                      {formatDate(member.lastSignInAt)}
                                    </span>
                                  </div>
                                </div>
                              </div>
                              <button
                                className="button-danger button-sm"
                                disabled={teamActionId === team.id}
                                onClick={() =>
                                  void updateFreeAccessTeam(
                                    team,
                                    "removeMember",
                                    member.uid,
                                    undefined,
                                    member.email || primary,
                                  )
                                }
                                type="button"
                              >
                                Remove
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <p
                        className="muted"
                        style={{ margin: 0, fontSize: "0.82rem" }}
                      >
                        No members in this team yet. Search or paste an email or
                        UID above to add one.
                      </p>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {notice && (
          <div className="toast-banner success" role="status" aria-live="polite">
            <span>{notice}</span>
            <button
              aria-label="Dismiss notification"
              className="toast-close"
              onClick={() => setNotice("")}
              type="button"
            >
              Dismiss
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
