export type NotificationPermissionState = NotificationPermission | "unsupported"

export function notificationsSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window
}

export function notificationPermission(): NotificationPermissionState {
  if (!notificationsSupported()) return "unsupported"
  return Notification.permission
}

export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  if (!notificationsSupported()) return "unsupported"
  try {
    return await Notification.requestPermission()
  } catch {
    return Notification.permission
  }
}

export async function showLocalNotification(title: string, body: string): Promise<boolean> {
  if (!notificationsSupported()) return false
  if (Notification.permission !== "granted") return false

  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration()
      if (reg) {
        await reg.showNotification(title, {
          body,
          icon: "/favicon.ico",
          tag: "campbridge-local",
        })
        return true
      }
    }
  } catch {
    // fall through to Notification constructor
  }

  try {
    new Notification(title, { body })
    return true
  } catch {
    return false
  }
}
