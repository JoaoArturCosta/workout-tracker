/** Tells this tab and this browser's other tabs that a stored workout changed. */

const CHANNEL = "workout-tracker-offline";

let channel: BroadcastChannel | null = null;

/** One channel per tab: a channel never hears its own messages. */
function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined") return null;
  channel ??= new BroadcastChannel(CHANNEL);
  return channel;
}

const ownListeners = new Set<(sessionId: string) => void>();

export function announceChange(sessionId: string) {
  getChannel()?.postMessage(sessionId);
  ownListeners.forEach((listener) => listener(sessionId));
}

/** Calls back with the ID of each workout this tab changed. */
export function onOwnTabChange(
  callback: (sessionId: string) => void
): () => void {
  ownListeners.add(callback);
  return () => void ownListeners.delete(callback);
}

/** Calls back with the ID of each workout another tab changed. */
export function onOtherTabChange(
  callback: (sessionId: string) => void
): () => void {
  const listener = ({ data }: MessageEvent<string>) => callback(data);
  const target = getChannel();
  target?.addEventListener("message", listener);
  return () => target?.removeEventListener("message", listener);
}
