import { Label } from "@2702rebels/shared-ui/components/label";
import { cn } from "@2702rebels/shared-ui/lib";

export type EditorBlockProps = {
  label: React.ReactNode;
  className?: string;
};

export const EditorBlock = ({ children, label, className }: React.PropsWithChildren<EditorBlockProps>) => (
  <div className={cn("flex flex-col gap-2 px-4", className)}>
    <Label className="ml-1">{label}</Label>
    {children}
  </div>
);
