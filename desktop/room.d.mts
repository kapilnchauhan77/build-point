export function createRoomDecoder<T>(
  bytes: Uint8Array,
  original: (row: Record<string, unknown>) => T,
  onUnavailable?: (error: unknown) => void,
  options?: { reuse?: boolean }
): {
  (row: Record<string, unknown>): T
  clearPlans(): void
}
