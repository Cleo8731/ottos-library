// Tables in typed work (stage 6 of the answer-input plan): the block Table's window writes and reads back, a table typed by hand, cells
// copied from a spreadsheet and copied back to one, where the window writes in the text box, how the screens and the models get a table.
import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyTable, fromTsv, newTable, readTable, tableForModel, toHtml, toTsv, trimmed, writeTable, type AnswerTable } from "../src/shared/answer-table.ts";
import { holdsTable, learnerPieces, mapTables, tableBlocks } from "../src/shared/markdown-dollars.ts";
import { asTyped } from "../src/core/practice/item-context.ts";
import { tableSpot, tableText } from "../src/renderer/practice/table-source.ts";

/** A block's lines between its fences. */
const inner = (block: string): string[] => block.split("\n").slice(1, -1);

const ledger: AnswerTable = {
  headings: true,
  align: ["left", "right", "right"],
  rows: [
    ["Account", "Debit", "Credit"],
    ["Equipment", "1,200", ""],
    ["Cash", "", "1,200"],
  ],
};

test("a table is written as a block and read back the same, empty cells and a | inside a formula kept in place", () => {
  assert.equal(writeTable(ledger), "```table\n| Account | Debit | Credit |\n| --- | --: | --: |\n| Equipment | 1,200 |  |\n| Cash |  | 1,200 |\n```");
  assert.deepEqual(readTable(inner(writeTable(ledger))), ledger);
  const tricky: AnswerTable = {
    headings: false,
    align: ["center", "left"],
    rows: [
      ["$P(A|B)$", "$\\|x\\|$"],
      ["ends in \\", ""],
    ],
  };
  assert.deepEqual(readTable(inner(writeTable(tricky))), tricky);
});

test("a table typed by hand reads with ragged rows filled out, and its row of dashes sets the headings and alignment", () => {
  assert.deepEqual(readTable(["| a | b |", "|:-:|---:|", "| 1 |", "| 2 | 3 | 4 |"]), {
    headings: true,
    align: ["center", "right", "left"],
    rows: [
      ["a", "b", ""],
      ["1", "", ""],
      ["2", "3", "4"],
    ],
  });
  // No row of dashes: no headings. Rows written without the outer | signs read the same.
  assert.deepEqual(readTable(["x | y", "", "1 | 2"]), { headings: false, align: ["left", "left"], rows: [["x", "y"], ["1", "2"]] });
  // A row of dashes first: no headings, but its alignment.
  assert.deepEqual(readTable(["| --: |", "| 5 |"]), { headings: false, align: ["right"], rows: [["5"]] });
  assert.deepEqual(readTable([]), { headings: false, align: ["left"], rows: [[""]] });
});

test("cells copied from Excel are read with their quoted cells, and copied back the same way", () => {
  assert.deepEqual(fromTsv('Item\tCost\r\n"Tape, ""red"""\t3\r\n"two\nlines"\t\r\n'), [
    ["Item", "Cost"],
    ['Tape, "red"', "3"],
    ["two lines", ""],
  ]);
  assert.deepEqual(fromTsv("a\tb\nc"), [
    ["a", "b"],
    ["c", ""],
  ]);
  assert.equal(toTsv([["a\tb", 'say "hi"'], ["", "x"]]), '"a\tb"\t"say ""hi"""\r\n\tx');
  assert.equal(toHtml([["<b>", "x"], ["1", "&"]], true), "<table><tr><th>&lt;b&gt;</th><th>x</th></tr><tr><td>1</td><td>&amp;</td></tr></table>");
});

test("Table's window edits the table the cursor is in, turns selected rows into a table, or puts a new one on lines of its own", () => {
  const text = `Entries:\n${writeTable(ledger)}\nDone.`;
  const inside = tableSpot(text, text.indexOf("Cash"), text.indexOf("Cash"));
  assert.deepEqual(inside.table, ledger);
  assert.equal(text.slice(inside.start, inside.end), writeTable(ledger));
  assert.equal(inside.before + inside.after, "");

  const pasted = "So:\nName\tAge\nAda\t36\n";
  const chosen = tableSpot(pasted, 4, pasted.length);
  assert.deepEqual(chosen.table, { headings: true, align: ["left", "left"], rows: [["Name", "Age"], ["Ada", "36"]] });
  assert.equal(chosen.start, 4);

  const words = "First line then more";
  const fresh = tableSpot(words, 10, 10);
  assert.equal(fresh.table.rows.length, 3);
  assert.equal(fresh.table.headings, true);
  const put = words.slice(0, fresh.start) + tableText(fresh, ledger) + words.slice(fresh.end);
  assert.equal(put, `First line\n${writeTable(ledger)}\n then more`);
  // A new table's spare rows and columns at the end do not go in; an empty one between filled ones does.
  const partly: AnswerTable = { ...newTable(), rows: [["x", "", ""], ["", "", ""], ["", "", ""]] };
  assert.equal(tableText({ start: 0, end: 0, before: "", after: "", table: partly }, partly), "```table\n| x |\n| --- |\n```");
  assert.deepEqual(trimmed({ headings: false, align: ["left", "left", "left"], rows: [["a", "", "c"], ["", "", ""], ["d", "", ""]] }).rows, [["a", "", "c"], ["", "", ""], ["d", "", ""]]);
  // At the start of an empty line, no line break is added.
  assert.equal(tableSpot("a\n\nb", 2, 2).before + tableSpot("a\n\nb", 2, 2).after, "");
  assert.ok(emptyTable(fresh.table));
});

test("the screens get a table block as a table, and every other fenced block as typed", () => {
  const typed = `Before\n${writeTable(ledger)}\nAfter\n\`\`\`python\nx = 1\n\`\`\``;
  const pieces = learnerPieces(typed);
  assert.deepEqual(pieces[0], { kind: "words", text: "Before\n" });
  assert.deepEqual(pieces[1], { kind: "table", table: ledger });
  assert.ok(pieces.slice(2).every((p) => p.kind === "words"));
  assert.ok(holdsTable(typed));
  assert.ok(!holdsTable("```python\nx\n```"));
  // A table block shown inside another fenced block is that block's text.
  assert.equal(tableBlocks("````md\n```table\n| a |\n```\n````").length, 0);
});

test("a model gets each cell by its row and column, its words in quotation marks and an empty cell said to be empty", () => {
  const typed = `My entry:\n\n${writeTable(ledger)}\n\nBalanced.`;
  const sent = asTyped(typed);
  assert.equal(
    sent,
    [
      "My entry:",
      "",
      '[A table the learner made with the app\'s table tool: 3 columns and 2 rows, under the headings "Account", "Debit", "Credit"; every cell in its place]',
      'Row 1: "Account": "Equipment"; "Debit": "1,200"; "Credit": empty',
      'Row 2: "Account": "Cash"; "Debit": empty; "Credit": "1,200"',
      "[End of the table]",
      "",
      "Balanced.",
    ].join("\n"),
  );
  assert.match(tableForModel({ headings: false, align: ["left"], rows: [["$P(A|B)$"]] }), /1 column and 1 row, without headings.*\nRow 1: column 1: "\$P\(A\|B\)\$"/s);
  // Other fenced blocks are left as typed.
  assert.equal(mapTables("```js\nlet a = 1\n```", () => "X"), "```js\nlet a = 1\n```");
  assert.equal(asTyped("  no tables here\n"), "  no tables here");
});
