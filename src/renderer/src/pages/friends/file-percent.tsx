import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";

import { onTransfers, transferPercent } from "./messapp/file-progress-core";

interface FilePercentProps {
  /** The file's size. */
  size: number;
  /** It is being sent, not opened. */
  up?: boolean;
}

/** How much of a large file has moved. Nothing where the app does not know, such as on desktop. */
export function FilePercent({ size, up = false }: Readonly<FilePercentProps>) {
  const { t } = useTranslation("messapp");
  const percent = useSyncExternalStore(onTransfers, () =>
    transferPercent(size, up)
  );
  if (percent === null) return null;
  return (
    <>
      {" "}
      <span
        role="progressbar"
        className="friends__percent"
        aria-label={t("file_progress")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        {percent}%
      </span>
    </>
  );
}
