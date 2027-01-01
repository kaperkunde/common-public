import { once } from "node:events"
import { createServer, type AddressInfo, type Server } from "node:net"
import { createServer as createTlsServer } from "node:tls"

import { describe, expect, it } from "vitest"

import {
  createMailer,
  renderEmail,
  smtpSettings,
  type EmailTheme,
} from "./index"
import { firstLink } from "./testing"

const theme: EmailTheme = {
  name: "pcp.gg",
  siteUrl: "https://pcp.gg",
  logo: { url: "https://pcp.gg/mark.png", width: 32, height: 32 },
  colors: {
    page: "#131720",
    card: "#1c2230",
    border: "#2a3242",
    heading: "#e6e9ef",
    text: "#e6e9ef",
    muted: "#97a1b3",
    primary: "#5ed3c3",
    onPrimary: "#0d1117",
  },
  footerLinks: [
    { label: "Terms", url: "https://pcp.gg/terms" },
    { label: "Support", url: "mailto:hello@pcp.gg" },
  ],
  operator: {
    name: "Kaperkunde",
    url: "https://kaperkunde.com",
    country: "the Netherlands",
    kvk: "42061326",
  },
}

describe("renderEmail", () => {
  const rendered = renderEmail(
    {
      heading: "Reset your password",
      paragraphs: [
        "Someone asked <to reset>.",
        ["Your code is ", { strong: "K7QF" }, "."],
      ],
      cta: {
        text: "Choose a new password",
        url: "https://pcp.gg/reset?t=1&x=2",
      },
      footnote: "Didn't ask? Ignore this.",
      links: [{ label: "Unsubscribe", url: "https://pcp.gg/u/abc" }],
      reason:
        "You're receiving this because someone asked to reset your password.",
    },
    theme,
  )

  it("escapes text and renders both parts from the same content", () => {
    expect(rendered.html).toContain("Someone asked &lt;to reset&gt;.")
    expect(rendered.html).toContain(
      '<strong style="color:#e6e9ef;">K7QF</strong>',
    )
    expect(rendered.html).toContain('href="https://pcp.gg/reset?t=1&amp;x=2"')
    expect(rendered.html).toContain(
      'src="https://pcp.gg/mark.png" alt="" width="32" height="32"',
    )
    expect(rendered.text).toContain("Your code is K7QF.")
    expect(rendered.text).toContain("Support: hello@pcp.gg")
  })

  it("puts the call to action first among the text part's links", () => {
    expect(firstLink(rendered.text)).toBe("https://pcp.gg/reset?t=1&x=2")
  })

  it("ends with the reason, the message's links, the theme's and the operator", () => {
    const tail = rendered.text.slice(rendered.text.indexOf("--"))
    expect(tail).toBe(
      [
        "--",
        "You're receiving this because someone asked to reset your password.",
        "",
        "Unsubscribe: https://pcp.gg/u/abc",
        "Terms: https://pcp.gg/terms",
        "Support: hello@pcp.gg",
        "",
        "Made with care in the Netherlands by Kaperkunde (https://kaperkunde.com) · KVK 42061326",
      ].join("\n"),
    )
  })

  it("uses the first paragraph as the preheader", () => {
    expect(rendered.html).toContain(
      'line-height:1px;">Someone asked &lt;to reset&gt;.</div>',
    )
  })
})

describe("quote", () => {
  const content = {
    heading: "Hi",
    paragraphs: ["Hello."],
    reason: "Because.",
  }

  it("draws an inset block after the paragraphs and `> ` lines in the text", () => {
    const rendered = renderEmail(
      { ...content, quote: ["Line <one>", "", "Line two"] },
      theme,
    )
    expect(rendered.html).toContain(
      "Line &lt;one&gt;<br />&nbsp;<br />Line two",
    )
    expect(rendered.html).toContain(
      "background:#131720;border:1px solid #2a3242;",
    )
    expect(rendered.html.indexOf("Hello.")).toBeLessThan(
      rendered.html.indexOf("Line &lt;one&gt;"),
    )
    expect(rendered.text).toContain("Hello.\n\n> Line <one>\n>\n> Line two\n")
  })

  it("renders nothing for no quote or an empty one", () => {
    const plain = renderEmail(content, theme)
    expect(renderEmail({ ...content, quote: [] }, theme)).toEqual(plain)
    expect(plain.text).not.toContain("> ")
  })
})

