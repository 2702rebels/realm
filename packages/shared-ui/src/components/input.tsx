import { cn } from "../lib/utils";

export interface InputProps extends React.ComponentProps<"input"> {
  /** Indicates embedded style */
  embedded?: boolean;
}

export const Input = ({ className, type, embedded, ...props }: InputProps) => (
  <input
    type={type}
    className={cn(
      "ring-offset-background file:text-foreground placeholder:text-muted-foreground focus-visible:outline-hidden focus-visible:ring-ring flex h-10 px-3 py-2 text-sm file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:select-none focus-visible:ring-1 disabled:cursor-not-allowed disabled:opacity-50",
      embedded
        ? "bg-inherit focus-visible:ring-inset"
        : "border-input bg-background w-full rounded-md border focus-visible:ring-offset-0",
      className
    )}
    {...props}
  />
);

Input.displayName = "Input";
