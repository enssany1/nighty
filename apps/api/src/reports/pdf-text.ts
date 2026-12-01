/**
 * Lays out report text for PDF, including Arabic.
 *
 * PDFKit wraps and draws text left to right with one font. Report text can be Arabic, English,
 * or both, so this module does its own wrapping: every word is drawn with a font that has its
 * letters (Noto Sans Arabic for Arabic, Helvetica for the rest), Arabic runs are ordered right
 * to left, numbers and English inside Arabic stay left to right, and Arabic paragraphs are
 * right-aligned. Within a single Arabic word, the font engine joins the letters and orders them.
 */
import { createRequire } from "node:module";

export interface TextStyle {
  size: number; bold?: boolean; color?: string; align?: "left" | "right";
  /** Report furniture (title lines, footers) reads as English even when it starts with an Arabic name. */
  direction?: "ltr" | "auto";
}
type Pdf = PDFKit.PDFDocument;

const ARABIC_LETTER = /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/;
const LATIN_LETTER = /[A-Za-zÀ-ɏ]/;
/** Characters Helvetica (Windows-1252) can draw. */
const HELVETICA = /^[ -~ -ÿ–—‘’“”•…€]*$/;

const requireFont = createRequire(__filename);
const ARABIC_FONT = {
  regular: requireFont.resolve("@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-400-normal.woff"),
  bold: requireFont.resolve("@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-700-normal.woff"),
};

/** How far each font's letters sit below the top of the line, per point of font size. */
const ascent = new WeakMap<Pdf, Record<string, number>>();

export function registerReportFonts(doc: Pdf) {
  doc.registerFont("Arabic", ARABIC_FONT.regular);
  doc.registerFont("Arabic-Bold", ARABIC_FONT.bold);
  const metrics: Record<string, number> = {};
  for (const name of ["Helvetica", "Helvetica-Bold", "Arabic", "Arabic-Bold"]) {
    doc.font(name);
    metrics[name] = (doc as unknown as { _font: { ascender: number } })._font.ascender / 1000;
  }
  ascent.set(doc, metrics);
}

/** Moves a word so its baseline lines up with Helvetica's, whatever its font. */
function baselineShift(doc: Pdf, font: string, size: number) {
  const metrics = ascent.get(doc);
  if (!metrics) return 0;
  return ((metrics[font] ?? 0) - (metrics[font.endsWith("Bold") ? "Helvetica-Bold" : "Helvetica"] ?? 0)) * size;
}

export const hasArabic = (text: string) => ARABIC_LETTER.test(text);

interface Word { text: string; rtl: boolean; font: string; width: number; }

/** Text a report can draw: whitespace tidied, and characters no bundled font has replaced by "?". */
export function drawable(text: string): { text: string; replaced: boolean } {
  let replaced = false;
  const clean = [...text.replace(/\s+/g, " ").trim()].map((char) => {
    if (ARABIC_LETTER.test(char) || HELVETICA.test(char) || /[٠-٩،؛؟]/.test(char)) return char;
    replaced = true;
    return "?";
  }).join("");
  return { text: clean, replaced };
}

function words(doc: Pdf, text: string, style: TextStyle): Word[] {
  return text.split(" ").filter(Boolean).map((value) => {
    const rtl = ARABIC_LETTER.test(value);
    const font = rtl ? (style.bold ? "Arabic-Bold" : "Arabic") : (style.bold ? "Helvetica-Bold" : "Helvetica");
    return { text: value, rtl, font, width: doc.font(font).fontSize(style.size).widthOfString(value) };
  });
}

/** The paragraph's direction follows its first letter, as the Unicode bidirectional algorithm does. */
function paragraphIsRtl(text: string) {
  for (const char of text) {
    if (ARABIC_LETTER.test(char)) return true;
    if (LATIN_LETTER.test(char)) return false;
  }
  return false;
}

/** Breaks words into lines no wider than `width`; a word wider than a line gets a line of its own. */
function wrap(list: Word[], width: number, space: number) {
  const lines: Word[][] = [];
  let line: Word[] = []; let used = 0;
  for (const word of list) {
    const needed = line.length ? used + space + word.width : word.width;
    if (line.length && needed > width) { lines.push(line); line = [word]; used = word.width; }
    else { line.push(word); used = needed; }
  }
  if (line.length) lines.push(line);
  return lines;
}

/** Visual left-to-right order of a line's words. */
export function visualOrder<T extends { rtl: boolean }>(line: T[], rtlParagraph: boolean): T[] {
  const runs: T[][] = [];
  for (const word of line) {
    const last = runs.at(-1);
    if (last && last[0]!.rtl === word.rtl) last.push(word); else runs.push([word]);
  }
  const ordered = runs.map((run) => (run[0]!.rtl ? [...run].reverse() : run));
  return (rtlParagraph ? ordered.reverse() : ordered).flat();
}

/** Height of `text` drawn in a box `width` wide. */
export function measure(doc: Pdf, raw: string, width: number, style: TextStyle) {
  const { text } = drawable(raw);
  if (!text) return style.size * 1.25;
  const space = doc.font("Helvetica").fontSize(style.size).widthOfString(" ");
  return wrap(words(doc, text, style), width, space).length * style.size * 1.25;
}

/** Draws `text` in a box at (x, y), `width` wide; returns the height used. */
export function drawText(doc: Pdf, raw: string, x: number, y: number, width: number, style: TextStyle): number {
  const { text } = drawable(raw);
  const lineHeight = style.size * 1.25;
  if (!text) return lineHeight;
  const rtl = style.direction === "ltr" ? false : paragraphIsRtl(text);
  const space = doc.font("Helvetica").fontSize(style.size).widthOfString(" ");
  const lines = wrap(words(doc, text, style), width, space);
  doc.fillColor(style.color ?? "#18231d");
  lines.forEach((line, index) => {
    const ordered = visualOrder(line, rtl);
    const lineWidth = ordered.reduce((sum, word) => sum + word.width, 0) + space * (ordered.length - 1);
    const align = style.align === "right" || (style.align !== "left" && rtl) ? "right" : "left";
    let cursor = align === "right" ? x + Math.max(0, width - lineWidth) : x;
    for (const word of ordered) {
      doc.font(word.font).fontSize(style.size).text(word.text, cursor, y + index * lineHeight - baselineShift(doc, word.font, style.size), { lineBreak: false });
      cursor += word.width + space;
    }
  });
  return lines.length * lineHeight;
}
