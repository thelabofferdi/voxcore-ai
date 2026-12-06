import type { ComponentType } from "react";
// Icônes reicon (github.com/dqev/reicon — package reicon-react), weight Outline 24px comme lucide.
import FilePdf from "reicon-react/icons/FilePdf";
import Doc from "reicon-react/icons/Doc";
import FileText from "reicon-react/icons/FileText";
import ChartBar from "reicon-react/icons/ChartBar";
import Presentation from "reicon-react/icons/Presentation";
import Globe from "reicon-react/icons/Globe";
import Envelope from "reicon-react/icons/Envelope";
import ChartPie from "reicon-react/icons/ChartPie";
import FileZip from "reicon-react/icons/FileZip";
import Image from "reicon-react/icons/Image";

export type FormatMeta = { icon: ComponentType<{ size?: number | string; className?: string }>; hue: number; family: string };
const F: Record<string, FormatMeta> = {
  pdf: { icon: FilePdf, hue: 255, family: "Document" },
  docx: { icon: Doc, hue: 215, family: "Document" }, odt: { icon: Doc, hue: 215, family: "Document" }, rtf: { icon: Doc, hue: 215, family: "Document" },
  txt: { icon: FileText, hue: 230, family: "Texte" }, md: { icon: FileText, hue: 230, family: "Texte" },
  xlsx: { icon: ChartBar, hue: 152, family: "Tableur" }, ods: { icon: ChartBar, hue: 152, family: "Tableur" }, csv: { icon: ChartBar, hue: 152, family: "Tableur" }, tsv: { icon: ChartBar, hue: 152, family: "Tableur" },
  pptx: { icon: Presentation, hue: 28, family: "Présentation" }, odp: { icon: Presentation, hue: 28, family: "Présentation" },
  html: { icon: Globe, hue: 190, family: "Web" },
  eml: { icon: Envelope, hue: 330, family: "E-mail" },
  json: { icon: ChartPie, hue: 300, family: "Données" }, xml: { icon: ChartPie, hue: 300, family: "Données" },
  zip: { icon: FileZip, hue: 45, family: "Archive" },
  png: { icon: Image, hue: 172, family: "Image · OCR" }, jpg: { icon: Image, hue: 172, family: "Image · OCR" }, webp: { icon: Image, hue: 172, family: "Image · OCR" },
  gif: { icon: Image, hue: 172, family: "Image · OCR" }, tiff: { icon: Image, hue: 172, family: "Image · OCR" }, bmp: { icon: Image, hue: 172, family: "Image · OCR" }, heic: { icon: Image, hue: 172, family: "Image · OCR" },
};
export const fmt = (kind: string): FormatMeta => F[kind] ?? { icon: FileText, hue: 240, family: "Document" };
/** hsl() helpers so every format has a recognisable colour in both themes */
export const hue = (h: number, a = 1) => `hsl(${h} 78% 58% / ${a})`;
export const CHUNK_HUES = [255, 172, 28, 330, 215, 95, 352, 45];
export const chunkColor = (i: number, a = 1) => hue(CHUNK_HUES[i % CHUNK_HUES.length], a);

/** Fallback lisible quand le backend n'a pas extrait de titre. */
export function prettyName(filename: string) {
  const t = filename.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : "Document";
}
/** Titre lisible : garde le titre extrait, sinon dérive un nom propre du fichier. */
export function displayTitle(title: string | undefined, filename: string) {
  const t = title?.trim();
  return t && t !== filename ? t : prettyName(filename);
}

export const FACT_ICON_COLOR: Record<string, number> = { prix: 28, horaire: 215, telephone: 152, email: 330, url: 190, duree: 255, pourcentage: 45, date: 300 };
