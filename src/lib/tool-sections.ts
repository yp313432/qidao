export const TOOL_TABS = [
  { id: "http", label: "HTTP" },
  { id: "mcp", label: "MCP" },
  { id: "skills", label: "Skills" },
  { id: "docs", label: "文档" },
] as const;

export type ToolTab = (typeof TOOL_TABS)[number]["id"];

export function toolSectionForEditor(pathname: string): ToolTab | undefined {
  const name = pathname.replace(/\/$/, "");
  if (name === "/tools/http") return "http";
  if (name === "/tools/mcp") return "mcp";
  if (name === "/tools/docs") return "docs";
}
