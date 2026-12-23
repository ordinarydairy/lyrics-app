/**
 * The app was called Handline before it was Verse. This moves what a browser saved under the old name
 * to the new one. Entry files import it first, since other modules read storage as they load.
 */
const OLD = "handline.";
const NEW = "verse.";

export function moveOldStorage() {
  const old: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith(OLD)) old.push(key);
  }
  for (const key of old) {
    const value = localStorage.getItem(key);
    const next = NEW + key.slice(OLD.length);
    // Something newer is already saved there, so both are kept.
    if (value == null || localStorage.getItem(next) != null) continue;
    // A saved song used as the lyrics for a track is stored as that song's key.
    const moved = value.startsWith(`${OLD}translation.`) ? NEW + value.slice(OLD.length) : value;
    // Removed first so that a nearly full storage has room for the copy.
    localStorage.removeItem(key);
    try {
      localStorage.setItem(next, moved);
    } catch {
      localStorage.setItem(key, value);
    }
  }
}

try {
  moveOldStorage();
} catch {
  // Storage can be blocked. The app then starts without saved songs, as it did before.
}
