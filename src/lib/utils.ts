import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** Shared class-name merger following shadcn/ui conventions. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
