import { useTranslation } from "react-i18next";
import { Phone, Video } from "lucide-react";

import { useCallPeers } from "./messapp/call-ring";
import { joinCall, useCall, type CallPlace } from "./messapp/call-session";

/** Starts a call in this chat, or joins the one that is on. */
export function CallButtons({
  userId,
  place,
}: Readonly<{ userId: string; place: CallPlace }>) {
  const { t } = useTranslation("messapp");
  const call = useCall();
  const others = useCallPeers(place.topic)?.filter(
    (peer) => peer.profileId !== userId
  );
  // The call has its own window with its own controls.
  if (call?.place.topic === place.topic) return null;
  if (others?.length) {
    return (
      <button
        type="button"
        className="friends__join-call"
        onClick={() => void joinCall(place, userId, false, true)}
      >
        <Phone size={16} />
        {t("call_join")}
      </button>
    );
  }
  return (
    <>
      <button
        type="button"
        className="friends__menu"
        aria-label={t("call_start")}
        title={t("call_start")}
        onClick={() => void joinCall(place, userId, false)}
      >
        <Phone size={18} />
      </button>
      <button
        type="button"
        className="friends__menu"
        aria-label={t("call_start_video")}
        title={t("call_start_video")}
        onClick={() => void joinCall(place, userId, true)}
      >
        <Video size={18} />
      </button>
    </>
  );
}
