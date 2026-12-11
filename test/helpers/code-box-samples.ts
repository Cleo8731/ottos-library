// One small code box item in each of the ten languages (PD-26): the user's file (an `add` function that also prints a line, to show that
// the user's own output stays apart), a test program with three tests (e1 and e2 are example tests, h1 is hidden and reads its expected value
// from the data file data.txt), and the data file. These are what a writer's test program looks like in each language, and the Docker tests
// run them in each language's own checking container.
import type { LanguageId } from "../../src/core/containers/languages.ts";

export interface Sample {
  /** The reference solution, as the user's file. */
  solution: string;
  /** A wrong solution: it adds one too many. */
  wrong: string;
  testProgram: string;
}

/** The data file every sample reads. */
export const SAMPLE_DATA = [{ name: "data.txt", content: "30\n" }];
/** What the sample's solutions print when `add` is called. */
export const SAMPLE_OUTPUT = "hello from solution";

export const SAMPLES: Record<LanguageId, Sample> = {
  python: {
    solution: `def add(a, b):\n    print("hello from solution")\n    return a + b\n`,
    wrong: `def add(a, b):\n    print("hello from solution")\n    return a + b + 1\n`,
    testProgram: `import sys
import solution


def report(id, expected, got):
    print("@@OTTO-TEST@@\\t%s\\t%s\\t%s\\t%s" % (id, "pass" if expected == got else "fail", expected, got), flush=True)


scope = sys.argv[1]
report("e1", 3, solution.add(1, 2))
report("e2", 0, solution.add(-1, 1))
if scope == "all":
    report("h1", int(open("data.txt").read()), solution.add(10, 20))
`,
  },
  javascript: {
    solution: `export function add(a: number, b: number): number {\n  console.log("hello from solution");\n  return a + b;\n}\n`,
    wrong: `export function add(a: number, b: number): number {\n  console.log("hello from solution");\n  return a + b + 1;\n}\n`,
    testProgram: `const solution = require("./solution.ts");
const fs = require("node:fs");

function report(id: string, expected: number, got: number): void {
  process.stdout.write(\`@@OTTO-TEST@@\\t\${id}\\t\${expected === got ? "pass" : "fail"}\\t\${expected}\\t\${got}\\n\`);
}

const scope = process.argv[2];
report("e1", 3, solution.add(1, 2));
report("e2", 0, solution.add(-1, 1));
if (scope === "all") report("h1", Number(fs.readFileSync("data.txt", "utf8")), solution.add(10, 20));
`,
  },
  java: {
    solution: `public class Solution {\n    public static int add(int a, int b) {\n        System.out.println("hello from solution");\n        return a + b;\n    }\n}\n`,
    wrong: `public class Solution {\n    public static int add(int a, int b) {\n        System.out.println("hello from solution");\n        return a + b + 1;\n    }\n}\n`,
    testProgram: `import java.nio.file.Files;
import java.nio.file.Path;

public class RunTests {
    static void report(String id, int expected, int got) {
        System.out.println("@@OTTO-TEST@@\\t" + id + "\\t" + (expected == got ? "pass" : "fail") + "\\t" + expected + "\\t" + got);
        System.out.flush();
    }

    public static void main(String[] args) throws Exception {
        report("e1", 3, Solution.add(1, 2));
        report("e2", 0, Solution.add(-1, 1));
        if (args[0].equals("all")) report("h1", Integer.parseInt(Files.readString(Path.of("data.txt")).trim()), Solution.add(10, 20));
    }
}
`,
  },
  c: {
    solution: `#include <stdio.h>\n\nint add(int a, int b) {\n    printf("hello from solution\\n");\n    return a + b;\n}\n`,
    wrong: `#include <stdio.h>\n\nint add(int a, int b) {\n    printf("hello from solution\\n");\n    return a + b + 1;\n}\n`,
    testProgram: `#include "solution.c"
#include <stdlib.h>
#include <string.h>

static void report(const char *id, int expected, int got) {
    printf("@@OTTO-TEST@@\\t%s\\t%s\\t%d\\t%d\\n", id, expected == got ? "pass" : "fail", expected, got);
    fflush(stdout);
}

int main(int argc, char **argv) {
    report("e1", 3, add(1, 2));
    report("e2", 0, add(-1, 1));
    if (argc > 1 && strcmp(argv[1], "all") == 0) {
        FILE *f = fopen("data.txt", "r");
        int want = 0;
        if (f != NULL) { fscanf(f, "%d", &want); fclose(f); }
        report("h1", want, add(10, 20));
    }
    return 0;
}
`,
  },
  cpp: {
    solution: `#include <iostream>\n\nint add(int a, int b) {\n    std::cout << "hello from solution" << std::endl;\n    return a + b;\n}\n`,
    wrong: `#include <iostream>\n\nint add(int a, int b) {\n    std::cout << "hello from solution" << std::endl;\n    return a + b + 1;\n}\n`,
    testProgram: `#include "solution.cpp"
#include <fstream>
#include <string>

static void report(const std::string &id, int expected, int got) {
    std::cout << "@@OTTO-TEST@@\\t" << id << "\\t" << (expected == got ? "pass" : "fail") << "\\t" << expected << "\\t" << got << std::endl;
}

int main(int argc, char **argv) {
    report("e1", 3, add(1, 2));
    report("e2", 0, add(-1, 1));
    if (argc > 1 && std::string(argv[1]) == "all") {
        std::ifstream f("data.txt");
        int want = 0;
        f >> want;
        report("h1", want, add(10, 20));
    }
    return 0;
}
`,
  },
  go: {
    solution: `package main\n\nimport "fmt"\n\nfunc add(a, b int) int {\n\tfmt.Println("hello from solution")\n\treturn a + b\n}\n`,
    wrong: `package main\n\nimport "fmt"\n\nfunc add(a, b int) int {\n\tfmt.Println("hello from solution")\n\treturn a + b + 1\n}\n`,
    testProgram: `package main

import (
	"fmt"
	"os"
	"strconv"
	"strings"
)

func report(id string, expected, got int) {
	status := "fail"
	if expected == got {
		status = "pass"
	}
	fmt.Printf("@@OTTO-TEST@@\\t%s\\t%s\\t%d\\t%d\\n", id, status, expected, got)
}

func main() {
	report("e1", 3, add(1, 2))
	report("e2", 0, add(-1, 1))
	if os.Args[1] == "all" {
		raw, _ := os.ReadFile("data.txt")
		want, _ := strconv.Atoi(strings.TrimSpace(string(raw)))
		report("h1", want, add(10, 20))
	}
}
`,
  },
  rust: {
    solution: `pub fn add(a: i64, b: i64) -> i64 {\n    println!("hello from solution");\n    a + b\n}\n`,
    wrong: `pub fn add(a: i64, b: i64) -> i64 {\n    println!("hello from solution");\n    a + b + 1\n}\n`,
    testProgram: `mod solution;

use std::io::Write;

fn report(id: &str, expected: i64, got: i64) {
    println!("@@OTTO-TEST@@\\t{}\\t{}\\t{}\\t{}", id, if expected == got { "pass" } else { "fail" }, expected, got);
    std::io::stdout().flush().unwrap();
}

fn main() {
    let scope = std::env::args().nth(1).unwrap_or_default();
    report("e1", 3, solution::add(1, 2));
    report("e2", 0, solution::add(-1, 1));
    if scope == "all" {
        let want: i64 = std::fs::read_to_string("data.txt").unwrap().trim().parse().unwrap();
        report("h1", want, solution::add(10, 20));
    }
}
`,
  },
  r: {
    solution: `add <- function(a, b) {\n  cat("hello from solution\\n")\n  a + b\n}\n`,
    wrong: `add <- function(a, b) {\n  cat("hello from solution\\n")\n  a + b + 1\n}\n`,
    testProgram: `source("/work/solution.R")
scope <- commandArgs(trailingOnly = TRUE)[1]

report <- function(id, expected, got) {
  cat(sprintf("@@OTTO-TEST@@\\t%s\\t%s\\t%s\\t%s\\n", id, if (expected == got) "pass" else "fail", expected, got))
  flush(stdout())
}

report("e1", 3, add(1, 2))
report("e2", 0, add(-1, 1))
if (scope == "all") report("h1", as.numeric(readLines("data.txt")[1]), add(10, 20))
`,
  },
  ruby: {
    solution: `def add(a, b)\n  puts "hello from solution"\n  a + b\nend\n`,
    wrong: `def add(a, b)\n  puts "hello from solution"\n  a + b + 1\nend\n`,
    testProgram: `require_relative "solution"
$stdout.sync = true

def report(id, expected, got)
  puts "@@OTTO-TEST@@\\t#{id}\\t#{expected == got ? "pass" : "fail"}\\t#{expected}\\t#{got}"
end

scope = ARGV[0]
report("e1", 3, add(1, 2))
report("e2", 0, add(-1, 1))
report("h1", File.read("data.txt").strip.to_i, add(10, 20)) if scope == "all"
`,
  },
  bash: {
    solution: `add() {\n  echo "hello from solution"\n  RESULT=$(( $1 + $2 ))\n}\n`,
    wrong: `add() {\n  echo "hello from solution"\n  RESULT=$(( $1 + $2 + 1 ))\n}\n`,
    testProgram: `source /work/solution.sh

report() {
  if [ "$2" = "$3" ]; then status=pass; else status=fail; fi
  printf '@@OTTO-TEST@@\\t%s\\t%s\\t%s\\t%s\\n' "$1" "$status" "$2" "$3"
}

add 1 2; report e1 3 "$RESULT"
add -1 1; report e2 0 "$RESULT"
if [ "$1" = "all" ]; then
  add 10 20; report h1 "$(cat data.txt)" "$RESULT"
fi
`,
  },
};
