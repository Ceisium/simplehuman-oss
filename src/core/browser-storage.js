// IndexedDB holds demo drafts and attachments without localStorage's small limit.
// Chrome installs use chrome.storage.local in the service worker instead.
export function browserStorage() {
  const opened = new Promise((resolve, reject) => {
    const request = indexedDB.open("simplehuman", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("state");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return {
    async get() {
      const db = await opened;
      const value = await new Promise((resolve, reject) => {
        const request = db
          .transaction("state", "readonly")
          .objectStore("state")
          .get("v2");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      if (value) return value;
      try {
        return JSON.parse(localStorage.getItem("simplehuman-v2"));
      } catch {
        return null;
      }
    },
    async set(value) {
      const db = await opened;
      await new Promise((resolve, reject) => {
        const tx = db.transaction("state", "readwrite");
        tx.objectStore("state").put(value, "v2");
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        tx.onabort = () =>
          reject(tx.error || new Error("Draft storage was interrupted."));
      });
      localStorage.removeItem("simplehuman-v2");
    },
  };
}
