# Skills

Adds a **Skills** tab to dsh's own Plugins page, next to Installed and
Connectors. It manages the skills dsh loads from `$DSH_HOME/skills`
(`<name>/SKILL.md` folders), with no change to dsh itself.

## What it does

- **Your skills**: search, on/off filter, a menu per skill (Try in chat,
  Rename, Duplicate, Download, Upload new version, Turn off, Delete).
- **A skill's page**: Overview (description, developer, source, who can
  invoke it, categories, version) and Files (tree, viewer, edit and save,
  earlier versions, restore, download as a zip).
- **Create** a skill from a name and a description, or **upload** a `.md`,
  `.zip` or `.skill` file. Plugins > Add plugin also lists Create skill,
  Upload skill and Add skills marketplace.
- **Marketplace**: every `SKILL.md` of any GitHub repo the person adds, plus
  a curated `marketplace/skills.json` when a repo has one. Install copies the
  skill's folder; a later change of that folder upstream shows as an update.
  The Vertex marketplace is built in: `marketplace/skills.json` of the public
  repository hiboute/vertex-plugins-public, ref `market`.

dsh watches `$DSH_HOME/skills`, so a change applies to the next message
without a restart. A turned-off skill moves to
`$DSH_HOME/vertex-skills/disabled/`; earlier versions (20 per skill) live in
`$DSH_HOME/vertex-skills/versions/`.

## Marketplaces

The list is shared with the MCP connectors plugin (hiboute/vertex-plugins-public):
`$DSH_HOME/vertex-marketplaces.json`
(`{ "version": 1, "marketplaces": [{ "url", "ref", "name", "addedAt" }] }`).
Repos are read through the GitHub API with the person's own token
(`GITHUB_TOKEN`, `GH_TOKEN`, or the git workspace sign-in in
`$DSH_HOME/git-workspace/github.json`), else without one (public repos only).

A curated `marketplace/skills.json`:

```json
{
  "version": 1,
  "groups": [{ "id": "popular", "title": "Popular", "items": ["skill-creator"] }],
  "items": [
    {
      "id": "skill-creator",
      "title": "Skill creator",
      "description": "Create and improve skills.",
      "publisher": "Example",
      "repo": "https://github.com/example/skills",
      "ref": "main",
      "path": "skills/skill-creator"
    }
  ]
}
```

`repo` and `ref` are optional and default to the marketplace's own repo.

## HTTP routes

All under `/api/vertex-skills/` (signed-in person only): `list`, `skill`,
`versions`, `file`, `download`, `market`, `marketplaces` (GET); `file`,
`create`, `upload`, `rename`, `duplicate`, `enabled`, `delete`, `restore`,
`marketplaces`, `marketplaces/remove`, `install` (POST). The native apps can
use the same routes.
