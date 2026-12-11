"use client";

import {
  onIdTokenChanged,
  reload,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from "firebase/auth";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { getClientAuth } from "@/lib/firebase-client";

type AdminUser = {
  uid: string;
  email: string;
  displayName: string;
  lastActiveAt: string | null;
  isActive: boolean;
  subscription: {
    planTitle: string;
    planId: string;
    expiryDate: string | null;
    status: string;
  } | null;
};

type UserResponse = { users: AdminUser[]; nextCursor: string | null };
type Stats = { totalUsers: number; activeSubscriptions: number };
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
type FreeAccessTeam = {
  id: string;
  name: string;
  isActive: boolean;
  members: { uid: string; email: string; displayName: string }[];
};
type DashboardSection = "accounts" | "messages" | "teams";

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
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

function defaultExpiryDate() {
  const date = new Date();
  date.setDate(date.getDate() + 30);
  return date.toISOString().slice(0, 10);
}

function dateTimeLocalValue(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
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

function FreeAccessMemberSearch({
  authUser,
  team,
  busy,
  onApprove,
}: {
  authUser: User;
  team: FreeAccessTeam;
  busy: boolean;
  onApprove: (team: FreeAccessTeam, uid: string) => Promise<boolean>;
}) {
  const [searchText, setSearchText] = useState("");
  const [results, setResults] = useState<AdminUser[]>([]);
  const [selectedUid, setSelectedUid] = useState("");
  const [searchLoading, setSearchLoading] = useState(false);
  const [approveLoading, setApproveLoading] = useState(false);
  const [searchError, setSearchError] = useState("");
  const searchTerm = searchText.trim().toLowerCase();

  useEffect(() => {
    let cancelled = false;
    if (searchTerm.length < 2) {
      setResults([]);
      setSelectedUid("");
      setSearchError("");
      setSearchLoading(false);
      return;
    }

    const timer = window.setTimeout(() => {
      const searchUsers = async () => {
        setSearchLoading(true);
        setSearchError("");
        try {
          const token = await authUser.getIdToken();
          const params = new URLSearchParams({ q: searchTerm, status: "all" });
          const response = await fetch(`/api/admin/users?${params}`, {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
          });
          const result = await responseJson<UserResponse>(response);
          if (!cancelled) {
            setResults(result.users);
            setSelectedUid("");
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
  }, [authUser, searchTerm]);

  const availableResults = results.filter(
    (user) => !team.members.some((member) => member.uid === user.uid),
  );
  const selectedUser = availableResults.find(
    (user) => user.uid === selectedUid,
  );

  async function approveSelected() {
    if (!selectedUser) return;
    setApproveLoading(true);
    try {
      if (await onApprove(team, selectedUser.uid)) {
        setSearchText("");
        setResults([]);
        setSelectedUid("");
      }
    } finally {
      setApproveLoading(false);
    }
  }

  return (
    <div className="member-search">
      <label>
        Search accounts to approve
        <input
          autoComplete="off"
          placeholder="Type the beginning of an account email"
          value={searchText}
          onChange={(event) => setSearchText(event.target.value)}
        />
      </label>
      {searchText.trim().length > 0 && searchText.trim().length < 2 && (
        <p className="muted">Enter at least 2 characters to search.</p>
      )}
      {searchLoading && <p className="muted">Searching accounts…</p>}
      {searchError && <p className="alert error">{searchError}</p>}
      {!searchLoading &&
        !searchError &&
        searchTerm.length >= 2 &&
        (availableResults.length > 0 ? (
          <div className="member-search-results">
            {availableResults.map((user) => (
              <label className="member-search-result" key={user.uid}>
                <input
                  checked={selectedUid === user.uid}
                  name={`member-${team.id}`}
                  onChange={() => setSelectedUid(user.uid)}
                  type="radio"
                  value={user.uid}
                />
                <span>
                  <strong>{user.displayName || user.email || "Tapflow user"}</strong>
                  <small>{user.email || user.uid}</small>
                </span>
              </label>
            ))}
          </div>
        ) : (
          <p className="muted">No new accounts found for that email prefix.</p>
        ))}
      <button
        disabled={!selectedUser || busy || approveLoading}
        onClick={() => void approveSelected()}
        type="button"
      >
        {approveLoading || busy ? "Approving…" : "Approve selected"}
      </button>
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
      <label className="checkbox-label">
        <input
          checked={config.isActive}
          onChange={(event) =>
            onChange({ ...config, isActive: event.target.checked })
          }
          type="checkbox"
        />
        Active
      </label>
      <label>
        Title
        <input
          maxLength={100}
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
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [configurationError, setConfigurationError] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [busy, setBusy] = useState(false);
  const [queryInput, setQueryInput] = useState("");
  const [query, setQuery] = useState("");
  const [activeOnly, setActiveOnly] = useState(false);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState("");
  const [selectedUser, setSelectedUser] = useState<AdminUser | null>(null);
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

  useEffect(() => {
    try {
      const auth = getClientAuth();
      return onIdTokenChanged(auth, setAuthUser);
    } catch (error) {
      setConfigurationError(
        error instanceof Error ? error.message : "Firebase is not configured.",
      );
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(queryInput.trim().toLowerCase());
      setCursor(null);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [queryInput]);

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
        const token = await authUser.getIdToken();
        const params = new URLSearchParams({
          q: query,
          status: activeOnly ? "active" : "all",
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
        const token = await authUser.getIdToken();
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
  }, [activeOnly, authUser, cursor, query, reloadCounter]);

  useEffect(() => {
    setExpiresOn(
      selectedUser?.subscription?.expiryDate?.slice(0, 10) ??
        defaultExpiryDate(),
    );
    setDeletionConfirmation("");
    setPaymentHistory([]);
    setPaymentHistoryError("");
    setAutomations([]);
    setAutomationsError("");
  }, [selectedUser]);

  useEffect(() => {
    if (!authUser?.emailVerified || !selectedUser) return;

    let cancelled = false;
    const loadPaymentHistory = async () => {
      setPaymentHistoryLoading(true);
      setPaymentHistoryError("");
      try {
        const token = await authUser.getIdToken();
        const response = await fetch(
          `/api/admin/users/${encodeURIComponent(selectedUser.uid)}/payment-history`,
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

    void loadPaymentHistory();
    return () => {
      cancelled = true;
    };
  }, [authUser, selectedUser]);

  useEffect(() => {
    if (!authUser?.emailVerified || !selectedUser) return;

    let cancelled = false;
    const loadAutomations = async () => {
      setAutomationsLoading(true);
      setAutomationsError("");
      try {
        const token = await authUser.getIdToken();
        const response = await fetch(
          `/api/admin/users/${encodeURIComponent(selectedUser.uid)}/automations`,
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

    void loadAutomations();
    return () => {
      cancelled = true;
    };
  }, [authUser, selectedUser]);

  useEffect(() => {
    if (!authUser?.emailVerified) return;

    let cancelled = false;
    const loadAppConfig = async () => {
      setAppConfigLoading(true);
      setAppConfigError("");
      try {
        const token = await authUser.getIdToken();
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

    void loadAppConfig();
    return () => {
      cancelled = true;
    };
  }, [authUser, reloadCounter]);

  useEffect(() => {
    if (!authUser?.emailVerified || activeSection !== "teams") return;

    let cancelled = false;
    const loadTeams = async () => {
      setTeamsLoading(true);
      setTeamsError("");
      try {
        const token = await authUser.getIdToken();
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

    void loadTeams();
    return () => {
      cancelled = true;
    };
  }, [activeSection, authUser, reloadCounter]);

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoginError("");
    setBusy(true);
    try {
      await signInWithEmailAndPassword(getClientAuth(), email.trim(), password);
      setPassword("");
      setShowPassword(false);
    } catch (error) {
      setLoginError(
        error instanceof Error ? error.message : "Sign-in failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    await signOut(getClientAuth());
    setSelectedUser(null);
    setPassword("");
    setShowPassword(false);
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
      await authUser.getIdToken(true);
      if (!getClientAuth().currentUser?.emailVerified) {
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

  async function updateActivation(active: boolean) {
    if (!authUser || !selectedUser) return;
    if (
      active &&
      !window.confirm(
        `Activate Tapflow access for ${selectedUser.email} through ${expiresOn}?`,
      )
    ) {
      return;
    }
    if (
      !active &&
      !window.confirm(
        `Deactivate Tapflow access for ${selectedUser.email}? This does not cancel Google Play billing.`,
      )
    ) {
      return;
    }

    setBusy(true);
    setActionError("");
    setNotice("");
    try {
      const token = await authUser.getIdToken();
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
      setSelectedUser((previous) =>
        previous
          ? {
              ...previous,
              isActive: active,
              subscription: {
                planTitle: "Tapflow VIP Pro (Manual Activation)",
                planId: "tapflow_manual_subscription",
                expiryDate: active ? `${expiresOn}T23:59:59.999Z` : null,
                status: active ? "active" : "revoked",
              },
            }
          : previous,
      );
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
      const token = await authUser.getIdToken();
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
      const token = await authUser.getIdToken();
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
      const token = await authUser.getIdToken();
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
      const token = await authUser.getIdToken();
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
  ): Promise<boolean> {
    if (!authUser) return false;
    const confirmation =
      action === "addMember"
        ? `Approve ${member} for free Tapflow Pro access through ${team.name}?`
        : action === "removeMember"
          ? `Remove ${member} from ${team.name} and revoke team access?`
          : `${isActive ? "Activate" : "Deactivate"} ${team.name}? This changes access for all team members.`;
    if (!window.confirm(confirmation)) return false;

    setTeamActionId(team.id);
    setTeamsError("");
    setNotice("");
    try {
      const token = await authUser.getIdToken();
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
        previous.map((item) =>
          item.id === team.id ? result.team : item,
        ),
      );
      setNotice(result.message);
      return true;
    } catch (error) {
      setTeamsError(
        error instanceof Error
          ? error.message
          : "Could not update the free-access team.",
      );
      return false;
    } finally {
      setTeamActionId("");
    }
  }

  async function addFreeAccessTeamMember(
    event: FormEvent<HTMLFormElement>,
    team: FreeAccessTeam,
  ) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const member = String(formData.get("member") ?? "").trim();
    if (!member) return;
    if (await updateFreeAccessTeam(team, "addMember", member)) {
      form.reset();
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
      const token = await authUser.getIdToken();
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

  if (!authUser) {
    return (
      <main className="login-shell">
        <section className="login-card">
          <div className="brand-mark">T</div>
          <p className="eyebrow">TAPFLOW OPERATIONS</p>
          <h1>Admin portal</h1>
          <p className="muted">
            Sign in with an authorized, verified Firebase admin account.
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
              {busy ? "Signing in…" : "Sign in"}
            </button>
          </form>
          <p className="footnote">
            Admin access is checked again by the server for every operation.
          </p>
        </section>
      </main>
    );
  }

  return (
    <main className="dashboard-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark small">T</div>
          <div>
            <strong>Tapflow</strong>
            <span>Admin portal</span>
          </div>
        </div>
        <div className="admin-identity">
          <span>{authUser.email}</span>
          <button className="button-secondary" onClick={handleSignOut}>
            Sign out
          </button>
        </div>
      </header>

      <section className="page-heading">
        <div>
          <p className="eyebrow">TAPFLOW OPERATIONS</p>
          <h1>Admin dashboard</h1>
          <p className="muted">
            Manage accounts, customer messages, and complimentary access from one place.
          </p>
        </div>
      </section>

      {!authUser.emailVerified && (
        <section className="panel" aria-live="polite">
          <h2>Verify your admin email</h2>
          <p className="muted">
            Firebase reports {authUser.email || "this account"} as unverified.
            Verify the address to access the admin portal.
          </p>
          <div className="activation-form">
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
            <p className="alert success">{verificationMessage}</p>
          )}
        </section>
      )}

      <nav className="dashboard-tabs" role="tablist" aria-label="Admin sections">
        {(
          [
            ["accounts", "Accounts"],
            ["messages", "Messages"],
            ["teams", "Free access teams"],
          ] as const
        ).map(([section, label]) => (
          <button
            aria-controls={`${section}-panel`}
            aria-selected={activeSection === section}
            className={activeSection === section ? "dashboard-tab selected" : "dashboard-tab"}
            id={`${section}-tab`}
            key={section}
            onClick={() => setActiveSection(section)}
            role="tab"
            type="button"
          >
            {label}
          </button>
        ))}
      </nav>

      {activeSection === "accounts" && (
        <section id="accounts-panel" role="tabpanel" aria-labelledby="accounts-tab">
          <section className="stat-grid" aria-label="Account totals">
            <article className="stat-card">
              <span>Total accounts</span>
              <strong>{statsLoading ? "…" : stats?.totalUsers ?? "—"}</strong>
            </article>
            <article className="stat-card">
              <span>Active subscriptions</span>
              <strong>
                {statsLoading ? "…" : stats?.activeSubscriptions ?? "—"}
              </strong>
            </article>
          </section>
          {statsError && (
            <div className="alert error stats-error" role="alert">
              <span>{statsError}</span>
              <button
                className="button-secondary"
                onClick={() => setReloadCounter((value) => value + 1)}
                type="button"
              >
                Retry totals
              </button>
            </div>
          )}
          {actionError && <p className="alert error">{actionError}</p>}
          {notice && <p className="alert success">{notice}</p>}

          <section className="workspace">
        <div className="users-panel panel">
          <div className="panel-heading">
            <div>
              <h2>{activeOnly ? "Active subscriptions" : "All accounts"}</h2>
              <p className="muted">
                {activeOnly
                  ? "Current entitlements and unexpired subscriptions."
                  : "Account profiles from Firebase."}
              </p>
            </div>
            <button
              className="button-secondary"
              onClick={() => {
                setActiveOnly((value) => !value);
                setCursor(null);
              }}
            >
              {activeOnly ? "All accounts" : "View subscribers"}
            </button>
          </div>
          <label className="search-field">
            <span>Search by email</span>
            <input
              type="search"
              placeholder="name@example.com"
              value={queryInput}
              onChange={(event) => setQueryInput(event.target.value)}
            />
          </label>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Access</th>
                  <th>Plan</th>
                  <th>Expires</th>
                </tr>
              </thead>
              <tbody>
                {users.map((item) => (
                  <tr
                    className={
                      selectedUser?.uid === item.uid ? "selected-row" : ""
                    }
                    key={item.uid}
                    onClick={() => setSelectedUser(item)}
                  >
                    <td>
                      <strong>{item.displayName || item.email || "Unnamed user"}</strong>
                      <span className="table-secondary">{item.email}</span>
                    </td>
                    <td>
                      <span
                        className={`status-pill ${item.isActive ? "active" : "inactive"}`}
                      >
                        {item.isActive ? "Active" : "Free"}
                      </span>
                    </td>
                    <td>{item.subscription?.planTitle ?? "—"}</td>
                    <td>{formatDate(item.subscription?.expiryDate ?? null)}</td>
                  </tr>
                ))}
                {!busy && users.length === 0 && (
                  <tr>
                    <td colSpan={4} className="empty-row">
                      No matching accounts found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="table-footer">
            <span>{busy ? "Loading accounts…" : `${users.length} shown`}</span>
            <button
              className="button-secondary"
              disabled={!nextCursor || busy}
              onClick={() => setCursor(nextCursor)}
            >
              Load more
            </button>
          </div>
        </div>

        <aside className="detail-panel panel">
          {selectedUser ? (
            <>
              <p className="eyebrow">ACCOUNT DETAILS</p>
              <h2>{selectedUser.displayName || "Tapflow user"}</h2>
              <p className="muted break-word">{selectedUser.email || "No email recorded"}</p>
              <dl className="detail-list">
                <div>
                  <dt>Firebase UID</dt>
                  <dd className="break-word">{selectedUser.uid}</dd>
                </div>
                <div>
                  <dt>Last active</dt>
                  <dd>{formatDate(selectedUser.lastActiveAt)}</dd>
                </div>
                <div>
                  <dt>Current plan</dt>
                  <dd>{selectedUser.subscription?.planTitle ?? "No active plan"}</dd>
                </div>
                <div>
                  <dt>Subscription status</dt>
                  <dd>{selectedUser.subscription?.status ?? "Free"}</dd>
                </div>
                <div>
                  <dt>Expiry</dt>
                  <dd>{formatDate(selectedUser.subscription?.expiryDate ?? null)}</dd>
                </div>
              </dl>
              <section className="account-data-section">
                <h3>Payment history</h3>
                {paymentHistoryLoading && (
                  <p className="muted">Loading payment history…</p>
                )}
                {paymentHistoryError && (
                  <p className="alert error">{paymentHistoryError}</p>
                )}
                {!paymentHistoryLoading &&
                  !paymentHistoryError &&
                  paymentHistory.length === 0 && (
                    <p className="muted">No payment history was found.</p>
                  )}
                {paymentHistory.length > 0 && (
                  <div className="account-data-list">
                    {paymentHistory.map((payment) => (
                      <article key={payment.id} className="account-data-card">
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
              </section>
              <section className="account-data-section">
                <h3>Saved automations</h3>
                <p className="muted">
                  Edit or delete settings here; changes sync to the app when it
                  reconnects. Touch coordinates stay on the user’s device.
                  Starting or stopping an automation remotely is not available.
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
                    <p className="muted">
                      No saved automations found. They appear after the user
                      opens the app while signed in.
                    </p>
                  )}
                {automations.length > 0 && (
                  <div className="account-data-list">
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
                          {" · "}
                          Stop: {automation.stopCondition ?? "—"}
                        </span>
                        <span>{formatDate(automation.updatedAt)}</span>
                        <details className="automation-edit">
                          <summary>Edit settings</summary>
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
                                defaultValue={automation.clickIntervalValue ?? 100}
                                required
                              />
                            </label>
                            <label>
                              Interval unit
                              <select
                                name="clickIntervalUnit"
                                defaultValue={
                                  automation.clickIntervalUnit ?? "milliseconds"
                                }
                              >
                                <option value="milliseconds">Milliseconds</option>
                                <option value="seconds">Seconds</option>
                                <option value="minutes">Minutes</option>
                              </select>
                            </label>
                            <label>
                              Action
                              <select
                                name="clickType"
                                defaultValue={automation.clickType ?? "singleTap"}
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
                                defaultValue={automation.clickButton ?? "tap"}
                              >
                                <option value="tap">Tap</option>
                                <option value="swipeUp">Swipe up</option>
                                <option value="swipeDown">Swipe down</option>
                                <option value="swipeLeft">Swipe left</option>
                                <option value="swipeRight">Swipe right</option>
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
                                <option value="milliseconds">Milliseconds</option>
                                <option value="seconds">Seconds</option>
                                <option value="minutes">Minutes</option>
                              </select>
                            </label>
                            <label>
                              Stop condition
                              <select
                                name="stopCondition"
                                defaultValue={automation.stopCondition ?? "manual"}
                              >
                                <option value="manual">Manual</option>
                                <option value="afterClicks">After clicks</option>
                                <option value="afterDuration">After duration</option>
                              </select>
                            </label>
                            <label>
                              Stop after clicks
                              <input
                                name="stopAfterClicks"
                                type="number"
                                min={1}
                                max={1000000}
                                defaultValue={automation.stopAfterClicks ?? 100}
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
                                  automation.stopAfterDurationUnit ?? "seconds"
                                }
                              >
                                <option value="milliseconds">Milliseconds</option>
                                <option value="seconds">Seconds</option>
                                <option value="minutes">Minutes</option>
                              </select>
                            </label>
                            <label>
                              Activation
                              <select
                                name="activationMode"
                                defaultValue={automation.activationMode ?? "toggle"}
                              >
                                <option value="toggle">Toggle</option>
                                <option value="holdToRun">Hold to run</option>
                              </select>
                            </label>
                            <label>
                              Max runtime (seconds)
                              <input
                                name="maxRuntimeSeconds"
                                type="number"
                                min={1}
                                max={3600}
                                defaultValue={automation.maxRuntimeSeconds ?? 3600}
                                required
                              />
                            </label>
                            <label>
                              Start countdown (seconds)
                              <input
                                name="startCountdown"
                                type="number"
                                min={0}
                                max={60}
                                defaultValue={automation.startCountdown ?? 3}
                                required
                              />
                            </label>
                            <div className="automation-edit-actions">
                              <button
                                disabled={automationActionId === automation.id}
                              >
                                {automationActionId === automation.id
                                  ? "Saving…"
                                  : "Save automation"}
                              </button>
                              <button
                                className="button-danger"
                                type="button"
                                disabled={automationActionId === automation.id}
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
              </section>
              <div className="activation-form">
                <label>
                  Set access expiry
                  <input
                    type="date"
                    min={new Date().toISOString().slice(0, 10)}
                    value={expiresOn}
                    onChange={(event) => setExpiresOn(event.target.value)}
                  />
                </label>
                <button
                  disabled={busy || !expiresOn}
                  onClick={() => updateActivation(true)}
                >
                  Activate until this date
                </button>
                <button
                  className="button-danger"
                  disabled={busy || !selectedUser.isActive}
                  onClick={() => updateActivation(false)}
                >
                  Deactivate Tapflow access
                </button>
                <p className="footnote">
                  This changes Tapflow access only. It does not create, refund,
                  or cancel a Google Play purchase.
                </p>
              </div>
              <details className="delete-account">
                <summary>Delete account and data</summary>
                <p>
                  Permanently deletes the Firebase account, profile, and
                  account data. Non-payment records are removed; paid receipts
                  are retained without account identifiers. This cannot cancel
                  or refund Google Play billing, or erase saved automations
                  and app-lock data stored on the user&apos;s device. Deploy the
                  updated Firestore rules before using this action.
                </p>
                <label>
                  Type this Firebase UID to confirm
                  <input
                    autoComplete="off"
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
                  onClick={deleteAccount}
                >
                  Permanently delete account
                </button>
              </details>
            </>
          ) : (
            <div className="detail-empty">
              <div className="detail-icon">↗</div>
              <h2>Select an account</h2>
              <p className="muted">
                Account details and manual activation controls will appear here.
              </p>
            </div>
          )}
        </aside>
          </section>
        </section>
      )}

      {activeSection === "messages" && (
        <section
          className="panel app-config-panel"
          id="messages-panel"
          role="tabpanel"
          aria-labelledby="messages-tab"
        >
          <div className="panel-heading">
            <div>
              <p className="eyebrow">CUSTOMER COMMUNICATIONS</p>
              <h2>In-app messages</h2>
              <p className="muted">
                Write, schedule, preview, and manage the messages shown in Tapflow.
                These are in-app messages, not push notifications.
              </p>
            </div>
          </div>
          {appConfigError && <p className="alert error">{appConfigError}</p>}
          {notice && <p className="alert success">{notice}</p>}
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
                      <span className="eyebrow">APP PREVIEW</span>
                      <strong>{config.title || "Your message title"}</strong>
                      <p>
                        {config.message || "Your message will appear here when saved."}
                      </p>
                      {kind === "priceChange" && config.buttonText && (
                        <span className="preview-button">{config.buttonText}</span>
                      )}
                    </article>
                    <AppMessageEditor
                      title={kind === "priceChange" ? "price-change banner" : "announcement"}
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
                Create teams and grant or remove Tapflow Pro access by Firebase
                account email or UID. Team changes apply while the app is online.
              </p>
            </div>
          </div>
          {teamsError && <p className="alert error">{teamsError}</p>}
          {notice && <p className="alert success">{notice}</p>}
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
                      </span>
                    </div>
                    <div className="team-card-actions">
                      <span
                        className={`status-pill ${team.isActive ? "active" : "inactive"}`}
                      >
                        {team.isActive ? "Active" : "Inactive"}
                      </span>
                      <button
                        className="button-secondary"
                        disabled={teamActionId === team.id}
                        onClick={() =>
                          updateFreeAccessTeam(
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
                  <FreeAccessMemberSearch
                    authUser={authUser}
                    busy={teamActionId === team.id}
                    onApprove={(selectedTeam, uid) =>
                      updateFreeAccessTeam(selectedTeam, "addMember", uid)
                    }
                    team={team}
                  />
                  <form
                    className="add-team-member-form"
                    onSubmit={(event) => addFreeAccessTeamMember(event, team)}
                  >
                    <label>
                      Or add directly by email or Firebase UID
                      <input
                        autoComplete="off"
                        name="member"
                        placeholder="member@example.com or Firebase UID"
                        required
                      />
                    </label>
                    <button disabled={teamActionId === team.id} type="submit">
                      Add member
                    </button>
                  </form>
                  {team.members.length > 0 && (
                    <ul className="team-member-list">
                      {team.members.map((member) => (
                        <li key={member.uid}>
                          <span className="team-member-identity">
                            <strong>
                              {member.displayName || member.email || "Firebase user"}
                            </strong>
                            <code>{member.email || member.uid}</code>
                          </span>
                          <button
                            className="button-danger"
                            disabled={teamActionId === team.id}
                            onClick={() =>
                              updateFreeAccessTeam(
                                team,
                                "removeMember",
                                member.uid,
                              )
                            }
                            type="button"
                          >
                            Remove
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      )}
    </main>
  );
}
