import { Check, ListFilter } from "lucide-react";
import { useTranslation } from "react-i18next";
import { DropdownMenu } from "@renderer/components/dropdown-menu/dropdown-menu";

export type SortOption =
  | "title_asc"
  | "recently_played"
  | "most_played"
  | "achievements"
  | "installed_first"
  | "title_desc"
  | "custom";

interface FilterOptionsProps {
  sortBy: SortOption;
  onSortChange: (sortBy: SortOption) => void;
}

// Orion toolbar: a round sort button; the current order is ticked.
export function FilterOptions({
  sortBy,
  onSortChange,
}: Readonly<FilterOptionsProps>) {
  const { t } = useTranslation("library");

  const options: { value: SortOption; label: string }[] = [
    { value: "title_asc", label: t("sort_title_asc") },
    { value: "recently_played", label: t("recently_played") },
    { value: "most_played", label: t("sort_most_played") },
    { value: "achievements", label: t("sort_achievements") },
    { value: "installed_first", label: t("sort_installed_first") },
    { value: "title_desc", label: t("sort_title_desc") },
    { value: "custom", label: t("sort_custom") },
  ];
  const current = options.find((option) => option.value === sortBy);

  return (
    <DropdownMenu
      title={t("sort_by")}
      align="start"
      items={options.map((option) => ({
        label: option.label,
        icon: option.value === sortBy ? <Check size={16} /> : <span />,
        onClick: () => onSortChange(option.value),
      }))}
    >
      <button
        type="button"
        className="library__round"
        aria-label={`${t("sort_by")}: ${current?.label ?? ""}`}
        title={`${t("sort_by")}: ${current?.label ?? ""}`}
      >
        <ListFilter size={20} aria-hidden="true" />
      </button>
    </DropdownMenu>
  );
}
