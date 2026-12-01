export function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  message: string,
  onTimeout?: () => void,
): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const timeoutOperation = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => {
      try {
        onTimeout?.();
        reject(new Error(message));
      } catch (error) {
        reject(error);
      }
    }, timeoutMs);
  });

  return Promise.race([operation, timeoutOperation]).finally(() => {
    if (timeout !== undefined) clearTimeout(timeout);
  });
}
