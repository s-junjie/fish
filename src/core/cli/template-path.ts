import fs from "node:fs";
import path from "node:path";

export function resolveTemplatePath(templateFile: string, script: string | undefined = process.argv[1]): string | null {
  if (fs.existsSync(templateFile)) return path.resolve(templateFile);
  const roots = [process.cwd(), ...(script ? [path.dirname(script), path.dirname(path.dirname(script))] : [])];
  const wanted = path.basename(templateFile);
  const relatives = [
    templateFile,
    path.join("templates", wanted),
    path.join("templates", "blank.fish.html"),
    wanted,
    "blank.fish.html"
  ];
  for (const root of roots) {
    for (const rel of relatives) {
      const candidate = path.resolve(root, rel);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}
