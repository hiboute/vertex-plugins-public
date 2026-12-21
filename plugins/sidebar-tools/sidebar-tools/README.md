# sidebar-tools: the right sidebar's tools as icons in the session header

A dsh plugin that puts one icon button per right-sidebar tool in
the session header (`conversation.session.header.utilities`), like the icons
at the top of a Claude app thread.

- The row is the sidebar's Start page as icons: every guide entry a tab type
  registered through `ctx.sidebarRightTabs` (Workspace files, New terminal,
  Steel browser for admins, Session Log, ...), in the same order, with the
  same glyph and the entry's title as tooltip. It follows the registry, so a
  tool another plugin adds or drops appears or goes away with it.
- Click a tool: the sidebar opens on it. A tab already open for that tool in
  the session is reused, so the terminal icon does not start a new terminal
  each time.
- Click the tool the sidebar is showing: the sidebar closes.
- The tool on screen is highlighted.
- On a phone (700 px or less) the row is left out so the chat's title has room;
  the sidebar's own button opens its Start page, which lists the same tools.

The sidebar's own toggle and its Start page are unchanged.

Client only; the Host half does nothing. Wiring: the `sidebar-tools` plugin of
hiboute/vertex-plugins-public; a person installs it from the Vertex plugins index (Discover), which puts it in their web profile's `node_modules/@local/` and lists it in `dsh.profile.bundles`; `cordis.patch.yml`
inserts the plugin row.
