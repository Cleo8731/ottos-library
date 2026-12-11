// The environment the model process runs with.

/**
 * This computer's environment without its Claude and Anthropic variables (a Claude Code
 * session that launched the app would otherwise leak its own settings and keys into the
 * calls). Only the config folder is kept, because the user's login lives there.
 */
export function cleanEnv(
  source: Readonly<Record<string, string | undefined>>,
  keep: readonly string[] = ["CLAUDE_CONFIG_DIR"],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined) continue;
    if (/^(CLAUDE|ANTHROPIC)/i.test(name) && !keep.includes(name.toUpperCase())) continue;
    out[name] = value;
  }
  out["CLAUDE_AGENT_SDK_CLIENT_APP"] = "ottos-library/0.1.0";
  return out;
}
