# Tapflow Admin Portal

This is a standalone Next.js admin portal for Tapflow. Its code and Vercel
deployment are independent of the Tapflow mobile-app repository. It uses the
same Firebase project as the app to read account profiles and subscription
records, search users, and let authorized admins grant or revoke Tapflow access
with an expiry date.

## Run locally

1. Register a Web App in the same Firebase project used by the Tapflow app and
   enable **Authentication → Email/Password**.
2. Copy `.env.example` to `.env.local` and fill in the Firebase Web App config.
3. Create a dedicated Firebase service-account key and put its JSON in
   `FIREBASE_SERVICE_ACCOUNT_JSON`. Never commit this file or expose the value
   with a `NEXT_PUBLIC_` prefix.
4. Set `ADMIN_EMAILS` to a comma-separated list of verified Firebase Auth
   admin email addresses.
5. Run `npm install`, then `npm run dev`.

The portal's browser signs in with Firebase Auth. Every API request sends its
Firebase ID token; the server verifies the token (including revocation and
email verification) and checks the `ADMIN_EMAILS` allowlist before accessing
Firestore with the Admin SDK. The browser never receives the service-account
key.

## Deploy to Vercel

Import the standalone `Bosah3064/admin-portal-` repository into Vercel. Leave
**Root Directory** set to the repository root. Add every variable from
`.env.example` in the Vercel project's Environment Variables, then deploy.
Redeploy after changing environment variables. Add the deployed Vercel domain
to Firebase Authentication's **Authorized domains**.

`NEXT_PUBLIC_FIREBASE_*` values are the standard Firebase Web App config;
`FIREBASE_SERVICE_ACCOUNT_JSON` and `ADMIN_EMAILS` are server-only. Add only
verified admin accounts to the allowlist. The Firebase service account and
web-app config must belong to the same Firebase project used by the mobile app.
The Firestore rules continue to protect client access; portal server operations
use the service account and do not require client write permissions.

## Account and subscription behavior

- **All accounts** are read from `users/{uid}` profiles and can be searched by
  email prefix.
- **Active subscriptions** come from unexpired
  `users/{uid}/subscription/current` records.
- Manual activation writes the profile entitlement, current subscription,
  payment history, a clearly labeled non-payment receipt, and an
  `admin_audit_log` entry.
- Deactivation sets the profile's `is_pro` flag to `false` and marks the
  current subscription revoked. The mobile app's Firestore listeners apply
  the change while online.
- Manual actions control Tapflow access only. They do not charge, refund, or
  cancel a Google Play subscription.

All writes are made by the server with Firebase Admin SDK privileges and are
not allowed through a browser-side Firestore client.

The dashboard stats query requires a Firestore collection-group index on
`subscription` with `isAutoRenewing` ascending and `expiryDate` ascending.
Deploy that index to the shared Firebase project while preserving its existing
Firestore indexes.
