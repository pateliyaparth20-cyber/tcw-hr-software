# TCW HR Software for Windows

The Electron desktop app opens the live TCW HR portal at https://hr.techcyberwarrior.in/. It uses the same company accounts, screens and server data as the website. The production app needs a network connection. It does not include the backend, database or PWA installer.

## Run and test on Windows

Use Node.js 24 with npm and run the following from `native/windows`:

```powershell
npm ci
npm start
npm run dist
```

The test installer is written to `dist`. A development session can override the portal URL with `TCW_APP_URL`. Installed builds use the production URL.

Test sign-in, sign-out, attendance, payroll printing, import/export, document upload/download and camera permission with a demo company. On a Windows machine, also check a narrow window and a disconnected network. Electron desktop geolocation requires a separately configured provider. Verify location-based workflows before listing them as available in the Windows app.

## Package for Microsoft Store

The Store build uses the reserved **HR TCW** product and Store ID **9PDZ92LQ7G2G**. Its public package identity is recorded in `store-identity.json`.

Download **HR-TCW-Microsoft-Store-x64-Bundle** from the **TCW HR Windows desktop** GitHub Actions workflow and extract the `.appxbundle`. The workflow verifies the manifest against the Partner Center identity. It does not publish to the Store.

To build the bundle locally, install the Windows SDK and run on Windows:

```powershell
npm ci
npm run dist:store
pwsh -File ./bundle-store.ps1
```

The bundle is written to `dist/store`. For an update, choose a version higher than the existing Store version with the fourth segment set to zero. Pass it to the workflow or set `TCW_STORE_VERSION` when building locally.

## Store submission

- Upload the `.appxbundle`, add screenshots taken in the Windows app, and use https://hr.techcyberwarrior.in/privacy for the privacy policy.
- Give the Store reviewer access to a dedicated test company with fictional records. Enter the test account and sign-in steps in the private certification notes.
- Suggested listing description: “TCW HR Software gives your team access to employee records, attendance, leave, payroll and reports from a Windows desktop app. Sign in with your company account. An internet connection is required.”
- Submit for Microsoft certification once the Windows acceptance checks and listing are complete.
