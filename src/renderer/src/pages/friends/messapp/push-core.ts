/** The page a tapped push opens. A group is its own chat; a DM opens by its sender. */
export const pushPath = (data: Record<string, string>) => {
  const chat = data.is_group === "true" ? data.dm_room_id : data.sender_id;
  return data.type === "dm_message" && chat
    ? `/friends?chat=${encodeURIComponent(chat)}`
    : "/friends";
};
