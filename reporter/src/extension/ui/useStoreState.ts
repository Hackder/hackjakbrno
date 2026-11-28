import { useEffect, useState } from "preact/hooks";

import { getState, type State, subscribe } from "../core/store.ts";

/** The store's state; re-renders on every change. */
export function useStoreState(): State {
  const [state, setState] = useState(getState());
  useEffect(() => subscribe(() => setState(getState())), []);
  return state;
}
