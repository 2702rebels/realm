import { Label } from "@2702rebels/shared-ui/components/label";
import { Switch } from "@2702rebels/shared-ui/components/switch";
import { cn } from "@2702rebels/shared-ui/lib";

export type EditorSwitchBlockProps = React.ComponentProps<typeof Switch> & {
  label: React.ReactNode;
  className?: string;
};

export const EditorSwitchBlock = ({ label, className, ...props }: React.PropsWithChildren<EditorSwitchBlockProps>) => (
  <div className={cn("mx-4 flex items-center gap-2", className)}>
    <Switch {...props} />
    <Label>{label}</Label>
  </div>
);
