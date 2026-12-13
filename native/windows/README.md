# TCW HR Software for Windows

The Electron desktop app opens the live TCW HR portal at https://hr.techcyberwarrior.in/. It uses the same company accounts, screens and server data as the website. The production app needs a network connection. It does not include the backend, database or PWA installer.

## Run and test on Windows

Use Node.js 24 with npm and run the following from `native/windows`:

```powershell
npm ci
npm start
npm run dist -- --x64 --publish never
```

The test installer is written to `dist`. A development session can override the portal URL with `TCW_APP_URL`. Installed builds use the production URL.

Test sign-in, sign-out, attendance, payroll printing, import/export, document upload/download and camera permission with a demo company. On a Windows machine, also check a narrow window and a disconnected network. Electron desktop geolocation requires a separately configured provider. Verify location-based workflows before listing them as available in the Windows app.

## Package for Microsoft Store

Reserve **TCW HR Software** as an **MSIX or PWA app** in Partner Center. In **Product management → Product identity**, copy the package identity name, the full package identity publisher starting with `CN=`, and the publisher display name.

Once the workflow is on the default branch, run **TCW HR Windows desktop** in GitHub Actions with those values. Download the **TCW-HR-Microsoft-Store-x64** artifact and extract the `.appx`. The workflow does not publish the package.

You can also build directly on Windows:

```powershell
$env:TCW_STORE_IDENTITY = '<package identity name>'
$env:TCW_STORE_PUBLISHER = '<package identity publisher>'
$env:TCW_STORE_PUBLISHER_DISPLAY_NAME = '<publisher display name>'
npm ci
npm run dist:store
```

The package is written to `dist/store`. For a later update, use a version higher than the existing Store version and keep the last segment at zero. Set `TCW_STORE_VERSION` to override the version for packaging.

## Store submission

- Upload the `.appx`, add screenshots taken in the Windows app, and use https://hr.techcyberwarrior.in/privacy for the privacy policy.
- Give the Store reviewer access to a dedicated test company with fictional records. Enter the test account and sign-in steps in the private certification notes.
- Suggested listing description: “TCW HR Software gives your team access to employee records, attendance, leave, payroll and reports from a Windows desktop app. Sign in with your company account. An internet connection is required.”
- Submit for Microsoft certification once the Windows acceptance checks and listing are complete.
