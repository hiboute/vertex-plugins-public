/**
 * @local/projects, Host half of the bundle's own row: nothing. The row is there so that dsh loads the
 * bundle's client half (client.js), which joins the parts' client halves; each part's Host half is a
 * row of its own (<part>/cordis.patch.yml).
 */
export const name = 'vertex-projects';

/** Nothing to set up: the parts are rows of their own. */
export function apply() {}
