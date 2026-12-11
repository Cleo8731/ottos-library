// A fake program for the tests of Windows' installer and Claude Code's sign-in: it prints and ends when the test says, and records what
// it was started with, what was written to it and whether it was stopped.
import type { ProcessExit, ProcessHandle, ProcessStarter, StartOptions } from "../../src/core/process.ts";

export interface FakeProcess extends ProcessHandle {
  command: string;
  args: readonly string[];
  options: StartOptions;
  written: string[];
  stopped: boolean;
  /** Prints text as the program's output. */
  print(text: string): void;
  /** Ends the program. */
  end(exit: ProcessExit): void;
}

/** A starter that makes one fake program for each start; `started` lists them. `onStart` may script the program as it starts (it prints and ends later, from the test). */
export function fakeStarter(onStart?: (p: FakeProcess) => void): { start: ProcessStarter; started: FakeProcess[] } {
  const started: FakeProcess[] = [];
  const start: ProcessStarter = (command, args, options) => {
    const listeners: ((text: string) => void)[] = [];
    let end: (exit: ProcessExit) => void = () => undefined;
    const exited = new Promise<ProcessExit>((resolve) => {
      end = resolve;
    });
    const p: FakeProcess = {
      command,
      args,
      options,
      written: [],
      stopped: false,
      onOutput: (l) => void listeners.push(l),
      write: (text) => void p.written.push(text),
      kill: () => {
        p.stopped = true;
        end({ code: null });
      },
      exited,
      print: (text) => {
        for (const l of listeners) l(text);
      },
      end: (exit) => end(exit),
    };
    started.push(p);
    onStart?.(p);
    return p;
  };
  return { start, started };
}

/** Lets pending promise work finish (the code after an `await` in the service under test). */
export const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));
