import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/** All product text is English: no Cyrillic in the web sources, pages or e2e tests. */
const WEB = path.resolve(import.meta.dirname, "..", "..");
const CYRILLIC = new RegExp("[\\u0400-\\u04FF]");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === "node_modules" ? [] : sourceFiles(full);
    return /\.(tsx?|css|md|json)$/.test(name) ? [full] : [];
  });
}

it("the web sources contain no Cyrillic text", () => {
  const hits = ["src", "app", "e2e"]
    .flatMap((d) => sourceFiles(path.join(WEB, d)))
    .flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .map((line, i) => (CYRILLIC.test(line) ? `${path.relative(WEB, file)}:${i + 1}: ${line.trim()}` : null))
        .filter((hit): hit is string => hit !== null),
    );

  expect(hits).toEqual([]);
});
