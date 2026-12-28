// The Notifications page's side of the bridge (src/shared/notifications.ts). It has no message of its own: the window reads the
// notifications again whenever a part of the app says that something it shows has changed (src/renderer/notifications/notifications.ts).
import { ipcMain } from "electron";
import { notificationsView, type NotificationDeps } from "../core/notifications/view.ts";
import { NOTIFICATIONS_CHANNELS, type NotificationsView } from "../shared/notifications.ts";

export function registerNotificationsBridge(deps: NotificationDeps): void {
  ipcMain.handle(NOTIFICATIONS_CHANNELS.get, (): NotificationsView => notificationsView(deps));
}
