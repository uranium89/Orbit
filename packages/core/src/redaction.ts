const replacement = '[REDACTED]';
const credentialPatterns = [
  /\b(?:gho|ghp|ghu|ghs|ghr)_[A-Za-z0-9]{16,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{16,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(password|token|secret|api[_-]?key)(\s*[=:]\s*)([^\s,;]+)/gi,
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function redactText(text: string, secrets: readonly string[] = []): string {
  let output = text;
  for (const pattern of credentialPatterns) {
    pattern.lastIndex = 0;
    output = output.replace(pattern, (...args) => {
      if (args.length > 3 && args[1] !== undefined && args[2] !== undefined) {
        return `${args[1]}${args[2]}${replacement}`;
      }
      return replacement;
    });
  }
  for (const secret of [...new Set(secrets)].filter((value) => value.length >= 4).sort((a, b) => b.length - a.length)) {
    output = output.replace(new RegExp(escapeRegExp(secret), 'g'), replacement);
  }
  return output;
}

export function redact<T>(value: T, secrets: readonly string[] = []): T {
  if (typeof value === 'string') return redactText(value, secrets) as T;
  if (Array.isArray(value)) return value.map((entry) => redact(entry, secrets)) as T;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, redact(entry, secrets)])) as T;
  }
  return value;
}
