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
- Account deletion disables and deletes the Firebase Auth account, deletes
  the user's Firestore profile and subcollections, removes team membership and
  promo redemption references, and deletes non-payment receipts. Paid receipt
  records are retained with account identifiers and purchase tokens removed.
  A minimal UID-hash tombstone and deletion audit event prevent old sessions
  from recreating the account. This cannot cancel or refund Google Play billing
  or erase saved automations and app-lock data stored on the user's device.
- Manual actions control Tapflow access only. They do not charge, refund, or
  cancel a Google Play subscription.
- **In-app messages** lets admins edit the price-change banner and the current
  announcement shown on the app home screen, including active status and
  optional start/end times. These are not push notifications.
- **Free access teams** lets admins create teams, activate or deactivate a
  team, search accounts by email prefix, select and approve users, or add and
  remove members directly by Firebase email address or UID. All changes are
  recorded in the admin audit log.
- The dashboard is organized into **Accounts**, **Messages**, and
  **Free access teams** tabs. Message editors show a preview and whether the
  message is live, scheduled, ended, or inactive.

Portal administration writes are made by the server with Firebase Admin SDK
privileges. The mobile app writes only its own validated automation settings
through Firestore rules; browser code never receives the service-account key.
Account deletion cannot remotely erase saved automations or an app-lock PIN
stored on a user's device.

## Account history

- Payment history is read from `users/{uid}/payment_history`.
- Saved automations appear after the user opens the app while signed in. The
  app mirrors settings to `users/{uid}/automations` and applies admin edits
  while connected. Admin deletion removes the automation from the app on its
  next Firestore update. Touch coordinates stay local and are not uploaded.
  Remote start/stop is not supported.
- Deploy the latest `firestore.rules` from the Tapflow app repository to the
  shared Firebase project. These rules restrict automation settings writes to
  the owner and reads to the owner or authorized Firebase admins. Previously
  saved local automations are mirrored when the user next opens the app while
  signed in.
- Dashboard subscription totals require the `subscription.expiryDate`
  collection-group single-field index. Deploy the updated
  `firestore.indexes.json` from the Tapflow app repository to the same Firebase
  project. Preserve the existing composite indexes when deploying it.
- Deploy the updated Firestore rules so deleted-account tombstones and the
  automation settings synchronization permissions are enforced for clients.
- Price-change banners and in-app announcements are editable in the portal's
  **In-app messages** section. They appear in the app home screen; push
  notifications are not configured.
