const EVENT = "chat-rooms-synced";

/** Tells an open chat that a sync outside it took new messages for these rooms. */
export const announceRooms = (rooms: string[]) =>
  window.dispatchEvent(new CustomEvent(EVENT, { detail: rooms }));

/** Calls back with rooms that any sync outside the open chat brought messages into. */
export const onRoomsSynced = (callback: (rooms: string[]) => void) => {
  const listener = (event: Event) =>
    callback((event as CustomEvent<string[]>).detail);
  window.addEventListener(EVENT, listener);
  const unsubscribe = window.electron.onChatRoomsChanged(callback);
  return () => {
    window.removeEventListener(EVENT, listener);
    unsubscribe();
  };
};
