import * as SeparatorPrimitive from "@radix-ui/react-separator";
import { memo } from "react";

import { cn } from "../lib/utils";

export const Separator = memo(
  ({
    className,
    orientation = "horizontal",
    decorative = true,
    ...props
  }: React.ComponentProps<typeof SeparatorPrimitive.Root>) => (
    <SeparatorPrimitive.Root
      decorative={decorative}
      orientation={orientation}
      className={cn("bg-border flex-auto shrink-0", orientation === "horizontal" ? "h-[1px]" : "w-[1px]", className)}
      {...props}
    />
  )
);

Separator.displayName = "Separator";
