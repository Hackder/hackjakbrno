import "@fontsource/fira-sans/400.css";
import "@fontsource/fira-sans/500.css";
import "./styles.css";

import { QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";

import { queryClient } from "./api.ts";
import { connectFaultStream } from "./faults.tsx";
import { Shell } from "./shell/Shell.tsx";
import { ShellProvider } from "./shell/state.tsx";

connectFaultStream("app");

const root = document.querySelector("#root");
if (root !== null) {
  // No error boundary at the root on purpose: an unhandled render error
  // unmounts the app (white screen), as a real React crash would.
  createRoot(root).render(
    <QueryClientProvider client={queryClient}>
      <ShellProvider>
        <Shell />
      </ShellProvider>
    </QueryClientProvider>,
  );
}
