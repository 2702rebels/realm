import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

import type { ClassValue } from "clsx";

export { composeRefs } from "@radix-ui/react-compose-refs";

export function cn(...inputs: Array<ClassValue>) {
  return twMerge(clsx(inputs));
}

export type RequiredProperty<T, K extends keyof T> = T & {
  [P in K]-?: T[P];
};
