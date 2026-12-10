# Chat mode

Plain chats with the model, in one plugin.

| Part | What it adds |
| --- | --- |
| [Chat mode](chat-mode/README.md) | A Chat / Code switcher for conversations with web search but no files, shell or repository. |
| [Model stream retry](llm-stream-retry/README.md) | An answer goes on when the connection to the model drops halfway, instead of the chat stopping. |

## How the bundle is built

One dsh bundle, `@local/chat`, made of the parts above. Each part is a folder with its own
Host half (`index.js`), rows (`cordis.patch.yml`) and README; `package.json` lists every
part's patch in `dsh.bundle.patch` and names each Host half as an export
(`@local/chat/<part>`). dsh loads one client module per bundle, so `client.js` is joined from
the parts' `client.js` by `scripts/build-clients.mjs` (run it after changing a part's
client; a test checks it). The routes (`/api/<part>/...`), row ids and data folders are
those of the parts, so settings and data are kept from when each part was a bundle of its
own (`@local/chat-mode, @local/llm-stream-retry`); a Vertex server replaces those bundles by this one on its own.
