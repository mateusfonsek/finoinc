import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "../..");
const REPO = /^https:\/\/github\.com\/mateusfonsek\/finoinc\/blob\/main\//i;

const tracked = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: ROOT, encoding: "utf-8" })
  .split("\n")
  .filter((file) => file && existsSync(join(ROOT, file)));
const documents = tracked.filter((file) => file.endsWith(".md"));
const pages = tracked.filter((file) => /^\.github\/.+\.yml$|^site\/(src\/.+|build\.mjs)$|^src\/.+\.(svelte|ts)$/.test(file) && !/\.test\./.test(file));

const read = (file: string) => readFileSync(join(ROOT, file), "utf-8");

/** What is inside a code block or a comment is not a link. */
const prose = (markdown: string) => markdown.replace(/^( *)(```|~~~)[\s\S]*?^\1\2/gm, "").replace(/<!--[\s\S]*?-->/g, "");

/** The anchors GitHub gives a document's headings. */
function anchors(markdown: string): Set<string> {
  const seen = new Map<string, number>();
  return new Set(
    [...prose(markdown).matchAll(/^#{1,6} +(.+)$/gm)].map(([, heading]) => {
      const text = heading.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
      const slug = text.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "").replace(/\s/g, "-");
      const times = seen.get(slug) ?? 0;
      seen.set(slug, times + 1);
      return times ? `${slug}-${times}` : slug;
    }),
  );
}

/** Why `path#anchor` leads nowhere, or `null` when it is fine. */
function broken(path: string, anchor: string | undefined): string | null {
  if (!existsSync(join(ROOT, path))) return `${path} does not exist`;
  if (anchor && path.endsWith(".md") && !anchors(read(path)).has(decodeURIComponent(anchor))) return `${path} has no #${anchor}`;
  return null;
}

function check(file: string, urls: string[]): string[] {
  return urls.flatMap((url) => {
    const here = REPO.test(url);
    if (!here && /^(?:[a-z]+:|\/\/)/i.test(url)) return [];
    const [path, anchor] = url.replace(REPO, "").split("#");
    const target = here ? path : path ? relative(ROOT, resolve(ROOT, dirname(file), path)) : file;
    return broken(target, anchor) ?? [];
  });
}

describe("links between the project's own files", () => {
  it.each(documents)("%s leads somewhere", (file) => {
    const text = prose(read(file)).replace(/`[^`\n]*`/g, "");
    const urls = [...text.matchAll(/\]\(<?([^)\s>]+)>?\)|\s(?:href|src)="([^"]+)"/g)].map((m) => m[1] ?? m[2]);
    expect(check(file, urls)).toEqual([]);
  });

  // The issue forms, the site and the app name documents by their full address.
  it.each(pages)("%s names only documents that exist", (file) => {
    const text = read(file).replaceAll("${DOCS}", "https://github.com/MateusFonseK/finoinc/blob/main/");
    const urls = [...text.matchAll(/https:\/\/github\.com\/[^\s"')<>`{}]+/g)].map(([url]) => url).filter((url) => REPO.test(url));
    expect(check(file, urls)).toEqual([]);
  });
});
