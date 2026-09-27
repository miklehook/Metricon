export type RetryResult<T> = {
  value: T | null;
  attempts: number;
  error: Error | null;
};

export async function runWithValidationRetry<T>(
  operation: (attempt: number) => Promise<unknown>,
  validate: (value: unknown) => value is T,
  maxAttempts = 2,
): Promise<RetryResult<T>> {
  let lastError: Error | null = null;
  const attemptsLimit = Math.max(1, Math.trunc(maxAttempts));
  for (let attempt = 1; attempt <= attemptsLimit; attempt += 1) {
    try {
      const value = await operation(attempt);
      if (validate(value)) return { value, attempts: attempt, error: null };
      lastError = new Error("Агент вернул неполный или некорректный ответ");
    } catch (error) {
      lastError = error instanceof Error ? error : new Error("Неизвестная ошибка агента");
    }
  }
  return { value: null, attempts: attemptsLimit, error: lastError };
}
