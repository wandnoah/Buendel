import { post } from './server.ts';

export type PushState = 'unsupported' | 'install' | 'denied' | 'off' | 'on';

const isIos = /iPhone|iPad/.test(navigator.userAgent);
const installed = () => matchMedia('(display-mode: standalone)').matches;

const registration = () => navigator.serviceWorker.ready;
const current = async () => (await registration()).pushManager.getSubscription();

export async function pushState(): Promise<PushState> {
  // Safari bietet Mitteilungen nur in der installierten App an
  if (isIos && !installed()) return 'install';
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  return (await current()) ? 'on' : 'off';
}

const PREVIEW = 'buendel.pushPreview';
export const showsPreview = () => localStorage.getItem(PREVIEW) !== '0';

/** Muss direkt aus einem Tipp heraus laufen, sonst fragt iOS nicht nach der Erlaubnis. */
export async function enablePush(): Promise<PushState> {
  if ((await Notification.requestPermission()) !== 'granted') return 'denied';
  const { key } = await post<{ key: string }>('/api/push/key');
  const { pushManager } = await registration();
  const options = { userVisibleOnly: true, applicationServerKey: key };
  let subscription: PushSubscription;
  try {
    subscription = await pushManager.subscribe(options);
  } catch {
    // Der Server wurde neu aufgesetzt und hat einen anderen Schlüssel
    await (await current())?.unsubscribe();
    subscription = await pushManager.subscribe(options);
  }
  await register(subscription);
  await post('/api/push/test', { endpoint: subscription.endpoint });
  return 'on';
}

const register = (s: PushSubscription) => {
  const { endpoint, keys } = s.toJSON();
  return post('/api/push/subscribe', { endpoint, keys, preview: showsPreview() });
};

export async function disablePush(): Promise<PushState> {
  const subscription = await current();
  if (subscription) {
    await subscription.unsubscribe();
    await post('/api/push/unsubscribe', { endpoint: subscription.endpoint }).catch(() => {});
  }
  return 'off';
}

export async function setPreview(on: boolean) {
  localStorage.setItem(PREVIEW, on ? '1' : '0');
  const subscription = await current();
  if (subscription) await register(subscription);
}

/** Beim Start: Der Server könnte das Gerät vergessen haben, etwa nach einer Abmeldung. */
export async function renewPush() {
  if ((await pushState()) !== 'on') return;
  const subscription = await current();
  if (subscription) await register(subscription);
}

/** Zahl am App-Symbol. */
export function setBadge(count: number) {
  if (!('setAppBadge' in navigator)) return;
  void (count ? navigator.setAppBadge(count) : navigator.clearAppBadge()).catch(() => {});
}
