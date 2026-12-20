const replacement = '[REDACTED]';

const credentialPatterns: RegExp[] = [
  /\b(?:gho|ghp|ghu|ghs|ghr)_[A-Za-z0-9]{16,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{16,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];

const keyValuePattern = /\b(password|passwd|token|secret|api[_-]?key|authorization|credential|cookie)(\s*[=:]\s*)([^\s,;]+)/gi;
const urlCredentialPattern = /\b(postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqps?):\/\/([^\s:@/]+):([^\s@/]+)@/gi;
const bearerPattern = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function redactText(text: string, secrets: readonly string[] = []): string {
  let output = text;
  for (const pattern of credentialPatterns) {
    pattern.lastIndex = 0;
    output = output.replace(pattern, replacement);
  }
  output = output.replace(keyValuePattern, (_match, key: string, separator: string) => `${key}${separator}${replacement}`);
  output = output.replace(urlCredentialPattern, (_match, scheme: string) => `${scheme}://${replacement}@`);
  output = output.replace(bearerPattern, `Bearer ${replacement}`);
  for (const secret of [...new Set(secrets)].filter((value) => value.length >= 4).sort((a, b) => b.length - a.length)) {
    output = output.replace(new RegExp(escapeRegExp(secret), 'g'), replacement);
  }
  return output;
}

const sensitiveKey = /(?:password|passwd|secret|token|api[_-]?key|authorization|credential|cookie|private[_-]?key)/i;

export function redact<T>(value: T, secrets: readonly string[] = []): T {
  if (typeof value === 'string') return redactText(value, secrets) as T;
  if (Array.isArray(value)) return value.map((entry) => redact(entry, secrets)) as T;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        sensitiveKey.test(key) && typeof entry === 'string' && entry.length > 0 ? replacement : redact(entry, secrets),
      ]),
    ) as T;
  }
  return value;
}

/**
 * Removes host filesystem paths from untrusted text before it is persisted or
 * displayed. Longer paths win so a workspace path is scrubbed before one of its
 * parents, and the file:// form is handled for Node URL errors.
 */
export function redactPaths<T>(value: T, paths: readonly string[] = []): T {
  const unique = [...new Set(paths.map((path) => path.replace(/\/+$/, '')).filter((path) => path.length > 1))].sort((a, b) => b.length - a.length);
  if (unique.length === 0) return value;
  const scrub = (text: string): string => {
    let output = text;
    for (const path of unique) {
      output = output.split(`file://${path}`).join('[WORKSPACE]');
      output = output.split(path).join('[WORKSPACE]');
    }
    return output;
  };
  if (typeof value === 'string') return scrub(value) as T;
  if (Array.isArray(value)) return value.map((entry) => redactPaths(entry, unique)) as T;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, redactPaths(entry, unique)])) as T;
  }
  return value;
}
