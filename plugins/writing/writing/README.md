# writing: writing help for the Vertex keyboard

The server half of the Vertex keyboard on iPhone and iPad: the keyboard sends the text of the
field you are typing in, this plugin asks one of your models, and the keyboard shows the new
version with the changes marked, for you to use or dismiss.

Actions:

- `fix`: spelling, grammar and punctuation only
- `improve`: clarity and punctuation, as little change as it takes
- `rephrase`: the same thing in other sentences
- `tone`: `formal`, `friendly`, `confident`, `concise`, `persuasive`, `empathetic`, `casual`, `longer`
- `fluent`: fluent, natural English (other languages are written in English)
- `translate`: into the `language` given
- `ask`: what `instruction` says, with the text or from nothing (a reply, a note...)

Each request is one call to the model, outside any chat: nothing is written to a session, and
nothing is kept.

## API

```
GET  /api/writing/models  -> {default: {provider, model} | null, models: [{provider, providerName, id, name}]}
POST /api/writing/run     <- {action, text, tone?, language?, instruction?, provider?, model?}
                          -> {text, note, provider, model}
```

Without `provider` and `model`, the plugin's own `provider`/`model` config is used, else the
person's default model. Errors are `{error}` with a sentence the keyboard shows as it is.

## Config

All optional, in the bundle's entry of the profile:

- `provider`, `model`: the model used when a request names none
- `maxInputChars`: the longest text taken at once (default 8000)
- `timeoutMs`: how long one answer may take (default 60000)

Wiring: the `writing` plugin of hiboute/vertex-plugins-public; a person installs it from the
Vertex plugins index (Discover), which puts it in their web profile's `node_modules/@local/` and
lists it in `dsh.profile.bundles`.
