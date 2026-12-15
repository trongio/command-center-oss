import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mobileApp } from "./mobile-app";

const meta = (over: object = {}) => JSON.stringify({ applicationId: "app.commandcenter", elements: [{ versionCode: 7, versionName: "0.7.0", outputFile: "app-release.apk" }], ...over });

test("reads the version Gradle wrote beside the APK", () => {
  const dir = mkdtempSync(join(tmpdir(), "cc-apk-"));
  writeFileSync(join(dir, "app-release.apk"), "PK\x03\x04demo");
  writeFileSync(join(dir, "output-metadata.json"), meta());
  expect(mobileApp(join(dir, "app-release.apk"))).toMatchObject({ available: true, versionCode: 7, versionName: "0.7.0", size: 8 });
});

test("no build, another app's build or a file that is not an APK is not on offer", () => {
  const dir = mkdtempSync(join(tmpdir(), "cc-apk-"));
  expect(mobileApp(join(dir, "app-release.apk"))).toEqual({ available: false });
  writeFileSync(join(dir, "app-release.apk"), "x");
  expect(mobileApp(join(dir, "app-release.apk"))).toEqual({ available: false });
  writeFileSync(join(dir, "output-metadata.json"), meta({ applicationId: "com.example.other" }));
  expect(mobileApp(join(dir, "app-release.apk"))).toEqual({ available: false });
  writeFileSync(join(dir, "notes.txt"), "x");
  writeFileSync(join(dir, "output-metadata.json"), meta());
  expect(mobileApp(join(dir, "notes.txt"))).toEqual({ available: false });
});
