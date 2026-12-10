# AI Elevation Studio — mobile app

Expo SDK 58 / React Native app for designers and house owners. It uses the same REST API, types, API client and 3D scene builder as the web app (`packages/shared`).

```bash
npm install
cp .env.example .env     # EXPO_PUBLIC_API_URL=http://<your-computer-LAN-IP>:8000
npx expo start           # scan the QR code with Expo Go, or press a / i for an emulator
npx tsc --noEmit && npx expo lint
```

Run the backend reachable from the phone: `uvicorn app.main:app --host 0.0.0.0 --port 8000`.

Screens (`src/app`):
* Sign in, forgot password
* Home: real dashboard stats and activity
* Projects: search, pull to refresh
* Notifications: deep-link into projects and designs
* Profile: plan usage, sign out (everywhere)
* Project: details, confirmed structure, inputs, designs, share, export PDF
* Upload: camera, photo library or files, with view selection and progress
* Design: interactive 3D viewer with presets and night view, material schedule, versions, AI concept previews, comments, change requests, approve/reject

Notes:
* Tokens are stored with `expo-secure-store` and refreshed automatically.
* The shared package is linked with `file:`, and `metro.config.js` adds it to `watchFolders`. It is not an npm workspace, so the web and mobile apps keep independent React versions.
* `src/components/scene-builder.ts` is a copy of the web scene builder. Keep the two in sync.
* Verified with TypeScript, Expo lint, `expo-doctor` and an Android bundle export. It has **not** been run on a physical device in this environment; check the expo-gl 3D viewer on your target devices.
