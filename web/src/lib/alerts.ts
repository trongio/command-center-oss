import { useEffect } from "react";
import { useNow } from "./live";
import { nativeMute, setNativeMute } from "./native";
import { readPref, usePref } from "./prefs";

/** Alert preferences for this browser. Notifications also need the browser's own permission. */
export const ALERT_NOTIFY = "cc.alerts.notify";
export const ALERT_SOUND = "cc.alerts.sound";
/**
 * Mute, remembered on this device: 0 is not muted, FOREVER is until turned back on, anything else
 * the time (ms since 1970) it ends by itself. In the Android app the same value is handed to the
 * app, which keeps its own notifications quiet too.
 */
export const ALERT_MUTE = "cc.alerts.mute";
export const FOREVER = -1;
export const HOUR = 3_600_000;

export const mutedAt = (until: number, now: number) => until === FOREVER || until > now;
export const isMuted = (now = Date.now()) => mutedAt(readPref(ALERT_MUTE, 0), now);

/** "Muted for 43 min", "Muted for 7 h", "Muted until you turn it back on", or null when alerts are on. */
export function muteWords(until: number, now: number): string | null {
  if (!mutedAt(until, now)) return null;
  if (until === FOREVER) return "Muted until you turn it back on";
  const min = Math.max(1, Math.round((until - now) / 60_000));
  return min < 90 ? `Muted for ${min} min` : `Muted for ${Math.round(min / 60)} h`;
}

/** This device's mute: whether it is on now, until when, and the setter (which tells the Android app too). */
export function useMute() {
  const [until, setUntil] = usePref<number>(ALERT_MUTE, 0);
  const now = useNow(until > 0 ? 20_000 : 3_600_000);
  // The app can change it without the page (the "Mute 1 h" button on a notification): take its word when the page is shown.
  useEffect(() => {
    const sync = () => {
      const n = nativeMute();
      if (n != null && document.visibilityState === "visible") setUntil(n);
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [setUntil]);
  const set = (next: number) => {
    setUntil(next);
    setNativeMute(next);
  };
  return { muted: mutedAt(until, Math.max(now, Date.now())), until, now: Math.max(now, Date.now()), set };
}

export const notifyAllowed = () => "Notification" in window && Notification.permission === "granted" && readPref(ALERT_NOTIFY, true) && !isMuted();
export const soundOn = () => readPref(ALERT_SOUND, false) && !isMuted();

let audio: AudioContext | null = null;

/** Two soft rising notes, synthesised so no audio file ships. Silent if the browser has not allowed audio yet. */
export function chime() {
  try {
    audio ??= new AudioContext();
    const ctx = audio;
    void ctx.resume();
    const t0 = ctx.currentTime + 0.02;
    [660, 880].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const at = t0 + i * 0.16;
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.09, at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.32);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.34);
    });
  } catch {}
}
