import { ActionButton, ActionPanel } from "./ActionPanel.tsx";

/** Body of a screen that is not built yet: empty work area + the basic action panel. */
export function Placeholder({ title }: { title: string }) {
  return (
    <div className="placeholder">
      <div className="placeholder__area">
        <p>Modul „{title}“ se připravuje.</p>
      </div>
      <ActionPanel caption={title}>
        <ActionButton
          id="aktualizovat"
          label="Aktualizovat"
          icon="refresh"
          tone="mint"
        />
        <div className="action-bottom">
          <ActionButton
            id="napoveda"
            fkey="F1"
            label="Nápověda"
            icon="help"
            tone="olive"
          />
        </div>
      </ActionPanel>
    </div>
  );
}
