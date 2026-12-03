// Saves open dialog input when the session times out, and restores it after sign-in.
export const SESSION_EXPIRING_EVENT = "homelog:session-expiring";
const key = (scope: string) => `homelog:draft:${scope}`;

export function saveDraft(scope: string, data: unknown) {
  try { sessionStorage.setItem(key(scope), JSON.stringify(data)); } catch { /* storage unavailable */ }
}
export function takeDraft<T>(scope: string): T | null {
  try {
    const raw = sessionStorage.getItem(key(scope));
    if (!raw) return null;
    sessionStorage.removeItem(key(scope));
    return JSON.parse(raw) as T;
  } catch { return null; }
}
