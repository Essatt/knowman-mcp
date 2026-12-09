// The SDK uses Function.prototype only for instanceof interoperability, not code generation.
export function assertSafeUi(html: string): void {
  const checks: [string, RegExp][] = [
    ['dynamic code constructor', /\b(?:new\s+)?Function\s*\(|(?:=|:)\s*Function\b(?!\s*\.\s*prototype\b)|\b(?:globalThis|window|self)\s*(?:\.\s*Function|\[\s*['"]Function['"]\s*\])/],
    ['eval', /\beval\s*\(/],
    ['string timer', /\bset(?:Timeout|Interval)\s*\(\s*['"`]/],
    ['remote target', /\b(?:fetch|importScripts|open|sendBeacon)\s*\(\s*['"`]https?:\/\/|\b(?:src|href|action)\s*=\s*['"]https?:\/\//i],
    ['inline handler', /<[^>]+\s+on[a-z]+\s*=/i],
  ]
  for (const [name, pattern] of checks) if (pattern.test(html)) throw new Error(`Unsafe UI bundle: ${name}`)
  // Zod JSON Schema identifiers and SDK documentation examples are inert string literals.
  const inertUrls = [
    'https://json-schema.org/draft/2020-12/schema', 'http://json-schema.org/draft/2020-12/schema',
    'https://json-schema.org/draft/2019-09/schema', 'http://json-schema.org/draft/2019-09/schema',
    'https://json-schema.org/draft-07/schema', 'http://json-schema.org/draft-07/schema',
    'https://json-schema.org/draft-06/schema', 'http://json-schema.org/draft-06/schema',
    'http://json-schema.org/draft-07/schema#', 'https://github.com/cfworker', 'https://*.example.com',
    'http://www.w3.org/2000/svg', // SVG namespace, not a fetch target.
  ]
  let remaining = html.replace(/`http:\/\/\[\$\{[a-z_$][\w$]*(?:\.[a-z_$][\w$]*)*\}\]`/gi, '``')
  for (const url of inertUrls.sort((a, b) => b.length - a.length)) remaining = remaining.replaceAll(url, (match, offset, source) =>
    /[a-z0-9_./?&#%=-]/i.test(source[offset + match.length] ?? '') ? match : '')
  if (/https?:\/\//i.test(remaining)) throw new Error('Unsafe UI bundle: unexpected remote URL')
}
