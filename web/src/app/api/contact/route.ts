import { NextRequest, NextResponse } from "next/server";
import { Resend } from "resend";

import {
  MAX_MESSAGE,
  MAX_NAME,
  cleanLine,
  clientKey,
  createRateLimiter,
  greetingName,
  isEmail,
  isJsonRequest,
} from "@/lib/contact";
import { ContactAutoReplyEmail } from "@/lib/email/ContactAutoReplyEmail";
import { ContactEmail } from "@/lib/email/ContactEmail";

const HOUR_MS = 60 * 60 * 1000;

// Only complete, valid messages count, so typos never lock a visitor out.
const perSender = createRateLimiter({ max: 5, windowMs: HOUR_MS });
// Shared by everyone the host could not identify. Netlify always can, so this
// is a wider safety net rather than a cap that could close the form for all.
const unidentified = createRateLimiter({ max: 20, windowMs: HOUR_MS });
// Confirmations per mailbox: keeps someone with many IP addresses from flooding
// a third person through us. The message itself is still delivered.
const perMailbox = createRateLimiter({ max: 2, windowMs: HOUR_MS });

function fail(error: string, status: number, headers?: HeadersInit) {
  return NextResponse.json({ ok: false, error }, { status, headers });
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

export async function POST(req: NextRequest) {
  if (!isJsonRequest(req.headers)) return fail("bad_request", 415);

  let payload: Record<string, unknown> | null;
  try {
    payload = await req.json();
  } catch {
    return fail("bad_request", 400);
  }
  if (!payload || typeof payload !== "object") return fail("bad_request", 400);

  // Honeypot — bots fill hidden fields. Pretend success, send nothing.
  if (payload.company) return NextResponse.json({ ok: true });

  const name = cleanLine(text(payload.name));
  const email = text(payload.email);
  const message = text(payload.message);
  const lang: "en" | "de" = payload.lang === "de" ? "de" : "en";

  if (
    !name ||
    !message ||
    !isEmail(email) ||
    name.length > MAX_NAME ||
    message.length > MAX_MESSAGE
  ) {
    return fail("invalid", 400);
  }

  const apiKey = process.env.RESEND_API_KEY;
  const to = process.env.RESEND_TO;
  if (!apiKey || !to) {
    console.error("Contact form: RESEND_API_KEY / RESEND_TO not configured.");
    return fail("not_configured", 503);
  }

  const sender = clientKey(req.headers);
  if (sender ? perSender.isOver(sender) : unidentified.isOver("")) {
    return fail("rate_limited", 429, { "Retry-After": String(HOUR_MS / 1000) });
  }

  try {
    const resend = new Resend(apiKey);
    const from =
      process.env.RESEND_FROM || "Portfolio <onboarding@resend.dev>";
    const { error } = await resend.emails.send({
      from,
      to,
      replyTo: email,
      subject: `New message from ${name}`,
      react: ContactEmail({ name, email, message }),
    });
    if (error) {
      console.error("Resend error:", error);
      return fail("send_failed", 502);
    }
    // One mailbox, however it is spelled: `Ada+x@…` lands where `ada@…` does.
    if (perMailbox.isOver(email.toLowerCase().replace(/\+[^@]*/, ""))) {
      return NextResponse.json({ ok: true });
    }
    // Fire-and-forget auto-reply to the submitter. Don't block the response on
    // it, don't surface its failure to the user — the primary send already
    // succeeded, that's the contract. Just log if Resend complains (e.g. the
    // submitter's address bounces or the from-domain isn't verified yet).
    resend.emails
      .send({
        from,
        to: email,
        replyTo: to,
        subject:
          lang === "de"
            ? "Danke — ich habe deine Nachricht erhalten"
            : "Thanks — I got your message",
        react: ContactAutoReplyEmail({ name: greetingName(name), lang }),
      })
      .then(({ error: replyErr }) => {
        if (replyErr) console.error("Auto-reply send error:", replyErr);
      })
      .catch((e) => console.error("Auto-reply send threw:", e));
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("Contact form send failed:", e);
    return fail("send_failed", 502);
  }
}
