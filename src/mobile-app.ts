import { readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { expand } from "./config";

// The Android app updates itself from this server: the newest release build of `android/`, or the
// APK named in the config (`androidApk`). Gradle writes `output-metadata.json` beside the APK; the
// version comes from there, so nothing has to be kept in step by hand.

export const DEFAULT_APK = join(import.meta.dir, "..", "android", "app", "build", "outputs", "apk", "release", "app-release.apk");

const metadata = z.object({
  applicationId: z.literal("app.commandcenter"),
  elements: z.array(z.object({ versionCode: z.number().int().positive(), versionName: z.string().regex(/^[0-9A-Za-z.+-]{1,32}$/), outputFile: z.string() })).min(1),
});

export type MobileApp = { available: true; versionCode: number; versionName: string; size: number } | { available: false };

/** The APK on offer and its version, or `available: false` when there is no build (or it is not this app's). */
export function mobileApp(configured: string | null | undefined): MobileApp & { path?: string } {
  try {
    const path = realpathSync(configured ? expand(configured) : DEFAULT_APK);
    const st = statSync(path);
    if (!st.isFile() || !path.endsWith(".apk")) return { available: false };
    const meta = metadata.parse(JSON.parse(readFileSync(join(dirname(path), "output-metadata.json"), "utf8")));
    const el = meta.elements[0];
    return { available: true, versionCode: el.versionCode, versionName: el.versionName, size: st.size, path };
  } catch {
    return { available: false };
  }
}

export function apkResponse(app: MobileApp & { path?: string }) {
  if (!app.available || !app.path) return null;
  return new Response(Bun.file(app.path), {
    headers: { "content-type": "application/vnd.android.package-archive", "content-length": String(app.size), "content-disposition": `attachment; filename="command-center-${app.versionName}.apk"`, "cache-control": "no-store" },
  });
}
