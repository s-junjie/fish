const TOKEN = /\{\{([A-Z0-9_]+)\}\}/g;
const FRONTMATTER_VERSION = /^(---\n[\s\S]*?\n\s*version:\s*")[^"]*("[\s\S]*?\n---)/;

export function assertSkillClean(source) {
  const leftover = source.match(TOKEN);
  if (leftover) throw new Error(`SKILL.md still carries ${leftover.join(", ")}`);
  return source;
}

export function stampSkillVersion(source, version) {
  if (!version) throw new Error("SKILL.md cannot be stamped without an app version");
  if (!FRONTMATTER_VERSION.test(source)) {
    throw new Error('SKILL.md frontmatter is missing a quoted metadata.version field');
  }
  return assertSkillClean(source.replace(FRONTMATTER_VERSION, `$1${version}$2`));
}

export function renderSkill(source, values = {}) {
  const rendered = source.replace(TOKEN, (match, key) => {
    if (values[key] === undefined) throw new Error(`SKILL.md placeholder ${match} has no value`);
    return values[key];
  });
  return assertSkillClean(rendered);
}
