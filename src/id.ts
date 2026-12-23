/** `crypto.randomUUID` fehlt ohne HTTPS, etwa beim Testen im eigenen WLAN. */
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
