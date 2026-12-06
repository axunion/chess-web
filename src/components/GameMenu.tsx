import { DropdownMenu } from "@kobalte/core/dropdown-menu";
import {
  Clipboard,
  EllipsisVertical,
  Flag,
  FlipVertical2,
  Handshake,
  History,
  Home,
  Undo2,
} from "lucide-solid";
import { createSignal, onCleanup, Show } from "solid-js";
import type { GameState } from "../game/types";
import { canOfferDraw, canUndo } from "../store/gameStore";
import { AlertDialogShell } from "./AlertDialogShell";
import chrome from "./dialogChrome.module.css";
import styles from "./GameMenu.module.css";
import { MoveHistoryDialog } from "./MoveHistoryDialog";

interface GameMenuProps {
  state: GameState;
  onQuit: () => void;
  onResign: () => void;
  onFlip: () => void;
  onUndo: () => void;
  onOfferDraw: () => void;
  getPgn: () => string;
}

type ConfirmAction = "resign" | "quit";

/** How long the "Copied" feedback stays visible after Copy PGN is selected. */
const COPIED_FEEDBACK_MS = 1500;

/** GameContainer.module.css's wide-layout query, where the sidebar already
    shows the move history — keep in sync with it. */
const WIDE_LAYOUT_QUERY =
  "(min-width: 64rem), (orientation: landscape) and (max-height: 32rem)";

/** Overflow menu for in-game actions, at the end of the game screen's header row. */
export function GameMenu(props: GameMenuProps) {
  const [confirmAction, setConfirmAction] = createSignal<ConfirmAction | null>(
    null,
  );
  const [historyOpen, setHistoryOpen] = createSignal(false);
  const [copied, setCopied] = createSignal(false);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(copiedTimer));

  const isPlaying = () => props.state.status.kind === "playing";

  const wideQuery = window.matchMedia(WIDE_LAYOUT_QUERY);
  const [isWide, setIsWide] = createSignal(wideQuery.matches);
  const onWideChange = (e: MediaQueryListEvent) => setIsWide(e.matches);
  wideQuery.addEventListener("change", onWideChange);
  onCleanup(() => wideQuery.removeEventListener("change", onWideChange));

  function handleConfirm(action: ConfirmAction): void {
    setConfirmAction(null);
    if (action === "resign") props.onResign();
    else props.onQuit();
  }

  function copyPgn(): void {
    navigator.clipboard.writeText(props.getPgn()).then(
      () => {
        setCopied(true);
        clearTimeout(copiedTimer);
        copiedTimer = setTimeout(() => setCopied(false), COPIED_FEEDBACK_MS);
      },
      (err: unknown) => {
        console.warn("GameMenu: failed to copy PGN to clipboard", err);
      },
    );
  }

  return (
    <>
      <div class={styles.menuWrapper}>
        <DropdownMenu placement="bottom-end">
          <DropdownMenu.Trigger
            class={styles.menuButton}
            aria-label="Game menu"
          >
            <EllipsisVertical size={20} />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content class={styles.menuContent}>
              <Show when={!isWide()}>
                <DropdownMenu.Item
                  class={styles.menuItem}
                  onSelect={() => setHistoryOpen(true)}
                >
                  <History size={16} />
                  Move History
                </DropdownMenu.Item>
              </Show>
              <DropdownMenu.Item class={styles.menuItem} onSelect={copyPgn}>
                <Clipboard size={16} />
                Copy PGN
              </DropdownMenu.Item>
              <DropdownMenu.Item
                class={styles.menuItem}
                onSelect={props.onFlip}
              >
                <FlipVertical2 size={16} />
                Flip Board
              </DropdownMenu.Item>
              <DropdownMenu.Separator class={styles.menuSeparator} />
              <DropdownMenu.Item
                class={styles.menuItem}
                disabled={!canUndo(props.state)}
                onSelect={props.onUndo}
              >
                <Undo2 size={16} />
                Undo
              </DropdownMenu.Item>
              <Show when={canOfferDraw(props.state)}>
                <DropdownMenu.Item
                  class={styles.menuItem}
                  onSelect={props.onOfferDraw}
                >
                  <Handshake size={16} />
                  Offer Draw
                </DropdownMenu.Item>
              </Show>
              <Show when={isPlaying()}>
                <DropdownMenu.Item
                  class={`${styles.menuItem} ${styles.menuItemDanger}`}
                  onSelect={() => setConfirmAction("resign")}
                >
                  <Flag size={16} />
                  Resign
                </DropdownMenu.Item>
              </Show>
              <DropdownMenu.Item
                class={styles.menuItem}
                onSelect={() => setConfirmAction("quit")}
              >
                <Home size={16} />
                Return to Title
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu>
        <Show when={copied()}>
          <span class={styles.copiedBubble} role="status">
            Copied
          </span>
        </Show>
      </div>

      <AlertDialogShell
        open={confirmAction() === "resign"}
        onOpenChange={(open) => !open && setConfirmAction(null)}
        title="Resign the game?"
        description="This ends the game immediately. This cannot be undone."
        cancelLabel="Cancel"
        cancelClass={`${styles.cancelButton} ${chrome.outlineButton}`}
        confirmLabel="Resign"
        confirmIcon={<Flag size={16} />}
        confirmClass={styles.confirmResignButton}
        onConfirm={() => handleConfirm("resign")}
      />

      <AlertDialogShell
        open={confirmAction() === "quit"}
        onOpenChange={(open) => !open && setConfirmAction(null)}
        title="Return to the title screen?"
        description="The current game will be discarded."
        cancelLabel="Cancel"
        cancelClass={`${styles.cancelButton} ${chrome.outlineButton}`}
        confirmLabel="Return to Title"
        confirmIcon={<Home size={16} />}
        confirmClass={`${styles.confirmQuitButton} ${chrome.accentButton}`}
        onConfirm={() => handleConfirm("quit")}
      />

      <MoveHistoryDialog
        open={historyOpen()}
        onOpenChange={setHistoryOpen}
        history={props.state.history}
      />
    </>
  );
}
