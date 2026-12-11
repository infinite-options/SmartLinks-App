# SmartLinks360

## Local run, build, and Netlify deploy

Leave `.env` on `EXPO_PUBLIC_API_STAGE=dev` for day-to-day work. Do not flip it for deploys — npm scripts override the stage.

**Store / EAS builds:** the production profile forces `EXPO_PUBLIC_API_STAGE=production` and uses the EAS production environment. `EXPO_PUBLIC_ENCRYPTION_KEY`, `EXPO_PUBLIC_POSTMAN_SECRET`, and the Google API keys are stored there (sensitive, not in git). The encryption key must match the backend `ENCRYPTION_KEY` (the first 16 characters are used). Local Metro and Netlify still read `.env`. Without the encryption key, login/profile/referral calls fail to decrypt and the app looks like auth is broken.

```text
Goal                                  Command                                              API stage
------------------------------------  ---------------------------------------------------  ------------------------------
Run locally (web / Android / iOS)     npm start / npm run web / npm run android / ios      From .env (usually dev)
Force Metro on a stage                npm run start:dev / start:production                 Forced by script
Force web on a stage                  npm run web:dev / web:production                     Forced by script
Force Android on a stage              npm run android:dev / android:production             Forced by script
Force iOS on a stage                  npm run ios:dev / ios:production                     Forced by script
Optional: export web to dist/ only    npm run build / build:auto / build:prod              dev / auto (EC2→prod) / production
Publish draft preview of the demo     npm run deploy:draft                                 dev
Publish demo site                     npm run deploy:demo                                  dev → smartlinks360-demo.netlify.app
Publish live site                     npm run deploy / deploy:prod / deploy:auto           auto (EC2, then production) → smartlinks360.netlify.app
```

Notes:

- Day-to-day path: `npm start` (then press `a` / `i` / `w`), or `npm run web` / `android` / `ios`.
- **Which Netlify site?** `deploy:demo` and `deploy:draft` always publish to `smartlinks360-demo`. `deploy`, `deploy:prod`, and `deploy:auto` always publish to `smartlinks360`. The site linked in `.netlify/state.json` is not used for these commands.
- **Web publish (use these):** `npm run deploy:draft`, `npm run deploy:demo`, or `npm run deploy` (aliases: `deploy:prod`, `deploy:production`, `deploy:auto`). Use `npm run …` — bare `npm deploy` is not a valid npm command. They build from your **local `.env`**, then upload `dist/` with `--no-build` so Netlify does not rebuild and replace those keys. The npm script overrides only `EXPO_PUBLIC_API_STAGE`.
- **`deploy:draft`:** builds with the dev API, then uploads a **temporary draft URL** on `smartlinks360-demo`. It does not change `https://smartlinks360-demo.netlify.app`.
- **`deploy:demo`:** builds with the dev API Gateway and publishes to `https://smartlinks360-demo.netlify.app`.
- **`deploy` / `deploy:prod` / `deploy:auto`:** builds with stage `auto` (EC2 first, production API Gateway if EC2 is down) and publishes to `https://smartlinks360.netlify.app`.
- **Avoid** `netlify deploy --build` / `--build --prod` for routine deploys. Netlify injects private site env (often shown as `****`), and `react-native-dotenv` lets that override `.env`, which previously baked invalid Maps keys into production. If you must use `--build`, check logs for `EXPO_PUBLIC_GOOGLE_API_KEY ends with … masked=false` from `scripts/netlify-build.js`.
- You do **not** need to make Netlify `EXPO_PUBLIC_*` public for these deploy scripts. They ignore Netlify env for the JS bundle.
- For production APIs locally: `npm run start:production` (then `a` for Android), or `npm run android:production` / `web:production` / `ios:production`.

# Minimum when switching Credentials

rm -rf android or rm -rf ios
npx expo start --reset-cache
npx expo prebuild --clean (clean may reset Xcode settings like Team and Apple SignIn)
npx expo run

This might be cleaner (and less distruptive):
rm -rf android  
 npx expo prebuild  
 npx expo run:android

NOTE: npx expo prebuild --clean is equivalent to rm -rf ios android & npx expo prebuild

# On iPhone Simulator

- Google Login
  - may need to Reset Device using Device > Erase all Contents and Settings
  - npx expo run:ios
- Apple Login
  - may need to check Team and Apple Sign in using Xcode

# Connect QR home-screen widget

Requires a **native rebuild** / new EAS build after installing or changing widget plugins (not Expo Go / Metro-only OTA).

## Android

Uses `react-native-android-widget`.

