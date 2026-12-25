import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Phone, PhoneOff, Video, Volume2 } from "lucide-react";
import cn from "classnames";

import { logger } from "@renderer/logger";

import { channelCallTopic } from "../friends/messapp/call-core";
import { useCallPeers } from "../friends/messapp/call-ring";
import type { CallView } from "../friends/messapp/call-view-core";
import type { CallPlace } from "../friends/messapp/call-session";
import { shownName } from "../friends/messapp/profile-merge";
import { fetchServerList } from "../friends/messapp/servers";
import type {
  ChatServer,
  ServerChannel,
} from "../friends/messapp/servers-core";
import { currentUserId } from "../friends/messapp/use-messapp";
import { usePeople } from "../friends/messapp/use-people";
import { PersonAvatar } from "../friends/person-avatar";
import { CallLength, CallPeople } from "./call-people";
import { OverlayWindow, type WindowFrame } from "./overlay-window";
import { sendCallCommand, useHud } from "./use-hud";

function ActiveCall({
  call,
}: Readonly<{ call: NonNullable<CallView["active"]> }>) {
  const { t } = useTranslation("messapp");
  return (
    <section aria-label={t("call_with", { title: call.title })}>
      <div className="overlay__subtitle">
        <h3>{call.title}</h3>
        <CallLength call={call} />
      </div>
      <div className="overlay__list">
        <CallPeople call={call} />
      </div>
    </section>
  );
}

/** A call that rings, whatever is open. */
export function RingingCall({
  ring,
}: Readonly<{ ring: NonNullable<CallView["ring"]> }>) {
  const { t } = useTranslation("messapp");
  const answer = (video: boolean) =>
    sendCallCommand({ type: "answer", ring: ring.id, video });
  return (
    <section className="overlay__panel">
      <div className="overlay__chat-header">
        <PersonAvatar profile={ring.profile} />
        <span className="overlay__chat-text">
          <strong className="overlay__name">{ring.caller}</strong>
          <span className="overlay__preview">
            {t(ring.video ? "calls_you_video" : "calls_you")}
          </span>
          {ring.group && <span className="overlay__preview">{ring.group}</span>}
        </span>
      </div>
      <div className="overlay__controls">
        <button
          type="button"
          className="overlay__choice"
          onClick={() => sendCallCommand({ type: "decline", ring: ring.id })}
        >
          <PhoneOff size={16} />
          {t("call_decline")}
        </button>
        <button
          type="button"
          className={cn("overlay__choice", {
            "overlay__choice--answer": !ring.video,
          })}
          onClick={() => answer(false)}
        >
          <Phone size={16} />
          {t(ring.video ? "call_answer_voice" : "call_answer")}
        </button>
        {ring.video && (
          <button
            type="button"
            className="overlay__choice overlay__choice--answer"
            onClick={() => answer(true)}
          >
            <Video size={16} />
            {t("call_answer")}
          </button>
        )}
      </div>
    </section>
  );
}

const MAX_FACES = 3;

/** A voice channel with who is in it; pressing it joins. */
function VoiceChannel({
  server,
  channel,
  joined,
}: Readonly<{ server: ChatServer; channel: ServerChannel; joined: boolean }>) {
  const { t } = useTranslation("messapp");
  const topic = channelCallTopic(channel.id);
  const peers = useCallPeers(topic) ?? [];
  const people = usePeople(peers.map((peer) => peer.profileId));
  const inside = peers.flatMap((peer) => people.get(peer.profileId) ?? []);
  return (
    <li>
      <button
        type="button"
        className="overlay__chat"
        aria-current={joined ? "true" : undefined}
        aria-label={t("join_voice", { name: channel.name })}
        disabled={joined}
        onClick={() =>
          sendCallCommand({
            type: "join",
            place: {
              kind: "channel",
              id: channel.id,
              topic,
              title: channel.name,
              profile: {
                id: server.id,
                username: server.name,
                unique_tag: null,
                public_key: null,
                avatar_url: server.iconUrl,
              },
              ring: [],
            },
            video: false,
            answering: false,
          })
        }
      >
        <Volume2 size={18} aria-hidden="true" />
        <span className="overlay__chat-text">
          <span className="overlay__name">{channel.name}</span>
          <span className="overlay__preview">
            {inside.length > 0
              ? inside.map((person) => shownName(person)).join(", ")
              : server.name}
          </span>
        </span>
        <span className="overlay__faces" aria-hidden="true">
          {inside.slice(0, MAX_FACES).map((person) => (
            <PersonAvatar key={person.id} profile={person} small />
          ))}
        </span>
      </button>
    </li>
  );
}

/** My servers' voice channels, loaded once: the overlay is open only for a moment. */
const useVoiceChannels = () => {
  const [rows, setRows] = useState<
    { server: ChatServer; channel: ServerChannel }[] | null
  >(null);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const userId = await currentUserId();
      if (!userId) {
        if (!cancelled) setRows([]);
        return;
      }
      const { servers, channels } = await fetchServerList(userId);
      if (cancelled) return;
      setRows(
        servers.flatMap((server) =>
          channels
            .filter(
              ({ type, serverId }) => type === "voice" && serverId === server.id
            )
            .map((channel) => ({ server, channel }))
        )
      );
    };
    load().catch((err) => logger.error("Failed to load voice channels", err));
    return () => {
      cancelled = true;
    };
  }, []);
  return rows;
};

function VoiceChannels({ call }: Readonly<{ call: CallView | null }>) {
  const { t } = useTranslation("overlay");
  const channels = useVoiceChannels();
  if (!channels || (channels.length === 0 && call?.active)) return null;
  return (
    <section>
      <div className="overlay__subtitle">
        <h3>{t("voice_channels")}</h3>
      </div>
      {channels.length === 0 && (
        <p className="overlay__muted">{t("voice_channels_empty")}</p>
      )}
      <ul className="overlay__list">
        {channels.map(({ server, channel }) => (
          <VoiceChannel
            key={channel.id}
            server={server}
            channel={channel}
            joined={call?.active?.topic === channelCallTopic(channel.id)}
          />
        ))}
      </ul>
    </section>
  );
}

/** The call I am in and the voice channels I can join. */
export function OverlayVoice({
  frame,
  call,
}: Readonly<{ frame: WindowFrame; call: CallView | null }>) {
  const { t } = useTranslation("overlay");
  return (
    <OverlayWindow frame={frame}>
      <h2 className="overlay__title">{t("panel_voice")}</h2>
      <div className="overlay__sections">
        {call?.active && <ActiveCall call={call.active} />}
        <VoiceChannels call={call} />
      </div>
    </OverlayWindow>
  );
}

/** Calls this chat, or joins the call going on in it. */
export function OverlayCallButton({
  place,
  userId,
}: Readonly<{ place: CallPlace; userId: string }>) {
  const { t } = useTranslation("messapp");
  const { call } = useHud();
  const answering = Boolean(
    useCallPeers(place.topic)?.some((peer) => peer.profileId !== userId)
  );
  // The dock has this call's controls.
  if (call?.active?.topic === place.topic) return null;
  const label = t(answering ? "call_join" : "call_start");
  return (
    <button
      type="button"
      className="overlay__icon-button overlay__call"
      onClick={() =>
        sendCallCommand({ type: "join", place, video: false, answering })
      }
      aria-label={label}
      title={label}
    >
      <Phone size={18} />
    </button>
  );
}
