import { Settings2 } from "lucide-react";
import { useCallback } from "react";

import { Button } from "@2702rebels/shared-ui/components/button";
import { InputNumber } from "@2702rebels/shared-ui/components/input-number";
import { ScrollArea } from "@2702rebels/shared-ui/components/scroll-area";

import { useWidget, workspaceActions } from "../stores/Workspace";
import { EditorBlock } from "../widgets/parts/EditorBlock";
import { ModalTemplate } from "./ModalTemplate";
import { WidgetSlotSelect } from "./WidgetSlotSelect";

import type { ModalProps } from "./ModalTemplate";

const { updateWidgetLookback, updateWidgetProps, updateWidgetSlot } = workspaceActions;

type WidgetPropsEditorPanelProps = {
  widgetId: string;
};

const WidgetPropsEditorPanel = ({ disabled, widgetId }: ModalProps & WidgetPropsEditorPanelProps) => {
  const { descriptor, props, lookback, slot } = useWidget(widgetId)!;
  const handleSlotChange = useCallback((v: string | undefined) => updateWidgetSlot(widgetId, v), [widgetId]);

  return (
    <>
      <div className="border-b-border/40 bg-secondary/40 flex items-center gap-2 border-b p-4">
        <Settings2 className="text-secondary-foreground/80" />
        <h1 className="text-secondary-foreground/80 select-none text-lg font-semibold">{descriptor.name}</h1>
      </div>
      <div className="bg-secondary/20 flex select-none flex-col gap-1 border-b px-4 py-4">
        <p className="text-muted-foreground flex gap-2 text-sm">{descriptor.description}</p>
      </div>
      <ScrollArea className="flex-1 overflow-hidden">
        <EditorBlock
          label={
            <div className="flex items-center justify-between">
              Slot binding
              {slot && (
                <Button
                  onClick={() => handleSlotChange(undefined)}
                  className="-my-3"
                  variant="link"
                  size="sm">
                  Reset
                </Button>
              )}
            </div>
          }
          className="pt-4">
          <WidgetSlotSelect
            descriptor={descriptor}
            value={slot}
            onChange={handleSlotChange}
          />
        </EditorBlock>
        <EditorBlock
          label="Lookback period (seconds)"
          className="pt-4">
          <InputNumber
            aria-label="Lookback period (seconds)"
            value={lookback ?? 0}
            minValue={0}
            maxValue={180}
            step={1}
            onChange={(v) => updateWidgetLookback(widgetId, v)}
            isDisabled={disabled}
          />
        </EditorBlock>
        {descriptor.props?.editor({
          onPropsChange: (v) => updateWidgetProps(widgetId, v),
          props,
          disabled,
        })}
      </ScrollArea>
    </>
  );
};

export const WidgetPropsEditorModal = () => (
  <ModalTemplate<WidgetPropsEditorPanelProps>
    id="widget-props-editor"
    closeButtonVisible
    render={(props) => <WidgetPropsEditorPanel {...props} />}
  />
);
