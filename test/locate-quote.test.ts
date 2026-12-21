import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanText, copyKey, locateQuote } from "../src/shared/locate-quote.ts";
import { locateQuoteOn, quotePassage } from "../src/core/sources/quote.ts";
import { sectionOfQuote } from "../src/core/sources/section.ts";

test("copies can omit extraction marks or reproduce them with a different font", () => {
  const saved = "First line.\n\u0088 Next point.\n\uF00C Full credit.\n\uF111 End.";
  for (const mark of ["", "•", "\uF0B7", "\u0008", "\uE88E", "\u{F0021}", "\u{100020}", "\uFFFD"]) {
    const copy = "First line. " + mark + " Next point. Full credit. End.";
    assert.deepEqual(locateQuote(saved, copy), { start: 0, end: saved.length });
    assert.deepEqual(locateQuote(copy, saved), { start: 0, end: copy.length });
  }
  assert.equal(cleanText(saved), "First line.\n• Next point.\n• Full credit.\n• End.");
  assert.equal(cleanText("A\u0010B\uE88EC\uFFFD\tD\r\n\fE"), "A B C \tD\r\n\fE");
  assert.equal(locateQuote("words", "\u0088 \u200B\uFEFF\uF00C"), null);
  assert.equal(locateQuote("12\u008834", "1234"), null);
  assert.equal(cleanText("2\u2062x\u20643\u2063y"), "2×x+3,y");
  assert.equal(locateQuote("2\u20623", "23"), null);
});

test("folding typography in both directions returns the exact original UTF-16 slice", () => {
  const original = "ﬃrst\u00a0“oﬃce” — ﬁne…\tA’s − 2–3 e\u200B\u0301";
  const typed = "ffirst \"office\" - fine... A's - 2-3 é";
  for (const [s, q] of [[original, typed], [typed, original]] as const) {
    const before = "🐟 ﬂ…  \ncafe\u0301\u200B\uFEFF";
    const saved = before + s + "\u2060 rest";
    assert.deepEqual(locateQuote(saved, q), { start: before.length, end: before.length + s.length });
  }
  assert.equal(copyKey("co\u00adop\u200Ber\u200Ca\u200Dt\u2060e\uFEFF"), "cooperate");
  // Stored text keeps the joiners that Persian words and emoji sequences are drawn with.
  assert.equal(cleanText("می\u200Cخواهم 👩\u200D💻\u200B"), "می\u200Cخواهم 👩\u200D💻");
  assert.equal(copyKey("ﬀ ﬁ ﬂ ﬃ ﬄ ﬅ ﬆ"), "ff fi fl ffi ffl st st");
  assert.equal(locateQuote("ﬂoor", "loor"), null);
  assert.equal(locateQuote("wait…", "wait."), null);
  assert.deepEqual(locateQuote("ﬁ ﬁles", "files"), { start: 2, end: 6 });
});

test("page preference and section use original positions even with repeated and overlapping quotes", () => {
  const text = "## Early\nﬂow ﬂow\n\f\n## Ca\u200Bfe\u0301\uE88E\nﬂow ﬂow";
  const at = text.lastIndexOf("ﬂow ﬂow");
  assert.deepEqual(locateQuoteOn(text, "flow flow", 2), { start: at, end: text.length });
  assert.deepEqual(locateQuoteOn(text, "flow flow", 5), locateQuote(text, "flow flow"));
  assert.deepEqual(sectionOfQuote(text, "flow flow", 2), ["Cafe\u0301"]);
  assert.deepEqual(locateQuoteOn("up\fup up", "up up", 2), { start: 3, end: 8 });
});

test("a shorter cleaned side still records that the source continues", () => {
  const saved = "Extra.\u200BABC ﬁsh.\u200BXYZ More.";
  assert.deepEqual(quotePassage(saved, "fish", 5), {
    at: saved.indexOf("ﬁ"), before: "ABC ", text: "ﬁsh", after: ".XYZ", cutStart: true, cutEnd: true,
  });
});

test("quotes retain case, accents, word boundaries, meaningful symbols and numbers", () => {
  const saved = "Take café A − 12 x², then 3.";
  for (const copy of ["take café A - 12 x², then 3.", "Take cafe A", "Take café A 12", "Take café A + 12",
    "Take café A - 12 x2", "Take café A - 13", "Take caféA", "Take café the A", "Take A", "12 A", "then 4."]) {
    assert.equal(locateQuote(saved, copy), null, copy);
  }
  assert.equal(locateQuote("first\n\f\nsecond", "first second")?.end, 14);
  for (const missing of ["Answer: 20.", "Exam page 2", "(b) Explain why."]) {
    assert.equal(locateQuote("first\n\f\n" + missing + "\nsecond", "first second"), null);
  }
});
