import { createServer, type Server } from "node:http";

import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { AddressInfo } from "node:net";

// Runs the real route and the real Resend client against a fake mail server on
// 127.0.0.1, so what is asserted is the mail that would have left the building.

type Mail = {
  from: string;
  to: string;
  reply_to: string;
  subject: string;
  html: string;
  text?: string;
};

const OWNER = "owner@example.test";
let server: Server;
let mails: Mail[] = [];
let mailStatus = 200;
let run = 0;
let POST: (req: NextRequest) => Promise<Response>;

const toOwner = () => mails.filter((m) => m.to === OWNER);
const autoReplies = () => mails.filter((m) => m.to !== OWNER);

const valid = {
  name: "Ada Lovelace",
  email: "ada@example.com",
  message: "Hello there",
  company: "",
  lang: "en",
};

function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new NextRequest("http://localhost/api/contact", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-nf-client-connection-ip": "203.0.113.7",
        ...headers,
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

beforeAll(async () => {
  server = createServer((req, res) => {
    // A confirmation still in flight from the previous test must not count here.
    const current = req.url?.startsWith(`/${run}/`);
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      if (current && mailStatus === 200) mails.push(JSON.parse(raw));
      res.writeHead(mailStatus, { "content-type": "application/json" });
      res.end(
        JSON.stringify(
          mailStatus === 200
            ? { id: "fake" }
            : { name: "application_error", message: "down", statusCode: mailStatus },
        ),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});

afterAll(() => {
  vi.unstubAllEnvs();
  server.close();
});

beforeEach(async () => {
  run += 1;
  mails = [];
  mailStatus = 200;
  const { port } = server.address() as AddressInfo;
  vi.stubEnv("RESEND_BASE_URL", `http://127.0.0.1:${port}/${run}`);
  vi.stubEnv("RESEND_API_KEY", "re_fake");
  vi.stubEnv("RESEND_TO", OWNER);
  vi.stubEnv("RESEND_FROM", "Portfolio <site@example.test>");
  vi.spyOn(console, "error").mockImplementation(() => {});
  // Fresh module = fresh counters.
  vi.resetModules();
  ({ POST } = await import("./route"));
});

describe("POST /api/contact", () => {
  it("sends the message to the owner and a confirmation to the sender", async () => {
    const res = await post(valid);
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(mails).toHaveLength(2));
    expect(toOwner()[0]).toMatchObject({
      reply_to: "ada@example.com",
      subject: "New message from Ada Lovelace",
    });
    expect(toOwner()[0].html).toContain("Hello there");
    expect(autoReplies()[0].to).toBe("ada@example.com");
    expect(autoReplies()[0].html).toMatch(/Hey (<!-- -->)?Ada,/);
  });

  it.each(["en", "de"])("never repeats a typed link in the %s confirmation", async (lang) => {
    await post({ ...valid, lang, name: "https://evil.example/pay Your parcel is held" });
    await vi.waitFor(() => expect(autoReplies()).toHaveLength(1));
    const reply = JSON.stringify(autoReplies()[0]);
    expect(reply).not.toMatch(/evil|parcel/);
    expect(reply).toContain("Hey,");
    // The owner still sees exactly who claimed to write.
    expect(toOwner()[0].html).toContain("evil.example");
  });

  it("keeps the subject on one line", async () => {
    await post({ ...valid, name: "Ada\r\nBcc: victim@example.com" });
    await vi.waitFor(() => expect(toOwner()).toHaveLength(1));
    expect(toOwner()[0].subject).toBe("New message from Ada Bcc: victim@example.com");
  });

  it("keeps line breaks inside the message", async () => {
    await post({ ...valid, message: "one\ntwo" });
    await vi.waitFor(() => expect(toOwner()).toHaveLength(1));
    expect(toOwner()[0].html).toContain("one\ntwo");
  });

  it("answers 429 after five messages from one address and sends nothing more", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) {
      // A sender-written x-forwarded-for must not buy a fresh allowance.
      const res = await post(
        { ...valid, email: `ada${i}@example.com` },
        { "x-forwarded-for": `198.51.100.${i}` },
      );
      statuses.push(res.status);
      if (res.status === 429) {
        expect(res.headers.get("retry-after")).toBe("3600");
        expect(await res.json()).toEqual({ ok: false, error: "rate_limited" });
      }
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429, 429]);
    expect(toOwner()).toHaveLength(5);
    await vi.waitFor(() => expect(autoReplies()).toHaveLength(5));
    expect((await post(valid, { "x-nf-client-connection-ip": "203.0.113.8" })).status).toBe(200);
  });

  it("holds the limit when requests arrive at the same moment", async () => {
    const all = await Promise.all(Array.from({ length: 20 }, () => post(valid)));
    expect(all.filter((r) => r.status === 200)).toHaveLength(5);
    expect(toOwner()).toHaveLength(5);
  });

  it("does not count rejected input against the visitor", async () => {
    for (let i = 0; i < 10; i++) expect((await post({ ...valid, email: "nope" })).status).toBe(400);
    expect((await post(valid)).status).toBe(200);
  });

  it("does not flood one mailbox from many addresses, and still delivers each message", async () => {
    for (let i = 0; i < 6; i++) {
      const email = i % 2 ? "Victim+x@example.com" : "victim@example.com";
      const res = await post({ ...valid, email }, { "x-nf-client-connection-ip": `203.0.113.${i}` });
      expect(res.status).toBe(200);
    }
    expect(toOwner()).toHaveLength(6);
    await vi.waitFor(() => expect(autoReplies()).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(autoReplies()).toHaveLength(2);
  });

  it.each(["text/plain", "application/x-www-form-urlencoded"])("refuses a %s body", async (type) => {
    expect((await post(valid, { "content-type": type })).status).toBe(415);
    expect(mails).toHaveLength(0);
  });

  it.each([
    ["null", "null"],
    ["a list", "[]"],
    ["a string", '"hi"'],
    ["a number", "1"],
    ["an empty body", ""],
    ["broken JSON", "{"],
    ["an empty object", "{}"],
    ["fields of the wrong type", JSON.stringify({ ...valid, name: 5, message: ["x"] })],
    ["a name of only line breaks", JSON.stringify({ ...valid, name: "\r\n" })],
    ["a display name in the address", JSON.stringify({ ...valid, email: "Pay-now<ada@example.com>" })],
  ])("answers %s with a clean 400", async (_label, body) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ ok: false });
    expect(mails).toHaveLength(0);
  });

  it("pretends success for a filled honeypot and sends nothing", async () => {
    expect((await post({ ...valid, company: "ACME" })).status).toBe(200);
    expect(mails).toHaveLength(0);
  });

  it("reports a mail failure and sends no confirmation", async () => {
    mailStatus = 422;
    expect((await post(valid)).status).toBe(502);
    expect(mails).toHaveLength(0);
  });
});