describe("smtpSettings", () => {
  it("lets _SECURE say outright whether TLS is implicit", () => {
    const at = (env: Record<string, string>) =>
      smtpSettings("SMTP", { defaultFrom: "x", env }).secure
    expect(at({ SMTP_PORT: "587" })).toBe(false)
    expect(at({ SMTP_PORT: "465" })).toBe(true)
    expect(at({ SMTP_PORT: "2465", SMTP_SECURE: "true" })).toBe(true)
    expect(at({ SMTP_PORT: "465", SMTP_SECURE: "false" })).toBe(false)
    expect(at({ SMTP_PORT: "465", SMTP_SECURE: "maybe" })).toBe(true)
  })

  it("reads the app's prefix, with Mailpit as the default", () => {
    expect(
      smtpSettings("APP_SMTP", { defaultFrom: "App <no@app>", env: {} }),
    ).toEqual({
      host: "localhost",
      port: 1025,
      secure: false,
      from: "App <no@app>",
    })
    expect(
      smtpSettings("SMTP", {
        defaultFrom: "x",
        env: {
          SMTP_HOST: "mail",
          SMTP_PORT: "465",
          SMTP_USER: "u",
          SMTP_PASS: "p",
          SMTP_REPLY_TO: "r@x",
        },
      }),
    ).toEqual({
      host: "mail",
      port: 465,
      secure: true,
      auth: { user: "u", pass: "p" },
      from: "x",
      replyTo: "r@x",
    })
  })

  it("reads the envelope sender and the TLS server name, blank as unset", () => {
    const at = (env: Record<string, string>) =>
      smtpSettings("SMTP", { defaultFrom: "x", env })
    expect(
      at({
        SMTP_ENVELOPE_FROM: " bounce@mail.example ",
        SMTP_TLS_SERVERNAME: "mail.example",
      }),
    ).toMatchObject({
      envelopeFrom: "bounce@mail.example",
      tlsServername: "mail.example",
    })
    const blank = at({ SMTP_ENVELOPE_FROM: " ", SMTP_TLS_SERVERNAME: "" })
    expect(blank).not.toHaveProperty("envelopeFrom")
    expect(blank).not.toHaveProperty("tlsServername")
  })

  it("takes the card's width and the name's letter spacing from the theme", () => {
    const content = {
      heading: "Hi",
      paragraphs: ["Hello."],
      reason: "Because.",
    }
    const rendered = renderEmail(content, theme)
    const narrow = renderEmail(content, {
      ...theme,
      maxWidth: 480,
      nameLetterSpacing: "-0.01em",
    })
    expect(narrow.html).toContain("max-width:480px;")
    expect(narrow.html).not.toContain("max-width:520px;")
    expect(narrow.html).toContain("letter-spacing:-0.01em;")
    expect(rendered.html).toContain("max-width:520px;")
    expect(rendered.html).not.toContain("letter-spacing:")
  })
})

/** Listens on a free local port and returns it. */
async function listen(server: Server): Promise<string> {
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  return String((server.address() as AddressInfo).port)
}

const message = {
  to: "b@example.com",
  subject: "Hi",
  heading: "Hi",
  paragraphs: ["Hello."],
  reason: "Because.",
}

describe("createMailer's envelope sender", () => {
  /** Sends one message to a plain SMTP server and returns the lines it got. */
  async function sent(env: Record<string, string>): Promise<string[]> {
    const lines: string[] = []
    const server = createServer((socket) => {
      let buffer = ""
      let inData = false
      socket.write("220 test\r\n")
      socket.on("data", (chunk) => {
        buffer += chunk.toString()
        const parts = buffer.split("\r\n")
        buffer = parts.pop() ?? ""
        for (const line of parts) {
          lines.push(line)
          if (inData && line !== ".") continue
          inData = line === "DATA"
          socket.write(inData ? "354 go on\r\n" : "250 ok\r\n")
        }
      })
    })
    const port = await listen(server)
    try {
      await createMailer({
        prefix: "APP_SMTP",
        defaultFrom: "App <noreply@app.example>",
        theme,
        env: { APP_SMTP_HOST: "127.0.0.1", APP_SMTP_PORT: port, ...env },
      }).send(message)
    } finally {
      server.close()
    }
    return lines
  }

  it("is the From address when unset", async () => {
    const lines = await sent({})
    expect(lines).toContain("MAIL FROM:<noreply@app.example>")
    expect(lines).toContain("RCPT TO:<b@example.com>")
  })

  it("is the one set, with the From header and the recipient unchanged", async () => {
    const lines = await sent({ APP_SMTP_ENVELOPE_FROM: "bounce@mail.example" })
    expect(lines).toContain("MAIL FROM:<bounce@mail.example>")
    expect(lines).toContain("RCPT TO:<b@example.com>")
    expect(lines).toContain("From: App <noreply@app.example>")
  })
})

describe("createMailer's TLS server name", () => {
  /** The name the client asks for; the handshake ends there, with no certificate. */
  async function asked(env: Record<string, string>): Promise<string[]> {
    const names: string[] = []
    const server = createTlsServer({
      SNICallback: (name, done) => {
        names.push(name)
        done(new Error("no certificate"))
      },
    })
    server.on("tlsClientError", () => {})
    const port = await listen(server)
    try {
      await expect(
        createMailer({
          prefix: "APP_SMTP",
          defaultFrom: "noreply@app.example",
          theme,
          env: {
            APP_SMTP_HOST: "localhost",
            APP_SMTP_PORT: port,
            APP_SMTP_SECURE: "true",
            ...env,
          },
        }).send(message),
      ).rejects.toThrow()
    } finally {
      server.close()
    }
    return names
  }

  it("is the host when unset, and the one set otherwise", async () => {
    expect(new Set(await asked({}))).toEqual(new Set(["localhost"]))
    expect(
      new Set(await asked({ APP_SMTP_TLS_SERVERNAME: "mail.example" })),
    ).toEqual(new Set(["mail.example"]))
  })
})

describe("createMailer", () => {
  it("draws with the app's own render when it brings one", async () => {
    const seen: string[] = []
    const mailer = createMailer({
      prefix: "TEST_SMTP",
      defaultFrom: "a@example.com",
      theme,
      env: {},
      render: (content) => {
        seen.push(content.heading)
        return { html: "<p>own</p>", text: "own" }
      },
    })
    // No SMTP host: the send fails on the way, after the render ran.
    await mailer
      .send({
        to: "b@example.com",
        subject: "Hi",
        heading: "Mine",
        paragraphs: ["Hello."],
        reason: "Because.",
      })
      .catch(() => {})
    expect(seen).toEqual(["Mine"])
  })
})
