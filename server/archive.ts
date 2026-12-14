import fs from "node:fs";
import path from "node:path";
import {
  getCbzPage,
  invalidateCbzCache,
  listCbzPages,
  type CbzPage,
} from "./cbz.js";
import { getCbrPage, invalidateCbrCache, listCbrPages } from "./cbr.js";

export type ArchivePage = CbzPage;

export function isVolumeArchive(filename: string): boolean {
  const ext = path.extname(filename).toLowerCase();
  return ext === ".cbz" || ext === ".cbr";
}

function isCbr(filePath: string): boolean {
  return path.extname(filePath).toLowerCase() === ".cbr";
}

export function archiveExists(filePath: string): boolean {
  return fs.existsSync(filePath);
}

export async function listArchivePages(filePath: string): Promise<ArchivePage[]> {
  return isCbr(filePath) ? listCbrPages(filePath) : listCbzPages(filePath);
}

export async function getArchivePage(
  filePath: string,
  pageNumber: number
): Promise<{ buffer: Buffer; contentType: string } | null> {
  return isCbr(filePath)
    ? getCbrPage(filePath, pageNumber)
    : getCbzPage(filePath, pageNumber);
}

export function invalidateArchiveCache(filePath: string): void {
  if (isCbr(filePath)) invalidateCbrCache(filePath);
  else invalidateCbzCache(filePath);
}
