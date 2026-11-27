import { type ReactNode, useState } from "react";
import { createPortal } from "react-dom";

import { Icon } from "../shell/icons.tsx";
import { useSession } from "../shell/state.tsx";
import { type Rect, WindowFrame } from "../shell/WindowFrame.tsx";

/** A Chameleon modal window (e.g. "Výběr režimu chemoterapie"): the shell's window frame over a dimmed backdrop; drag it by the title bar, red × closes. */
export function Modal({
  title,
  onClose,
  className = "",
  children,
}: {
  title: string;
  onClose: () => void;
  /** Sizing class (default ~1830×870 like the regimen picker). */
  className?: string;
  children: ReactNode;
}) {
  const [offset, setOffset] = useState<Rect | null>(null);
  // Portal: above every shell window, and not clipped by a floating window's frame.
  return createPortal(
    <div className="modal-backdrop">
      <WindowFrame
        title={title}
        className={`modal ${className}`}
        modal
        rect={offset}
        onRect={setOffset}
        onClose={onClose}
        buttons={
          <>
            <span className="window-icon window-icon--olive">
              <Icon name="chat" size={16} />
            </span>
            <span className="window-icon window-icon--purple">
              <Icon name="gear" size={16} />
            </span>
          </>
        }
      >
        <div className="modal__body">{children}</div>
      </WindowFrame>
    </div>,
    document.body,
  );
}

/** The app's "Varování" message box ("A-ONK2 | STEINER CHAMELEON"): API errors and module crashes, above every other window. Lines split on "\n". */
export function WarningDialog({
  messages,
  onClose,
}: {
  messages: readonly string[];
  onClose: () => void;
}) {
  // Without a session (e.g. the server is down) the title is just the app name.
  const department = useSession()?.department?.code;
  const [offset, setOffset] = useState<Rect | null>(null);
  return createPortal(
    <div className="modal-backdrop warning-backdrop">
      <WindowFrame
        title={
          department === undefined
            ? "STEINER CHAMELEON"
            : `${department} | STEINER CHAMELEON`
        }
        className="warning-dialog"
        modal
        rect={offset}
        onRect={setOffset}
        onClose={onClose}
        buttons={
          <span className="window-icon window-icon--olive">
            <Icon name="chat" size={16} />
          </span>
        }
      >
        <div className="warning-dialog__heading">Varování</div>
        <div className="warning-dialog__body">
          {messages.map((message) => (
            <p key={message}>{message}</p>
          ))}
        </div>
        <button type="button" className="warning-dialog__ok" onClick={onClose}>
          OK
        </button>
      </WindowFrame>
    </div>,
    document.body,
  );
}

/** Zrušit / OK at the bottom of a dialog form; OK submits the form. */
export function DialogButtons({
  onCancel,
  pending = false,
}: {
  onCancel: () => void;
  pending?: boolean;
}) {
  return (
    <div className="dialog-buttons">
      <button
        type="button"
        className="action-button action-button--red"
        onClick={onCancel}
      >
        <Icon name="closeCircle" size={22} />
        <span>Zrušit</span>
      </button>
      <button
        type="submit"
        className="action-button action-button--green"
        disabled={pending}
      >
        <Icon name="check" size={22} />
        <span>OK</span>
      </button>
    </div>
  );
}
