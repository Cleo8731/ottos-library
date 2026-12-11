// A problem copied word for word from a PDF is plain text: its line breaks are the page's, and its signs (a dollar sign, an asterisk, an
// underscore) are only signs. Shown through the lesson's Markdown they would turn into maths and emphasis ("costs $50 plus $2 a unit"
// would become a formula). This makes such a text safe for Markdown: every sign Markdown reads is escaped, and each line break stays.
const SIGNS = /([\\`*_{}[\]<>#$|~])/g;

export function plainMarkdown(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(SIGNS, (sign) => `\\${sign}`)
    .replace(/\n/g, "  \n");
}
