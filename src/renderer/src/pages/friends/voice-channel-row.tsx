import { useTranslation } from "react-i18next";
import { MicOff, Volume2 } from "lucide-react";

import { channelCallTopic } from "./messapp/call-core";
import { useCallPeers } from "./messapp/call-ring";
import { joinCall, useCall } from "./messapp/call-session";
import { shownName } from "./messapp/profile-merge";
import {
  isPrivate,
  type ChatServer,
  type ServerChannel,
} from "./messapp/servers-core";
import { usePeople } from "./messapp/use-people";
import { PersonAvatar } from "./person-avatar";
import { PrivateMark } from "./server-access";

/** A voice channel with who is in it; pressing it joins. */
export function VoiceChannelRow({
  userId,
  server,
  channel,
}: Readonly<{ userId: string; server: ChatServer; channel: ServerChannel }>) {
  const { t } = useTranslation("messapp");
  const topic = channelCallTopic(channel.id);
  const joined = useCall()?.place.topic === topic;
  const peers = useCallPeers(topic) ?? [];
  const people = usePeople(peers.map((peer) => peer.profileId));

  return (
    <li className="friends__row friends__row--voice">
      <button
        type="button"
        className={`friends__select ${joined ? "friends__select--active" : ""}`}
        aria-current={joined ? "true" : undefined}
        aria-label={t("join_voice", { name: channel.name })}
        onClick={() =>
          void joinCall(
            {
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
            userId,
            false
          )
        }
      >
        {isPrivate(channel.access ?? channel.category.access) ? (
          <PrivateMark />
        ) : (
          <Volume2 size={16} aria-hidden="true" />
        )}
        <span className="friends__channel-name">{channel.name}</span>
      </button>
      {peers.length > 0 && (
        <ul className="friends__voices">
          {peers.map((peer) => {
            const profile = people.get(peer.profileId);
            return (
              <li key={peer.id}>
                {profile && <PersonAvatar profile={profile} small />}
                <span className="friends__channel-name">
                  {profile ? shownName(profile) : "…"}
                </span>
                {peer.muted && (
                  <MicOff
                    size={14}
                    role="img"
                    aria-label={t("call_is_muted")}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}
