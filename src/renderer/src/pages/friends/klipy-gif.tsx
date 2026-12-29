import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@renderer/components";

/** A GIF sent as its address. Pass only what `klipyGif` returned, so no other host is loaded. */
export function KlipyGif({ address }: Readonly<{ address: string }>) {
  const { t } = useTranslation("messapp");
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div className="friends__retry" role="alert">
        <p className="friends__empty">{t("image_unavailable")}</p>
        <Button theme="outline" onClick={() => setFailed(false)}>
          {t("retry")}
        </Button>
      </div>
    );
  }

  return (
    <div className="friends__spoiler">
      <img
        src={address}
        alt={t("attach_gif")}
        loading="lazy"
        draggable={false}
        className="friends__spoiler-image"
        onError={() => setFailed(true)}
      />
    </div>
  );
}
