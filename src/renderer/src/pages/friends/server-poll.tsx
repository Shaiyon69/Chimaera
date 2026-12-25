import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckIcon } from "@primer/octicons-react";

import { CheckboxField, TextField } from "@renderer/components";
import {
  MAX_POLL_OPTIONS,
  cleanPollOptions,
  tallyPoll,
  type ChannelPoll,
} from "./messapp/servers-core";
import { EditForm } from "./server-edit-modals";

interface PollCardProps {
  poll: ChannelPoll;
  userId: string;
  sender: string;
  onVote: (index: number) => void;
}

/** A poll in the messages. Pressing an option votes; pressing it again takes the vote back. */
export function PollCard({
  poll,
  userId,
  sender,
  onVote,
}: Readonly<PollCardProps>) {
  const { t } = useTranslation("messapp");
  const { counts, voters, mine } = tallyPoll(poll, userId);

  return (
    <div className="friends__poll" role="group" aria-label={poll.question}>
      <span className="friends__sr-only">{`${sender}: `}</span>
      <p className="friends__poll-question">{poll.question}</p>
      {poll.options.map((option, index) => (
        <button
          key={option}
          type="button"
          className="friends__poll-option"
          aria-pressed={mine.includes(index)}
          aria-label={t("poll_option_votes", { option, count: counts[index] })}
          style={
            {
              "--share": `${voters ? (counts[index] / voters) * 100 : 0}%`,
            } as React.CSSProperties
          }
          onClick={() => onVote(index)}
        >
          <span className="friends__poll-mark">
            {mine.includes(index) && <CheckIcon size={14} />}
          </span>
          <span className="friends__poll-text">{option}</span>
          <span>{counts[index]}</span>
        </button>
      ))}
      <span className="friends__status">
        {poll.allow_multiple && `${t("poll_pick_any")} `}
        {t("poll_voters", { count: voters })}
      </span>
    </div>
  );
}

const MAX_QUESTION = 200;
const MAX_OPTION = 80;

interface PollModalProps {
  onSend: (poll: {
    question: string;
    options: string[];
    multiple: boolean;
  }) => Promise<void>;
  onClose: () => void;
}

export function PollModal({ onSend, onClose }: Readonly<PollModalProps>) {
  const { t } = useTranslation("messapp");
  const [question, setQuestion] = useState("");
  const [fields, setFields] = useState(["", ""]);
  const [multiple, setMultiple] = useState(false);
  const options = cleanPollOptions(fields);

  const change = (index: number, value: string) => {
    const next = fields.with(index, value);
    // There is always an empty one to go on with.
    if (next.at(-1)?.trim() && next.length < MAX_POLL_OPTIONS) next.push("");
    setFields(next);
  };

  return (
    <EditForm
      title={t("new_poll")}
      action={t("send_poll")}
      canSave={question.trim() !== "" && options.length > 1}
      onSave={() => onSend({ question: question.trim(), options, multiple })}
      onClose={onClose}
    >
      {(busy) => (
        <>
          <TextField
            label={t("poll_question")}
            maxLength={MAX_QUESTION}
            value={question}
            disabled={busy}
            onChange={(event) => setQuestion(event.target.value)}
          />
          {fields.map((value, index) => (
            <TextField
              // The fields never change places.
              key={index}
              label={t("poll_option", { number: index + 1 })}
              maxLength={MAX_OPTION}
              value={value}
              disabled={busy}
              onChange={(event) => change(index, event.target.value)}
            />
          ))}
          <CheckboxField
            label={t("poll_allow_multiple")}
            checked={multiple}
            disabled={busy}
            onChange={(event) => setMultiple(event.target.checked)}
          />
        </>
      )}
    </EditForm>
  );
}
