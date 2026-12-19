import { useState, type KeyboardEvent, type ReactNode } from "react";
import cn from "classnames";
import type { LibraryGame } from "@types";
import "./reorderable-game.scss";

interface ReorderableGameProps {
  id: string;
  index: number;
  columns: number;
  /** The games on screen, in order. */
  games: LibraryGame[];
  draggedId: string | null;
  onDrag: (id: string | null) => void;
  onMove: (id: string, targetId: string) => void;
  children: ReactNode;
}

/** Custom order: drag a game onto another, or hold Alt and press an arrow key. */
export function ReorderableGame({
  id,
  index,
  columns,
  games,
  draggedId,
  onDrag,
  onMove,
  children,
}: Readonly<ReorderableGameProps>) {
  const [isOver, setIsOver] = useState(false);
  const isTarget = isOver && draggedId !== null && draggedId !== id;
  const movesDown =
    isTarget && games.findIndex((game) => game.id === draggedId) < index;

  const handleKeyDown = (event: KeyboardEvent) => {
    if (!event.altKey) return;
    const step = {
      ArrowUp: -columns,
      ArrowDown: columns,
      ArrowLeft: -1,
      ArrowRight: 1,
    }[event.key];
    if (!step) return;
    event.preventDefault();
    const target = games[index + step];
    if (!target) return;
    onMove(id, target.id);
    // The game may mount again in another row; keep the keyboard on it.
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(
          `[data-reorder-id="${CSS.escape(id)}"] :is(button, a, [tabindex="0"])`
        )
        ?.focus()
    );
  };

  return (
    // The focusable controls are the game's own buttons inside; this only adds a key to them.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      className={cn("reorderable-game", {
        "reorderable-game--list": columns === 1,
        "reorderable-game--dragging": draggedId === id,
        "reorderable-game--before": isTarget && !movesDown,
        "reorderable-game--after": isTarget && movesDown,
      })}
      data-reorder-id={id}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", id);
        onDrag(id);
      }}
      onDragOver={(event) => {
        if (!draggedId) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        if (!isOver) setIsOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setIsOver(false);
        }
      }}
      onDrop={(event) => {
        event.preventDefault();
        setIsOver(false);
        onDrag(null);
        if (draggedId && draggedId !== id) onMove(draggedId, id);
      }}
      onDragEnd={() => onDrag(null)}
      onKeyDown={handleKeyDown}
    >
      {children}
    </div>
  );
}
