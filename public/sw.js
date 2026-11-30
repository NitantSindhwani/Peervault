// PeerVault Service Worker (lifecycle shell; transfer streaming uses OPFS & File System Access API)
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});
