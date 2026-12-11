// A stand-in for the Docker program and for the registries' web addresses, so the container tests run
// without Docker and without a network.
import type { CommandRunner, RunOptions, RunResult } from "../../src/core/containers/command-runner.ts";
import type { RegistryNetwork, RegistryReply } from "../../src/core/containers/registry.ts";

export interface RecordedCall {
  program: string;
  args: readonly string[];
  options: RunOptions;
}

export type Reply = Partial<RunResult> | undefined;

const EMPTY: RunResult = { stdout: "", stderr: "", exitCode: 0, timedOut: false, outputCut: false, startError: null, durationMs: 5 };

/** Records each command and answers it from `answer`; an undefined answer is a quiet success. */
export class FakeRunner implements CommandRunner {
  readonly calls: RecordedCall[] = [];
  private readonly answer: (call: RecordedCall) => Reply | Promise<Reply>;

  constructor(answer: (call: RecordedCall) => Reply | Promise<Reply> = () => undefined) {
    this.answer = answer;
  }

  async run(program: string, args: readonly string[], options: RunOptions): Promise<RunResult> {
    const call = { program, args, options };
    this.calls.push(call);
    return { ...EMPTY, ...(await this.answer(call)) };
  }

  /** The docker subcommands run so far, such as ["run", "kill", "rm"]. */
  verbs(): string[] {
    return this.calls.map((c) => c.args[0] ?? "");
  }
}

/** The error a missing program gives. */
export const NOT_FOUND: Partial<RunResult> = { exitCode: null, startError: "ENOENT" };

/** A registry whose web addresses are answered from a table; an address not in it throws, as an unreachable registry does. */
export class FakeNetwork implements RegistryNetwork {
  readonly requested: string[] = [];
  private readonly replies: Record<string, RegistryReply>;

  constructor(replies: Record<string, RegistryReply>) {
    this.replies = replies;
  }

  async getJson(url: string): Promise<RegistryReply> {
    this.requested.push(url);
    const reply = this.replies[url];
    if (reply === undefined) throw new Error("connection refused");
    return reply;
  }
}
