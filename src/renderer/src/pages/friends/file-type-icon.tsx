import {
  AppWindow,
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  type LucideIcon,
} from "lucide-react";

import { fileIcon, type FileIconKind } from "./messapp/file-kinds-core";

const ICONS: Record<FileIconKind, LucideIcon> = {
  text: FileText,
  code: FileCode,
  sheet: FileSpreadsheet,
  archive: FileArchive,
  audio: FileAudio,
  image: FileImage,
  video: FileVideo,
  app: AppWindow,
  file: File,
};

export function FileTypeIcon({
  type,
  name,
  size,
}: Readonly<{ type: string; name: string; size: number }>) {
  const Icon = ICONS[fileIcon(type, name)];
  return <Icon size={size} aria-hidden="true" />;
}
