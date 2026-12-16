import { useSyncExternalStore } from 'react';

const unsubscribe = () => {};
const subscribe = () => unsubscribe;

/** Keep the server and first hydration render on the same browser-neutral snapshot. */
export function useHydrated() {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
