export function fields(value: unknown): Record<string, unknown> {
  const result: Record<string, unknown> = Object.create(null)
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return result
  }
  for (const key of Object.keys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor && 'value' in descriptor) {
      result[key] = descriptor.value
    }
  }
  return result
}

// Account labels, theme names and font families are the only free text we keep.
export function safeName(value: unknown, max = 64): value is string {
  return (
    typeof value === 'string' &&
    value.length <= max &&
    /^[\p{L}\p{M}\p{N} .,'"_()+-]*$/u.test(value) &&
    !/(?:\b(?:sk|pk|gh[pousr]|xox[baprs])[-_]|github_pat_|AKIA|AIza|bearer|auth[_ -]?token|secret|password|api[_ -]?key|[a-z0-9_-]{24})/i.test(
      value
    )
  )
}
