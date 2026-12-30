"use client";

import { getApp, getApps, initializeApp } from "firebase/app";
import {
  getAuth,
  inMemoryPersistence,
  setPersistence,
  type Auth,
} from "firebase/auth";

let persistenceReady: Promise<Auth> | null = null;

export function getClientAuth() {
  const config = {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY ?? "",
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ?? "",
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? "",
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID ?? "",
    messagingSenderId:
      process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? "",
    storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET ?? "",
  };
  const missing = Object.entries(config)
    .filter(([, value]) => !value)
    .map(([key]) => key);

  if (missing.length > 0) {
    throw new Error(`Missing Firebase web configuration: ${missing.join(", ")}`);
  }

  const app = getApps().length > 0 ? getApp() : initializeApp(config);
  return getAuth(app);
}

/**
 * Configures Firebase Auth to keep credentials strictly in memory so every
 * page reload, new tab, or revisit requires signing in again.
 */
export async function getEphemeralClientAuth(): Promise<Auth> {
  if (!persistenceReady) {
    const auth = getClientAuth();
    persistenceReady = setPersistence(auth, inMemoryPersistence).then(
      () => auth,
    );
  }
  return persistenceReady;
}
