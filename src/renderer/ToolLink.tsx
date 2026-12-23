// The name of a tool the user installs themselves (Codex, Antigravity), as a link to its maker's page. It stands where the app says that
// the tool is not installed. It opens in the browser, as every link of the app to a web page does.
import type { ReactElement } from "react";
import { TOOL_LABEL, TOOL_SITE, type ToolProvider } from "../shared/settings.ts";

export function ToolLink({ tool }: { tool: ToolProvider }): ReactElement {
  return (
    <a className="link-button" href={TOOL_SITE[tool]} target="_blank" rel="noreferrer">
      {TOOL_LABEL[tool]}
    </a>
  );
}
