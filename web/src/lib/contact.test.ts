import { describe, expect, it } from "vitest";

import {
  cleanLine,
  clientKey,
  createRateLimiter,
  greetingName,
  isEmail,
  isJsonRequest,
  mailboxKey,
} from "./contact";

describe("isEmail", () => {
  it.each(["ada@example.com", "ada.l+tag@mail.example.co.uk", "o'brien@example.com", "jörg@müller.ch"])(
    "accepts %s",
    (value) => expect(isEmail(value)).toBe(true),
  );

  it.each([
    ["no domain dot", "ada@example"],
    ["two addresses", "a@example.com,b@example.com"],
    ["a display name", "https://evil.example/<ada@example.com>"],
    ["a line break", "ada@example.com\r\nBcc:x@example.com"],
    ["a control character", "ada\u0000@example.com"],
    ["an invisible character", "ada\u200b@example.com"],
    ["a character that reverses the reading direction", "ada\u202e@example.com"],
    ["a dot at the end", "ada@example.com."],
    ["an empty part in the domain", "ada@example..com"],
    ["an endless address", `ada@${"a.".repeat(200_000)}`],
  ])("refuses %s", (_label, value) => expect(isEmail(value)).toBe(false));
});

describe("cleanLine", () => {
  it("leaves an ordinary name alone", () => {
    expect(cleanLine("Zoë van der Berg")).toBe("Zoë van der Berg");
  });

  it.each(["Ada\r\nLovelace", "Ada\tLovelace", "Ada\u2028Lovelace", "Ada\u0085Lovelace", "  Ada \u0000  Lovelace\n"])(
    "puts %j on one line",
    (value) => expect(cleanLine(value)).toBe("Ada Lovelace"),
  );

  it("drops characters that reverse the reading direction", () => {
    expect(cleanLine("Ada\u202egnp.exe")).toBe("Ada gnp.exe");
  });
});

describe("greetingName", () => {
  it.each([
    ["Ada", "Ada"],
    ["Ada Lovelace", "Ada"],
    ["Jean-Luc Picard", "Jean-Luc"],
    ["Siân O’Brien", "Siân"],
    ["李小龍", "李小龍"],
    ["D’Angelo", "D’Angelo"],
    ["Zoe\u0308", "Zoe\u0308"],
  ])("greets %s as %s", (name, expected) => {
    expect(greetingName(name)).toBe(expected);
  });

  it.each(["https://evil.example/pay", "evil.example", "+41790000000", "<b>Ada</b>", "x".repeat(25), "Your-parcel-is-held", "Pay'now'please", "Ada-", ""])(
    "greets %j without a name",
    (name) => expect(greetingName(name)).toBe(""),
  );
});

describe("mailboxKey", () => {
  it.each(["Victim@Example.com", "victim+x@example.com"])("counts %s as the same mailbox", (value) =>
    expect(mailboxKey(value)).toBe("victim@example.com"),
  );

  it.each(["v.i.c.tim@gmail.com", "victim+x@googlemail.com", "Vic.Tim@Gmail.com"])(
    "knows that Gmail delivers %s to one person",
    (value) => expect(mailboxKey(value)).toBe("victim@gmail.com"),
  );

  it("keeps dots apart where they mean different people", () => {
    expect(mailboxKey("a.b@example.com")).not.toBe(mailboxKey("ab@example.com"));
  });
});

describe("isJsonRequest", () => {
  it.each(["application/json", "application/json; charset=utf-8", "Application/JSON"])("accepts %s", (type) =>
    expect(isJsonRequest(new Headers({ "content-type": type }))).toBe(true),
  );

  it.each(["text/plain", "application/x-www-form-urlencoded", "text/plain; application/json", "application/jsonp"])(
    "refuses %s",
    (type) => expect(isJsonRequest(new Headers({ "content-type": type }))).toBe(false),
  );

  it("refuses a missing type", () => expect(isJsonRequest(new Headers())).toBe(false));
});

describe("clientKey", () => {
  it("trusts Netlify's own header over anything the sender wrote", () => {
    const headers = new Headers({
      "x-nf-client-connection-ip": "203.0.113.7",
      "x-forwarded-for": "198.51.100.1, 198.51.100.2",
    });
    expect(clientKey(headers)).toBe("203.0.113.7");
  });

  it("falls back to the last forwarded address, which the sender cannot choose", () => {
    expect(clientKey(new Headers({ "x-forwarded-for": "1.2.3.4, 203.0.113.7" }))).toBe("203.0.113.7");
  });

  it("counts one IPv6 connection (/64) as one sender", () => {
    const key = (ip: string) => clientKey(new Headers({ "x-nf-client-connection-ip": ip }));
    expect(key("2001:db8:1:2:aaaa::1")).toBe(key("2001:0db8:1:2:bbbb:cccc:dddd:2"));
    expect(key("2001:db8:1:2::1")).not.toBe(key("2001:db8:1:3::1"));
    expect(key("2001:db8::1")).toBe(key("2001:db8:0:0:5::"));
  });

  it("keeps IPv4 addresses written as IPv6 apart", () => {
    const key = (ip: string) => clientKey(new Headers({ "x-nf-client-connection-ip": ip }));
    expect(key("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(key("::ffff:203.0.113.8")).toBe("203.0.113.8");
  });

  it("is null when nothing identifies the sender", () => {
    expect(clientKey(new Headers())).toBeNull();
  });
});

describe("createRateLimiter", () => {
  const t0 = 1_700_000_000_000;

  it("blocks after max hits, per key, until the window ends", () => {
    const limiter = createRateLimiter({ max: 2, windowMs: 1000 });
    expect([1, 2, 3].map(() => limiter.isOver("a", t0))).toEqual([false, false, true]);
    expect(limiter.isOver("b", t0)).toBe(false);
    expect(limiter.isOver("a", t0 + 999)).toBe(true);
    expect(limiter.isOver("a", t0 + 1000)).toBe(false);
  });

  it("forgets every address whose window is over, not only one that writes again", () => {
    const limiter = createRateLimiter({ max: 2, windowMs: 1000 });
    for (let i = 0; i < 10; i++) limiter.isOver(`k${i}`, t0);
    limiter.isOver("later", t0 + 500);
    limiter.isOver("new", t0 + 1000);
    expect(limiter.size).toBe(2);
    expect(limiter.isOver("later", t0 + 1001)).toBe(false);
    expect(limiter.isOver("later", t0 + 1002)).toBe(true);
  });

  it("never holds more keys than allowed", () => {
    const limiter = createRateLimiter({ max: 1, windowMs: 1000, maxKeys: 3 });
    for (let i = 0; i < 10; i++) limiter.isOver(`k${i}`, t0);
    expect(limiter.size).toBe(3);
    expect(limiter.isOver("k9", t0)).toBe(true);
  });
});
