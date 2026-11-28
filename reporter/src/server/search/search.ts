import type { Client } from "@libsql/client";
import type { Settings } from "../settings.ts";
import { builtinBackend, openAiEmbedder } from "./builtin.ts";
import { irisBackend } from "./iris.ts";
import type { Backend, Kind } from "./kinds.ts";

// Search: one interface (kinds.ts), two backends (Nastavení → Vyhledávání,
// `search.backend`): the built-in one in our own libSQL database
// (builtin.ts: words by FTS5, meaning by vectors when an embeddings
// endpoint is set) and InterSystems IRIS (iris.ts, embeddings inside
// IRIS). state.ts decides when to index and keeps an indexed flag per
// backend; nothing here knows where the items come from.

/**
 * The kinds IRIS holds (each a case in iris.ts and a table in
 * iris/setup.sql); others would stay in the built-in backend whatever the
 * setting.
 */
const IRIS_KINDS = new Set<Kind>(["report", "document_chunk"]);

/** The backend that holds `kind` under these settings (built in: `client`). */
export function searchBackend(
  settings: Settings["search"],
  client: Client,
  kind: Kind,
): Backend {
  if (settings.backend === "iris" && IRIS_KINDS.has(kind)) {
    return irisBackend({
      url: settings.irisUrl,
      user: settings.irisUser,
      password: settings.irisPassword,
      timeoutMs: settings.irisTimeoutMs,
    });
  }
  return builtinBackend(client, openAiEmbedder(settings));
}
