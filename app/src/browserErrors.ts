const diagnostics: [RegExp, string][] = [
  [/cannot read propert/i, 'Cannot read property of null or undefined'],
  [/cannot set propert/i, 'Cannot set property of null or undefined'],
  [/is not a function/i, 'Value is not a function'],
  [/is not defined/i, 'Reference is not defined'],
  [/before initialization/i, 'Cannot access binding before initialization'],
  [/could not load javascript chunk|failed to fetch dynamically imported module|loading chunk/i, 'Could not load JavaScript chunk'],
  [/network request failed|failed to fetch|networkerror|load failed/i, 'Network request failed'],
  [/maximum call stack/i, 'Maximum call stack size exceeded'],
  [/unexpected token|unexpected end of/i, 'Unexpected token or end of input'],
  [/invalid url/i, 'Invalid URL'],
  [/timeout|timed out/i, 'Operation timed out'],
  [/^script error\.?$/i, 'Script error'],
]
const errorNames = ['TypeError', 'ReferenceError', 'RangeError', 'SyntaxError', 'URIError', 'AbortError', 'SecurityError']
const browserPrefix = /^(?:Uncaught(?: \(in promise\))?\s+)?([A-Za-z]+)(?::|$)/

/** Report stable diagnostic phrases without user data interpolated into the original error. */
export function browserErrorMessage(message: string, name?: string) {
  const detail = message.slice(0, 300)
  const diagnostic = diagnostics.find(([pattern]) => pattern.test(detail))
  if (diagnostic) return diagnostic[1]
  const prefix = detail.match(browserPrefix)?.[1]
  const errorName = errorNames.find((type) => name === type || prefix === type)
  if (errorName) return errorName
  return /^Unhandled promise rejection$/i.test(detail) ? 'Unhandled promise rejection' : 'Browser error'
}

export function browserErrorSource(source: unknown) {
  return typeof source === 'string' && /^(?:[A-Za-z_][A-Za-z0-9_-]{0,30}\.(?:[cm]?js|tsx?)|index\.html):\d{1,7}$/.test(source) ? source : 'unknown:0'
}
