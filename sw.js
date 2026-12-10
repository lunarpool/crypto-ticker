// Crypto Ticker – service worker stránky pro telefon (SPECIFIKACE 18.10).
// Přijme zprávu z počítače (Web Push), uloží ji do historie (posledních 20) a ukáže oznámení.
// Zpráva typu "unsubscribe" (zařízení odebrané v aplikaci) odběr zruší.
"use strict";

const DB_NAME = "crypto-ticker";
const STORE = "messages";
const KEEP = 20;

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id", autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function remember(msg) {
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    store.add(msg);
    const keys = store.getAllKeys();
    keys.onsuccess = () => {
      const all = keys.result;
      for (let i = 0; i < all.length - KEEP; i++) store.delete(all[i]);
    };
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let msg = {};
  try {
    msg = event.data ? event.data.json() : {};
  } catch (e) {
    msg = { title: "Crypto Ticker", body: event.data ? event.data.text() : "" };
  }
  const title = msg.title || "Crypto Ticker";
  const options = {
    body: msg.body || "",
    icon: "icon-192.png",
    badge: "badge-96.png",
    tag: msg.tag || undefined,
    renotify: !!msg.tag,
    timestamp: msg.ts || Date.now(),
    data: { url: "./?history=1" }
  };
  // Každá zpráva musí ukázat oznámení (jinak prohlížeč odběr zruší), i ta poslední před odhlášením.
  if (msg.type === "unsubscribe") {
    event.waitUntil(
      self.registration.showNotification(title, options)
        .then(() => self.registration.pushManager.getSubscription())
        .then((sub) => (sub ? sub.unsubscribe() : false))
        .then(() => broadcast())
    );
    return;
  }
  event.waitUntil(
    remember({ title: title, body: msg.body || "", kind: msg.type || "", ts: msg.ts || Date.now() })
      .catch(() => {})
      .then(() => self.registration.showNotification(title, options))
      .then(() => broadcast())
  );
});

// Otevřená stránka si obnoví historii.
async function broadcast() {
  const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const c of list) c.postMessage({ type: "changed" });
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "./", self.registration.scope).href;
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of list) {
      if (c.url.startsWith(self.registration.scope) && "focus" in c) {
        c.postMessage({ type: "changed" });
        return c.focus();
      }
    }
    return self.clients.openWindow(url);
  })());
});
