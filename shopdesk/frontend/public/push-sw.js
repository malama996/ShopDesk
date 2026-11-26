/* ShopDesk Web Push handlers, imported by the generated service worker. */
self.addEventListener("push", function (event) {
  var data = { title: "ShopDesk", body: "", page: "Dashboard", tag: "shopdesk" };
  try {
    if (event.data) data = Object.assign(data, event.data.json());
  } catch (error) {
    try {
      if (event.data) data.body = event.data.text();
    } catch (ignored) {}
  }
  var shown = self.registration.showNotification(data.title || "ShopDesk", {
    body: data.body || "",
    icon: "/icons/icon-192.svg",
    badge: "/icons/icon-192.svg",
    tag: data.tag || "shopdesk",
    renotify: true,
    silent: false,
    vibrate: [90, 60, 90],
    timestamp: Date.now(),
    data: { page: data.page || "Dashboard", url: "/" },
  });
  var toldPages = clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (windows) {
    windows.forEach(function (client) {
      client.postMessage({ type: "shopdesk-push", page: data.page || "Dashboard" });
    });
  });
  event.waitUntil(Promise.all([shown, toldPages]));
});

self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  var page = (event.notification.data && event.notification.data.page) || "Dashboard";
  var target = "/?page=" + encodeURIComponent(page);
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (windows) {
      for (var i = 0; i < windows.length; i += 1) {
        var client = windows[i];
        if (client.url.indexOf(self.registration.scope) === 0) {
          client.focus();
          if ("navigate" in client) return client.navigate(target);
          return undefined;
        }
      }
      return clients.openWindow(target);
    }),
  );
});
