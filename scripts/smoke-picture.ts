// Opt-in smoke check: a picture that one of the app's own tools hands back in the middle of a call reaches the model. One short
// real call on the real sign-in of the provider named, with a throwaway study folder. The tool's reply is a card with four
// random letters drawn on it; the letters are nowhere in the request or in the reply's text, so the model can give them only by
// seeing the picture.
//
//   npm run smoke:picture -- claude
//   npm run smoke:picture -- codex
//   npm run smoke:picture -- gemini
//
// `--many` makes the reply as heavy as the heaviest one a source read gives (PICTURE_ROOM, src/core/sources/tools.ts): seven
// cards in one reply, two of them as large as a kept picture gets, each with its own letters and a busy drawing behind them. The
// model must give every card's letters in the order the pictures came, so the check also shows that it keeps them apart.
//
// `--model <id>` and `--effort <level>` choose the model (each provider's cheapest at low effort when absent). `--events <file>`
// also writes each event a command-line tool prints to that file, one a line (Codex and Gemini).
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import * as z from "zod/v4";
import { defineAppTool } from "../src/core/calls/app-tools.ts";
import { runModelCall, type CallDeps } from "../src/core/calls/call.ts";
import { realCodexBackend } from "../src/core/calls/codex-backend.ts";
import { realGeminiBackend } from "../src/core/calls/gemini-backend.ts";
import { isEffort } from "../src/core/calls/models.ts";
import { defineShape } from "../src/core/calls/output-shape.ts";
import { describeOutage } from "../src/core/calls/outage.ts";
import { saveSetting } from "../src/core/calls/settings.ts";
import { openStudyDb } from "../src/core/db.ts";
import { STUDY_DIR_ENV } from "../src/core/study-folder.ts";

const DEFAULT_MODEL = { claude: "claude-haiku-5-5", codex: "gpt-6.1-terra", gemini: "gemini-4-hydrogen" } as const;
type Provider = keyof typeof DEFAULT_MODEL;

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const provider = args[0] as Provider;
if (!(provider in DEFAULT_MODEL)) throw new Error("name a provider: npm run smoke:picture -- claude | codex | gemini");
const model = flag("--model") ?? DEFAULT_MODEL[provider];
const effort = flag("--effort") ?? "low";
const eventsFile = flag("--events");
if (!isEffort(effort)) throw new Error(`no such effort: ${effort}`);

/** Each event of a command-line tool's turn, also written to the file that was asked for. */
function tapped<I, E>(run: (inv: I) => AsyncIterable<E>): (inv: I) => AsyncIterable<E> {
  return (inv) => {
    const events = run(inv);
    return (async function* () {
      for await (const e of events) {
        if (eventsFile !== undefined) appendFileSync(eventsFile, `${JSON.stringify(e)}\n`);
        yield e;
      }
    })();
  };
}

