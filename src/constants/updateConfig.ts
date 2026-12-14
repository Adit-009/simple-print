/**
 * Optional hosted release manifest endpoint (`{ version, notes, downloadUrl, sha256 }`).
 * Set `VITE_UPDATE_MANIFEST_URL` when building or hosting GitHub/server releases.
 */
export const RELEASE_MANIFEST_URL =
  (import.meta.env.VITE_UPDATE_MANIFEST_URL as string | undefined)?.trim() || '';
