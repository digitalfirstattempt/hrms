/** The options typed in the field dialog: one per line, blanks dropped. */
export function optionsFromText(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}
