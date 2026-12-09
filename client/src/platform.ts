import { Capacitor } from "@capacitor/core";

/**
 * Capacitor's bridge may report "web" briefly in some Android WebView
 * startup paths. SALEO's packaged Android app is served from localhost;
 * recognize that native WebView as Android so offline actions never fall
 * through to fetch("/actions") (which would wait for a server that is not
 * bundled in the APK).
 */
export function isSaleoAndroidRuntime(): boolean {
  let capacitorPlatform = "unknown";
  let capacitorNative = false;
  try {
    capacitorPlatform = Capacitor.getPlatform();
    capacitorNative = Capacitor.isNativePlatform();
    if (capacitorPlatform === "android") return true;
  } catch {
    // Fall through to the packaged-WebView check below.
  }

  if (typeof window === "undefined") return false;
  const localWebView =
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1";
  const androidUserAgent = /Android/i.test(window.navigator.userAgent);
  const packagedAndroid = localWebView && androidUserAgent;
  console.info("[SALEO_BOOT_PLATFORM]", JSON.stringify({
    capacitorPlatform,
    capacitorNative,
    hostname: window.location.hostname,
    protocol: window.location.protocol,
    androidUserAgent,
    packagedAndroid,
  }));
  return packagedAndroid;
}
