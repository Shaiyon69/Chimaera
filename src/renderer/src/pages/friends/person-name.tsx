import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import { isWebsite } from "@renderer/device";

interface PersonNameProps {
  id: string;
  name: string;
  /** Only friends can read each other's games and stats. */
  isFriend: boolean;
}

/** A name in a member list; a friend's opens their profile. */
export function PersonName({ id, name, isFriend }: Readonly<PersonNameProps>) {
  const { t } = useTranslation("user_profile");
  const navigate = useNavigate();

  // The website has no profile page.
  if (!isFriend || isWebsite)
    return <span className="friends__name">{name}</span>;
  return (
    <button
      type="button"
      className="friends__name friends__name--link"
      title={t("see_profile")}
      onClick={() => navigate(`/profile/${id}`)}
    >
      {name}
    </button>
  );
}
