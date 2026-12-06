# Rijāl al-Fajr Kashmir — Android OTA Updates & Release Guide

## 1. Runtime Version Policy (`fingerprint`)

`app.json` uses `"runtimeVersion": { "policy": "fingerprint" }` together with `expo-updates`.

- **Compatible JS/UI/Asset updates:** Changing code inside `src/` or non-native JS assets preserves the native fingerprint hash, so users running compatible APKs receive OTA updates automatically on the matching channel (`preview` or `production`).
- **Incompatible native changes:** Adding or upgrading native modules (`expo-*`, `react-native-*`), changing `app.json` `plugins`, `permissions`, `package`, `scheme`, icons, or `google-services.json` automatically generates a **new** runtime fingerprint. Older APKs will **not** download updates targeting the new fingerprint. Whenever native code changes, also increment `expo.version` and `android.versionCode` in `app.json` and build a replacement APK.

## 2. Channel Isolation

| EAS Profile (`eas.json`) | Channel | Purpose |
| :--- | :--- | :--- |
| `development` | `development` | Local dev-client testing |
| `preview` | `preview` | Staging APKs & automated `main` push OTA updates |
| `production` | `production` | Community release APKs (manual approval only) |

Updates published to `preview` never reach users on the `production` APK.

## 3. When One Replacement APK Is Required

Existing APKs built **before** `expo-updates` was installed do **not** include the native `expo-updates` module, `updates.url`, `runtimeVersion`, or `channel` binding and **cannot** receive OTA updates. Build and distribute one replacement `production` APK (and a `preview` APK for staging testing) once after merging this setup.

## 4. Exact Manual Commands

Run inside `Rijal-App-Andriod/`:

- **Staging OTA update (`preview`):**
  ```powershell
  eas update --channel preview --environment preview --platform android --message "Describe staging change"
  ```
- **Production OTA update (`production`):**
  ```powershell
  eas update --channel production --environment production --platform android --message "Describe production release"
  ```
- **New Preview / Production Native APK:**
  ```powershell
  eas build --platform android --profile preview
  eas build --platform android --profile production
  ```

## 5. Rollback Procedure

1. List recent update groups for the affected channel/branch:
   ```powershell
   eas update:list --branch production --limit 10
   ```
2. **Option A — Republish the last known-good update group:**
   ```powershell
   eas update:republish --group <GOOD_UPDATE_GROUP_ID> --destination-channel production --message "Rollback to known good update"
   ```
3. **Option B — Interactive / direct rollback (including reverting to the APK's embedded bundle):**
   ```powershell
   eas update:rollback --platform android
   ```
   Or specifically restore the bundle embedded inside the APK:
   ```powershell
   eas update:roll-back-to-embedded --channel production --platform android --message "Emergency rollback to embedded bundle"
   ```
