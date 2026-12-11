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

export function AdminDashboard() {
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
  const [selectedUser, setSelectedUser] = useState<AdminUser | null>(null);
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
          setActionError(
            error instanceof Error ? error.message : "Could not load totals.",
          );
        }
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
  }, [selectedUser]);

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
          <p className="eyebrow">ACCOUNT MANAGEMENT</p>
          <h1>Users & subscriptions</h1>
          <p className="muted">
            Search accounts, inspect entitlement dates, and manage Tapflow access.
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

      <section className="stat-grid" aria-label="Account totals">
        <article className="stat-card">
          <span>Total accounts</span>
          <strong>{stats?.totalUsers ?? "—"}</strong>
        </article>
        <article className="stat-card">
          <span>Active subscriptions</span>
          <strong>{stats?.activeSubscriptions ?? "—"}</strong>
        </article>
      </section>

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
    </main>
  );
}
