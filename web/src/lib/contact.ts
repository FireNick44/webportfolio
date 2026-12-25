// Contact-form rules. The form and the API route both import `isEmail` and the
// size limits from here, so they cannot drift apart.

// Unbounded input would let anyone stuff megabytes into the email body.
export const MAX_NAME = 100;
export const MAX_EMAIL = 254; // RFC 5321 upper bound
export const MAX_MESSAGE = 2000;

// Brackets, quotes and separators are refused on purpose: mail APIs also accept
// `Some text <a@b.c>`, which would put text of the sender's choice into the
// To line of our auto-reply. Invisible characters (Cf) are refused as well.
const EMAIL_RE =
  /^[^@\s\p{Cc}\p{Cf}<>()[\]\\,;:"]+@(?:[^@.\s\p{Cc}\p{Cf}<>()[\]\\,;:"]+\.)+[^@.\s\p{Cc}\p{Cf}<>()[\]\\,;:"]+$/u;

export function isEmail(value: string): boolean {
  // Length first, so the pattern never sees a huge string.
  return value.length <= MAX_EMAIL && EMAIL_RE.test(value);
}

/** One key per mailbox, however the address is spelled: `Ada+x@…` lands where
 *  `ada@…` does, and Gmail also ignores dots. For counting only, never to send. */
export function mailboxKey(email: string): string {
  const [local, domain] = email.toLowerCase().split("@");
  const base = local.replace(/\+.*$/, "");
  return domain === "gmail.com" || domain === "googlemail.com"
    ? `${base.replaceAll(".", "")}@gmail.com`
    : `${base}@${domain}`;
}

/** One safe line: control characters, line breaks and text-direction overrides
 *  become spaces. For anything that ends up in a mail subject. */
export function cleanLine(value: string): string {
  return value
    .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The name our auto-reply may greet with, or "" for none.
 *
 * The auto-reply goes to whatever address was typed, from our own sender, so a
 * free-text name would let strangers send their text to other people. Only one
 * short word made of letters gets through, with at most one hyphen or apostrophe
 * (Jean-Luc, D'Angelo): no links, numbers, or sentences like `Your-parcel-is-held`.
 */
export function greetingName(name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? "";
  return first.length <= 24 && /^\p{L}[\p{L}\p{M}]*(?:['’-]\p{L}[\p{L}\p{M}]*)?$/u.test(first)
    ? first
    : "";
}

/**
 * Browsers let any website post `text/plain` or form bodies here without
 * asking. JSON needs a preflight request, which this site does not answer, so
 * insisting on it keeps other sites from using visitors to send our mails.
 */
export function isJsonRequest(headers: Headers): boolean {
  return /^application\/json\s*(?:;|$)/i.test(headers.get("content-type") ?? "");
}

/** First 64 bits of an IPv6 address: one connection owns that whole block, so
 *  counting full addresses would hand out endless fresh allowances. */
function ipv6Prefix(ip: string): string {
  const [head, tail] = ip.toLowerCase().split("%")[0].split("::");
  const groups = head ? head.split(":") : [];
  if (tail !== undefined) {
    const end = tail ? tail.split(":") : [];
    while (groups.length + end.length < 8) groups.push("0");
    groups.push(...end);
  }
  return groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ""))
    .join(":");
}

/**
 * Whom to count a request against, or null if nothing identifies the sender.
 *
 * `x-nf-client-connection-ip` is written by Netlify from the real connection.
 * `x-forwarded-for` is only a fallback, read from the END: the sender can write
 * the front of that list and would otherwise pick a new identity per request.
 */
export function clientKey(headers: Headers): string | null {
  const ip =
    headers.get("x-nf-client-connection-ip")?.trim() ||
    headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  if (!ip) return null;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1];
  return (ip.includes(":") ? ipv6Prefix(ip) : ip).slice(0, 64);
}

/**
 * Fixed-window counter in memory.
 *
 * Known limit: Netlify may run several instances and recycles them, and each
 * has its own counters. This stops casual abuse; it is not a hard global cap.
 */
export function createRateLimiter({
  max,
  windowMs,
  maxKeys = 5000,
}: {
  max: number;
  windowMs: number;
  maxKeys?: number;
}) {
  const hits = new Map<string, { count: number; reset: number }>();
  return {
    /** Counts one hit for `key`; true when that is more than `max`. */
    isOver(key: string, now = Date.now()): boolean {
      const entry = hits.get(key);
      if (entry && now < entry.reset) {
        entry.count += 1;
        return entry.count > max;
      }
      // The map is ordered by age, so everything that ran out is at the front.
      // Drop all of it, not just `key`: these are visitors' IP and mail addresses.
      for (const [old, { reset }] of hits) {
        if (now < reset) break;
        hits.delete(old);
      }
      hits.delete(key);
      if (hits.size >= maxKeys) hits.delete(hits.keys().next().value!);
      hits.set(key, { count: 1, reset: now + windowMs });
      return false;
    },
    get size() {
      return hits.size;
    },
  };
}
