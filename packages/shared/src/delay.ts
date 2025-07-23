/** Delays executions of the callback via `setTimeout` wrapped into a promise. */
export function delay(callback: () => unknown, timeout: number) {
  return new Promise<void>((resolve) => {
    setTimeout(() => {
      callback();
      resolve();
    }, timeout);
  });
}
