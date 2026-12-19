// The menu of a set's parts: each picture cut to what it draws, and the set's pieces drawn at one scale (src/renderer/practice/part-thumbs.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { cutSvg, THUMB_ROOM, thumbScales } from "../src/renderer/practice/part-thumbs.ts";

test("a part's picture is cut to the box it draws in, in its own units, and keeps everything else", () => {
  // A note's frame, 17 by 83 pixels, whose head and stem fill only the top 13 by 45.
  const svg = "<svg version='1.1' xmlns='http://www.w3.org/2000/svg' width='12.75pt' height='62.25pt' viewBox='61.5 52.5 12.75 62.25'><g id='page1'><path d='M0 0'/></g></svg>";
  const cut = cutSvg(svg, { x: 2, y: 2, w: 13, h: 45 }, { width: 17, height: 83 });
  assert.ok(cut !== null);
  const head = /<svg\b[^>]*>/.exec(cut)?.[0] ?? "";
  assert.match(head, /width='13px' height='45px'/);
  const [x, y, w, h] = (/viewBox='([^']*)'/.exec(head)?.[1] ?? "").split(" ").map(Number);
  assert.ok(Math.abs((x ?? 0) - (61.5 + 2 * (12.75 / 17))) < 0.01, "the cut starts 2 pixels in, in the picture's units");
  assert.ok(Math.abs((y ?? 0) - (52.5 + 2 * (62.25 / 83))) < 0.01);
  assert.ok(Math.abs((w ?? 0) - 13 * (12.75 / 17)) < 0.01);
  assert.ok(Math.abs((h ?? 0) - 45 * (62.25 / 83)) < 0.01);
  assert.equal(head.match(/\swidth=/g)?.length, 1, "the old size is replaced, not added to");
  assert.ok(cut.endsWith("<g id='page1'><path d='M0 0'/></g></svg>"), "what the picture draws is kept as it was");
  assert.equal(cutSvg("<svg width='3pt' height='3pt'><g/></svg>", { x: 0, y: 0, w: 1, h: 1 }, { width: 4, height: 4 }), null, "a picture with no viewBox is not cut");
});

test("a set's pieces share one scale, so a small sign is not drawn larger than the notes beside it; a large piece and a board are made smaller to fit", () => {
  const note = { w: 13, h: 45, board: false };
  const whole = { w: 16, h: 10, board: false };
  const brace = { w: 12, h: 168, board: false };
  const staff = { w: 295, h: 78, board: true };
  const [n, , , wh, b, st] = thumbScales([note, note, note, whole, brace, staff]);
  const shared = THUMB_ROOM.height / 45;
  assert.ok(Math.abs((n ?? 0) - shared) < 1e-9, "most pieces fit whole at the shared scale");
  assert.equal(wh, n, "the whole note is drawn at the quarter notes' scale, not blown up to fill its frame");
  assert.ok(Math.abs((b ?? 0) - THUMB_ROOM.height / 168) < 1e-9, "the brace is made smaller still, to fit");
  assert.ok(Math.abs((st ?? 0) - THUMB_ROOM.width / 295) < 1e-9, "a board fits its frame by itself");
  for (const [s, box] of [[n, note], [wh, whole], [b, brace], [st, staff]] as const) {
    assert.ok((box.w * (s ?? 0)) <= THUMB_ROOM.width + 1e-9 && box.h * (s ?? 0) <= THUMB_ROOM.height + 1e-9, "every picture fits its frame");
  }
  // Chess pieces that already fit are drawn at their own size, never larger.
  assert.deepEqual(thumbScales([{ w: 22, h: 24, board: false }, { w: 20, h: 22, board: false }]), [1, 1]);
});
