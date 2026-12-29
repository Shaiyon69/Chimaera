import { useTranslation } from "react-i18next";

import { useToast } from "@renderer/hooks";
import { logger } from "@renderer/logger";

/** Copies a one-time link and says whether that worked. */
export function useCopyLink() {
  const { t } = useTranslation("settings");
  const { showSuccessToast, showErrorToast } = useToast();

  return async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      showSuccessToast(t("admin_link_copied"));
    } catch (err) {
      logger.error("Failed to copy a link", err);
      showErrorToast(t("admin_link_copy_failed"));
    }
  };
}
