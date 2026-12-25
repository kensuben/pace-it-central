import { ApiError, apiRequest } from "./api";

/**
 * Confirms then deletes. When the server refuses because the record is still referenced
 * (`ORG_UNIT_IN_USE`, `PERSON_HAS_ASSETS`), asks again before detaching.
 * Resolves true when something was deleted.
 */
export async function confirmDelete(url: string, label: string): Promise<boolean> {
  if (!window.confirm(`Delete ${label}? This cannot be undone.`)) return false;
  try {
    await apiRequest(url, { method: "DELETE" });
    return true;
  } catch (error) {
    const inUse = error instanceof ApiError && ["ORG_UNIT_IN_USE", "PERSON_HAS_ASSETS"].includes(error.code);
    if (inUse && window.confirm(`${error.message}\n\nClear these references and delete?`)) {
      try {
        await apiRequest(`${url}?detach=true`, { method: "DELETE" });
        return true;
      } catch (retryError) {
        window.alert(retryError instanceof Error ? retryError.message : "Delete failed.");
        return false;
      }
    }
    if (!inUse) window.alert(error instanceof Error ? error.message : "Delete failed.");
    return false;
  }
}