// Four letters nobody could guess, without the ones that look like another letter or a digit.
const LETTERS = "ABCDEFGHJKLMNPRSTUVWXYZ";
const randomMark = (): string => Array.from({ length: 4 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join("");

/** The cards' sizes in pixels. With `--many`: the largest size a kept picture has, one a little smaller and five middle ones. */
const SIZES: readonly (readonly [number, number])[] = args.includes("--many")
  ? [[1800, 1474], [1000, 530], [1000, 530], [1800, 1200], [1000, 530], [1000, 530], [1000, 530]]
  : [[640, 240]];
const marks = SIZES.map(() => randomMark());
/** What the reply's pictures come to by the count that PICTURE_ROOM uses (width times height, over 750). */
const roughCost = SIZES.reduce((sum, [w, h]) => sum + Math.ceil((w * h) / 750), 0);

/** One card: its four letters, large and black on white. A large card has a busy drawing behind them, as a real figure has. */
function card(mark: string, width: number, height: number): Uint8Array {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, width, height);
  if (SIZES.length > 1) {
    for (let i = 0; i < Math.round((width * height) / 4000); i++) {
      ctx.strokeStyle = `hsl(${Math.floor(Math.random() * 360)} 60% 70%)`;
      ctx.lineWidth = 1 + Math.random() * 2;
      ctx.beginPath();
      ctx.moveTo(Math.random() * width, Math.random() * height);
      ctx.lineTo(Math.random() * width, Math.random() * height);
      ctx.stroke();
    }
    ctx.fillStyle = "white";
    ctx.fillRect(width * 0.15, height * 0.3, width * 0.7, height * 0.4);
  }
  ctx.fillStyle = "black";
  ctx.font = `bold ${Math.round(Math.min(width / 6, height / 2))}px Arial`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(mark.split("").join(" "), width / 2, height / 2);
  return canvas.toBuffer("image/png");
}

const cards = SIZES.map(([w, h], i) => card(marks[i] ?? "", w, h));
const read = (letters: string): string => letters.replace(/\s+/g, "").toUpperCase();
const shape = defineShape({
  name: "give_answer",
  description: "Give the four letters on each card.",
  schema: z.object({ letters: z.array(z.string().min(1)).describe("The four letters drawn on each card, with no spaces: one entry for each picture, in the order the pictures were shown. If you were shown no picture, give one entry, NONE.") }),
  extraChecks: (v) =>
    v.letters.length !== marks.length
      ? [`letters: the reply of show_cards holds ${marks.length} picture(s); give one entry for each, in their order`]
      : marks.flatMap((mark, i) => (read(v.letters[i] ?? "") === mark ? [] : [`letters.${i}: those are not the letters on picture ${i + 1}; call show_cards and read them from that picture`])),
});
const tool = defineAppTool({
  name: "show_cards",
  description: "Shows the cards: its reply holds a picture of each one. It takes no input.",
  fields: {},
  givesPictures: true,
  run: async () => ({
    text: marks.length === 1 ? "The card is the picture in this reply." : `After this text you are shown ${marks.length} pictures, one for each card, in the cards' order.`,
    images: cards.map((data) => ({ data, mediaType: "image/png" as const })),
  }),
});

const dir = mkdtempSync(join(tmpdir(), "otto-smoke-picture-"));
const db = openStudyDb({ [STUDY_DIR_ENV]: dir });
const codex = realCodexBackend();
const gemini = realGeminiBackend();
const deps: CallDeps = { db, codex: { ...codex, run: tapped((inv) => codex.run(inv)) }, gemini: { ...gemini, run: tapped((inv) => gemini.run(inv)) } };
let exitCode = 0;
try {
  saveSetting(db, "teacher", model, effort);
  console.log(`${provider}: ${model}, effort ${effort}; the cards' letters are ${marks.join(", ")}`);
  console.log(`the reply holds ${cards.length} picture(s), ${Math.round(cards.reduce((sum, c) => sum + c.byteLength, 0) / 1024)} KB together, about ${roughCost} by the rough count`);
  const started = Date.now();
  const result = await runModelCall(deps, {
    job: "teacher",
    system: "You answer in the shape you are given and nothing else.",
    prompt: "Call the tool show_cards. Its reply holds a picture of each card, and each card has four letters on it. Give the four letters of every card, in the order the pictures are shown.",
    shape,
    tools: [tool],
  });
  if (result.ok) {
    console.log("outcome: ok; the model read", result.value.letters.map(read).join(", "));
  } else {
    exitCode = 1;
    console.log(`outcome: ${result.outcome}\nreason: ${result.reason}`);
    if (result.outage !== undefined) console.log("screen would say:", describeOutage(result.outage));
  }
  console.log("tools used:", JSON.stringify(result.toolUses), `| took ${((Date.now() - started) / 1000).toFixed(1)} s`);
  for (const row of db.prepare("SELECT job, model, effort, provider, outcome, attempts, input_tokens, output_tokens, error FROM model_calls").all()) console.log("logged row:", JSON.stringify(row));
} catch (e) {
  exitCode = 1;
  console.log("failed:", e instanceof Error ? e.message : String(e));
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
process.exit(exitCode);
