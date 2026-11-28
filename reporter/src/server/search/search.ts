import type { Client } from "@libsql/client";
import type { Settings } from "../settings.ts";
import { builtinBackend, openAiEmbedder } from "./builtin.ts";
import { irisBackend } from "./iris.ts";
import type { Backend } from "./kinds.ts";

// Search: one interface (kinds.ts), two backends (Nastavení → Vyhledávání,
// `search.backend`): the built-in one in our own libSQL database
// (builtin.ts: words by FTS5, meaning by vectors when an embeddings
// endpoint is set) and InterSystems IRIS (iris.ts, embeddings inside
// IRIS). state.ts decides when to index and keeps an indexed flag per
// backend; nothing here knows where the items come from.

/** The backend the settings choose; the built-in one in `client`. */
export function searchBackend(
  settings: Settings["search"],
  client: Client,
): Backend {
  switch (settings.backend) {
    case "builtin":
      return builtinBackend(client, openAiEmbedder(settings));
    case "iris":
      return irisBackend({
        url: settings.irisUrl,
        user: settings.irisUser,
        password: settings.irisPassword,
        timeoutMs: settings.irisTimeoutMs,
      });
  }
}
