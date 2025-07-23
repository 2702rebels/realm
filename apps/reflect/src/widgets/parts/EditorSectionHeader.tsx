export const EditorSectionHeader = ({ children }: React.PropsWithChildren) => (
  <div className="bg-secondary/20 flex select-none flex-col gap-1 border-y px-4 py-4">
    <p className="text-muted-foreground text-sm">{children}</p>
  </div>
);