```text
1. npm run android   (or android:dev)
2. Sign in and open Connect once so your QR snapshot is written
3. Long-press the Android home screen → Widgets → SmartLinks360 Connect → place it
4. Tap the widget to open the Connect (network) tab
```

## iOS

Uses Expo SDK 55 `expo-widgets` (WidgetKit). App Groups must be enabled on the main App ID and the `.widgets` extension in Apple Developer if code signing fails.

```text
1. EAS iOS build (or npx expo prebuild + run:ios) after expo-widgets / App Group changes
2. Sign in and open Connect once so your QR snapshot is written
3. Long-press the Home Screen → Edit Home Screen → Add Widget → Connect with Me
4. Tap the widget to open the Connect (network) tab (everycircle://network)
```

When logged out (or before the first sync), the widget shows a placeholder asking you to open the app.

The widget shows your Connect QR (`https://smartlinks360.com/scan/{profile_uid}`). Android larger sizes also show your name and profile photo; iOS shows title, QR, first name, and smartlinks360.com.

# Business Team Role Edit Rules

Role changes are edited on **Edit Business Profile → Team & Access**. Business Profile shows roles as read-only (no Change Role control).

**Senior roles** = Owner, Partner.  
**Draft session** = unsaved edits on Edit Business Profile. Viewer permissions are based on the **saved** role at page load; role dropdowns / trash visibility update from the **draft** roster.

## Who can add members (+)

```text
Viewer (saved role)   Can add?   Roles they can assign
--------------------  ---------  ---------------------------------------------
Owner                 Yes        Owner, Partner, Admin, Employee, Other
Partner               Yes        Owner, Partner, Admin, Employee, Other
Admin                 Yes        Admin, Employee, Other only
Employee / Other      No         (none)
```

## Who can edit a member's role (dropdown)

```text
Viewer (saved)        Target member (draft role)                   Can edit?
--------------------  -------------------------------------------  ---------
Owner / Partner       Self (any role, incl. Owner/Partner)         Yes
Owner / Partner       Other Owner / Partner                        Yes (draft; applied on Save)
Owner / Partner       Admin / Employee / Other                     Yes
Admin                 Owner / Partner                              No
Admin                 Self or Admin / Employee / Other             Yes
Employee / Other      Anyone                                       No
```

## Who can remove a member (trash icon)

Senior count includes existing members plus newly added Owner/Partner rows that have not been saved yet.

```text
Viewer (saved)              Target member (draft role)     Other controlling         Trash
                                                         members in draft?
--------------------------  ---------------------------  ------------------------  -------
Owner / Partner             Self as sole Owner/Partner   No (senior count = 1)     Hidden
Owner / Partner             Self as Owner/Partner        Yes (senior count >= 2)   Visible
Owner / Partner             Other Owner / Partner        Yes (senior count >= 2)   Visible
Owner / Partner             Other Owner / Partner        No (zero seniors left)    Hidden
Owner / Partner             Admin (owners exist)         n/a                       Visible
Owner / Partner             Admin (no owners; sole)      No (admin count = 1)      Hidden
Owner / Partner             Employee / Other             n/a                       Visible
Admin (no Owner/Partner)    Self as sole Admin           No (admin count = 1)      Hidden
Admin (no Owner/Partner)    Other Admin                  Yes (admin count >= 2)    Visible
Admin (no Owner/Partner)    Employee / Other             n/a                       Visible
Admin (Owner/Partner exist) Anyone                       n/a                       Hidden
Employee / Other            Anyone                       n/a                       Hidden
```

## Save validation

```text
Draft roster after removals / role changes                         Save allowed?
---------------------------------------------------------------  --------------
At least one Owner or Partner remains                            Yes
No Owner/Partner, but at least one Admin remains                 Yes (Admin stands in)
Members remain, but none are Owner, Partner, or Admin            No — missing controlling role
No one left in Team & Access (see below)                         Yes — FE allows; backend may reject
```

**No one left in Team & Access** means you removed every listed member (trash icon) and did not add any replacement email rows, so the draft roster is empty before Save. This is uncommon; the app does not require at least one member in that case, but the backend may still reject the update.

Backend may still reject some role/membership updates (`protected` / `forbidden` / `not_found`); those are shown in alerts after Save.

Notifications for new Messages
If User is logged in to any device a notification will be sent via a Push Notification (via Google Firebase)
If User is logged and looking at the app they will get both a Push Notifciation and an in App Notification
If they are not logged in on any device then if they have a phone number they get an SMS message
If they are not logged in on any device then if they dont't have a phone number they get an email
