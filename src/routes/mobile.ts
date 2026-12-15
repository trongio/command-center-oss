import { Hono } from "hono";
import { loadConfig } from "../config";
import { DEMO } from "../state";
import { fail } from "../http";
import { type MobileApp, apkResponse, mobileApp } from "../mobile-app";

/**
 * The Android app's self-update: which version this server has, and the APK itself. Both sit
 * behind guard() like every other route; the app sends its Bearer token. Nothing comes from the
 * request: the file is the release build of `android/`, or the one path in the config.
 * In demo mode a sample version is answered and there is no file.
 */
export const mobile = new Hono()
  .get("/version", (c) => {
    if (DEMO) return c.json({ available: true, versionCode: 3, versionName: "1.0.0", size: 700_000 } as MobileApp);
    const { path: _path, ...app } = mobileApp(loadConfig().androidApk);
    return c.json(app as MobileApp);
  })
  .get("/apk", () => {
    if (DEMO) fail("Demo mode: there is no app to download", 404);
    return apkResponse(mobileApp(loadConfig().androidApk)) ?? fail("no Android build on this server", 404);
  });
