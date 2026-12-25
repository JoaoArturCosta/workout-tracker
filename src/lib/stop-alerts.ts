/**
 * This device must not alert for an account that left it, and another account
 * can only set up alerts here with a subscription of its own.
 */
export async function stopAlerts() {
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    await subscription?.unsubscribe();
  } catch {}
}
