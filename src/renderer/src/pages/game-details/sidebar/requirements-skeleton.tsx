import { useTranslation } from "react-i18next";
import Skeleton from "react-loading-skeleton";
import { SidebarSection } from "../sidebar-section/sidebar-section";
import "./sidebar.scss";

const LINE_WIDTHS = ["45%", "85%", "70%", "55%", "90%", "60%"];

/** The requirement lines, on their own once the section itself is up. */
export function RequirementsLinesSkeleton() {
  return (
    <div className="requirement__details" aria-hidden="true">
      {LINE_WIDTHS.map((width) => (
        <Skeleton key={width} width={width} />
      ))}
    </div>
  );
}

export function RequirementsSkeleton() {
  const { t } = useTranslation("game_details");

  return (
    <SidebarSection title={t("requirements")}>
      <div className="requirement__button-container">
        <Skeleton height={32} containerClassName="requirement__button" />
        <Skeleton height={32} containerClassName="requirement__button" />
      </div>
      <RequirementsLinesSkeleton />
    </SidebarSection>
  );
}
