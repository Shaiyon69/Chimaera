import { Check, LayoutDashboard } from "lucide-react";
import { useTranslation } from "react-i18next";
import { DropdownMenu } from "@renderer/components/dropdown-menu/dropdown-menu";

export type ViewMode = "list" | "mini" | "grid" | "compact" | "large";

export const VIEW_MODES: ViewMode[] = [
  "list",
  "mini",
  "compact",
  "grid",
  "large",
];

interface ViewOptionsProps {
  viewMode: ViewMode;
  onViewModeChange: (viewMode: ViewMode) => void;
}

// Orion toolbar: one round button that opens the layout choices.
export function ViewOptions({
  viewMode,
  onViewModeChange,
}: Readonly<ViewOptionsProps>) {
  const { t } = useTranslation("library");

  return (
    <DropdownMenu
      title={t("change_view")}
      align="start"
      items={VIEW_MODES.map((mode) => ({
        label: t(`${mode}_view`),
        icon: mode === viewMode ? <Check size={16} /> : <span />,
        onClick: () => onViewModeChange(mode),
      }))}
    >
      <button
        type="button"
        className="library__round"
        aria-label={t("change_view")}
        title={t("change_view")}
      >
        <LayoutDashboard size={20} aria-hidden="true" />
      </button>
    </DropdownMenu>
  );
}
