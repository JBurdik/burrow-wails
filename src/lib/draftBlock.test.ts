import { describe, expect, it } from "vitest";
import { renderChatMd } from "./chatBlocks";
import { draftContent, parseDraft } from "./draftBlock";

const slack = '{"kind":"slack"}\n*Threadbear, 6 Nov*\n- one [link](https://x.dev)\n- two';
const email = '{"kind":"email","to":"sam@x.dev","subject":"Hi"}\nHi Sam,\n\nSee https://x.dev/a for *this*.\n\nMike';

describe("parseDraft", () => {
  it.each([
    [slack, "slack"],
    [email, "email"],
    ['{"kind":"jira","to":"WEB-1"}\nhi', "jira"],
    ['{"kind":"teams"}\nhi', "teams"],
    ['{"kind":"github"}\nhi', "github"],
    ['{"kind":"sms"}\nhi', null],
    ['{"kind":"toString"}\nhi', null],
    ['{"kind":"slack"}\n  \n', null],
    ['{"kind":"slack"}', null],
    ["{nope\nhi", null],
    ['["slack"]\nhi', null],
  ])("%j → %s", (text, kind) => expect(parseDraft(text)?.kind ?? null).toBe(kind));
  it("keeps to / subject, drops empty ones", () => {
    expect(parseDraft(email)).toMatchObject({ to: "sam@x.dev", subject: "Hi" });
    expect(parseDraft('{"kind":"email","to":" "}\nx')).not.toHaveProperty("to");
  });
});

describe("draftContent", () => {
  it.each([
    ["slack bold / link / bullets", slack, "<b>Threadbear, 6 Nov</b><br>• one <a href=\"https://x.dev\">link</a><br>• two",
      "*Threadbear, 6 Nov*\n• one link (https://x.dev)\n• two"],
    ["slack <url|text>, italic, bare url", '{"kind":"slack"}\n<https://a.b|A> _x_ https://c.d.', '<a href="https://a.b">A</a> <i>x</i> <a href="https://c.d">https://c.d</a>.',
      "A (https://a.b) _x_ https://c.d."],
    ["slack snake_case is not italic", '{"kind":"slack"}\nrun a_b_c', "run a_b_c", "run a_b_c"],
    ["slack escapes html", '{"kind":"slack"}\n<b>hi</b> & co', "&lt;b&gt;hi&lt;/b&gt; &amp; co", "<b>hi</b> & co"],
    ["email keeps blank lines, links url + address, not *", email,
      'Hi Sam,<br><br>See <a href="https://x.dev/a">https://x.dev/a</a> for *this*.<br><br>Mike',
      "Hi Sam,\n\nSee https://x.dev/a for *this*.\n\nMike"],
    ["email address", '{"kind":"email"}\nmail a.b@c.io', 'mail <a href="mailto:a.b@c.io">a.b@c.io</a>', "mail a.b@c.io"],
    ["jira is markdown, raw html stays text", '{"kind":"jira"}\n**Fixed**\n- a <b>x</b>',
      "<p><strong>Fixed</strong></p>\n<ul>\n<li>a &lt;b&gt;x&lt;/b&gt;</li>\n</ul>", "**Fixed**\n- a <b>x</b>"],
  ])("%s", (_, text, html, plain) => expect(draftContent(parseDraft(text)!)).toEqual({ html, plain }));
});

describe("renderChatMd ```draft", () => {
  const block = (body: string, close = true) => "```draft\n" + body + (close ? "\n```" : "");
  it("draws a closed block as a card when drafts are on", () => {
    const html = renderChatMd(block(email), false, true);
    expect(html).toContain(">Email<");
    expect(html).toContain('<span>Subject</span>Hi');
    expect(html).toContain('href="mailto:sam@x.dev"');
  });
  it("stays code when off, unclosed or invalid", () => {
    expect(renderChatMd(block(slack))).not.toContain('class="cd"');
    expect(renderChatMd(block(slack, false), false, true)).not.toContain('class="cd"');
    expect(renderChatMd(block("{nope\nx"), false, true)).not.toContain('class="cd"');
  });
});

describe("highlightDrafts", () => {
  it("lists closed, valid drafts newest first, once each", async () => {
    const { highlightDrafts } = await import("./chatHighlights");
    const fence = (b: string) => "```draft\n" + b + "\n```";
    const msgs = [
      { role: "assistant", text: `a\n${fence(slack)}\nb\n${fence('{"kind":"jira","to":"WEB-1"}\nDone')}` },
      { role: "user", text: fence(email) },
      { role: "assistant", text: `${fence(slack)}\n${fence("{nope\nx")}\n\`\`\`draft\n{"kind":"teams"}\nunclosed` },
    ] as never;
    expect(highlightDrafts(msgs).map((d) => d.draft.kind)).toEqual(["slack", "jira"]);
  });
});
