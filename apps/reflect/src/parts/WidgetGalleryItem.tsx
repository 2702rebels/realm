import { Icon } from "@2702rebels/shared-ui/components/icon";

import type { WidgetDescriptor } from "../widgets/types";

export type WidgetGalleryItemProps = { descriptor: WidgetDescriptor };

export const WidgetGalleryItem = ({ descriptor }: WidgetGalleryItemProps) => {
  return (
    <div className="border-muted-foreground/20 bg-muted flex flex-auto items-center gap-3 rounded-md border p-2">
      {descriptor.icon && (
        <Icon
          name={`i:${descriptor.icon}`}
          size="default"
          className="text-foreground/80"
        />
      )}
      <div className="flex flex-col gap-1">
        <div className="select-none text-sm font-semibold">{descriptor.name}</div>
        <div className="text-muted-foreground select-none text-xs">{descriptor.description}</div>
      </div>
    </div>
  );
};
