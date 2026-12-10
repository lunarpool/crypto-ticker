// Crypto Ticker – service worker stránky pro telefon (SPECIFIKACE 18.10).
// Přijme zprávu z počítače (Web Push), uloží ji do historie (posledních 20) a ukáže oznámení.
// Zpráva typu "unsubscribe" (zařízení odebrané v aplikaci) odběr zruší.
"use strict";

const DB_NAME = "crypto-ticker";
const DB_VERSION = 2;
const STORE = "messages";
const SEEN = "seen";
const KEEP = 20;
// Stejná událost z více počítačů (SPECIFIKACE 18.10.8): druhá zpráva se stejným id do 15 minut je duplicita.
const DUPLICATE_MS = 15 * 60 * 1000;

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id", autoIncrement: true });
      if (!db.objectStoreNames.contains(SEEN)) db.createObjectStore(SEEN, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** true = tuto událost už telefon v posledních 15 minutách dostal (z jiného počítače); jinak si ji zapamatuje. */
async function isDuplicate(id) {
  if (!id) return false;
  const db = await openDb();
  const now = Date.now();
  const result = await new Promise((resolve, reject) => {
    const tx = db.transaction(SEEN, "readwrite");
    const store = tx.objectStore(SEEN);
    let dup = false;
    const get = store.get(id);
    get.onsuccess = () => {
      dup = !!get.result && now - get.result.ts < DUPLICATE_MS;
      if (!dup) store.put({ id: id, ts: now });
      // Úklid: záznamy starší než den.
      const all = store.getAll();
      all.onsuccess = () => { for (const r of all.result) if (now - r.ts > 86400000) store.delete(r.id); };
    };
    tx.oncomplete = () => resolve(dup);
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  return result;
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
  event.waitUntil((async () => {
    let duplicate = false;
    try { duplicate = await isDuplicate(msg.id); } catch (e) {}
    if (duplicate) {
      // Oznámení se zobrazit musí; tiše nahradí to předchozí se stejnou značkou a do historie nepřibude.
      options.tag = msg.tag || msg.id;
      options.renotify = false;
      options.silent = true;
      await self.registration.showNotification(title, options);
      return;
    }
    try { await remember({ title: title, body: msg.body || "", kind: msg.type || "", ts: msg.ts || Date.now() }); } catch (e) {}
    await self.registration.showNotification(title, options);
    await broadcast();
  })());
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
